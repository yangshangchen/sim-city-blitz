/* 多人大厅 / 就位 / 房间界面的 DOM 控制器 */
(function () {
  'use strict';
  const CB = (window.CB = window.CB || {});
  const $ = (id) => document.getElementById(id);

  class LobbyUI {
    constructor(game, mp, hooks) {
      this.game = game;
      this.mp = mp;
      this.hooks = hooks || {};
      this.modalOpen = false;
      this.gateOpen = false;
      this.gateEntered = false;
      this.gateInfo = { entered: [], total: 0 };
      this.el = {};
      [
        'start-overlay', 'multiplayer-overlay', 'mp-home', 'mp-room', 'mp-bottom-actions',
        'mp-name', 'mp-room-code', 'btn-mp-create', 'btn-mp-join', 'mp-home-status',
        'mp-room-code-show', 'btn-mp-copy', 'mp-role-tag', 'mp-player-count', 'mp-player-list',
        'mp-duration', 'mp-room-status', 'btn-mp-start', 'btn-mp-leave',
        'btn-mp-close', 'mp-gate-overlay', 'btn-mp-enter', 'mp-gate-status', 'mp-gate-desc',
      ].forEach((id) => { this.el[id] = $(id); });
      this.homeStatus('未连接 · 需要网络访问', '');
      this.bind();
      this.prefillName();
    }

    prefillName() {
      if (!this.el['mp-name']) return;
      let saved = '';
      try { saved = localStorage.getItem('scb_mp_name') || ''; } catch (e) { /* ignore */ }
      this.el['mp-name'].value = saved || ('爆破手' + Math.floor(100 + Math.random() * 900));
    }

    readName() {
      const raw = this.el['mp-name'] ? this.el['mp-name'].value : '';
      const name = String(raw || '').replace(/[\u0000-\u001f<>`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 16) || ('爆破手' + Math.floor(100 + Math.random() * 900));
      try { localStorage.setItem('scb_mp_name', name); } catch (e) { /* ignore */ }
      if (this.el['mp-name'] && !this.el['mp-name'].value.trim()) this.el['mp-name'].value = name;
      return name;
    }

    homeStatus(text, cls) {
      const el = this.el['mp-home-status'];
      if (!el) return;
      el.textContent = text;
      el.className = 'mp-status ' + (cls || '');
    }

    roomStatus(text, cls) {
      const el = this.el['mp-room-status'];
      if (!el) return;
      el.textContent = text;
      el.className = 'mp-status ' + (cls || '');
    }

    setBusy(busy) {
      ['btn-mp-create', 'btn-mp-join'].forEach((id) => {
        if (this.el[id]) this.el[id].disabled = !!busy;
      });
    }

    bind() {
      const el = this.el;
      if (el['btn-mp-create']) {
        el['btn-mp-create'].addEventListener('click', async () => {
          if (!this.mp) return;
          const name = this.readName();
          this.setBusy(true);
          this.homeStatus('正在连接联机节点并创建房间…', '');
          try {
            await this.mp.createRoom(name);
            this.homeStatus('房间已创建，等待好友加入。', 'good');
            this.showRoom(this.mp.getRoom());
          } catch (err) {
            this.homeStatus((err && err.message) ? err.message : '创建房间失败', 'error');
            this.setBusy(false);
          }
        });
      }
      if (el['btn-mp-join']) {
        el['btn-mp-join'].addEventListener('click', async () => {
          if (!this.mp) return;
          const code = String(el['mp-room-code'].value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
          if (code.length !== 5) {
            this.homeStatus('请输入 5 位房间码（字母 / 数字）。', 'error');
            el['mp-room-code'].focus();
            return;
          }
          const name = this.readName();
          this.setBusy(true);
          this.homeStatus('正在连接联机节点并加入房间 ' + code + ' …', '');
          try {
            await this.mp.joinRoom(code, name);
          } catch (err) {
            this.homeStatus((err && err.message) ? err.message : '加入房间失败', 'error');
            this.setBusy(false);
          }
        });
      }
      if (el['mp-room-code']) {
        el['mp-room-code'].addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); if (el['btn-mp-join']) el['btn-mp-join'].click(); }
        });
        el['mp-room-code'].addEventListener('input', () => {
          const v = String(el['mp-room-code'].value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
          if (el['mp-room-code'].value !== v) el['mp-room-code'].value = v;
        });
      }
      if (el['btn-mp-copy']) {
        el['btn-mp-copy'].addEventListener('click', async () => {
          const code = this.mp ? this.mp.roomCode : '';
          if (!code) return;
          let ok = false;
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(code);
              ok = true;
            }
          } catch (e) { /* fall through */ }
          if (!ok) {
            try {
              const ta = document.createElement('textarea');
              ta.value = code;
              ta.style.position = 'fixed';
              ta.style.opacity = '0';
              document.body.appendChild(ta);
              ta.select();
              ok = document.execCommand('copy');
              document.body.removeChild(ta);
            } catch (e2) { ok = false; }
          }
          this.roomStatus(ok ? ('房间码 ' + code + ' 已复制，发给好友即可加入！') : ('请手动复制房间码：' + code), ok ? 'good' : '');
        });
      }
      if (el['btn-mp-start']) {
        el['btn-mp-start'].addEventListener('click', () => {
          if (!this.mp || !this.mp.isHost) return;
          const duration = parseInt(el['mp-duration'] ? el['mp-duration'].value : '120', 10) || 120;
          const ok = this.mp.startGate(duration);
          if (!ok) this.roomStatus('至少需要 2 名玩家才能开始比赛。', 'error');
        });
      }
      if (el['btn-mp-leave']) {
        el['btn-mp-leave'].addEventListener('click', () => {
          if (this.mp) this.mp.leave(false, false);
          this.showHome();
          this.homeStatus('已离开房间。', '');
          this.setBusy(false);
          if (this.hooks.onLeaveRoom) this.hooks.onLeaveRoom();
        });
      }
      if (el['btn-mp-close']) {
        el['btn-mp-close'].addEventListener('click', () => this.close());
      }
      if (el['btn-mp-enter']) {
        el['btn-mp-enter'].addEventListener('click', () => {
          if (this.gateEntered || !this.mp) return;
          this.gateEntered = true;
          if (this.hooks.onGateEnter) this.hooks.onGateEnter();
          this.mp.enterGate();
          // The client callbacks (onGateEntered / onGateUpdate) refresh the
          // count; adding ourselves here again would double-count.
          if (this.mp.entered && !this.mp.isHost) {
            const list = Array.from(this.mp.entered);
            if (list.indexOf(this.mp.id) < 0) list.push(this.mp.id);
            this.updateGate({ entered: list, total: this.mp.players.size });
          }
        });
      }
    }

    open() {
      if (!this.el['multiplayer-overlay']) return;
      this.modalOpen = true;
      if (this.el['start-overlay']) this.el['start-overlay'].classList.add('hidden');
      this.el['multiplayer-overlay'].classList.remove('hidden');
      if (this.mp && this.mp.joined && this.mp.roomCode) this.showRoom(this.mp.getRoom());
      else this.showHome();
    }

    close() {
      if (this.mp && (this.mp.joined || this.mp.joining)) this.mp.leave(false, false);
      this.modalOpen = false;
      if (this.el['multiplayer-overlay']) this.el['multiplayer-overlay'].classList.add('hidden');
      if (this.el['mp-gate-overlay']) this.el['mp-gate-overlay'].classList.add('hidden');
      this.gateOpen = false;
      if (this.el['start-overlay']) {
        this.el['start-overlay'].classList.remove('hidden');
        this.el['start-overlay'].classList.add('ready');
      }
    }

    showHome() {
      if (!this.el['mp-home']) return;
      this.el['mp-home'].classList.remove('hidden');
      this.el['mp-room'].classList.add('hidden');
      this.el['mp-bottom-actions'].classList.remove('hidden');
      this.setBusy(false);
    }

    showRoom(room) {
      if (!room || !this.el['mp-room']) return;
      this.el['mp-home'].classList.add('hidden');
      this.el['mp-room'].classList.remove('hidden');
      this.el['mp-bottom-actions'].classList.add('hidden');
      this.setBusy(false);
      this.renderRoom(room);
    }

    renderRoom(room) {
      const el = this.el;
      el['mp-room-code-show'].textContent = room.roomCode || '-----';
      el['mp-role-tag'].textContent = room.isHost ? '房主' : '玩家';
      el['mp-role-tag'].className = 'mp-role-tag' + (room.isHost ? '' : ' guest');
      const total = room.players ? room.players.length : 0;
      el['mp-player-count'].textContent = total + '/8';
      const list = el['mp-player-list'];
      list.innerHTML = '';
      (room.players || []).forEach((p) => {
        const row = document.createElement('div');
        row.className = 'mp-player-row';
        const name = document.createElement('span');
        name.className = 'mp-player-name';
        name.textContent = p.name || '玩家';
        row.appendChild(name);
        if (p.isHost) {
          const tag = document.createElement('span');
          tag.className = 'mp-tag';
          tag.textContent = '房主';
          row.appendChild(tag);
        }
        if (p.id === room.id) {
          const tag = document.createElement('span');
          tag.className = 'mp-tag you';
          tag.textContent = '你';
          row.appendChild(tag);
        }
        const state = document.createElement('span');
        state.className = 'mp-player-state';
        state.textContent = (room.entered || []).indexOf(p.id) >= 0 ? '已就位' : '在线';
        row.appendChild(state);
        list.appendChild(row);
      });

      if (room.isHost) {
        el['btn-mp-start'].classList.remove('hidden');
        el['btn-mp-start'].disabled = total < 2;
        el['btn-mp-start'].textContent = total < 2 ? '等待玩家加入（至少 2 人）' : '开始比赛（' + total + ' 人）';
        el['mp-duration'].disabled = false;
        if (room.status === 'lobby') this.roomStatus(total < 2 ? '把房间码发给好友，至少 2 人即可开始。' : '所有玩家已就绪？点击“开始比赛”进入就位阶段。', 'good');
      } else {
        el['btn-mp-start'].classList.add('hidden');
        el['mp-duration'].disabled = true;
        el['mp-duration'].value = String(room.duration || 120);
        if (room.status === 'lobby') this.roomStatus('已加入房间 • 等待房主开始比赛', '');
      }

      if (this.gateOpen) {
        this.updateGate({ entered: room.entered || [], total: total });
      }
    }

    showGate(data) {
      this.modalOpen = true;
      this.gateOpen = true;
      this.gateEntered = false;
      this.gateInfo = { entered: [], total: 0 };
      if (this.el['multiplayer-overlay']) this.el['multiplayer-overlay'].classList.add('hidden');
      if (this.el['mp-gate-overlay']) this.el['mp-gate-overlay'].classList.remove('hidden');
      if (this.el['btn-mp-enter']) {
        this.el['btn-mp-enter'].disabled = false;
        this.el['btn-mp-enter'].textContent = '进入战场';
      }
      if (this.el['mp-gate-desc']) {
        this.el['mp-gate-desc'].textContent = data && data.isHost
          ? '点击下方按钮锁定鼠标并进入战场。所有玩家就位后自动开始；若等待超过 9 秒，房主就位后将直接开赛。'
          : '点击下方按钮锁定鼠标并进入战场。所有玩家就位后将同时开始比赛。';
      }
      this.updateGate({ entered: [], total: (this.mp && this.mp.players.size) || 0 });
    }

    updateGate(data) {
      if (!this.el['mp-gate-status']) return;
      const entered = Array.isArray(data.entered) ? data.entered : this.gateInfo.entered;
      const total = Math.max(0, data.total || this.gateInfo.total || (this.mp ? this.mp.players.size : 0));
      this.gateInfo = { entered: entered.slice(), total: total };
      const mine = this.mp && entered.indexOf(this.mp.id) >= 0;
      if (mine) this.gateEntered = true;
      let text = '已就位 ' + entered.length + ' / ' + total;
      if (total > 0 && entered.length >= total) text += ' · 全部就位，比赛即将开始！';
      else if (this.gateEntered) text += ' · 你已就位，等待其他玩家…';
      this.el['mp-gate-status'].textContent = text;
      this.el['mp-gate-status'].className = 'mp-status' + (this.gateEntered ? ' good' : '');
      if (this.el['btn-mp-enter']) {
        if (this.gateEntered) {
          this.el['btn-mp-enter'].disabled = true;
          this.el['btn-mp-enter'].textContent = '已就位 · 等待开赛';
        } else {
          this.el['btn-mp-enter'].disabled = false;
          this.el['btn-mp-enter'].textContent = '进入战场';
        }
      }
    }

    hideAllForMatch() {
      this.modalOpen = false;
      this.gateOpen = false;
      if (this.el['multiplayer-overlay']) this.el['multiplayer-overlay'].classList.add('hidden');
      if (this.el['mp-gate-overlay']) this.el['mp-gate-overlay'].classList.add('hidden');
      if (this.el['start-overlay']) this.el['start-overlay'].classList.add('hidden');
      if (this.el['mp-gate-overlay']) this.el['mp-gate-overlay'].classList.add('hidden');
    }

    handleReject(reason) {
      this.setBusy(false);
      this.gateOpen = false;
      if (this.el['mp-gate-overlay']) this.el['mp-gate-overlay'].classList.add('hidden');
      if (this.modalOpen || !this.game.started) {
        this.showHome();
        this.homeStatus(reason || '无法加入房间', 'error');
      }
    }

    handleHostLost(text) {
      this.setBusy(false);
      if (this.el['mp-gate-overlay']) this.el['mp-gate-overlay'].classList.add('hidden');
      this.gateOpen = false;
      if (this.modalOpen) {
        this.showHome();
        this.homeStatus(text || '房主已离线，房间已关闭。', 'error');
      }
    }

    onRoom(room) {
      if (!room || !room.roomCode) return;
      if (this.modalOpen && !this.gateOpen && this.mp && this.mp.joined) {
        const roomVisible = this.el['mp-room'] && !this.el['mp-room'].classList.contains('hidden');
        if (!roomVisible && this.mp.status === 'lobby') {
          this.showRoom(room);
        } else if (roomVisible) {
          this.renderRoom(room);
        }
      }
      if (this.gateOpen) {
        this.updateGate({ entered: room.entered || [], total: (room.players || []).length });
      }
      if (room.status === 'playing') {
        // Match start is handled by onMatchGo; keep the modal out of the way.
        if (this.el['multiplayer-overlay']) this.el['multiplayer-overlay'].classList.add('hidden');
      }
    }
  }

  CB.LobbyUI = LobbyUI;
})();
