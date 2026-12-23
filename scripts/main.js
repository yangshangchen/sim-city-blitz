/* 主程序：资源装载、系统装配、输入、挑战计时、渲染循环与调试接口 */
(function () {
  'use strict';
  const CB = window.CB;
  const U = CB.U;
  const $ = (id) => document.getElementById(id);

  const TEXTURE_NAMES = [
    'grass', 'sidewalk', 'concrete', 'asphalt_plain', 'roof_tile', 'roof_flat',
    'road_street', 'road_intersection', 'road_expressway', 'road_overpass',
    'road_scorched', 'road_cracked', 'crater',
    'facade_house_beige_ground', 'facade_house_beige_upper',
    'facade_house_brick_ground', 'facade_house_brick_upper',
    'facade_cafe_ground', 'facade_cafe_upper',
    'facade_store', 'facade_office', 'facade_tower', 'facade_apartment', 'facade_midrise',
    'sign_cafe', 'sign_store', 'sign_office', 'sign_tower', 'sign_sky', 'sign_galaxy',
    'sign_expressway', 'sign_mall',
    'glow', 'fire', 'smoke', 'spark', 'ring', 'muzzle', 'leaf', 'petal', 'water', 'ember',
    'cloud', 'scorch', 'crack', 'barrel_red', 'gun_olive', 'gun_metal', 'awning_stripes', 'backdrop_facade',
  ];

  const JSON_PATHS = {
    scene: './scenes/city.scene.json',
    weaponModel: './models/weapon_grenade_launcher.json',
    hydrantModel: './models/hydrant.json',
    sedanModel: './models/sedan.json',
    treeModel: './models/tree.json',
    treePineModel: './models/tree_pine.json',
    lampModel: './models/street_lamp.json',
    weaponAnim: './animations/weapon.json',
    explosionFx: './effects/explosion.effect.json',
    destructionFx: './effects/destruction.effect.json',
    weaponUpgrade: './effects/weapons.upgrade.json',
  };

  let renderer, scene, camera, materials, modelFactory, world, effects, destruction, player, weapon, hud, audio;
  let assets, sceneData, game;
  let mp = null;
  let lobbyUI = null;
  let ready = false;
  let initStarted = false;
  let lastFrame = 0, idleTime = 0, targetCheck = 0, fpsAcc = 0, fpsFrames = 0;
  const _rayDir = new THREE.Vector3();

  // -----------------------------------------------------------------------
  // Small loading helpers (HUD object does not exist yet)
  // -----------------------------------------------------------------------
  function setLoading(pct, text) {
    const fill = $('loading-fill');
    const t = $('loading-text');
    if (fill) fill.style.width = Math.round(Math.max(0, Math.min(1, pct)) * 100) + '%';
    if (t && text) t.textContent = text;
  }

  function showFatal(message, stack) {
    const loading = $('loading-overlay');
    if (loading) loading.classList.add('hidden');
    const start = $('start-overlay');
    if (start) start.classList.add('hidden');
    const err = $('error-overlay');
    const txt = $('error-text');
    if (txt) txt.textContent = message;
    if (err) err.classList.remove('hidden');
    window.__CITY_ERROR__ = { message: message, stack: stack || '' };
    console.error('[模拟城市大作战]', message, stack || '');
  }

  // -----------------------------------------------------------------------
  // Asset loading
  // -----------------------------------------------------------------------
  function loadAssets() {
    setLoading(0.02, '正在装载程序化贴图与音效…');
    const loader = new THREE.TextureLoader();
    const textures = {};
    const keys = Object.keys(JSON_PATHS);
    let done = 0;
    const total = TEXTURE_NAMES.length + keys.length;
    const bump = (label) => {
      done++;
      setLoading(0.05 + 0.88 * (done / total), label);
    };

    const texPromises = TEXTURE_NAMES.map((name) => new Promise((resolve, reject) => {
      loader.load(
        './textures/' + name + '.png',
        (tex) => {
          tex.encoding = THREE.sRGBEncoding;
          tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.name = name;
          textures[name] = tex;
          bump('贴图 · ' + name + '.png');
          resolve(tex);
        },
        undefined,
        () => reject(new Error('无法加载贴图 textures/' + name + '.png，请确认文件完整。'))
      );
    }));

    const jsonPromises = keys.map((key) => fetch(JSON_PATHS[key]).then((res) => {
      if (!res.ok) throw new Error('无法加载数据 ' + JSON_PATHS[key] + '（HTTP ' + res.status + '）');
      return res.json();
    }).then((data) => {
      bump('数据 · ' + JSON_PATHS[key].replace('./', ''));
      return [key, data];
    }));

    return Promise.all([Promise.all(texPromises), Promise.all(jsonPromises)]).then(([texList, jsonPairs]) => {
      const json = {};
      jsonPairs.forEach(([k, v]) => { json[k] = v; });
      return { textures, json };
    });
  }

  // -----------------------------------------------------------------------
  // Init
  // -----------------------------------------------------------------------
  async function init() {
    if (initStarted) return;
    initStarted = true;
    try {
      if (location.protocol === 'file:') {
        throw new Error('浏览器禁止 file:// 直接读取贴图与场景数据。请双击项目根目录的“启动游戏.bat”，或在项目目录运行 python -m http.server 8080 后访问 http://localhost:8080/。');
      }

      audio = new CB.AudioManager('./assets/audio/');
      audio.preload();

      const canvas = $('game-canvas');
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.0;
      renderer.autoClear = false;

      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(74, window.innerWidth / Math.max(1, window.innerHeight), 0.06, 760);
      camera.rotation.order = 'YXZ';

      const loaded = await loadAssets();
      setLoading(0.95, '装配材质、城市与可破坏物…');
      assets = {
        textures: loaded.textures,
        models: {
          weapon: loaded.json.weaponModel,
          hydrant: loaded.json.hydrantModel,
          sedan: loaded.json.sedanModel,
          tree: loaded.json.treeModel,
          tree_pine: loaded.json.treePineModel,
          street_lamp: loaded.json.lampModel,
        },
        animations: { weapon: loaded.json.weaponAnim },
        effects: { explosion: loaded.json.explosionFx, destruction: loaded.json.destructionFx },
        upgrades: loaded.json.weaponUpgrade,
      };
      sceneData = loaded.json.scene;

      materials = new CB.MaterialLibrary(assets.textures);
      modelFactory = new CB.ModelFactory(materials);
      CB._modelFactory = modelFactory;

      const builder = new CB.CityBuilder(scene, materials, assets.textures, modelFactory, assets, sceneData);
      world = builder.build();
      CB._world = world;

      effects = new CB.EffectSystem(scene, assets.textures, materials, assets.effects.explosion, assets.effects.destruction, audio);
      destruction = new CB.DestructionSystem(world, effects, materials, audio, assets.effects.explosion, assets.effects.destruction);
      player = new CB.Player(camera, canvas, world, audio, sceneData);
      weapon = new CB.WeaponSystem(renderer, scene, camera, player, materials, assets.textures, assets, audio);

      game = {
        started: false,
        paused: false,
        ended: false,
        freeRoam: false,
        testMode: false,
        victory: false,
        score: 0,
        goalScore: 22000,
        timeLimit: 180,
        timeLeft: 180,
        timerRunning: false,
        health: 100,
        lastDamageAt: -999,
        lastComboAt: -999,
        lastRoadToastAt: -999,
        lastSmallToastAt: -999,
        combo: { streak: 0, mult: 1, remaining: 0 },
        stats: {
          destroyedObjects: 0,
          lightTransitions: 0,
          partialTransitions: 0,
          shotsFired: 0,
          impacts: 0,
          chainDetonations: 0,
        },
        fps: 60,
        progress: 0,
        progressDirty: true,
        upgradeLevel: 1,
        upgradeLevels: assets.upgrades.levels,
        multiplayer: { active: false, isHost: false, duration: 120, startedAt: 0, ending: false, lastType: 'solo' },
        mpResultShown: false,
        mpSendTimer: 0,
        mpClient: null,
        data: sceneData,
        world,
        player,
        weapon,
        destruction,
        effects,
        camera,
        audio,
        renderer,
        scene,
      };

      game.getProgress = function () {
        if (!game.progressDirty) return game.progress;
        const sp = assets.effects.destruction.stateProgress;
        let total = 0, got = 0;
        const list = world.destructibles;
        for (let i = 0; i < list.length; i++) {
          const d = list[i];
          const w = d.weight || 1;
          total += w;
          got += w * (sp[d.state] || 0);
        }
        game.progress = total > 0 ? got / total : 0;
        game.progressDirty = false;
        return game.progress;
      };
      game.getProgress();

      game.getUpgradeState = function () {
        const levels = assets.upgrades.levels;
        let cur = levels[0];
        let next = null;
        for (let i = 0; i < levels.length; i++) {
          if (game.score >= levels[i].threshold) cur = levels[i];
        }
        for (let i = 0; i < levels.length; i++) {
          if (levels[i].level > cur.level) { next = levels[i]; break; }
        }
        let progress = 1;
        if (next) {
          progress = U.clamp((game.score - cur.threshold) / Math.max(1, next.threshold - cur.threshold), 0, 1);
        }
        return {
          level: cur.level,
          levelName: cur.name,
          desc: cur.desc,
          next: next ? { level: next.level, name: next.name, threshold: next.threshold, desc: next.desc } : null,
          progress: progress,
          maxed: !next,
        };
      };

      game.getMpRanking = function () {
        return mp ? mp.getRanking() : [];
      };

      mp = new CB.MultiplayerClient({
        onLobby: (room) => { if (lobbyUI) lobbyUI.onRoom(room); },
        onGate: (data) => { if (lobbyUI) lobbyUI.showGate(data); },
        onGateUpdate: (data) => { if (lobbyUI) lobbyUI.updateGate(data); },
        onGateEntered: () => {
          if (lobbyUI && mp) {
            const entered = Array.from(mp.entered);
            if (entered.indexOf(mp.id) < 0) entered.push(mp.id);
            lobbyUI.updateGate({ entered: entered, total: mp.players.size });
          }
        },
        onMatchGo: (data) => { startMultiplayerMatch(data); },
        onRanking: (rows) => { game.mpRanking = rows; },
        onEvent: (evt) => {
          if (game.multiplayer.active && !game.ended) {
            hud.toast('对手 <b>' + U.escapeHtml(evt.name) + '</b> 摧毁了 <span class="gain">' +
              U.escapeHtml(evt.label) + '</span>' + (evt.gain ? ' +' + U.formatNumber(evt.gain) : ''), 'good', 2200);
          }
        },
        onMatchEnd: (payload) => { handleMultiplayerEnd(payload); },
        onReject: (reason) => { if (lobbyUI) lobbyUI.handleReject(reason); },
        onHostLost: () => { handleHostLost(); },
        onDisconnected: () => {
          if (game.multiplayer.active && !game.ended) {
            handleMultiplayerEnd({ ranking: mp ? mp.getRanking() : [], aborted: true });
          } else if (lobbyUI) {
            lobbyUI.handleReject('与联机服务器的连接已断开，请返回重试。');
          }
        },
      });
      game.mpClient = mp;
      lobbyUI = new CB.LobbyUI(game, mp, {
        onGateEnter: () => { player.requestLock(); },
      });

      hud = new CB.HUD(game);

      wireCallbacks();
      bindUI();
      exposeDebugApi();

      setLoading(1, '晴翠市已就绪');
      // initial camera behind the start overlay
      placeIdleCamera(0);
      renderer.clear();
      renderer.render(scene, camera);

      hud.hideLoading();
      hud.showStart();
      ready = true;
      window.__CITY_READY__ = true;

      try {
        if (sessionStorage.getItem('scb_open_mp') === '1') {
          sessionStorage.removeItem('scb_open_mp');
          setTimeout(() => { if (!game.started && lobbyUI) lobbyUI.open(); }, 60);
        }
      } catch (e) { /* ignore */ }

      lastFrame = performance.now();
      requestAnimationFrame(loop);
    } catch (err) {
      showFatal((err && err.message) ? err.message : String(err), err && err.stack ? err.stack : '');
    }
  }

  function placeIdleCamera(t) {
    const sp = sceneData.world.spawn;
    const baseY = sceneData.world.groundY + sceneData.world.eyeHeight;
    camera.position.set(sp.x + Math.sin(t * 0.12) * 0.55, baseY + Math.sin(t * 0.3) * 0.05, sp.z + Math.cos(t * 0.1) * 0.35);
    camera.rotation.set((sp.pitch || 0) + Math.sin(t * 0.25) * 0.012, (sp.yaw || 0) + Math.sin(t * 0.13) * 0.045, 0);
  }

  // -----------------------------------------------------------------------
  // Gameplay callbacks
  // -----------------------------------------------------------------------
  function wireCallbacks() {
    const dCfg = assets.effects.destruction;

    destruction.onPlayerDamage = (amount, sourcePos) => {
      if (!game.started || game.ended || amount <= 0) return;
      game.health = Math.max(0, game.health - amount);
      game.lastDamageAt = performance.now() / 1000;
      hud.damageFlash(amount);
      if (game.health <= 0.5) {
        const sp = sceneData.world.spawn;
        player.feet.set(sp.x, sceneData.world.groundY, sp.z);
        player.vel.set(0, 0, 0);
        player.yVel = 0;
        player.yaw = sp.yaw || 0;
        player.pitch = 0;
        game.health = 100;
        hud.toast('冲击波把你掀翻了 — 已返回中央公园', 'destroy', 2300);
      }
    };

    destruction.onStateChange = (d, oldState, newState, ctx) => {
      game.progressDirty = true;
      if (newState === 1) game.stats.lightTransitions++;
      else if (newState === 2) game.stats.partialTransitions++;
      else if (newState === 3) game.stats.destroyedObjects++;

      const deltaScore = dCfg.stateScores[newState] - dCfg.stateScores[oldState];
      let gain = d.scoreValue * deltaScore;
      const now = performance.now() / 1000;
      let mult = 1;
      if (newState >= 2) {
        const cw = dCfg.scores.comboWindow;
        if (now - game.lastComboAt <= cw) game.combo.streak++;
        else game.combo.streak = 1;
        game.lastComboAt = now;
        mult = Math.min(dCfg.scores.comboMax, 1 + (game.combo.streak - 1) * dCfg.scores.comboStep);
        game.combo.mult = mult;
        game.combo.remaining = cw;
        gain *= mult;
      }
      gain = Math.max(1, Math.round(gain));
      game.score += gain;
      checkUpgrade();

      const isLandmark = d.type === 'building' && world.landmarks.has(d.id);
      const gainHtml = '<span class="gain">+' + U.formatNumber(gain) + '</span>';
      const multHtml = mult > 1.01 ? ' <b>×' + mult.toFixed(1) + '</b>' : '';

      if (d.type === 'barrel') {
        game.stats.chainDetonations++;
        if (game.multiplayer.active && mp) mp.publishEvent({ label: '红色油桶殉爆', gain: gain });
        hud.toast('连锁引爆！<b>红色油桶殉爆</b> ' + gainHtml, 'chain', 2200);
        return;
      }
      if (newState === 2) {
        if (['building', 'overpass', 'pillar', 'vehicle', 'billboard'].indexOf(d.type) >= 0) {
          hud.toast(d.name + ' · <b>局部破损</b> ' + gainHtml + multHtml, 'good', 2300);
        }
        return;
      }
      if (newState !== 3) return;

      if (game.multiplayer.active && mp && ['overpass', 'pillar', 'vehicle', 'billboard', 'building'].indexOf(d.type) >= 0) {
        mp.publishEvent({ label: (isLandmark ? '★ ' : '') + d.name, gain: gain });
      }

      if (d.type === 'road') {
        if (now - game.lastRoadToastAt > 0.5) {
          game.lastRoadToastAt = now;
          hud.toast(d.name.replace(' 路段', '') + ' · 弹坑 ' + gainHtml, 'destroy', 1600);
        }
      } else if (d.type === 'flowerbed' || d.type === 'bush') {
        // silent — the petal / leaf burst is feedback enough
      } else if (['tree', 'hydrant', 'lamp', 'bench'].indexOf(d.type) >= 0) {
        if (now - game.lastSmallToastAt > 0.26) {
          game.lastSmallToastAt = now;
          hud.toast(d.name + ' 被摧毁 ' + gainHtml, 'destroy', 1400);
        }
      } else {
        hud.toast((isLandmark ? '★ 地标摧毁 · ' : '') + '<b>' + d.name + '</b> 完全摧毁 ' + gainHtml + multHtml,
          isLandmark ? 'chain' : 'destroy', isLandmark ? 3100 : 2300);
      }
    };

    weapon.onImpact = (point, directObj) => {
      game.stats.impacts++;
      const blast = weapon.getBlast();
      destruction.explode(point, blast.radius, blast.power, directObj || null, 'player');
      hud.hitmarker();
    };

    weapon.onFire = () => {
      game.stats.shotsFired++;
      if (!game.timerRunning && !game.freeRoam && !game.ended && !game.multiplayer.active) startChallengeTimer();
    };

    weapon.onModeChange = (mode) => {
      hud.toast('射击节奏 · <span class="gain">' + mode.name + '</span> — ' + mode.desc, 'mode', 2000);
    };

    weapon.onReloadDone = () => {
      hud.toast('装填完成 · 转轮已满', 'mode', 1300);
    };
  }

  function startChallengeTimer() {
    if (game.timerRunning || game.freeRoam || game.ended) return;
    game.timerRunning = true;
    game.timeLeft = game.timeLimit;
    hud.toast('<b>计时开始！</b> 180 秒内取得 22,000 分', 'good', 2500);
  }

  /** Apply every weapon level whose score threshold has been reached. */
  function checkUpgrade() {
    const levels = assets.upgrades.levels;
    let target = 1;
    for (let i = 0; i < levels.length; i++) {
      if (game.score >= levels[i].threshold) target = Math.max(target, levels[i].level);
    }
    while (game.upgradeLevel < target) {
      const nextLevel = game.upgradeLevel + 1;
      const cfg = levels.find((l) => l.level === nextLevel);
      if (!cfg) break;
      weapon.applyUpgrade(cfg);
      game.upgradeLevel = nextLevel;
      audio.play('weapon_upgrade', { volume: 0.85, rate: 1.0 });
      hud.toast('武器升级 · <b>Lv.' + cfg.level + ' ' + cfg.name + '</b> — ' + cfg.desc, 'chain', 3200);
      hud.pulseUpgrade();
    }
  }

  // -----------------------------------------------------------------------
  // UI bindings and game state transitions
  // -----------------------------------------------------------------------
  function bindUI() {
    $('btn-start').addEventListener('click', () => {
      audio.play('ui_click', { volume: 0.7 });
      startGame();
    });
    $('btn-multiplayer').addEventListener('click', () => {
      audio.play('ui_click', { volume: 0.7 });
      openMultiplayerModal();
    });
    $('btn-resume').addEventListener('click', () => {
      audio.play('ui_click', { volume: 0.7 });
      resumeGame();
    });
    $('btn-restart-pause').addEventListener('click', () => window.location.reload());
    $('btn-again').addEventListener('click', () => {
      if (game && (game.mpResultShown || (game.multiplayer && game.multiplayer.lastType === 'multiplayer'))) {
        try { sessionStorage.setItem('scb_open_mp', '1'); } catch (e) { /* ignore */ }
      }
      window.location.reload();
    });
    $('btn-continue').addEventListener('click', () => {
      audio.play('ui_click', { volume: 0.7 });
      continueFreeRoam();
    });
    $('btn-retry').addEventListener('click', () => window.location.reload());

    const canvas = $('game-canvas');

    canvas.addEventListener('mousedown', (e) => {
      if (!game.started || game.paused || game.ended) return;
      if (e.button === 0) {
        if (!player.locked && !game.testMode) {
          player.requestLock();
          if (game.multiplayer.active) { e.preventDefault(); return; }
        }
        weapon.triggerDown();
        e.preventDefault();
      } else if (e.button === 2) {
        player.setAiming(true);
        e.preventDefault();
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (!game.started) return;
      if (e.button === 0) weapon.triggerUp();
      else if (e.button === 2) player.setAiming(false);
    });
    window.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('keydown', (e) => {
      if (!game || !game.started) return;
      if (e.code === 'Escape') {
        if (game.multiplayer && game.multiplayer.active) return;
        if (!game.ended && !game.paused && !game.testMode) pauseGame();
        return;
      }
      if (game.paused || game.ended || e.repeat) return;
      if (e.code === 'KeyR') {
        weapon.startReload();
      } else if (e.code === 'KeyF') {
        weapon.cycleMode();
      } else if (e.code === 'Digit1') {
        weapon.setMode(0);
      } else if (e.code === 'Digit2') {
        weapon.setMode(1);
      } else if (e.code === 'Digit3') {
        weapon.setMode(2);
      } else if (e.code === 'KeyM') {
        const muted = audio.toggleMute();
        hud.toast(muted ? '音效已静音' : '音效已恢复', 'mode', 1200);
      }
    });

    player.onLockChange = (locked) => {
      if (game.testMode) return;
      if (!locked) {
        if (game.multiplayer && game.multiplayer.active && !game.ended) {
          hud.toast('鼠标已释放 — 点击画面重新锁定视角', 'mode', 1800);
          return;
        }
        if (game.started && !game.ended && !game.paused) pauseGame();
      } else if (game.paused) {
        game.paused = false;
        hud.setPaused(false);
        player.setEnabled(true);
      }
    };

    window.addEventListener('resize', () => {
      if (!renderer) return;
      const w = window.innerWidth, h = Math.max(1, window.innerHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      if (weapon) weapon.resize(w / h);
    });
  }

  function startGame() {
    if (!ready || game.started) return;
    game.started = true;
    game.testMode = false;
    game.freeRoam = false;
    game.paused = false;
    game.ended = false;
    game.multiplayer.active = false;
    game.multiplayer.lastType = 'solo';
    game.mpResultShown = false;
    game.timerRunning = false;
    game.timeLeft = game.timeLimit;
    game.upgradeLevel = 1;
    weapon.resetForMatch(assets.upgrades.levels[0]);
    audio.startAmbient();
    hud.enterGameUI();
    player.setEnabled(true);
    weapon.setActive(true);
    player.requestLock();
    hud.toast('<b>拆迁挑战</b> · 180 秒内取得 22,000 分。红色油桶会连锁引爆！', 'mode', 3500);
  }

  function pauseGame() {
    if (!game.started || game.ended || game.paused || game.testMode) return;
    if (game.multiplayer && game.multiplayer.active) return;
    game.paused = true;
    player.setEnabled(false);
    player.setAiming(false);
    weapon.triggerUp();
    hud.setPaused(true);
  }

  function resumeGame() {
    if (!game.started || game.ended) return;
    hud.setPaused(false);
    game.paused = false;
    player.setEnabled(true);
    player.requestLock();
  }

  function endChallenge(victory) {
    if (game.ended || !game.started) return;
    game.ended = true;
    game.timerRunning = false;
    game.victory = !!victory;
    weapon.triggerUp();
    weapon.setActive(false);
    player.setAiming(false);
    player.setEnabled(false);
    if (document.pointerLockElement) {
      try { document.exitPointerLock(); } catch (e) { /* ignored */ }
    }
    game.getProgress();
    hud.showResult(victory, {
      score: game.score,
      progress: game.getProgress(),
      destroyed: game.stats.destroyedObjects,
      chain: game.stats.chainDetonations,
      timeUsed: game.timeLimit - Math.max(0, game.timeLeft),
    });
  }

  function continueFreeRoam() {
    if (!game.ended) return;
    game.ended = false;
    game.freeRoam = true;
    game.timerRunning = false;
    game.paused = false;
    game.health = 100;
    hud.hideResult();
    hud.setPaused(false);
    player.setAiming(false);
    player.setEnabled(true);
    weapon.setActive(true);
    player.requestLock();
    hud.toast('<b>自由破坏模式</b> · 没有时间限制，继续拆城', 'mode', 2600);
  }

  // -----------------------------------------------------------------------
  // Multiplayer match lifecycle
  // -----------------------------------------------------------------------
  function openMultiplayerModal() {
    if (!ready || !lobbyUI || game.started) return;
    audio.play('ui_click', { volume: 0.6 });
    lobbyUI.open();
  }

  function startMultiplayerMatch(data) {
    if (!game || game.started) return;
    if (lobbyUI) lobbyUI.hideAllForMatch();
    const duration = Math.max(30, Math.min(300, Number(data && data.duration) || 120));
    game.started = true;
    game.testMode = false;
    game.paused = false;
    game.ended = false;
    game.freeRoam = false;
    game.score = 0;
    game.stats = { destroyedObjects: 0, lightTransitions: 0, partialTransitions: 0, shotsFired: 0, impacts: 0, chainDetonations: 0 };
    game.health = 100;
    game.lastDamageAt = -999;
    game.lastComboAt = -999;
    game.lastRoadToastAt = -999;
    game.lastSmallToastAt = -999;
    game.combo = { streak: 0, mult: 1, remaining: 0 };
    game.progressDirty = true;
    game.upgradeLevel = 1;
    weapon.resetForMatch(assets.upgrades.levels[0]);
    game.multiplayer = {
      active: true,
      isHost: !!(data && data.isHost),
      duration: duration,
      startedAt: performance.now(),
      ending: false,
      lastType: 'multiplayer',
    };
    game.mpResultShown = false;
    game.mpSendTimer = 0;
    game.timerRunning = false;
    game.timeLeft = duration;
    audio.startAmbient();
    audio.play('match_start', { volume: 0.85 });
    hud.enterGameUI();
    player.setEnabled(true);
    player.setAiming(false);
    weapon.setActive(true);
    if (!player.locked) player.requestLock();
    hud.lastObjectiveStatus = '';
    hud.toast('<b>多人竞技开始！</b> ' + duration + ' 秒内破坏积分最高者获胜', 'chain', 3200);
    if (mp) mp.publishScore({ score: game.score, destroyed: 0, level: 1 });
  }

  function handleMultiplayerEnd(payload) {
    if (game.mpResultShown || !game.multiplayer || game.multiplayer.lastType !== 'multiplayer') return;
    game.mpResultShown = true;
    game.ended = true;
    game.timerRunning = false;
    game.multiplayer.active = false;
    game.multiplayer.ending = true;
    weapon.triggerUp();
    weapon.setActive(false);
    player.setAiming(false);
    player.setEnabled(false);
    if (document.pointerLockElement) {
      try { document.exitPointerLock(); } catch (e) { /* ignore */ }
    }
    const ranking = (payload && Array.isArray(payload.ranking) && payload.ranking.length)
      ? payload.ranking
      : (mp ? mp.getRanking() : []);
    game.getProgress();
    hud.showMultiplayerResult(ranking, mp ? mp.id : '', {
      score: game.score,
      progress: game.getProgress(),
      destroyed: game.stats.destroyedObjects,
      level: game.upgradeLevel,
    }, !!(payload && payload.aborted));
  }

  function handleHostLost() {
    if (game.multiplayer && game.multiplayer.active && !game.ended) {
      handleMultiplayerEnd({ ranking: mp ? mp.getRanking() : [], aborted: true });
      return;
    }
    if (lobbyUI) lobbyUI.handleHostLost('房主已离线，房间已关闭。');
    hud.toast('房主已离线，联机房间已关闭', 'destroy', 2600);
  }

  // -----------------------------------------------------------------------
  // Target readout under the crosshair
  // -----------------------------------------------------------------------
  function updateTargetInfo() {
    const origin = camera.position;
    player.getForward(_rayDir);
    let bestT = 95;
    let best = null;
    const list = world.destructibles;
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      if (d.dead || d.state >= 3 || d.noProjectile) continue;
      const hit = U.rayAABB(origin, _rayDir, d.box, bestT);
      if (hit && hit.t < bestT) {
        bestT = hit.t;
        best = d;
      }
    }
    if (best) hud.setTarget(best, bestT);
  }

  // -----------------------------------------------------------------------
  // Main loop
  // -----------------------------------------------------------------------
  function loop(now) {
    requestAnimationFrame(loop);
    if (!ready) return;

    let rawDt = (now - lastFrame) / 1000;
    lastFrame = now;
    if (!isFinite(rawDt) || rawDt <= 0) rawDt = 0.016;
    const dt = Math.min(rawDt, 0.05);

    fpsAcc += rawDt;
    fpsFrames++;
    if (fpsAcc >= 0.5) {
      game.fps = fpsFrames / fpsAcc;
      fpsAcc = 0;
      fpsFrames = 0;
    }

    // Clouds drift in all states so the sky stays alive behind overlays.
    for (let i = 0; i < world.clouds.length; i++) {
      const c = world.clouds[i];
      c.sprite.position.x += c.speed * dt;
      if (c.sprite.position.x > 390) c.sprite.position.x = -390;
    }

    if (!game.started) {
      idleTime += dt;
      placeIdleCamera(idleTime);
      effects.update(dt);
    } else if (!game.paused && !game.ended) {
      // world timers (barrel fuses, vehicle secondary blasts)
      const timers = world.timers;
      for (let i = timers.length - 1; i >= 0; i--) {
        timers[i].t -= dt;
        if (timers[i].t <= 0) {
          const fn = timers[i].fn;
          timers.splice(i, 1);
          try { fn(); } catch (err) { console.error(err); }
        }
      }

      // combo decay
      if (game.combo.remaining > 0) {
        game.combo.remaining -= dt;
        if (game.combo.remaining <= 0) {
          game.combo.streak = 0;
          game.combo.mult = 1;
        }
      }

      // challenge countdown
      if (game.timerRunning && !game.freeRoam && !game.multiplayer.active) {
        game.timeLeft = Math.max(0, game.timeLeft - dt);
      }

      // player + weapon + effects
      player.update(dt, effects);
      world.playerPos.copy(camera.position);
      weapon.update(dt);
      effects.update(dt);

      // multiplayer clock + score heartbeat
      if (game.multiplayer.active) {
        const elapsed = (performance.now() - game.multiplayer.startedAt) / 1000;
        game.timeLeft = Math.max(0, game.multiplayer.duration - elapsed);
        game.mpSendTimer -= dt;
        if (game.mpSendTimer <= 0) {
          game.mpSendTimer = 0.5;
          if (mp) mp.publishScore({ score: game.score, destroyed: game.stats.destroyedObjects, level: game.upgradeLevel });
        }
      }

      // health regenerates a few seconds after the last blast
      const nowSec = performance.now() / 1000;
      if (nowSec - game.lastDamageAt > 4 && game.health < 100) {
        game.health = Math.min(100, game.health + dt * 4.2);
      }

      // crosshair target check
      targetCheck -= dt;
      if (targetCheck <= 0) {
        targetCheck = 0.09;
        updateTargetInfo();
      }

      hud.update(dt);

      if (game.multiplayer.active && game.multiplayer.isHost && game.timeLeft <= 0 && !game.multiplayer.ending) {
        game.multiplayer.ending = true;
        if (mp) mp.hostEndMatch();
      }

      if (!game.multiplayer.active && game.timerRunning && !game.freeRoam) {
        if (game.score >= game.goalScore) endChallenge(true);
        else if (game.timeLeft <= 0) endChallenge(false);
      }
    }

    // Render world, then the view-model with a cleared depth buffer.
    renderer.clear();
    renderer.render(scene, camera);
    if (game.started) {
      renderer.clearDepth();
      renderer.render(weapon.weaponScene, weapon.weaponCamera);
    }
  }

  // -----------------------------------------------------------------------
  // Debug / automated verification API
  // -----------------------------------------------------------------------
  function exposeDebugApi() {
    const api = {
      get game() { return game; },
      get world() { return world; },
      get player() { return player; },
      get weapon() { return weapon; },
      get destruction() { return destruction; },
      get effects() { return effects; },
      get hud() { return hud; },
      get camera() { return camera; },
      get renderer() { return renderer; },
      get scene() { return scene; },
      get assets() { return assets; },
      get data() { return sceneData; },
      get materials() { return materials; },
      get mp() { return mp; },
      get lobbyUI() { return lobbyUI; },

      startTest() {
        if (!ready) return null;
        game.testMode = true;
        if (!game.started) {
          game.started = true;
          game.paused = false;
          game.ended = false;
          hud.enterGameUI();
          player.setEnabled(true);
          weapon.setActive(true);
        }
        return this.snapshot();
      },

      snapshot() {
        const byType = {};
        const states = [0, 0, 0, 0];
        for (let i = 0; i < world.destructibles.length; i++) {
          const d = world.destructibles[i];
          if (!byType[d.type]) byType[d.type] = { total: 0, states: [0, 0, 0, 0] };
          byType[d.type].total++;
          byType[d.type].states[d.state]++;
          states[d.state]++;
        }
        const landmarks = {};
        world.landmarks.forEach((d, id) => {
          landmarks[id] = {
            name: d.name, state: d.state,
            stateName: assets.effects.destruction.stateNames[d.state],
            hp: Math.round(d.hp), maxHp: d.maxHp, dead: !!d.dead,
          };
        });
        const ws = weapon.getState();
        return {
          started: game.started, ended: game.ended, paused: game.paused, freeRoam: game.freeRoam,
          score: game.score, goal: game.goalScore, timeLeft: +game.timeLeft.toFixed(2),
          timerRunning: game.timerRunning, health: +game.health.toFixed(1),
          progress: +game.getProgress().toFixed(4), stats: Object.assign({}, game.stats),
          combo: { streak: game.combo.streak, mult: +game.combo.mult.toFixed(2), remaining: +game.combo.remaining.toFixed(2) },
          weapon: {
            ammo: ws.ammo, maxAmmo: ws.maxAmmo, mode: ws.mode.name, modeIndex: ws.modeIndex,
            reloading: ws.reloading, reloadProgress: +ws.reloadProgress.toFixed(3),
            aimBlend: +ws.aimBlend.toFixed(3), projectiles: ws.projectiles, cooldown: +ws.cooldown.toFixed(3),
            level: ws.level, levelName: ws.levelName, blastRadius: ws.blastRadius, blastPower: ws.blastPower,
            reloadSpeed: ws.reloadSpeed, cooldownMul: ws.cooldownMul,
          },
          upgrade: Object.assign({ score: game.score }, game.getUpgradeState()),
          multiplayer: {
            active: !!(game.multiplayer && game.multiplayer.active),
            isHost: !!(game.multiplayer && game.multiplayer.isHost),
            duration: game.multiplayer ? game.multiplayer.duration : 0,
            room: mp ? mp.roomCode : '', status: mp ? mp.status : '',
            ranking: game.getMpRanking(),
          },
          player: {
            x: +player.feet.x.toFixed(2), y: +player.feet.y.toFixed(2), z: +player.feet.z.toFixed(2),
            yaw: +player.yaw.toFixed(3), pitch: +player.pitch.toFixed(3),
            onGround: player.onGround, aiming: player.aiming,
          },
          camera: {
            x: +camera.position.x.toFixed(2), y: +camera.position.y.toFixed(2), z: +camera.position.z.toFixed(2),
            fov: +camera.fov.toFixed(1),
          },
          byType, states, landmarks,
          particles: effects.particles.length, debris: effects.debris.length,
          fps: +game.fps.toFixed(1), statsCounts: Object.assign({}, world.stats),
        };
      },

      explodeAt(x, y, z, opts) {
        opts = opts || {};
        const center = new THREE.Vector3(x, y, z);
        const radius = opts.radius || assets.effects.explosion.radius;
        const power = opts.power || assets.effects.explosion.power;
        const n = destruction.explode(center, radius, power, null, opts.source || 'debug');
        game.progressDirty = true;
        return n;
      },

      aimAt(x, y, z) {
        const dx = x - camera.position.x;
        const dy = y - camera.position.y;
        const dz = z - camera.position.z;
        const horiz = Math.hypot(dx, dz);
        player.yaw = Math.atan2(-dx, -dz);
        player.pitch = Math.atan2(dy, Math.max(1e-5, horiz));
        player.pitch = U.clamp(player.pitch, -1.35, 1.35);
        return { yaw: player.yaw, pitch: player.pitch };
      },

      fireAt(x, y, z) {
        this.aimAt(x, y, z);
        weapon.cooldown = 0;
        if (weapon.reloading) return false;
        weapon.triggerDown();
        weapon.triggerUp();
        return true;
      },

      fire() {
        weapon.cooldown = 0;
        if (weapon.reloading) return false;
        weapon.triggerDown();
        weapon.triggerUp();
        return true;
      },

      teleport(x, z, yaw, pitch) {
        player.feet.x = x;
        player.feet.z = z;
        player.vel.set(0, 0, 0);
        if (yaw !== undefined) player.yaw = yaw;
        if (pitch !== undefined) player.pitch = pitch;
        return { x: player.feet.x, z: player.feet.z };
      },

      setMode(i) {
        weapon.cooldown = 0;
        weapon.setMode(i);
        return weapon.modeIndex;
      },

      reload() {
        weapon.cooldown = 0;
        weapon.startReload();
        return weapon.reloading;
      },

      getDestructible(id) {
        for (let i = 0; i < world.destructibles.length; i++) {
          if (world.destructibles[i].id === id) return world.destructibles[i];
        }
        return null;
      },

      forceStartTimer() {
        startChallengeTimer();
        return game.timerRunning;
      },

      addScore(value) {
        game.score = Math.max(0, game.score + Math.floor(Number(value) || 0));
        checkUpgrade();
        return game.score;
      },

      openMultiplayer() {
        openMultiplayerModal();
        return lobbyUI ? lobbyUI.modalOpen : false;
      },

      mpHostEndMatch() {
        if (mp && mp.isHost) mp.hostEndMatch();
        return game.ended;
      },
    };

    window.__cityGame = api;
  }

  // Clicks on the start overlay should not trigger canvas shooting, etc.
  window.addEventListener('DOMContentLoaded', init);
  if (document.readyState !== 'loading') {
    // scripts are at the end of <body>, so DOMContentLoaded may already have fired
    init();
  }
})();
