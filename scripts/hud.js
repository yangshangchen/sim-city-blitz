/* HUD：罗盘、准星、弹药、目标读数、地标状态、小地图、提示与结算界面 */
(function () {
  'use strict';
  const CB = (window.CB = window.CB || {});
  const U = CB.U;

  const $ = (id) => document.getElementById(id);

  class HUD {
    constructor(game) {
      this.game = game;
      this.el = {};
      this.targetTimer = 0;
      this.damageFlashValue = 0;
      this.fpsTimer = 0;
      this.minimapTimer = 0;
      this.lastAmmoKey = '';
      this.lastModeKey = '';
      this.lastScore = -1;
      this.lastProgress = -1;
      this.lastDestroyed = -1;
      this.lastTimeText = '';
      this.lastObjectiveStatus = '';
      this.lastHealth = -1;
      this.comboVisible = false;
      this.pipsCount = 0;
      this.lastUpgradeKey = '';
      this.lastMpRankKey = '';
      this.multiplayerVisible = false;

      [
        'hud', 'stat-score', 'combo-chip', 'stat-progress', 'stat-destroyed',
        'progress-fill', 'landmark-list', 'minimap', 'compass', 'compass-strip',
        'compass-heading', 'objective-time', 'objective-status', 'objective-fill', 'objective-goal',
        'target-info', 'target-name', 'target-state', 'target-dist', 'target-fill',
        'crosshair', 'hitmarker', 'reload-hint', 'reload-hint-pct',
        'health-text', 'health-fill', 'mode-tag', 'mode-desc',
        'ammo-pips', 'reload-text', 'reload-fill', 'fps',
        'toasts', 'damage-vignette',
        'start-overlay', 'loading-overlay', 'loading-fill', 'loading-text',
        'pause-overlay', 'result-overlay', 'error-overlay', 'error-text',
        'result-kicker', 'result-title', 'result-sub', 'result-score', 'result-progress',
        'result-destroyed', 'result-chain',
        'weapon-name', 'weapon-tag', 'upgrade-level', 'upgrade-name', 'upgrade-next', 'upgrade-fill',
        'mp-leaderboard', 'mp-rank-list', 'mp-self-rank', 'mp-result-ranking',
        'result-label-1', 'result-label-2', 'result-label-3', 'result-label-4',
        'btn-continue', 'btn-again',
      ].forEach((id) => { this.el[id] = $(id); });

      this.mmCtx = this.el.minimap ? this.el.minimap.getContext('2d') : null;
      this.stateNames = ['完好', '轻微受损', '局部破损', '完全摧毁'];

      this.buildAmmoPips(6);
      this.buildCompass();
      this.buildLandmarks();
    }

    buildAmmoPips(count) {
      const wrap = this.el['ammo-pips'];
      if (!wrap) return;
      wrap.innerHTML = '';
      for (let i = 0; i < count; i++) {
        const span = document.createElement('span');
        span.className = 'ammo-pip';
        wrap.appendChild(span);
      }
      this.ammoPips = Array.prototype.slice.call(wrap.children);
      this.pipsCount = count;
    }

    buildCompass() {
      const strip = this.el['compass-strip'];
      if (!strip) return;
      this.compassPxPerDeg = 2.25;
      this.compassOrigin = 720;
      const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
      strip.innerHTML = '';
      for (let deg = -360; deg <= 1080; deg += 15) {
        const norm = ((deg % 360) + 360) % 360;
        const major = norm % 45 === 0;
        const m = document.createElement('div');
        m.className = 'compass-mark ' + (major ? 'major' : 'tick');
        m.style.left = (this.compassOrigin + deg * this.compassPxPerDeg) + 'px';
        if (major) m.textContent = dirs[(norm / 45) % 8];
        strip.appendChild(m);
      }
    }

    buildLandmarks() {
      const list = this.el['landmark-list'];
      if (!list) return;
      list.innerHTML = '';
      this.landmarkRows = [];
      const landmarks = this.game.world.landmarks;
      if (!landmarks || !landmarks.size) return;
      landmarks.forEach((d) => {
        const row = document.createElement('div');
        row.className = 'landmark-row';
        row.dataset.state = '0';
        const dot = document.createElement('span');
        dot.className = 'lm-dot';
        const name = document.createElement('span');
        name.className = 'lm-name';
        name.textContent = d.name;
        const state = document.createElement('span');
        state.className = 'lm-state';
        state.textContent = '完好';
        row.appendChild(dot);
        row.appendChild(name);
        row.appendChild(state);
        list.appendChild(row);
        this.landmarkRows.push({ d, row, stateEl: state, last: -1 });
      });
    }

    // ---------------------------------------------------------------------
    // Overlay helpers
    // ---------------------------------------------------------------------
    setLoading(pct, text) {
      if (this.el['loading-fill']) this.el['loading-fill'].style.width = Math.round(pct * 100) + '%';
      if (text && this.el['loading-text']) this.el['loading-text'].textContent = text;
    }

    hideLoading() {
      if (this.el['loading-overlay']) this.el['loading-overlay'].classList.add('hidden');
    }

    showStart() {
      if (this.el['start-overlay']) this.el['start-overlay'].classList.add('ready');
      this.el['start-overlay'].classList.remove('hidden');
    }

    enterGameUI() {
      if (this.el['start-overlay']) this.el['start-overlay'].classList.add('hidden');
      if (this.el['pause-overlay']) this.el['pause-overlay'].classList.add('hidden');
      if (this.el['result-overlay']) this.el['result-overlay'].classList.add('hidden');
      if (this.el['hud']) this.el['hud'].classList.remove('hidden');
    }

    setPaused(paused) {
      if (!this.el['pause-overlay']) return;
      if (paused) this.el['pause-overlay'].classList.remove('hidden');
      else this.el['pause-overlay'].classList.add('hidden');
    }

    showError(message) {
      if (this.el['loading-overlay']) this.el['loading-overlay'].classList.add('hidden');
      if (this.el['error-overlay']) this.el['error-overlay'].classList.remove('hidden');
      if (this.el['error-text']) this.el['error-text'].textContent = message;
    }

    showResult(victory, summary) {
      const el = this.el;
      el['result-label-1'].textContent = '最终积分';
      el['result-label-2'].textContent = '城市破坏度';
      el['result-label-3'].textContent = '已摧毁对象';
      el['result-label-4'].textContent = '连锁引爆次数';
      if (el['mp-result-ranking']) el['mp-result-ranking'].classList.add('hidden');
      if (el['btn-continue']) el['btn-continue'].classList.remove('hidden');
      if (el['btn-again']) el['btn-again'].textContent = '再来一局';
      el['result-overlay'].classList.remove('hidden');
      el['result-kicker'].innerHTML = '<span class="kicker-line"></span> ' + (victory ? 'CHALLENGE COMPLETE' : 'TIME UP');
      el['result-title'].textContent = victory ? '拆迁挑战完成' : '时间到';
      el['result-sub'].textContent = victory
        ? '你在时限内让晴翠市天翻地覆。城市不会忘记这次爆破。'
        : '180 秒结束，城市仍在冒烟。再来一局，把积分推得更高。';
      el['result-score'].textContent = U.formatNumber(summary.score);
      el['result-progress'].textContent = (summary.progress * 100).toFixed(1) + '%';
      el['result-destroyed'].textContent = String(summary.destroyed);
      el['result-chain'].textContent = String(summary.chain);
    }

    /** Multiplayer result: ranking table + per-player rank/stats. */
    showMultiplayerResult(ranking, selfId, summary, aborted) {
      const el = this.el;
      const rows = Array.isArray(ranking) ? ranking.slice() : [];
      let myRank = rows.findIndex((p) => p.id === selfId) + 1;
      if (myRank <= 0) myRank = rows.length + 1;
      const winner = rows[0] || { name: '—', score: 0 };
      el['result-overlay'].classList.remove('hidden');
      el['result-kicker'].innerHTML = '<span class="kicker-line"></span> ' + (aborted ? 'MATCH ABORTED' : 'MULTIPLAYER RESULT');
      el['result-title'].textContent = aborted ? '联机中断' : (rows.length > 1 && myRank === 1 ? '多人竞技获胜' : '第 ' + myRank + ' 名');
      el['result-sub'].textContent = aborted
        ? '房主已断开连接，本局提前结束。当前排名如下。'
        : '冠军：' + winner.name + ' · ' + U.formatNumber(winner.score) + ' 分。破坏积分越高，武器升级越快！';
      el['result-label-1'].textContent = '最终积分';
      el['result-label-2'].textContent = '城市破坏度';
      el['result-label-3'].textContent = '武器等级';
      el['result-label-4'].textContent = '你的排名';
      el['result-score'].textContent = U.formatNumber(summary.score);
      el['result-progress'].textContent = (summary.progress * 100).toFixed(1) + '%';
      el['result-destroyed'].textContent = 'Lv.' + summary.level;
      el['result-chain'].textContent = myRank + '/' + Math.max(1, rows.length);
      if (el['btn-continue']) el['btn-continue'].classList.add('hidden');
      if (el['btn-again']) el['btn-again'].textContent = '重新匹配';

      const wrap = el['mp-result-ranking'];
      if (wrap) {
        wrap.innerHTML = '';
        wrap.classList.remove('hidden');
        const head = document.createElement('div');
        head.className = 'mp-result-row head';
        ['排名', '玩家', '破坏积分', '已摧毁', '等级'].forEach((t) => {
          const s = document.createElement('span');
          s.textContent = t;
          head.appendChild(s);
        });
        wrap.appendChild(head);
        rows.forEach((p, idx) => {
          const row = document.createElement('div');
          row.className = 'mp-result-row' + (p.id === selfId ? ' self' : '') + (idx === 0 ? ' winner' : '');
          const rank = document.createElement('span');
          rank.className = 'mp-result-rank';
          rank.textContent = '#' + (idx + 1);
          const name = document.createElement('span');
          name.className = 'mp-result-name';
          name.textContent = p.name + (p.isHost ? '（房主）' : '');
          const score = document.createElement('span');
          score.className = 'mp-result-score';
          score.textContent = U.formatNumber(p.score || 0);
          const dest = document.createElement('span');
          dest.className = 'mp-result-sub';
          dest.textContent = String(p.destroyed || 0);
          const lvl = document.createElement('span');
          lvl.className = 'mp-result-sub';
          lvl.textContent = 'Lv.' + (p.level || 1);
          row.appendChild(rank); row.appendChild(name); row.appendChild(score); row.appendChild(dest); row.appendChild(lvl);
          wrap.appendChild(row);
        });
      }
    }

    hideResult() {
      if (this.el['result-overlay']) this.el['result-overlay'].classList.add('hidden');
    }

    // ---------------------------------------------------------------------
    // Feedback
    // ---------------------------------------------------------------------
    toast(text, cls, durationMs) {
      const wrap = this.el.toasts;
      if (!wrap) return;
      while (wrap.children.length >= 5) wrap.removeChild(wrap.firstChild);
      const div = document.createElement('div');
      div.className = 'toast ' + (cls || '');
      div.innerHTML = text;
      wrap.appendChild(div);
      const life = durationMs || 2600;
      setTimeout(() => { if (div.parentNode) div.parentNode.removeChild(div); }, life);
    }

    hitmarker() {
      const hm = this.el.hitmarker;
      if (!hm) return;
      hm.classList.add('show');
      clearTimeout(this._hitTimer);
      this._hitTimer = setTimeout(() => hm.classList.remove('show'), 110);
    }

    damageFlash(amount) {
      this.damageFlashValue = Math.min(1, this.damageFlashValue + amount / 55);
    }

    pulseUpgrade() {
      const panel = document.querySelector('.weapon-panel');
      if (!panel) return;
      panel.classList.remove('upgrade-pulse');
      void panel.offsetWidth;
      panel.classList.add('upgrade-pulse');
      clearTimeout(this._upgradePulseTimer);
      this._upgradePulseTimer = setTimeout(() => panel.classList.remove('upgrade-pulse'), 820);
    }

    setTarget(d, dist) {
      this.targetTimer = 0.32;
      const el = this.el;
      el['target-info'].classList.remove('hidden');
      el['target-name'].textContent = d.name;
      el['target-state'].textContent = this.stateNames[d.state] || '完好';
      el['target-dist'].textContent = Math.round(dist) + ' m';
      const ratio = d.maxHp > 0 ? Math.max(0, d.hp / d.maxHp) : 0;
      el['target-fill'].style.width = Math.round(ratio * 100) + '%';
    }

    // ---------------------------------------------------------------------
    // Per-frame HUD update
    // ---------------------------------------------------------------------
    update(dt) {
      const game = this.game;
      if (!game || !game.started) return;
      const el = this.el;
      const p = game.player;
      const ws = game.weapon.getState();

      // --- FPS ------------------------------------------------------------
      this.fpsTimer -= dt;
      if (this.fpsTimer <= 0) {
        this.fpsTimer = 0.5;
        el.fps.textContent = (game.fps || 0).toFixed(0) + ' FPS';
      }

      // --- score / objective ---------------------------------------------
      if (game.score !== this.lastScore) {
        this.lastScore = game.score;
        el['stat-score'].textContent = U.formatNumber(game.score);
      }
      const mpActive = !!(game.multiplayer && game.multiplayer.active);
      const mpRows = mpActive && game.getMpRanking ? game.getMpRanking() : [];
      const myId = (game.mpClient && game.mpClient.id) || '';
      const topScore = mpRows.length ? Math.max(0, mpRows[0].score || 0) : 0;
      const myRank = mpRows.findIndex((r) => r.id === myId) + 1;
      const goalLabel = mpActive ? '最高分' : U.formatNumber(game.goalScore);
      if (el['objective-goal'].textContent !== goalLabel) el['objective-goal'].textContent = goalLabel;
      const timeText = mpActive ? U.formatTime(game.timeLeft) : (game.freeRoam ? '∞' : U.formatTime(game.timeLeft));
      if (timeText !== this.lastTimeText) {
        this.lastTimeText = timeText;
        el['objective-time'].textContent = timeText;
      }
      let fill;
      if (mpActive) fill = topScore > 0 ? U.clamp(game.score / topScore, 0, 1) : 0;
      else fill = game.freeRoam ? 1 : U.clamp(game.score / game.goalScore, 0, 1);
      el['objective-fill'].style.width = (fill * 100).toFixed(1) + '%';

      let status, statusCls = '';
      if (mpActive) {
        status = '多人竞技 · 破坏积分最高者获胜';
        if (game.timeLeft <= 15) { status = '多人竞技 · 最后 15 秒冲刺！'; statusCls = 'warn'; }
      } else if (game.freeRoam) { status = '自由破坏模式 · 挑战已结束'; statusCls = 'done'; }
      else if (!game.timerRunning) { status = '等待第一发榴弹'; }
      else if (game.timeLeft <= 30) { status = '倒计时警报 · 抓紧爆破！'; statusCls = 'warn'; }
      else { status = '挑战进行中 · 连续破坏可累积连击'; }
      if (status !== this.lastObjectiveStatus) {
        this.lastObjectiveStatus = status;
        el['objective-status'].textContent = status;
        el['objective-status'].className = 'objective-status ' + statusCls;
      }
      const timeWarn = mpActive ? game.timeLeft <= 15 : (!game.freeRoam && game.timerRunning && game.timeLeft <= 30);
      el['objective-time'].style.color = timeWarn ? '#ff8f5e' : '';

      // --- multiplayer live leaderboard -----------------------------------
      if (el['mp-leaderboard']) {
        if (mpActive !== this.multiplayerVisible) {
          this.multiplayerVisible = mpActive;
          el['mp-leaderboard'].classList.toggle('hidden', !mpActive);
        }
        if (mpActive) {
          const rankKey = mpRows.map((r) => r.id + ':' + Math.round(r.score || 0) + ':' + (r.level || 1)).join('|');
          if (rankKey !== this.lastMpRankKey) {
            this.lastMpRankKey = rankKey;
            this.renderMpRanks(mpRows, myId);
          }
          el['mp-self-rank'].textContent = '你的排名：' + (myRank > 0 ? '第 ' + myRank + ' 名' : '--') +
            ' / 共 ' + mpRows.length + ' 人 · 武器 Lv.' + ws.level;
        }
      }

      // combo chip
      const combo = game.combo;
      const showCombo = combo && combo.remaining > 0 && combo.mult > 1.01;
      if (showCombo !== this.comboVisible) {
        this.comboVisible = showCombo;
        el['combo-chip'].classList.toggle('hidden', !showCombo);
      }
      if (showCombo) {
        el['combo-chip'].textContent = '连击 ×' + combo.mult.toFixed(1) + ' · ' + combo.streak;
      }

      // --- destruction progress ------------------------------------------
      const prog = game.getProgress();
      if (Math.abs(prog - this.lastProgress) > 0.0004) {
        this.lastProgress = prog;
        el['stat-progress'].textContent = (prog * 100).toFixed(1) + '%';
        el['progress-fill'].style.width = (prog * 100).toFixed(1) + '%';
      }
      const destroyedCount = game.stats.destroyedObjects;
      if (destroyedCount !== this.lastDestroyed) {
        this.lastDestroyed = destroyedCount;
        el['stat-destroyed'].textContent = String(destroyedCount);
      }

      // landmarks
      if (this.landmarkRows) {
        for (let i = 0; i < this.landmarkRows.length; i++) {
          const r = this.landmarkRows[i];
          if (r.last !== r.d.state) {
            r.last = r.d.state;
            r.row.dataset.state = String(r.d.state);
            r.stateEl.textContent = (r.d.state >= 3 ? '已摧毁' : this.stateNames[r.d.state]);
            r.stateEl.style.color = r.d.state >= 3 ? '#ff8d7f' : (r.d.state === 2 ? '#ffb46c' : (r.d.state === 1 ? '#ffd37e' : ''));
          }
        }
      }

      // --- health ---------------------------------------------------------
      const hp = Math.round(game.health);
      if (hp !== this.lastHealth) {
        this.lastHealth = hp;
        el['health-text'].textContent = String(hp);
        el['health-fill'].style.width = U.clamp(hp, 0, 100) + '%';
        el['health-fill'].parentElement.classList.toggle('low', hp <= 35);
      }
      this.damageFlashValue = Math.max(0, this.damageFlashValue - dt * 2.2);
      el['damage-vignette'].style.opacity = this.damageFlashValue.toFixed(3);

      // --- weapon ---------------------------------------------------------
      const modeKey = ws.mode.id;
      if (modeKey !== this.lastModeKey) {
        this.lastModeKey = modeKey;
        el['mode-tag'].textContent = ws.mode.name;
        el['mode-desc'].textContent = ws.mode.desc;
        el['reload-text'].textContent = '就绪';
      }
      if (ws.maxAmmo !== this.pipsCount) {
        this.buildAmmoPips(ws.maxAmmo);
        this.lastAmmoKey = '';
      }
      const tagText = 'HE · ' + ws.maxAmmo;
      if (el['weapon-tag'] && el['weapon-tag'].textContent !== tagText) el['weapon-tag'].textContent = tagText;
      const ammoKey = ws.ammo + '|' + ws.maxAmmo + '|' + (ws.reloading ? 'r' : 'n');
      if (ammoKey !== this.lastAmmoKey) {
        this.lastAmmoKey = ammoKey;
        this.ammoPips.forEach((pip, i) => {
          pip.classList.toggle('spent', i >= ws.ammo);
          pip.classList.toggle('loading', ws.reloading && i < ws.maxAmmo);
        });
      }
      if (ws.reloading) {
        el['reload-fill'].style.width = (ws.reloadProgress * 100).toFixed(0) + '%';
        el['reload-text'].textContent = '装填中';
        el['reload-hint'].classList.remove('hidden');
        el['reload-hint-pct'].textContent = Math.round(ws.reloadProgress * 100) + '%';
      } else {
        el['reload-fill'].style.width = (ws.ammo / ws.maxAmmo * 100).toFixed(0) + '%';
        el['reload-text'].textContent = ws.ammo <= 0 ? '空仓' : '就绪';
        el['reload-hint'].classList.add('hidden');
      }

      // weapon upgrade level + progress
      const up = game.getUpgradeState ? game.getUpgradeState() : null;
      if (up) {
        const upKey = up.level + '|' + Math.round(up.progress * 100) + '|' + (up.maxed ? 'm' : 'n');
        if (upKey !== this.lastUpgradeKey) {
          this.lastUpgradeKey = upKey;
          if (el['upgrade-level']) el['upgrade-level'].textContent = 'Lv.' + up.level;
          if (el['upgrade-name']) el['upgrade-name'].textContent = up.levelName;
          if (el['upgrade-next']) {
            el['upgrade-next'].textContent = up.maxed
              ? '已满级'
              : '下一级 ' + up.next.name + ' · ' + U.formatNumber(up.next.threshold);
          }
          if (el['upgrade-fill']) el['upgrade-fill'].style.width = (up.progress * 100).toFixed(1) + '%';
        }
      }

      // crosshair
      const chase = U.clamp(p.aimBlend, 0, 1);
      el.crosshair.classList.toggle('aiming', chase > 0.55);
      const recoilBase = Math.max(0.01, ws.mode.cooldown * ws.cooldownMul);
      const recoil = ws.cooldown > 0 ? U.clamp(ws.cooldown / recoilBase, 0, 1) : 0;
      const gap = 5 + (1 - chase) * 7 + recoil * 6;
      el.crosshair.style.setProperty('--gap', gap.toFixed(1) + 'px');
      el.crosshair.style.opacity = ws.reloading ? '0.45' : '1';

      // target info timeout
      if (this.targetTimer > 0) {
        this.targetTimer -= dt;
        if (this.targetTimer <= 0) el['target-info'].classList.add('hidden');
      }

      // --- compass --------------------------------------------------------
      const bearing = ((-p.yaw * 180 / Math.PI) % 360 + 360) % 360;
      const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
      const dir = dirs[Math.round(bearing / 45) % 8];
      el['compass-heading'].textContent = dir + ' · ' + String(Math.round(bearing)).padStart(3, '0') + '°';
      const cw = el.compass.clientWidth || 330;
      const tx = cw / 2 - (this.compassOrigin + bearing * this.compassPxPerDeg);
      el['compass-strip'].style.transform = 'translateX(' + tx.toFixed(1) + 'px)';

      // --- minimap --------------------------------------------------------
      this.minimapTimer -= dt;
      if (this.minimapTimer <= 0) {
        this.minimapTimer = 0.12;
        this.drawMinimap();
      }
    }

    renderMpRanks(rows, myId) {
      const wrap = this.el['mp-rank-list'];
      if (!wrap) return;
      wrap.innerHTML = '';
      rows.slice(0, 8).forEach((r, idx) => {
        const row = document.createElement('div');
        row.className = 'rank-row' + (r.id === myId ? ' self' : '');
        const no = document.createElement('span');
        no.className = 'rank-no';
        no.textContent = String(idx + 1);
        const name = document.createElement('span');
        name.className = 'rank-name';
        name.textContent = r.name || '玩家';
        if (r.isHost) {
          const host = document.createElement('span');
          host.className = 'rank-host';
          host.textContent = '房主';
          name.appendChild(host);
        }
        const score = document.createElement('span');
        score.className = 'rank-score';
        score.textContent = U.formatNumber(r.score || 0) + ' · Lv.' + (r.level || 1);
        row.appendChild(no);
        row.appendChild(name);
        row.appendChild(score);
        wrap.appendChild(row);
      });
    }

    drawMinimap() {
      const game = this.game;
      const ctx = this.mmCtx;
      if (!ctx) return;
      const S = 336;
      ctx.clearRect(0, 0, S, S);

      const bg = ctx.createLinearGradient(0, 0, 0, S);
      bg.addColorStop(0, 'rgba(7, 31, 41, 0.95)');
      bg.addColorStop(1, 'rgba(3, 18, 24, 0.96)');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, S, S);

      const minX = -100, maxX = 100, minZ = -98, maxZ = 76, pad = 8;
      const sc = Math.min((S - pad * 2) / (maxX - minX), (S - pad * 2) / (maxZ - minZ));
      const ox = (S - (maxX - minX) * sc) / 2;
      const oz = (S - (maxZ - minZ) * sc) / 2;
      const X = (x) => ox + (x - minX) * sc;
      const Z = (z) => oz + (z - minZ) * sc;
      this._mmX = X; this._mmZ = Z; this._mmScale = sc;

      // outer playable area
      ctx.fillStyle = 'rgba(66, 118, 72, 0.42)';
      ctx.fillRect(X(minX), Z(minZ), (maxX - minX) * sc, (maxZ - minZ) * sc);

      // blocks
      game.data.blocks.forEach((b) => {
        let col = 'rgba(64, 120, 74, 0.55)';
        if (b.surface === 'plaza') col = 'rgba(117, 133, 133, 0.48)';
        else if (b.surface === 'parking') col = 'rgba(88, 95, 99, 0.58)';
        else if (b.surface === 'park') col = 'rgba(74, 146, 78, 0.62)';
        ctx.fillStyle = col;
        ctx.fillRect(X(b.x0), Z(b.z0), (b.x1 - b.x0) * sc, (b.z1 - b.z0) * sc);
      });

      // roads
      ctx.fillStyle = 'rgba(122, 139, 148, 0.86)';
      game.data.roads.forEach((r) => {
        if (r.axis === 'x') {
          ctx.fillRect(X(r.from), Z(r.center - r.width / 2), (r.to - r.from) * sc, r.width * sc);
        } else {
          ctx.fillRect(X(r.center - r.width / 2), Z(r.from), r.width * sc, (r.to - r.from) * sc);
        }
      });
      // lane center hints
      ctx.strokeStyle = 'rgba(255, 213, 124, 0.34)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      game.data.roads.forEach((r) => {
        ctx.beginPath();
        if (r.axis === 'x') {
          ctx.moveTo(X(r.from), Z(r.center));
          ctx.lineTo(X(r.to), Z(r.center));
        } else {
          ctx.moveTo(X(r.center), Z(r.from));
          ctx.lineTo(X(r.center), Z(r.to));
        }
        ctx.stroke();
      });
      ctx.setLineDash([]);

      // destructibles: overpass, then buildings
      const stateCols = ['#d9ecf4', '#ffd379', '#ff9a4a', '#ff5c4d'];
      const ds = game.world.destructibles;
      for (let i = 0; i < ds.length; i++) {
        const d = ds[i];
        if (d.type !== 'overpass') continue;
        ctx.fillStyle = d.state >= 3 ? 'rgba(255, 92, 77, 0.55)' : 'rgba(243, 230, 200, 0.92)';
        ctx.fillRect(X(d.x - d.width / 2), Z(d.z - d.length / 2), d.width * sc, d.length * sc);
      }
      for (let i = 0; i < ds.length; i++) {
        const d = ds[i];
        if (d.type !== 'building') continue;
        ctx.fillStyle = stateCols[d.state] || stateCols[0];
        ctx.fillRect(X(d.x - d.w / 2), Z(d.z - d.d / 2), d.w * sc, d.d * sc);
        ctx.strokeStyle = 'rgba(7, 22, 28, 0.72)';
        ctx.lineWidth = 1;
        ctx.strokeRect(X(d.x - d.w / 2), Z(d.z - d.d / 2), d.w * sc, d.d * sc);
      }
      // barrels
      for (let i = 0; i < ds.length; i++) {
        const d = ds[i];
        if (d.type === 'barrel' && d.state < 3) {
          ctx.fillStyle = d.fusing ? '#ffdf6e' : '#ff8b3d';
          ctx.beginPath();
          ctx.arc(X(d.x), Z(d.z), 2.3, 0, 6.283);
          ctx.fill();
        }
      }
      // player cone + marker
      const p = game.player;
      const px = X(p.feet.x), pz = Z(p.feet.z);
      ctx.save();
      ctx.translate(px, pz);
      ctx.rotate(-p.yaw);
      const cone = ctx.createRadialGradient(0, 0, 2, 0, 0, 52);
      cone.addColorStop(0, 'rgba(130, 242, 255, 0.42)');
      cone.addColorStop(1, 'rgba(130, 242, 255, 0)');
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 52, -Math.PI / 2 - 0.48, -Math.PI / 2 + 0.48);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fff5dd';
      ctx.strokeStyle = '#ff9a3c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(6, 6);
      ctx.lineTo(0, 2.5);
      ctx.lineTo(-6, 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  CB.HUD = HUD;
})();
