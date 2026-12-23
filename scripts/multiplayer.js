/*
 * 多人竞技客户端（静态站点可用的无后端方案）
 * 传输：公共 MQTT over WebSocket（EMQX 优先，Mosquitto 兜底，仅用于房间内小消息广播）
 * 模式：房主权威大厅；每位玩家在各自的城市中独立作战，实时同步破坏积分；
 *       比赛结束时由房主根据累计积分发布最终排名。
 */
(function () {
  'use strict';
  const CB = (window.CB = window.CB || {});

  const BROKERS = [
    { name: 'EMQX 公共节点', url: 'wss://broker.emqx.io:8084/mqtt' },
    { name: 'Mosquitto 公共节点', url: 'wss://test.mosquitto.org:8081/mqtt' },
  ];
  const TOPIC_PREFIX = 'simcityblitz/v2/room/';
  const MAX_PLAYERS = 8;
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const VERSION = 2;

  function uid() {
    return 'p' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3);
  }

  function genRoomCode() {
    let s = '';
    for (let i = 0; i < 5; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    return s;
  }

  function cleanText(value, maxLen) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/[\u0000-\u001f\u007f<>`]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen);
  }

  function cleanName(value) {
    const s = cleanText(value, 16);
    return s || ('爆破手' + Math.floor(100 + Math.random() * 900));
  }

  function cleanRoomCode(value) {
    return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  }

  function num(value, min, max, fallback) {
    const n = Number(value);
    if (!isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  class MultiplayerClient {
    constructor(callbacks) {
      this.cb = callbacks || {};
      this.id = uid();
      this.name = '爆破手';
      this.roomCode = '';
      this.topic = '';
      this.isHost = false;
      this.hostId = '';
      this.status = 'idle'; // idle | joining | lobby | gate | playing | ended
      this.connected = false;
      this.joining = false;
      this.joined = false;
      this.joinedAt = 0;

      this.brokerIndex = 0;
      this.client = null;
      this.players = new Map(); // id -> { id, name, isHost, score, destroyed, level }
      this.entered = new Set();
      this.matchDuration = 120;
      this.matchStartAt = 0;
      this.lastHostAt = 0;
      this.lastEventAt = 0;
      this.selfScore = { score: 0, destroyed: 0, level: 1 };
      this._begun = false;
      this._ending = false;

      this.timers = { lobby: null, join: null, rank: null, gate: null, watch: null, end: null, heart: null };
    }

    emit(name, ...args) {
      const fn = this.cb && this.cb[name];
      if (typeof fn !== 'function') return;
      try { fn(...args); } catch (err) { console.error('[多人] 回调错误', name, err); }
    }

    clearTimer(key) {
      const t = this.timers[key];
      if (t) {
        clearInterval(t);
        clearTimeout(t);
        this.timers[key] = null;
      }
    }

    clearAllTimers() {
      Object.keys(this.timers).forEach((k) => this.clearTimer(k));
    }

    emitRoom() {
      this.emit('onLobby', this.getRoom());
    }

    // ---------------------------------------------------------------------
    // Connection
    // ---------------------------------------------------------------------
    async connectBroker() {
      if (!window.mqtt || typeof window.mqtt.connect !== 'function') {
        throw new Error('联机组件 mqtt.min.js 未加载，请刷新页面重试。');
      }
      for (let k = 0; k < BROKERS.length; k++) {
        const idx = (this.brokerIndex + k) % BROKERS.length;
        const broker = BROKERS[idx];
        try {
          const client = await new Promise((resolve, reject) => {
            let settled = false;
            let c = null;
            const fail = (err) => {
              if (settled) return;
              settled = true;
              try { if (c) c.end(true); } catch (e) { /* ignore */ }
              reject(err || new Error('连接失败'));
            };
            try {
              c = window.mqtt.connect(broker.url, {
                clientId: 'scb_' + this.id + '_' + Math.random().toString(16).slice(2, 6),
                clean: true,
                keepalive: 30,
                reconnectPeriod: 0,
                connectTimeout: 8000,
                protocolVersion: 4,
                resubscribe: false,
              });
            } catch (e) {
              reject(e);
              return;
            }
            const timer = setTimeout(() => fail(new Error('连接超时')), 9000);
            c.on('connect', () => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              resolve(c);
            });
            c.on('error', (err) => {
              clearTimeout(timer);
              fail(err);
            });
            c.on('close', () => {
              clearTimeout(timer);
              fail(new Error('连接关闭'));
            });
          });
          this.brokerIndex = idx;
          this.client = client;
          this.attachTransport(client);
          this.connected = true;
          return true;
        } catch (err) {
          console.warn('[多人] 节点连接失败:', broker.url, err && err.message);
        }
      }
      throw new Error('无法连接联机服务器（公共 MQTT 节点不可用），请检查网络后重试。');
    }

    attachTransport(client) {
      client.on('close', () => {
        if (!this.connected) return;
        this.connected = false;
        this.clearAllTimers();
        this.emit('onDisconnected');
      });
      client.on('error', () => { /* handled by watchdog / close */ });
      client.on('message', (topic, payload) => {
        if (topic !== this.topic) return;
        let msg = null;
        try { msg = JSON.parse(payload.toString('utf8')); } catch (e) { return; }
        this.handleMessage(msg);
      });
    }

    subscribeTopic() {
      return new Promise((resolve, reject) => {
        if (!this.client) { reject(new Error('未连接')); return; }
        this.client.subscribe(this.topic, { qos: 0 }, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    }

    publish(obj) {
      if (!this.client || !this.connected || !this.topic) return false;
      try {
        const msg = Object.assign({ v: VERSION, from: this.id }, obj);
        this.client.publish(this.topic, JSON.stringify(msg), { qos: 0, retain: false });
        return true;
      } catch (err) {
        console.warn('[多人] 发送失败', err);
        return false;
      }
    }

    /** Cleanly leave & reset local state. silent=true avoids sending a leave notice. */
    leave(silent, quiet) {
      const hadTopic = this.topic;
      const hadClient = this.client;
      const wasConnected = this.connected;
      this.clearAllTimers();
      if (!silent && wasConnected && hadClient && hadTopic) {
        try {
          hadClient.publish(hadTopic, JSON.stringify({ v: VERSION, from: this.id, type: 'leave' }), { qos: 0, retain: false });
        } catch (e) { /* ignore */ }
      }
      this.connected = false;
      if (hadClient) {
        try { if (hadTopic) hadClient.unsubscribe(hadTopic); } catch (e) { /* ignore */ }
        try { hadClient.end(true); } catch (e) { /* ignore */ }
      }
      this.client = null;
      this.topic = '';
      this.roomCode = '';
      this.isHost = false;
      this.hostId = '';
      this.status = 'idle';
      this.joining = false;
      this.joined = false;
      this.players = new Map();
      this.entered = new Set();
      this._begun = false;
      this._ending = false;
      this.selfScore = { score: 0, destroyed: 0, level: 1 };
      if (!quiet) this.emit('onLeft');
    }

    disconnect(silent) {
      this.leave(true, true);
    }

    // ---------------------------------------------------------------------
    // Room lifecycle
    // ---------------------------------------------------------------------
    async createRoom(name) {
      this.leave(true, true);
      this.isHost = true;
      this.name = cleanName(name);
      this.roomCode = genRoomCode();
      this.topic = TOPIC_PREFIX + this.roomCode + '/events';
      this.status = 'lobby';
      this.joined = true;
      this.joining = false;
      this.joinedAt = Date.now();
      this.hostId = this.id;
      this.matchDuration = 120;
      this.players = new Map();
      this.players.set(this.id, { id: this.id, name: this.name, isHost: true, score: 0, destroyed: 0, level: 1, lastSeen: Date.now() });
      this.entered = new Set();
      await this.connectBroker();
      await this.subscribeTopic();
      this.publishLobby();
      this.clearTimer('lobby');
      this.timers.lobby = setInterval(() => {
        if (this.isHost && (this.status === 'lobby' || this.status === 'gate')) {
          const removed = this.pruneStale();
          this.publishLobby();
          if (removed) {
            this.emitRoom();
            if (this.status === 'gate') {
              this.emit('onGateUpdate', { entered: Array.from(this.entered), total: this.players.size });
            }
          }
        }
      }, 1500);
      this.emitRoom();
      return this.getRoom();
    }

    async joinRoom(code, name) {
      const norm = cleanRoomCode(code);
      if (norm.length !== 5) throw new Error('请输入 5 位房间码。');
      this.leave(true, true);
      this.isHost = false;
      this.name = cleanName(name);
      this.roomCode = norm;
      this.topic = TOPIC_PREFIX + norm + '/events';
      this.status = 'joining';
      this.joining = true;
      this.joined = false;
      this.joinedAt = Date.now();
      this.players = new Map();
      this.entered = new Set();
      this.lastHostAt = 0;
      await this.connectBroker();
      await this.subscribeTopic();
      this.publish({ type: 'join', name: this.name });
      this.clearTimer('join');
      this.timers.join = setInterval(() => {
        if (this.joined || !this.joining) { this.clearTimer('join'); return; }
        if (Date.now() - this.joinedAt > 14000) {
          this.clearTimer('join');
          this.joining = false;
          this.emit('onReject', '房间不存在或连接超时。请确认房间码与房主网络后重试。');
          this.disconnect(true);
          return;
        }
        this.publish({ type: 'join', name: this.name });
      }, 1500);
    }

    startGate(duration) {
      if (!this.isHost || this.status !== 'lobby') return false;
      if (this.players.size < 2) return false;
      this.matchDuration = Math.round(num(duration, 30, 300, 120));
      this.status = 'gate';
      this.entered = new Set();
      this._begun = false;
      this._ending = false;
      this.selfScore = { score: 0, destroyed: 0, level: 1 };
      this.players.forEach((p) => { p.score = 0; p.destroyed = 0; p.level = 1; });
      this.publish({ type: 'start_gate', hostId: this.id, duration: this.matchDuration });
      this.publishLobby();
      this.clearTimer('gate');
      this.timers.gate = setTimeout(() => {
        this.timers.gate = null;
        if (this.isHost && this.status === 'gate' && this.entered.size > 0) this.beginMatch();
      }, 9000);
      this.emit('onGate', { duration: this.matchDuration, isHost: true });
      this.emitRoom();
      return true;
    }

    enterGate() {
      this.publish({ type: 'gate_enter' });
      if (this.isHost) this.hostHandleGateEnter(this.id);
      else this.emit('onGateEntered', this.getRoom());
    }

    hostHandleGateEnter(id) {
      if (!this.isHost || this.status !== 'gate') return;
      if (!this.players.has(id)) return;
      this.entered.add(id);
      const entered = Array.from(this.entered);
      this.publish({ type: 'gate_state', hostId: this.id, entered: entered, total: this.players.size });
      this.emit('onGateUpdate', { entered: entered, total: this.players.size });
      if (this.entered.size >= this.players.size) this.beginMatch();
      else if (id === this.id && !this.timers.gate) {
        // The host arrived after the initial 9 s window; give remaining
        // players a short grace period and then start anyway.
        this.timers.gate = setTimeout(() => {
          this.timers.gate = null;
          if (this.isHost && this.status === 'gate' && this.entered.size > 0) this.beginMatch();
        }, 3500);
      }
    }

    beginMatch() {
      if (!this.isHost || this.status !== 'gate' || this._begun) return;
      this._begun = true;
      this.clearTimer('gate');
      this.status = 'playing';
      this.matchStartAt = Date.now();
      this._ending = false;
      this.players.forEach((p) => { p.score = 0; p.destroyed = 0; p.level = 1; });
      this.selfScore = { score: 0, destroyed: 0, level: 1 };
      if (this.players.has(this.id)) {
        const me = this.players.get(this.id);
        me.score = 0; me.destroyed = 0; me.level = 1;
      }
      this.publish({ type: 'match_go', hostId: this.id, duration: this.matchDuration, startedAt: this.matchStartAt });
      this.emit('onMatchGo', { duration: this.matchDuration, isHost: true, startedAt: Date.now() });
      this.clearTimer('rank');
      this.timers.rank = setInterval(() => {
        if (this.isHost && this.status === 'playing') this.publishRanking();
      }, 500);
      // Wall-clock timer so the host still ends the match if its tab is
      // briefly backgrounded (requestAnimationFrame may be throttled there).
      this.clearTimer('end');
      this.timers.end = setTimeout(() => {
        if (this.isHost && this.status === 'playing') this.hostEndMatch();
      }, this.matchDuration * 1000 + 150);
      this.publishRanking();
    }

    hostEndMatch() {
      if (!this.isHost || this.status !== 'playing' || this._ending) return;
      this._ending = true;
      this.status = 'ended';
      this.clearTimer('rank');
      this.clearTimer('lobby');
      const ranking = this.rankingSorted();
      const payload = { type: 'match_end', hostId: this.id, duration: this.matchDuration, ranking: ranking };
      this.publish(payload);
      this.clearTimer('end');
      this.timers.end = setTimeout(() => {
        if (this.connected) this.publish(payload);
      }, 300);
      this.emit('onMatchEnd', { ranking: ranking, duration: this.matchDuration, hostId: this.hostId || this.id });
    }

    // ---------------------------------------------------------------------
    // Lobby / score / events
    // ---------------------------------------------------------------------
    publishLobby() {
      if (!this.isHost) return;
      this.publish({
        type: 'lobby',
        hostId: this.id,
        status: this.status === 'gate' ? 'gate' : (this.status === 'playing' ? 'playing' : (this.status === 'ended' ? 'ended' : 'lobby')),
        duration: this.matchDuration,
        players: this.roster(),
        entered: Array.from(this.entered),
      });
    }

    roster() {
      return Array.from(this.players.values()).map((p) => ({
        id: p.id, name: p.name, isHost: !!p.isHost, score: p.score || 0, destroyed: p.destroyed || 0, level: p.level || 1,
      }));
    }

    getRoom() {
      return {
        roomCode: this.roomCode,
        id: this.id,
        name: this.name,
        isHost: this.isHost,
        hostId: this.hostId,
        status: this.status,
        duration: this.matchDuration,
        players: this.roster(),
        entered: Array.from(this.entered),
        connected: this.connected,
        broker: BROKERS[this.brokerIndex] ? BROKERS[this.brokerIndex].name : '',
      };
    }

    rankingSorted() {
      const arr = Array.from(this.players.values()).map((p) => ({
        id: p.id,
        name: p.name,
        isHost: !!(p.isHost || p.id === this.hostId),
        score: Math.max(0, Math.floor(p.score || 0)),
        destroyed: Math.max(0, Math.floor(p.destroyed || 0)),
        level: Math.max(1, Math.floor(p.level || 1)),
      }));
      arr.sort((a, b) => (b.score - a.score) || (b.destroyed - a.destroyed) || a.name.localeCompare(b.name));
      return arr;
    }

    /** Ranking as displayed locally: merge own live score into the latest known table. */
    getRanking() {
      const arr = this.rankingSorted();
      const me = arr.find((p) => p.id === this.id);
      if (me) {
        me.score = Math.max(me.score, this.selfScore.score);
        me.destroyed = Math.max(me.destroyed, this.selfScore.destroyed);
        me.level = Math.max(me.level, this.selfScore.level);
      } else if (this.joined || this.status === 'playing') {
        arr.push({ id: this.id, name: this.name, isHost: this.isHost, score: this.selfScore.score, destroyed: this.selfScore.destroyed, level: this.selfScore.level });
      }
      arr.sort((a, b) => (b.score - a.score) || (b.destroyed - a.destroyed) || a.name.localeCompare(b.name));
      return arr;
    }

    publishRanking() {
      if (!this.isHost || this.status !== 'playing') return;
      const rows = this.rankingSorted();
      this.publish({
        type: 'ranking', hostId: this.id, status: 'playing',
        duration: this.matchDuration, startedAt: this.matchStartAt, players: rows,
      });
      this.emit('onRanking', rows);
    }

    publishScore(data) {
      const score = Math.max(0, Math.floor(num(data && data.score, 0, 99999999, 0)));
      const destroyed = Math.max(0, Math.floor(num(data && data.destroyed, 0, 999999, 0)));
      const level = Math.round(num(data && data.level, 1, 9, 1));
      this.selfScore = { score: score, destroyed: destroyed, level: level };
      if (this.isHost) {
        this.updatePlayerScore(this.id, this.selfScore);
        return;
      }
      const me = this.players.get(this.id);
      if (me) { me.score = score; me.destroyed = destroyed; me.level = level; }
      if (this.status === 'playing' && this.connected) {
        this.publish({ type: 'score', name: this.name, score: score, destroyed: destroyed, level: level });
      }
    }

    updatePlayerScore(id, data) {
      const p = this.players.get(id);
      if (!p) return;
      p.score = Math.max(0, Math.floor(num(data.score, 0, 99999999, p.score || 0)));
      p.destroyed = Math.max(0, Math.floor(num(data.destroyed, 0, 999999, p.destroyed || 0)));
      p.level = Math.round(num(data.level, 1, 9, p.level || 1));
    }

    publishEvent(evt) {
      if (this.status !== 'playing' || !this.connected) return;
      const now = Date.now();
      if (now - this.lastEventAt < 900) return;
      this.lastEventAt = now;
      const label = cleanText(evt && evt.label, 40);
      const gain = Math.max(0, Math.floor(num(evt && evt.gain, 0, 9999999, 0)));
      if (!label) return;
      this.publish({ type: 'event', name: this.name, label: label, gain: gain });
    }

    // ---------------------------------------------------------------------
    // Incoming messages (all untrusted: validated & bounded)
    // ---------------------------------------------------------------------
    handleMessage(msg) {
      if (!msg || typeof msg !== 'object' || msg.v !== VERSION) return;
      if (msg.from === this.id) return; // ignore broker echo of our own messages
      switch (msg.type) {
        case 'join': if (this.isHost) this.handleJoin(msg); break;
        case 'hello': if (this.isHost) this.handleHello(msg); break;
        case 'lobby': if (!this.isHost) this.handleLobby(msg); break;
        case 'reject': if (msg.to === this.id) this.handleReject(msg); break;
        case 'start_gate': if (!this.isHost) this.handleStartGate(msg); break;
        case 'gate_enter': if (this.isHost) this.hostHandleGateEnter(msg.from); break;
        case 'gate_state': if (!this.isHost) this.handleGateState(msg); break;
        case 'match_go': if (!this.isHost) this.handleMatchGo(msg); break;
        case 'ranking': if (!this.isHost) this.handleRanking(msg); break;
        case 'score': if (this.isHost) this.handleScore(msg); break;
        case 'event': this.handleEvent(msg); break;
        case 'match_end': if (!this.isHost) this.handleMatchEnd(msg); break;
        case 'leave': this.handleLeave(msg); break;
        default: break;
      }
    }

    handleJoin(msg) {
      if (typeof msg.from !== 'string' || msg.from.length > 40) return;
      if (this.status !== 'lobby') {
        const reason = this.status === 'gate' ? '比赛即将开始，请等待下一局' : '比赛进行中，请等待下一局';
        this.publish({ type: 'reject', to: msg.from, reason: reason });
        return;
      }
      if (!this.players.has(msg.from) && this.players.size >= MAX_PLAYERS) {
        this.publish({ type: 'reject', to: msg.from, reason: '房间已满（最多 8 人）' });
        return;
      }
      if (!this.players.has(msg.from)) {
        this.players.set(msg.from, {
          id: msg.from, name: cleanName(msg.name), isHost: false, score: 0, destroyed: 0, level: 1, lastSeen: Date.now(),
        });
      } else {
        this.players.get(msg.from).lastSeen = Date.now();
      }
      this.publishLobby();
      this.emitRoom();
    }

    handleHello(msg) {
      if (!this.isHost || (this.status !== 'lobby' && this.status !== 'gate')) return;
      if (typeof msg.from !== 'string' || msg.from.length > 40) return;
      if (this.players.has(msg.from)) {
        this.players.get(msg.from).lastSeen = Date.now();
        return;
      }
      if (this.status !== 'lobby' || this.players.size >= MAX_PLAYERS) return;
      this.players.set(msg.from, {
        id: msg.from, name: cleanName(msg.name), isHost: false, score: 0, destroyed: 0, level: 1, lastSeen: Date.now(),
      });
      this.publishLobby();
      this.emitRoom();
    }

    pruneStale() {
      if (!this.isHost) return false;
      const now = Date.now();
      let removed = false;
      this.players.forEach((p, id) => {
        if (id === this.id) return;
        if (now - (p.lastSeen || now) > 8000) {
          this.players.delete(id);
          this.entered.delete(id);
          removed = true;
        }
      });
      return removed;
    }

    handleLobby(msg) {
      if (!msg || !Array.isArray(msg.players) || typeof msg.hostId !== 'string') return;
      if (this.hostId && msg.hostId !== this.hostId) return;
      const list = [];
      let found = false;
      for (let i = 0; i < msg.players.length && list.length < MAX_PLAYERS; i++) {
        const p = msg.players[i];
        if (!p || typeof p.id !== 'string' || p.id.length > 40) continue;
        const id = p.id;
        if (id === this.id) found = true;
        list.push({
          id: id,
          name: id === this.id ? this.name : (cleanText(p.name, 16) || '玩家'),
          isHost: id === msg.hostId,
          score: Math.max(0, Math.floor(num(p.score, 0, 99999999, 0))),
          destroyed: Math.max(0, Math.floor(num(p.destroyed, 0, 999999, 0))),
          level: Math.round(num(p.level, 1, 9, 1)),
        });
      }
      if (!found) return; // host has not processed our join yet
      this.hostId = msg.hostId;
      this.players = new Map(list.map((p) => [p.id, p]));
      this.joined = true;
      this.joining = false;
      this.clearTimer('join');
      this.lastHostAt = Date.now();
      this.matchDuration = Math.round(num(msg.duration, 30, 300, 120));
      if (Array.isArray(msg.entered)) this.entered = new Set(msg.entered.filter((x) => typeof x === 'string').slice(0, MAX_PLAYERS));
      const prev = this.status;
      const next = msg.status === 'gate' ? 'gate' : (msg.status === 'playing' ? 'playing' : (msg.status === 'ended' ? 'ended' : 'lobby'));
      this.status = next;
      if (next === 'gate' && prev !== 'gate') {
        this.emit('onGate', { duration: this.matchDuration, isHost: false });
      }
      if (next === 'playing' && prev !== 'playing') {
        this.guestEnterPlaying(msg.startedAt);
      }
      this.emitRoom();
      this.startWatchdog();
      this.startHeartbeat();
    }

    handleReject(msg) {
      const reason = cleanText(msg.reason, 60) || '无法加入房间';
      this.clearAllTimers();
      this.joining = false;
      this.emit('onReject', reason);
      this.disconnect(true);
    }

    handleStartGate(msg) {
      if (this.status === 'playing' || this.status === 'ended') return;
      this.status = 'gate';
      this.matchDuration = Math.round(num(msg.duration, 30, 300, 120));
      this.entered = new Set();
      this.lastHostAt = Date.now();
      this.emit('onGate', { duration: this.matchDuration, isHost: false });
    }

    handleGateState(msg) {
      if (!Array.isArray(msg.entered)) return;
      this.entered = new Set(msg.entered.filter((x) => typeof x === 'string').slice(0, MAX_PLAYERS));
      this.lastHostAt = Date.now();
      this.emit('onGateUpdate', {
        entered: Array.from(this.entered),
        total: Math.round(num(msg.total, 1, MAX_PLAYERS, this.players.size)),
      });
    }

    handleMatchGo(msg) {
      if (this.status === 'playing') return;
      this.status = 'playing';
      this.matchDuration = Math.round(num(msg.duration, 30, 300, 120));
      this.lastHostAt = Date.now();
      this.guestEnterPlaying(msg.startedAt);
    }

    guestEnterPlaying(startedAt) {
      if (this.isHost) return;
      if (this.status !== 'playing') this.status = 'playing';
      this.matchStartAt = Date.now();
      this.emit('onMatchGo', { duration: this.matchDuration, isHost: false, startedAt: Date.now() });
    }

    handleRanking(msg) {
      if (!Array.isArray(msg.players)) return;
      this.lastHostAt = Date.now();
      if (this.status !== 'playing') {
        this.matchDuration = Math.round(num(msg.duration, 30, 300, this.matchDuration));
        if (this.status === 'gate' || this.joined) {
          this.status = 'playing';
          this.guestEnterPlaying(msg.startedAt);
        }
      }
      const prevSelf = this.players.get(this.id) || { score: this.selfScore.score, destroyed: this.selfScore.destroyed, level: this.selfScore.level };
      const list = [];
      for (let i = 0; i < msg.players.length && list.length < MAX_PLAYERS; i++) {
        const p = msg.players[i];
        if (!p || typeof p.id !== 'string' || p.id.length > 40) continue;
        const id = p.id;
        const item = {
          id: id,
          name: id === this.id ? this.name : (cleanText(p.name, 16) || '玩家'),
          isHost: id === this.hostId,
          score: Math.max(0, Math.floor(num(p.score, 0, 99999999, 0))),
          destroyed: Math.max(0, Math.floor(num(p.destroyed, 0, 999999, 0))),
          level: Math.round(num(p.level, 1, 9, 1)),
        };
        if (id === this.id) {
          item.score = Math.max(item.score, prevSelf.score || 0);
          item.destroyed = Math.max(item.destroyed, prevSelf.destroyed || 0);
          item.level = Math.max(item.level, prevSelf.level || 1);
        }
        list.push(item);
      }
      if (!list.some((p) => p.id === this.id)) {
        list.push({ id: this.id, name: this.name, isHost: false, score: this.selfScore.score, destroyed: this.selfScore.destroyed, level: this.selfScore.level });
      }
      this.players = new Map(list.map((p) => [p.id, p]));
      this.emit('onRanking', this.getRanking());
    }

    handleScore(msg) {
      if (!this.isHost || this.status !== 'playing') return;
      if (!this.players.has(msg.from)) return;
      this.updatePlayerScore(msg.from, msg);
      this.lastHostAt = Date.now();
    }

    handleEvent(msg) {
      if (msg.from === this.id) return;
      const name = cleanText(msg.name, 16) || '玩家';
      const label = cleanText(msg.label, 40);
      const gain = Math.max(0, Math.floor(num(msg.gain, 0, 9999999, 0)));
      if (!label) return;
      this.emit('onEvent', { from: msg.from, name: name, label: label, gain: gain });
    }

    handleMatchEnd(msg) {
      if (!Array.isArray(msg.ranking)) return;
      this.status = 'ended';
      this.clearAllTimers();
      this.lastHostAt = Date.now();
      const ranking = this.sanitizeRanking(msg.ranking);
      this.emit('onMatchEnd', {
        ranking: ranking,
        duration: Math.round(num(msg.duration, 30, 300, this.matchDuration)),
      });
    }

    sanitizeRanking(list) {
      const out = [];
      for (let i = 0; i < list.length && out.length < MAX_PLAYERS; i++) {
        const p = list[i];
        if (!p || typeof p.id !== 'string' || p.id.length > 40) continue;
        out.push({
          id: p.id,
          name: cleanText(p.name, 16) || '玩家',
          isHost: !!p.isHost,
          score: Math.max(0, Math.floor(num(p.score, 0, 99999999, 0))),
          destroyed: Math.max(0, Math.floor(num(p.destroyed, 0, 999999, 0))),
          level: Math.round(num(p.level, 1, 9, 1)),
        });
      }
      out.sort((a, b) => (b.score - a.score) || (b.destroyed - a.destroyed) || a.name.localeCompare(b.name));
      return out;
    }

    handleLeave(msg) {
      if (typeof msg.from !== 'string') return;
      if (msg.from === this.hostId && !this.isHost) {
        this.clearAllTimers();
        this.connected = false;
        this.emit('onHostLost');
        return;
      }
      if (this.isHost && this.players.has(msg.from)) {
        this.players.delete(msg.from);
        this.entered.delete(msg.from);
        if (this.status === 'lobby') {
          this.publishLobby();
          this.emitRoom();
        } else if (this.status === 'gate') {
          const entered = Array.from(this.entered);
          this.publishLobby();
          this.emit('onGateUpdate', { entered: entered, total: this.players.size });
          if (this.players.size > 0 && this.entered.size >= this.players.size) this.beginMatch();
        }
      }
    }

    startWatchdog() {
      if (this.isHost || !this.joined) return;
      this.clearTimer('watch');
      this.timers.watch = setInterval(() => {
        if (!this.joined || this.isHost) return;
        if (Date.now() - this.lastHostAt > 10000) {
          this.clearAllTimers();
          this.connected = false;
          this.emit('onHostLost');
        }
      }, 2000);
    }

    startHeartbeat() {
      if (this.isHost || !this.joined) return;
      if (this.timers.heart) return;
      this.timers.heart = setInterval(() => {
        if (!this.connected || !this.joined) return;
        if (this.status === 'lobby' || this.status === 'gate') {
          this.publish({ type: 'hello', name: this.name });
        }
      }, 2000);
    }
  }

  CB.MultiplayerClient = MultiplayerClient;
  CB.MP_CONST = { MAX_PLAYERS: MAX_PLAYERS, BROKERS: BROKERS, TOPIC_PREFIX: TOPIC_PREFIX };
})();
