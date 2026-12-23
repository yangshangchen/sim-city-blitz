/*
 * 模拟城市大作战 · 浏览器端冒烟测试（在刷新后的游戏页面中运行）
 *
 * 用法（浏览器控制台）：
 *   fetch('./tests/in_browser_smoke.js').then(r => r.text()).then(eval)
 *   然后：await window.runCitySmoke()
 *
 * 该脚本通过 window.__cityGame 调试 API 实际发射榴弹、引爆炸弹并检查状态。
 * 它会修改当前城市与挑战状态；如需再次运行，请刷新页面。
 */
(function () {
  'use strict';

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  window.runCitySmoke = async function runCitySmoke() {
    const checks = [];
    const errors = [];
    const t0 = performance.now();
    const record = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: detail || '' });
    const onError = (e) => errors.push(e.message + (e.error && e.error.stack ? '\n' + e.error.stack : ''));
    window.addEventListener('error', onError);

    for (let i = 0; i < 80 && !window.__CITY_READY__; i++) await sleep(150);
    const g = window.__cityGame;
    if (!g || !window.__CITY_READY__) {
      record('page-ready', false, window.__CITY_ERROR__ ? JSON.stringify(window.__CITY_ERROR__) : 'window.__CITY_READY__ not set');
      return { passed: 0, failed: 1, checks, errors, elapsedMs: Math.round(performance.now() - t0) };
    }

    const s0 = g.snapshot();
    record('场景对象总数 247', s0.statsCounts.destructibles === 247, JSON.stringify(s0.statsCounts));
    record('场景类型齐全', ['building', 'road', 'overpass', 'pillar', 'tree', 'bush', 'flowerbed', 'hydrant', 'lamp', 'vehicle', 'barrel', 'bench', 'billboard']
      .every((k) => s0.byType[k] && s0.byType[k].total > 0), Object.keys(s0.byType).join(','));
    record('21 栋建筑 / 81 段路 / 14 跨高架', s0.byType.building.total === 21 && s0.byType.road.total === 81 && s0.byType.overpass.total === 14,
      s0.byType.building.total + '/' + s0.byType.road.total + '/' + s0.byType.overpass.total);
    record('地标清单 5 个', Object.keys(s0.landmarks).length === 5, Object.keys(s0.landmarks).join(','));

    g.startTest();
    await sleep(300);
    // During the long destruction sweep below the score will pass 22,000.
    // Temporarily raise the goal so the challenge doesn't auto-complete before
    // the timeout / victory assertions near the end of this script.
    const realGoal = g.game.goalScore;
    g.game.goalScore = 1e9;

    // --- 移动 -------------------------------------------------------------
    const p0 = { x: g.player.feet.x, z: g.player.feet.z };
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }));
    await sleep(520);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true }));
    const moved = Math.hypot(g.player.feet.x - p0.x, g.player.feet.z - p0.z);
    record('WASD 移动', moved > 1.2, 'moved=' + moved.toFixed(2) + 'm');

    // --- 瞄准 ADS ---------------------------------------------------------
    g.player.setAiming(true);
    await sleep(450);
    const ads = { blend: g.player.aimBlend, fov: g.player.camera.fov };
    record('右键瞄准：FOV 74 → 51', ads.blend > 0.95 && ads.fov < 53, 'blend=' + ads.blend.toFixed(2) + ' fov=' + ads.fov.toFixed(1));
    g.player.setAiming(false);
    await sleep(320);

    // --- 三连发 & 装填 -----------------------------------------------------
    g.setMode(1);
    record('切换射击节奏：三连发', g.weapon.getMode().id === 'burst', g.weapon.getMode().name);
    const shotsBefore = g.game.stats.shotsFired;
    g.fireAt(10, 0.4, 55);
    await sleep(1000);
    record('三连发一次发射 3 发', g.game.stats.shotsFired - shotsBefore === 3, 'delta=' + (g.game.stats.shotsFired - shotsBefore));
    record('三连发后弹药 3/6', g.weapon.ammo === 3, 'ammo=' + g.weapon.ammo);
    record('首发电榴弹启动计时', g.game.timerRunning === true, 'timeLeft=' + g.game.timeLeft.toFixed(1));

    g.reload();
    await sleep(300);
    record('装填进行中（0.3s）', g.weapon.reloading === true && g.weapon.ammo === 3, 'progress=' + g.weapon.getState().reloadProgress.toFixed(2));
    await sleep(1900);
    record('装填完成恢复 6 发', g.weapon.reloading === false && g.weapon.ammo === 6, 'ammo=' + g.weapon.ammo);

    // --- 咖啡厅：局部破损 → 完全摧毁 --------------------------------------
    g.teleport(22.5, 61, 0.1, -0.03);
    g.setMode(0);
    await sleep(300);
    const cafe = g.getDestructible('sunny_cafe');
    g.fireAt(29, 2.4, 49);
    await sleep(1800);
    record('咖啡厅第一次命中 → 局部破损', cafe.state === 2 && cafe.activeModules.length < cafe.modules.length,
      'state=' + cafe.state + ' active=' + cafe.activeModules.length + '/' + cafe.modules.length + ' hp=' + Math.round(cafe.hp));
    g.fireAt(29, 2.4, 49);
    await sleep(2600);
    record('咖啡厅第二次命中 → 完全摧毁', cafe.state === 3 && cafe.dead === true && cafe.activeModules.length === 0,
      'state=' + cafe.state + ' active=' + cafe.activeModules.length);

    // --- 路面弹坑 ---------------------------------------------------------
    const road = g.getDestructible('road_road_main_48_24');
    g.explodeAt(48, 0.3, 24, { radius: 8.5, power: 150 });
    await sleep(350);
    record('道路段摧毁并生成弹坑', road.state === 3 && road.craterAdded === true && road.mesh.visible === false,
      'state=' + road.state + ' crater=' + road.craterAdded);

    // --- 高架桥跨：局部 → 坠落放平 ----------------------------------------
    const ov = g.getDestructible('overpass_9');
    g.explodeAt(0, 8.5, 24, { radius: 6, power: 150 });
    await sleep(280);
    const ovMid = { state: ov.state, y: ov.group.position.y };
    record('高架桥第一次命中 → 局部破损（下沉）', ov.state === 2 && ov.group.position.y < ov.originalY - 0.2,
      'state=' + ov.state + ' y=' + ov.group.position.y.toFixed(2));
    g.explodeAt(0, 8.5, 24, { radius: 6, power: 200 });
    await sleep(3000);
    const ovBox = new THREE.Box3().setFromObject(ov.group);
    record('高架桥第二次命中 → 整跨坍塌并落地', ov.state === 3 && ovBox.min.y < 0.2,
      'state=' + ov.state + ' y=' + ov.group.position.y.toFixed(2) + ' minY=' + ovBox.min.y.toFixed(2));

    // --- 消防栓 / 树 / 轿车 / 路灯 ------------------------------------------
    const hyd = g.getDestructible('hydrant_0');
    for (let i = 0; i < 4; i++) { g.explodeAt(21, 0.9, 30.9, { radius: 4, power: 100 }); await sleep(140); }
    await sleep(250);
    record('消防栓可被彻底摧毁并喷水', hyd.state === 3 && g.effects.waterJets.has(hyd.id) && g.effects.waterJets.get(hyd.id).rate >= 30,
      'state=' + hyd.state + ' rate=' + (g.effects.waterJets.get(hyd.id) || {}).rate);

    const tree = g.getDestructible('tree_6');
    for (let i = 0; i < 5; i++) { g.explodeAt(-23, 1.8, 34, { radius: 6, power: 80 }); await sleep(140); }
    await sleep(500);
    record('树木可掉冠、倒伏、完全摧毁', tree.state === 3 && tree.dead === true && tree.canopyParts.length === 0,
      'state=' + tree.state + ' canopy=' + tree.canopyParts.length);

    const car = g.getDestructible('car_21');
    g.explodeAt(60, 1.0, 38, { radius: 5, power: 150 });
    await sleep(200);
    g.explodeAt(60, 1.0, 38, { radius: 5, power: 150 });
    await sleep(1700);
    record('轿车烧黑、碎玻璃并触发二次爆炸', car.state === 3 && car.dead === true && car.pendingBlast === true && car.glassParts.every((m) => m.visible === false),
      'state=' + car.state + ' pending=' + car.pendingBlast);

    const lamp = g.getDestructible('lamp_8');
    for (let i = 0; i < 4; i++) { g.explodeAt(10, 3.0, 30.8, { radius: 3, power: 80 }); await sleep(120); }
    record('路灯可倾斜并倒伏', lamp.state === 3 && lamp.dead === true, 'state=' + lamp.state);

    const pillar = g.getDestructible('pillar_5');
    for (let i = 0; i < 3; i++) { g.explodeAt(0, 4, 42, { radius: 4, power: 120 }); await sleep(140); }
    await sleep(1300);
    record('桥墩可倒塌', pillar.state === 3 && Math.abs(pillar.group.rotation.z) > 0.8,
      'state=' + pillar.state + ' rotZ=' + pillar.group.rotation.z.toFixed(2));

    const bench = g.getDestructible('bench_34');
    const flower = g.getDestructible('flower_0');
    const bush = g.getDestructible('bush_0');
    const board = g.getDestructible('billboard_38');
    g.explodeAt(-22, 0.8, 41, { radius: 3, power: 100 });
    g.explodeAt(10, 0.6, 54.5, { radius: 3, power: 60 });
    g.explodeAt(9, 0.7, 42.6, { radius: 2.5, power: 40 });
    g.explodeAt(-30, 5, -73.5, { radius: 5, power: 150 });
    await sleep(250);
    g.explodeAt(-30, 5, -73.5, { radius: 5, power: 150 });
    await sleep(1700);
    record('长椅 / 花圃 / 灌木 / 广告牌均可摧毁',
      bench.state === 3 && flower.state === 3 && bush.state === 3 && board.state === 3,
      [bench.state, flower.state, bush.state, board.state].join('/'));

    // --- 高速路面 ---------------------------------------------------------
    const express = g.world.destructibles.find((d) => d.type === 'road' && d.roadKind === 'expressway');
    g.explodeAt(express.center.x, 0.3, express.center.z, { radius: 8.5, power: 150 });
    await sleep(350);
    record('环城高速路面可生成弹坑', express.state === 3 && express.craterAdded === true,
      express.id + ' state=' + express.state);

    // --- 油桶连锁 ---------------------------------------------------------
    const b1 = g.getDestructible('barrel_24');
    const b2 = g.getDestructible('barrel_25');
    const chainBefore = g.game.stats.chainDetonations;
    g.explodeAt(38.2, 0.9, 57.6, { radius: 8.5, power: 150 });
    await sleep(1900);
    record('红色油桶连锁引爆', b1.dead && b2.dead && g.game.stats.chainDetonations - chainBefore >= 2,
      'chainDelta=' + (g.game.stats.chainDetonations - chainBefore) + ' b1=' + b1.state + ' b2=' + b2.state);

    // --- 超时结算 → 继续自由破坏 -------------------------------------------
    g.game.timeLeft = 0.4;
    g.game.timerRunning = true;
    await sleep(1000);
    record('倒计时归零 → 时间到结算', g.game.ended === true && g.game.victory === false &&
      !document.getElementById('result-overlay').classList.contains('hidden') &&
      document.getElementById('result-title').textContent === '时间到',
      'score=' + g.game.score + ' ended=' + g.game.ended);
    document.getElementById('btn-continue').click();
    await sleep(450);
    record('继续自由破坏', g.game.ended === false && g.game.freeRoam === true &&
      document.getElementById('result-overlay').classList.contains('hidden'),
      'freeRoam=' + g.game.freeRoam);

    // --- 达标胜利 ---------------------------------------------------------
    g.game.freeRoam = false;
    g.game.ended = false;
    g.game.victory = false;
    g.game.goalScore = g.game.score;
    g.forceStartTimer();
    g.game.timeLeft = 120;
    await sleep(600);
    record('积分达标 → 拆迁挑战完成', g.game.ended === true && g.game.victory === true &&
      document.getElementById('result-title').textContent === '拆迁挑战完成',
      'score=' + g.game.score + ' title=' + document.getElementById('result-title').textContent);

    // --- 武器升级：破坏积分阈值 → 武器效果 --------------------------------
    g.game.upgradeLevel = 1;
    g.weapon.resetForMatch(g.assets.upgrades.levels[0]);
    g.game.score = 0;
    g.addScore(1200);
    record('武器升级 Lv.2 快速装填', g.weapon.level === 2 && Math.abs(g.weapon.reloadSpeed - 1.4) < 0.001,
      'level=' + g.weapon.level + ' reloadSpeed=' + g.weapon.reloadSpeed);
    g.addScore(2800);
    const blast3 = g.weapon.getBlast();
    record('武器升级 Lv.3 高爆战斗部', g.weapon.level === 3 && blast3.radius > 10 && blast3.power > 170,
      'radius=' + blast3.radius + ' power=' + blast3.power);
    g.addScore(4000);
    record('武器升级 Lv.4 八发转轮', g.weapon.level === 4 && g.weapon.maxAmmo === 8 && g.weapon.ammo === 8 && g.weapon.auraSprite.visible === true,
      'maxAmmo=' + g.weapon.maxAmmo + ' aura=' + g.weapon.auraSprite.visible);
    g.addScore(6000);
    const blast5 = g.weapon.getBlast();
    record('武器升级 Lv.5 过载模式', g.weapon.level === 5 && g.weapon.cooldownMul < 0.85 && blast5.radius > 11 && blast5.power > 200,
      'radius=' + blast5.radius + ' power=' + blast5.power + ' cooldownMul=' + g.weapon.cooldownMul);

    window.removeEventListener('error', onError);
    g.game.goalScore = realGoal;
    const failed = checks.filter((c) => !c.ok).length;
    const report = {
      passed: checks.length - failed,
      failed: failed,
      checks: checks,
      errors: errors,
      elapsedMs: Math.round(performance.now() - t0),
      snapshot: g.snapshot(),
    };
    window.__SMOKE_REPORT__ = report;
    return report;
  };
})();
