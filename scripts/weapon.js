/* MGL-6 榴弹发射器：第一人称武器场景、JSON 动画、瞄准、装填、三档节奏、弹道与命中 */
(function () {
  'use strict';
  const CB = (window.CB = window.CB || {});
  const U = CB.U;

  const _v1 = new THREE.Vector3();
  const _v2 = new THREE.Vector3();
  const _v3 = new THREE.Vector3();

  class WeaponSystem {
    constructor(renderer, worldScene, worldCamera, player, materials, textures, assets, audio) {
      this.renderer = renderer;
      this.worldScene = worldScene;
      this.worldCamera = worldCamera;
      this.player = player;
      this.M = materials;
      this.T = textures;
      this.assets = assets;
      this.audio = audio;

      this.weaponScene = new THREE.Scene();
      this.weaponCamera = new THREE.PerspectiveCamera(58, 1, 0.01, 20);
      this.weaponCamera.position.set(0, 0, 0);

      this.active = false;
      this.held = false;
      this.world = CB._world || null;

      // --- ammo & fire rhythms -------------------------------------------
      this.maxAmmo = 6;
      this.ammo = 6;
      this.modes = [
        { id: 'single', name: '单发', desc: '稳定节奏 · 单发点射', cooldown: 0.62, burst: 1, interval: 0, auto: false },
        { id: 'burst', name: '三连发', desc: '三发速射 · 覆盖街区', cooldown: 1.08, burst: 3, interval: 0.11, auto: false },
        { id: 'rapid', name: '速射', desc: '按住连发 · 压制拆除', cooldown: 0.27, burst: 1, interval: 0, auto: true },
      ];
      this.modeIndex = 0;
      this.cooldown = 0;
      this.burstLeft = 0;
      this.burstTimer = 0;
      this.level = 1;
      this.reloadSpeed = 1.0;
      this.cooldownMul = 1.0;
      this.upgradePowerMul = 1.0;
      this.upgradeRadiusMul = 1.0;
      this.upgradeCfg = null;
      this.baseBlastRadius = assets.effects.explosion.radius;
      this.baseBlastPower = assets.effects.explosion.power;

      // --- reload state ---------------------------------------------------
      this.reloading = false;
      this.reloadTime = 0;
      this.reloadAmmoGiven = false;
      this.reloadDur = 2.05;

      // --- animation state ------------------------------------------------
      this.clips = (assets.animations.weapon && assets.animations.weapon.clips) || {};
      this.idleClip = this.clips.idle;
      this.fireClip = this.clips.fire;
      this.reloadClip = this.clips.reload;
      this.equipClip = this.clips.equip;
      this.fireActive = false;
      this.fireTime = 0;
      this.fireDur = this.fireClip ? this.fireClip.duration : 0.42;
      this.equipActive = false;
      this.equipTime = 0;
      this.equipDur = this.equipClip ? this.equipClip.duration : 0.55;
      this.idleTime = 0;

      // --- transforms -----------------------------------------------------
      this.hipPos = new THREE.Vector3(0.33, -0.29, -0.82);
      this.hipRot = new THREE.Vector3(0.035, 0.11, 0.012);
      this.adsPos = new THREE.Vector3(0.0, -0.1284, -0.68);
      this.adsRot = new THREE.Vector3(0.0, 0.0, 0.0);
      this.modelScale = 0.60;
      this.swayX = 0;
      this.swayY = 0;
      this.lastYaw = player.yaw;
      this.lastPitch = player.pitch;
      this.weaponClock = 0;

      // --- camera FOV -----------------------------------------------------
      this.baseFov = 74;
      this.adsFov = 51;
      this._lastFov = this.baseFov;

      // --- projectiles ----------------------------------------------------
      this.projectiles = [];
      this.projectileSpeed = 52;
      this.projectileGravity = -6.0;
      this.projectileFuse = 4.2;
      this.onImpact = null; // (point, directObject) => void
      this.onFire = null;
      this.onModeChange = null;
      this.onReloadStart = null;
      this.onReloadDone = null;

      this.buildViewModel();
      this.buildProjectileAssets();
      this.applyUpgrade(assets.upgrades && assets.upgrades.levels ? assets.upgrades.levels[0] : null);
      this.resize(this.renderer.domElement.clientWidth / this.renderer.domElement.clientHeight || 16 / 9);
    }

    // ---------------------------------------------------------------------
    // View model assembly
    // ---------------------------------------------------------------------
    buildViewModel() {
      const ws = this.weaponScene;
      ws.add(new THREE.AmbientLight(0xffffff, 0.82));
      const key = new THREE.DirectionalLight(0xfff1d0, 1.35);
      key.position.set(1.6, 2.4, 1.8);
      ws.add(key);
      const rim = new THREE.DirectionalLight(0x86c9ff, 0.7);
      rim.position.set(-2.0, 0.6, 0.6);
      ws.add(rim);

      const model = this.assets.models.weapon;
      const built = this.factoryBuild(model);
      this.weaponGroup = built.group;
      this.weaponGroup.scale.setScalar(this.modelScale);
      this.weaponGroup.position.copy(this.hipPos);
      this.weaponGroup.rotation.set(this.hipRot.x, this.hipRot.y, this.hipRot.z);
      ws.add(this.weaponGroup);
      this.weaponParts = built.parts;
      this.weaponPartsByName = built.partsByName;
      this.handParts = built.parts.filter((p) => p.userData.materialKey === 'glove');

      // Pivot the revolving drum/chambers so the drum can spin on reload.
      const pivotPos = new THREE.Vector3(0, -0.015, -0.02);
      this.drumPivot = new THREE.Group();
      this.drumPivot.position.copy(pivotPos);
      this.weaponGroup.add(this.drumPivot);
      const drumNames = ['drum', 'drum_front', 'drum_band', 'drum_axle', 'chamber_1', 'chamber_2', 'chamber_3', 'chamber_4', 'chamber_5', 'chamber_6'];
      drumNames.forEach((name) => {
        const part = this.weaponPartsByName[name];
        if (part) {
          this.weaponGroup.remove(part);
          part.position.sub(pivotPos);
          this.drumPivot.add(part);
        }
      });

      // Muzzle flash sprite (hidden until shot)
      const anchors = model.anchors || {};
      const muzzle = anchors.muzzle || [0, 0.055, -0.92];
      this.muzzlePos = new THREE.Vector3(muzzle[0], muzzle[1], muzzle[2]);
      const mat = new THREE.SpriteMaterial({
        map: this.T.muzzle, color: new THREE.Color('#fff4d2'), transparent: true,
        blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, opacity: 1,
      });
      this.muzzleFlash = new THREE.Sprite(mat);
      this.muzzleFlash.position.copy(this.muzzlePos);
      this.muzzleFlash.scale.set(0.78, 0.78, 1);
      this.muzzleFlash.visible = false;
      this.muzzleFlash.renderOrder = 30;
      this.weaponGroup.add(this.muzzleFlash);
      this.muzzleTimer = 0;

      // Warm ejection glow near the drum (subtle, only visible briefly on fire)
      this.ejectGlow = new THREE.Sprite(this.M.makeSpriteMaterial('glow', '#ffc46a', true, 0.0));
      this.ejectGlow.position.set(0.11, -0.02, -0.08);
      this.ejectGlow.scale.set(0.25, 0.25, 1);
      this.weaponGroup.add(this.ejectGlow);
      this.ejectTimer = 0;

      // Upgrade aura (visible from Lv.4 / 八发转轮 onward)
      this.auraSprite = new THREE.Sprite(this.M.makeSpriteMaterial('glow', '#7fe7ff', true, 0.0));
      this.auraSprite.position.set(0, 0.02, -0.18);
      this.auraSprite.scale.set(0.44, 0.3, 1);
      this.auraSprite.visible = false;
      this.auraSprite.renderOrder = 15;
      this.weaponGroup.add(this.auraSprite);
    }

    factoryBuild(model) {
      // ModelFactory is attached lazily by main before WeaponSystem construction.
      return CB._modelFactory.build(model, { viewmodel: true });
    }

    buildProjectileAssets() {
      this.projGeo = new THREE.SphereGeometry(0.11, 10, 8);
      this.projMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffe1a0') });
      this.projGlowMat = this.M.makeSpriteMaterial('glow', '#ffae4a', true, 0.95);
      this.trailMat = new THREE.LineBasicMaterial({
        color: new THREE.Color('#ffb347'), transparent: true, opacity: 0.7,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      this.trailMax = 12;
    }

    /** Apply one level from effects/weapons.upgrade.json. */
    applyUpgrade(cfg) {
      if (!cfg) return;
      const prevMax = this.maxAmmo;
      this.upgradeCfg = cfg;
      this.level = cfg.level || 1;
      this.maxAmmo = cfg.maxAmmo || 6;
      this.reloadSpeed = cfg.reloadSpeed || 1;
      this.cooldownMul = cfg.cooldownMul || 1;
      this.upgradePowerMul = cfg.damageMul || 1;
      this.upgradeRadiusMul = cfg.radiusMul || 1;
      if (this.maxAmmo > prevMax) {
        this.ammo = Math.min(this.maxAmmo, this.ammo + (this.maxAmmo - prevMax));
      }
      this.ammo = Math.min(this.ammo, this.maxAmmo);
      if (this.muzzleFlash && cfg.flashColor) this.muzzleFlash.material.color.set(cfg.flashColor);
      if (this.ejectGlow && cfg.flashColor) this.ejectGlow.material.color.set(cfg.flashColor);
      if (this.auraSprite) {
        this.auraSprite.visible = !!cfg.aura;
        if (cfg.aura) this.auraSprite.material.color.set(this.level >= 5 ? '#b5f8ff' : '#7fe7ff');
      }
      this._lastMaxAmmo = this.maxAmmo;
    }

    /** Current blast values after upgrade multipliers. */
    getBlast() {
      return {
        radius: this.baseBlastRadius * this.upgradeRadiusMul,
        power: this.baseBlastPower * this.upgradePowerMul,
      };
    }

    /** Reset transient weapon state for a fresh match. */
    resetForMatch(baseCfg) {
      this.reloading = false;
      this.reloadTime = 0;
      this.reloadAmmoGiven = false;
      this.cooldown = 0;
      this.burstLeft = 0;
      this.burstTimer = 0;
      this.fireActive = false;
      this.equipActive = false;
      this.drumPivot.rotation.z = 0;
      this.maxAmmo = 6;
      this.ammo = 6;
      this.applyUpgrade(baseCfg);
    }

    // ---------------------------------------------------------------------
    // Public controls
    // ---------------------------------------------------------------------
    setActive(active) {
      this.active = !!active;
      if (active) {
        this.equipActive = true;
        this.equipTime = 0;
        this.cooldown = 0.1;
      } else {
        this.held = false;
      }
    }

    triggerDown() {
      this.held = true;
      if (!this.active || this.reloading) return;
      if (this.cooldown > 0) return;
      if (this.ammo <= 0) { this.startReload(); return; }
      const mode = this.modes[this.modeIndex];
      if (mode.burst > 1) {
        if (this.burstLeft > 0) return;
        this.burstLeft = mode.burst - 1;
        this.burstTimer = mode.interval * this.cooldownMul;
        this._shoot();
      } else {
        this._shoot();
      }
    }

    triggerUp() {
      this.held = false;
    }

    cycleMode() {
      this.setMode((this.modeIndex + 1) % this.modes.length);
    }

    setMode(index) {
      if (!this.active || this.reloading) return;
      const next = ((index % this.modes.length) + this.modes.length) % this.modes.length;
      if (next === this.modeIndex) return;
      this.modeIndex = next;
      this.burstLeft = 0;
      this._resetCooldownAtLeast(0.12);
      this.audio.play('mode_switch', { volume: 0.7, rate: 1.0 });
      if (this.onModeChange) this.onModeChange(this.getMode());
    }

    _resetCooldownAtLeast(v) {
      if (this.cooldown < v) this.cooldown = v;
    }

    startReload() {
      if (this.reloading || this.ammo >= this.maxAmmo || !this.active) return;
      this.reloading = true;
      this.reloadTime = 0;
      this.reloadAmmoGiven = false;
      this.reloadDur = this.reloadClip ? this.reloadClip.duration : 2.05;
      this.burstLeft = 0;
      this.fireActive = false;
      this.audio.play('reload', { volume: 0.85, rate: this.reloadSpeed });
      if (this.onReloadStart) this.onReloadStart();
    }

    getMode() {
      return this.modes[this.modeIndex];
    }

    getState() {
      return {
        ammo: this.ammo,
        maxAmmo: this.maxAmmo,
        mode: this.getMode(),
        modeIndex: this.modeIndex,
        reloading: this.reloading,
        reloadProgress: this.reloading ? U.clamp(this.reloadTime / this.reloadDur, 0, 1) : 0,
        cooldown: this.cooldown,
        level: this.level,
        levelName: this.upgradeCfg ? this.upgradeCfg.name : '',
        blastRadius: +(this.baseBlastRadius * this.upgradeRadiusMul).toFixed(2),
        blastPower: +(this.baseBlastPower * this.upgradePowerMul).toFixed(1),
        reloadSpeed: this.reloadSpeed,
        cooldownMul: this.cooldownMul,
        aimBlend: this.player.aimBlend,
        burstLeft: this.burstLeft,
        active: this.active,
        projectiles: this.projectiles.length,
      };
    }

    resize(aspect) {
      this.weaponCamera.aspect = aspect;
      this.weaponCamera.updateProjectionMatrix();
    }

    // ---------------------------------------------------------------------
    // Firing
    // ---------------------------------------------------------------------
    _shoot() {
      if (!this.active || this.reloading) return false;
      if (this.ammo <= 0) { this.startReload(); return false; }
      const mode = this.getMode();
      this.ammo--;
      this.cooldown = mode.cooldown * this.cooldownMul;
      this.fireActive = true;
      this.fireTime = 0;
      this.equipActive = false;
      this.muzzleTimer = 0.07;
      this.ejectTimer = 0.12;
      this.muzzleFlash.visible = true;
      this.muzzleFlash.material.rotation = U.rand(0, U.TAU);
      const ms = U.rand(0.64, 0.9);
      this.muzzleFlash.scale.set(ms, ms, 1);
      this.audio.play('fire_launcher', { volume: 0.88, rate: U.rand(0.94, 1.06) });

      // Ballistic launch from the camera's forward ray so the crosshair is truthful.
      const camPos = this.worldCamera.position;
      const fwd = this.player.getForward(new THREE.Vector3());
      const right = _v1.crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
      const spread = (1 - this.player.aimBlend) * 0.0045 + 0.0012;
      fwd.x += U.rand(-spread, spread);
      fwd.y += U.rand(-spread, spread);
      fwd.z += U.rand(-spread, spread);
      fwd.normalize();
      const origin = camPos.clone().addScaledVector(fwd, 0.78).addScaledVector(right, 0.035);
      origin.y -= 0.03;
      this.spawnProjectile(origin, fwd.multiplyScalar(this.projectileSpeed));

      if (this.onFire) this.onFire();
      return true;
    }

    spawnProjectile(origin, velocity) {
      const group = new THREE.Group();
      const ball = new THREE.Mesh(this.projGeo, this.projMat);
      group.add(ball);
      const glow = new THREE.Sprite(this.projGlowMat);
      glow.scale.set(0.9, 0.9, 1);
      group.add(glow);
      group.position.copy(origin);
      this.worldScene.add(group);

      const n = this.trailMax;
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        arr[i * 3] = origin.x; arr[i * 3 + 1] = origin.y; arr[i * 3 + 2] = origin.z;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const line = new THREE.Line(geo, this.trailMat);
      line.frustumCulled = false;
      line.renderOrder = 7;
      this.worldScene.add(line);

      const trail = [];
      for (let i = 0; i < n; i++) trail.push(origin.clone());
      this.projectiles.push({
        group, ball, line, geo,
        pos: origin.clone(), prev: origin.clone(), vel: velocity.clone(),
        age: 0, fuse: this.projectileFuse, trail, arr,
      });
    }

    removeProjectileAt(i) {
      const p = this.projectiles[i];
      if (!p) return;
      this.worldScene.remove(p.group);
      this.worldScene.remove(p.line);
      p.geo.dispose();
      this.projectiles.splice(i, 1);
    }

    _raycastProjectile(prev, next) {
      const seg = _v2.copy(next).sub(prev);
      let bestT = 1.0;
      let bestObj = null;
      let found = false;
      const list = this.world.destructibles;
      for (let i = 0; i < list.length; i++) {
        const d = list[i];
        if (d.dead || d.state >= 3 || d.noProjectile) continue;
        const hit = U.rayAABB(prev, seg, d.box, 1.0);
        if (hit && hit.t < bestT) {
          bestT = hit.t;
          bestObj = d;
          found = true;
        }
      }
      // Ground plane fallback
      if (next.y <= 0.07) {
        const denom = prev.y - next.y;
        const t = denom > 1e-6 ? (prev.y - 0.07) / denom : 0;
        if (t >= 0 && t <= 1 && t < bestT) {
          bestT = t;
          bestObj = null;
          found = true;
        }
      }
      if (!found) return null;
      const point = prev.clone().addScaledVector(seg, bestT);
      return { point, object: bestObj };
    }

    updateProjectiles(dt) {
      for (let i = this.projectiles.length - 1; i >= 0; i--) {
        const p = this.projectiles[i];
        p.age += dt;
        let hit = null;
        let remaining = dt;
        const sub = 0.012;
        let guard = 0;
        while (remaining > 1e-5 && guard < 8) {
          guard++;
          const step = Math.min(sub, remaining);
          remaining -= step;
          p.prev.copy(p.pos);
          p.vel.y += this.projectileGravity * step;
          p.pos.addScaledVector(p.vel, step);
          const res = this._raycastProjectile(p.prev, p.pos);
          if (res) { hit = res; break; }
        }
        if (!hit && p.age >= p.fuse) {
          const back = p.vel.clone().normalize().multiplyScalar(-0.2);
          hit = { point: p.pos.clone().add(back), object: null };
        }
        if (hit) {
          // Pull the blast slightly back toward the shooter so it never starts inside geometry.
          _v3.copy(p.pos).sub(p.prev);
          if (_v3.lengthSq() > 1e-8) _v3.normalize();
          const blast = hit.point.clone().addScaledVector(_v3, -0.14);
          blast.y = Math.max(0.12, blast.y);
          this.removeProjectileAt(i);
          if (this.onImpact) this.onImpact(blast, hit.object, hit.point);
          continue;
        }

        p.group.position.copy(p.pos);
        // trail history
        p.trail.unshift(p.pos.clone());
        p.trail.length = this.trailMax;
        for (let k = 0; k < this.trailMax; k++) {
          const q = p.trail[k];
          p.arr[k * 3] = q.x; p.arr[k * 3 + 1] = q.y; p.arr[k * 3 + 2] = q.z;
        }
        p.geo.attributes.position.needsUpdate = true;
      }
    }

    // ---------------------------------------------------------------------
    // Per-frame update (called by main)
    // ---------------------------------------------------------------------
    update(dt) {
      this.weaponClock += dt;

      // Temporary physics world reference
      if (!this.world) this.world = CB._world;

      // Timers
      this.cooldown = Math.max(0, this.cooldown - dt);
      if (this.muzzleTimer > 0) {
        this.muzzleTimer -= dt;
        if (this.muzzleTimer <= 0) this.muzzleFlash.visible = false;
      }
      if (this.ejectTimer > 0) {
        this.ejectTimer -= dt;
        this.ejectGlow.material.opacity = Math.max(0, this.ejectTimer / 0.12) * 0.55;
      } else {
        this.ejectGlow.material.opacity = 0;
      }
      if (this.auraSprite && this.auraSprite.visible) {
        const pulse = 0.22 + 0.09 * Math.sin(this.weaponClock * 5.2) + (this.level >= 5 ? 0.07 : 0);
        this.auraSprite.material.opacity = pulse;
        const s = 0.44 + 0.03 * Math.sin(this.weaponClock * 4.1);
        this.auraSprite.scale.set(s, s * 0.68, 1);
      }

      // Reload timeline
      if (this.reloading) {
        this.reloadTime += dt * this.reloadSpeed;
        if (!this.reloadAmmoGiven && this.reloadTime >= 1.45) {
          this.reloadAmmoGiven = true;
          this.ammo = this.maxAmmo;
        }
        const t = this.reloadTime;
        let spin = 0;
        if (t > 0.66 && t < 1.44) {
          const k = U.easeOutCubic((t - 0.66) / 0.78);
          spin = k * Math.PI * 4;
        }
        this.drumPivot.rotation.z = spin;
        if (this.reloadTime >= this.reloadDur) {
          this.reloading = false;
          this.reloadTime = 0;
          this.drumPivot.rotation.z = 0;
          if (this.ammo > this.maxAmmo) this.ammo = this.maxAmmo;
          if (this.onReloadDone) this.onReloadDone();
        }
      } else {
        this.drumPivot.rotation.z = 0;
      }

      // Burst / automatic fire while active
      if (this.active && !this.reloading) {
        const mode = this.getMode();
        if (mode.burst > 1 && this.burstLeft > 0) {
          this.burstTimer -= dt;
          if (this.burstTimer <= 0) {
            if (this.ammo > 0) {
              this._shoot();
              this.burstLeft--;
              this.burstTimer = mode.interval * this.cooldownMul;
            } else {
              this.burstLeft = 0;
              this.startReload();
            }
          }
        } else if (mode.auto && this.held && this.cooldown <= 0 && this.burstLeft <= 0) {
          if (this.ammo > 0) this._shoot();
          else this.startReload();
        }
      }

      // Clip timers
      if (this.fireActive) {
        this.fireTime += dt;
        if (this.fireTime >= this.fireDur) this.fireActive = false;
      }
      if (this.equipActive) {
        this.equipTime += dt;
        if (this.equipTime >= this.equipDur) this.equipActive = false;
      }

      // Projectiles keep flying even if the game is momentarily not accepting input
      this.updateProjectiles(dt);

      // -----------------------------------------------------------------
      // Compose view-model transform
      // -----------------------------------------------------------------
      const aim = this.player.aimBlend;
      const basePos = _v1.copy(this.hipPos).lerp(this.adsPos, aim);
      const baseRotX = U.lerp(this.hipRot.x, this.adsRot.x, aim);
      const baseRotY = U.lerp(this.hipRot.y, this.adsRot.y, aim);
      const baseRotZ = U.lerp(this.hipRot.z, this.adsRot.z, aim);

      // Additive clip offsets
      let offPos = [0, 0, 0];
      let offRot = [0, 0, 0];
      if (this.equipActive && this.equipClip) {
        const s = U.sampleClip(this.equipClip, this.equipTime);
        offPos = s.pos; offRot = s.rot;
      } else if (this.reloading && this.reloadClip) {
        const s = U.sampleClip(this.reloadClip, this.reloadTime);
        offPos = s.pos; offRot = s.rot;
      } else if (this.fireActive && this.fireClip) {
        const s = U.sampleClip(this.fireClip, this.fireTime);
        offPos = s.pos; offRot = s.rot;
      } else if (this.idleClip) {
        this.idleTime = (this.idleTime + dt) % this.idleClip.duration;
        const s = U.sampleClip(this.idleClip, this.idleTime);
        offPos = s.pos; offRot = s.rot;
      }

      // Weapon sway from look delta
      const yawDelta = Math.atan2(Math.sin(this.player.yaw - this.lastYaw), Math.cos(this.player.yaw - this.lastYaw));
      const pitchDelta = this.player.pitch - this.lastPitch;
      this.lastYaw = this.player.yaw;
      this.lastPitch = this.player.pitch;
      this.swayX = U.damp(this.swayX, U.clamp(yawDelta * 6.0, -0.035, 0.035), 10, dt);
      this.swayY = U.damp(this.swayY, U.clamp(pitchDelta * 6.0, -0.03, 0.03), 10, dt);

      // Walk bob
      const speed = Math.hypot(this.player.vel.x, this.player.vel.z);
      const bobAmt = U.clamp(speed / 5.0, 0, 1) * (1 - aim * 0.72) * (this.player.onGround ? 1 : 0.3);
      const bobX = Math.sin(this.player.walkTime * 0.5) * 0.009 * bobAmt;
      const bobY = Math.abs(Math.cos(this.player.walkTime * 0.5)) * 0.008 * bobAmt;
      const bobRoll = Math.sin(this.player.walkTime * 0.5) * 0.006 * bobAmt;

      this.weaponGroup.position.set(
        basePos.x + offPos[0] + bobX - this.swayX * 0.35,
        basePos.y + offPos[1] + bobY + this.swayY * 0.1,
        basePos.z + offPos[2]
      );
      this.weaponGroup.rotation.set(
        baseRotX + offRot[0] + this.swayY,
        baseRotY + offRot[1] + this.swayX,
        baseRotZ + offRot[2] + bobRoll - this.swayX * 0.5
      );

      // In ADS the blocky gloved hands would crowd the sight picture; hide them.
      const handsVisible = aim < 0.62;
      if (this.handParts) {
        for (let i = 0; i < this.handParts.length; i++) this.handParts[i].visible = handsVisible;
      }

      // FOV zoom
      const targetFov = U.lerp(this.baseFov, this.adsFov, aim);
      if (Math.abs(targetFov - this._lastFov) > 0.01) {
        this._lastFov = targetFov;
        this.worldCamera.fov = targetFov;
        this.worldCamera.updateProjectionMatrix();
      }
    }
  }

  CB.WeaponSystem = WeaponSystem;
})();
