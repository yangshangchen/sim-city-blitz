/* 特效系统：爆炸火球、烟尘、碎片、冲击波、水柱、坍塌与镜头震动 */
(function () {
  'use strict';
  const CB = (window.CB = window.CB || {});
  const U = CB.U;

  const tmpV = new THREE.Vector3();
  const tmpV2 = new THREE.Vector3();
  const _fallBox = new THREE.Box3();

  class EffectSystem {
    constructor(scene, textures, materials, explosionCfg, destructionCfg, audio) {
      this.scene = scene;
      this.tex = textures;
      this.lib = materials;
      this.exCfg = explosionCfg;
      this.deCfg = destructionCfg;
      this.audio = audio;

      this.particles = [];
      this.debris = [];
      this.falling = [];
      this.tweens = [];
      this.decals = [];
      this.lights = [];
      this.smokeEmitters = [];
      this.waterJets = new Map();
      this.shake = 0;
      this.time = 0;

      this.maxParticles = 620;
      this.maxDebris = 420;
      this.maxDecals = 72;

      this.unitBox = new THREE.BoxGeometry(1, 1, 1);
      this.unitTetra = new THREE.IcosahedronGeometry(0.58, 0);
      this.unitPlane = new THREE.PlaneGeometry(1, 1);
      this.scorchGeo = new THREE.PlaneGeometry(1, 1);
    }

    // ---------------------------------------------------------------------
    // Generic sprites
    // ---------------------------------------------------------------------
    spawnParticle(o) {
      const mat = this.lib.makeSpriteMaterial(o.tex, o.color || '#ffffff', !!o.additive, 1);
      const sprite = new THREE.Sprite(mat);
      sprite.position.copy(o.pos);
      const s0 = o.size0 === undefined ? 1 : o.size0;
      sprite.scale.set(s0, s0, 1);
      sprite.material.rotation = o.rotation || 0;
      sprite.renderOrder = o.additive ? 8 : 5;
      if (o.delay) sprite.visible = false;
      this.scene.add(sprite);
      const p = {
        sprite,
        vel: (o.vel || new THREE.Vector3()).clone(),
        gravity: o.gravity || 0,
        drag: o.drag || 0,
        age: 0,
        delay: o.delay || 0,
        life: o.life || 1,
        size0: s0,
        size1: o.size1 === undefined ? s0 : o.size1,
        opacity: o.opacity === undefined ? 1 : o.opacity,
        fadeIn: o.fadeIn || 0,
        fadeOutStart: o.fadeOutStart === undefined ? 0.55 : o.fadeOutStart,
        angularVel: o.angularVel || 0,
        growMode: o.growMode || 'grow', // grow | shrink | constant
        settleY: o.settleY,
      };
      this.particles.push(p);
      if (this.particles.length > this.maxParticles) {
        this.removeParticleAt(0);
      }
      return p;
    }

    removeParticleAt(i) {
      const p = this.particles[i];
      if (!p) return;
      this.scene.remove(p.sprite);
      if (p.sprite.material) p.sprite.material.dispose();
      this.particles.splice(i, 1);
    }

    // ---------------------------------------------------------------------
    // Debris chunks
    // ---------------------------------------------------------------------
    spawnDebrisChunk(pos, matKey, size, vel, angVel) {
      const material = this.lib.main.debris[matKey] || this.lib.main.debris.concrete;
      const useTetra = U.chance(0.35) && matKey !== 'glass';
      const mesh = new THREE.Mesh(useTetra ? this.unitTetra : this.unitBox, material);
      const sy = size * U.rand(0.55, 1.15);
      mesh.scale.set(size * U.rand(0.65, 1.3), sy, size * U.rand(0.65, 1.3));
      mesh.position.copy(pos);
      mesh.rotation.set(U.rand(0, 6.28), U.rand(0, 6.28), U.rand(0, 6.28));
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.userData.halfY = useTetra ? sy * 0.58 : sy * 0.5;
      this.scene.add(mesh);
      this.debris.push({
        mesh,
        vel: vel ? vel.clone() : new THREE.Vector3(),
        ang: angVel || new THREE.Vector3(U.rand(-9, 9), U.rand(-9, 9), U.rand(-9, 9)),
        settled: false,
        age: 0,
        bounces: 0,
      });
      if (this.debris.length > this.maxDebris) {
        this.removeDebrisAt(0);
      }
    }

    removeDebrisAt(i) {
      const d = this.debris[i];
      if (!d) return;
      this.scene.remove(d.mesh);
      this.debris.splice(i, 1);
    }

    spawnDebrisBurst(center, count, opts) {
      opts = opts || {};
      const mats = opts.matKeys || ['concrete', 'concreteDark', 'brick', 'glass'];
      const smin = opts.speedMin === undefined ? 4 : opts.speedMin;
      const smax = opts.speedMax === undefined ? 13 : opts.speedMax;
      const zmin = opts.sizeMin === undefined ? 0.12 : opts.sizeMin;
      const zmax = opts.sizeMax === undefined ? 0.6 : opts.sizeMax;
      for (let i = 0; i < count; i++) {
        const a = U.rand(0, Math.PI * 2);
        const el = U.rand(-0.15, 1.15);
        const dir = new THREE.Vector3(Math.cos(a) * Math.cos(el), Math.sin(el) + (opts.upBias || 0.25), Math.sin(a) * Math.cos(el)).normalize();
        const speed = U.rand(smin, smax);
        const p = center.clone().addScaledVector(dir, U.rand(0.2, opts.spread || 1.0));
        p.y = Math.max(0.12, p.y);
        const v = dir.multiplyScalar(speed);
        this.spawnDebrisChunk(p, U.pick(mats), U.rand(zmin, zmax), v);
      }
    }

    // ---------------------------------------------------------------------
    // Dropping whole objects (building floors, canopies, overpass sections)
    // ---------------------------------------------------------------------
    dropObject(object, opts) {
      opts = opts || {};
      this.scene.attach(object);
      if (opts.randomYaw) object.userData.settleYaw = U.rand(0, Math.PI * 2);
      this.falling.push({
        object,
        vel: (opts.velocity || new THREE.Vector3()).clone(),
        ang: (opts.angularVelocity || new THREE.Vector3(U.rand(-1.4, 1.4), U.rand(-0.7, 0.7), U.rand(-1.4, 1.4))).clone(),
        gravity: opts.gravity === undefined ? this.deCfg.building.moduleGravity : opts.gravity,
        groundOffset: opts.groundOffset === undefined ? 0.2 : opts.groundOffset,
        allowBounce: !!opts.allowBounce,
        lowProfile: !!opts.lowProfile,
        snapFlat: !!opts.snapFlat,
        bounces: 0,
        settled: false,
        age: 0,
        lastImpact: 0,
        dust: opts.dust !== false,
        color: opts.color || '#8e877b',
        onSettle: opts.onSettle,
      });
    }

    /**
     * Settle a tumbling box-like object on its lowest possible face so rubble
     * lies on the ground instead of balancing on a corner several metres up.
     */
    settleLowProfile(obj) {
      const yaw = obj.userData.settleYaw !== undefined ? obj.userData.settleYaw : obj.rotation.y;
      const candidates = [
        [0, yaw, 0],
        [Math.PI / 2, yaw, 0],
        [-Math.PI / 2, yaw, 0],
        [0, yaw, Math.PI / 2],
        [0, yaw, -Math.PI / 2],
        [Math.PI, yaw, 0],
      ];
      let best = candidates[0];
      let bestH = Infinity;
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        obj.rotation.set(c[0], c[1], c[2]);
        obj.updateMatrixWorld(true);
        _fallBox.setFromObject(obj);
        const h = _fallBox.max.y - _fallBox.min.y;
        if (h < bestH - 0.01) {
          bestH = h;
          best = c;
        }
      }
      obj.rotation.set(best[0], best[1], best[2]);
      obj.updateMatrixWorld(true);
      _fallBox.setFromObject(obj);
      obj.position.y += 0.04 - _fallBox.min.y;
    }

    settleSnapFlat(obj) {
      const step = Math.PI / 2;
      obj.rotation.x = Math.round(obj.rotation.x / step) * step;
      obj.rotation.y = Math.round(obj.rotation.y / step) * step;
      obj.rotation.z = Math.round(obj.rotation.z / step) * step;
      obj.updateMatrixWorld(true);
      _fallBox.setFromObject(obj);
      obj.position.y += 0.04 - _fallBox.min.y;
    }

    // ---------------------------------------------------------------------
    // Rotation / motion tweens for toppling trees, lamps, billboards
    // ---------------------------------------------------------------------
    addTween(t) {
      this.tweens.push(Object.assign({ age: 0, delay: 0, ease: (x) => x }, t));
    }

    topple(object, axis, angle, duration, opts) {
      opts = opts || {};
      const from = { x: object.rotation.x, y: object.rotation.y, z: object.rotation.z };
      const to = { x: from.x, y: from.y, z: from.z };
      to[axis] += angle;
      this.addTween({
        object,
        fromRot: from,
        toRot: to,
        duration: duration || 0.9,
        delay: opts.delay || 0,
        ease: (t) => t * t * (opts.easePow || 1.6),
        onDone: opts.onDone,
      });
    }

    // ---------------------------------------------------------------------
    // Smoke & fire columns, water jets
    // ---------------------------------------------------------------------
    spawnSmokeColumn(pos, duration, rate, opts) {
      return this.addSmokeColumn(pos, duration, rate, opts);
    }

    addSmokeColumn(pos, duration, rate, opts) {
      opts = opts || {};
      this.smokeEmitters.push({
        pos: pos.clone(),
        remaining: duration,
        rate: rate || 5,
        acc: Math.random(),
        colors: opts.colors || ['#4b4845', '#5c5751', '#6f6962'],
        size: opts.size || 2.2,
        rise: opts.rise || 1.6,
        spread: opts.spread === undefined ? 0.8 : opts.spread,
        fire: !!opts.fire,
        fireColors: ['#ffb347', '#ff7a22', '#ffd36a'],
        opacity: opts.opacity === undefined ? 0.62 : opts.opacity,
      });
    }

    setWaterJet(id, pos, rate) {
      if (!rate || rate <= 0) {
        this.waterJets.delete(id);
        return;
      }
      this.waterJets.set(id, {
        pos: pos.clone(),
        rate,
        acc: Math.random(),
        power: 1,
      });
    }

    // ---------------------------------------------------------------------
    // Decals
    // ---------------------------------------------------------------------
    addDecal(mesh) {
      this.scene.add(mesh);
      this.decals.push({ mesh, age: 0 });
      if (this.decals.length > this.maxDecals) {
        const old = this.decals.shift();
        this.scene.remove(old.mesh);
      }
      return mesh;
    }

    addGroundScorch(pos, size, rotation) {
      const mesh = new THREE.Mesh(this.scorchGeo, this.lib.main.scorchDecal);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = rotation === undefined ? U.rand(0, 6.28) : rotation;
      mesh.position.set(pos.x, Math.max(0.072, pos.y), pos.z);
      mesh.scale.set(size, size, 1);
      mesh.renderOrder = 2;
      return this.addDecal(mesh);
    }

    addWallDecal(point, normal, kind, size) {
      const mat = kind === 'crack' ? this.lib.main.crackDecal : this.lib.main.scorchDecal;
      const mesh = new THREE.Mesh(this.unitPlane, mat);
      mesh.position.copy(point).addScaledVector(normal, kind === 'crack' ? 0.09 : 0.065);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal.clone().normalize());
      mesh.rotateZ(U.rand(0, 6.28));
      mesh.scale.set(size, size, 1);
      mesh.renderOrder = 3;
      this.scene.add(mesh);
      return mesh;
    }

    removeDecal(mesh) {
      if (!mesh) return;
      this.scene.remove(mesh);
      const i = this.decals.findIndex((d) => d.mesh === mesh);
      if (i >= 0) this.decals.splice(i, 1);
    }

    // ---------------------------------------------------------------------
    // Explosion visual core
    // ---------------------------------------------------------------------
    explodeVisual(center, radius, opts) {
      opts = opts || {};
      const cfg = this.exCfg;
      const c = center.clone();
      const isChain = !!opts.chain;
      const scale = opts.visualScale || 1;

      // Camera shake
      this.shake = Math.max(this.shake, cfg.cameraShake * scale * (opts.shakeMul || 1));

      // White-hot flash sprites
      for (let i = 0; i < (cfg.flash.count || 2); i++) {
        const pos = c.clone().add(new THREE.Vector3(U.rand(-0.6, 0.6), U.rand(0.2, 1.2), U.rand(-0.6, 0.6)));
        this.spawnParticle({
          tex: 'glow', color: cfg.flash.color, pos,
          vel: new THREE.Vector3(U.rand(-1, 1), U.rand(0.2, 1.4), U.rand(-1, 1)),
          size0: cfg.flash.size[0] * 0.55 * scale, size1: cfg.flash.size[1] * scale,
          life: cfg.flash.life, gravity: 0, drag: 1.5, opacity: 0.95,
          additive: true, fadeIn: 0.02, fadeOutStart: 0.12,
        });
      }

      // Fireball cluster
      const fb = cfg.fireballs;
      const fireCount = Math.round(fb.count * (isChain ? 0.85 : 1));
      for (let i = 0; i < fireCount; i++) {
        const dir = randomUnitSphere();
        const pos = c.clone().addScaledVector(dir, U.rand(0.2, 1.3));
        const speed = U.rand(fb.speedMin, fb.speedMax);
        const vel = dir.clone().multiplyScalar(speed).add(new THREE.Vector3(0, U.rand(0.5, 2.0), 0));
        this.spawnParticle({
          tex: 'fire', color: U.pick(fb.colors), pos, vel,
          size0: U.rand(fb.sizeMin * 0.45, fb.sizeMin) * scale,
          size1: U.rand(fb.sizeMax * 0.8, fb.sizeMax) * scale,
          life: U.rand(fb.lifeMin, fb.lifeMax),
          gravity: 1.4, drag: 2.1, opacity: 0.95, additive: true,
          fadeIn: 0.04, fadeOutStart: 0.34, angularVel: U.rand(-1.5, 1.5),
        });
      }

      // Rolling smoke
      const sm = cfg.smoke;
      const smokeCount = Math.round(sm.count * (isChain ? 0.9 : 1));
      for (let i = 0; i < smokeCount; i++) {
        const dir = randomUnitSphere();
        dir.y = Math.abs(dir.y) * 0.9 + 0.12;
        dir.normalize();
        const pos = c.clone().addScaledVector(dir, U.rand(0.4, 1.8));
        pos.y = Math.max(0.35, pos.y);
        const vel = dir.clone().multiplyScalar(U.rand(sm.speedMin, sm.speedMax));
        vel.y += U.rand(0.6, 1.8);
        this.spawnParticle({
          tex: 'smoke', color: U.pick(sm.colors), pos, vel,
          size0: U.rand(sm.sizeMin * 0.55, sm.sizeMin) * scale,
          size1: U.rand(sm.sizeMax * 0.85, sm.sizeMax) * scale,
          life: U.rand(sm.lifeMin, sm.lifeMax),
          gravity: 0.45, drag: 1.0, opacity: 0.66,
          fadeIn: 0.12, fadeOutStart: 0.46, angularVel: U.rand(-0.5, 0.5),
          delay: U.rand(0, 0.08),
        });
      }

      // Sparks
      const sp = cfg.sparks;
      for (let i = 0; i < sp.count; i++) {
        const dir = randomUnitSphere();
        dir.y = Math.abs(dir.y) * 0.8 + 0.1;
        dir.normalize();
        const pos = c.clone().addScaledVector(dir, U.rand(0.1, 0.7));
        const vel = dir.clone().multiplyScalar(U.rand(sp.speedMin, sp.speedMax));
        this.spawnParticle({
          tex: 'spark', color: '#ffd58a', pos, vel,
          size0: U.rand(sp.sizeMin, sp.sizeMax), size1: 0.02,
          life: U.rand(sp.lifeMin, sp.lifeMax),
          gravity: sp.gravity, drag: 0.2, opacity: 1, additive: true,
          fadeIn: 0, fadeOutStart: 0.42, growMode: 'shrink',
          angularVel: U.rand(-5, 5),
        });
      }

      // Shockwave ring
      this.spawnParticle({
        tex: 'ring', color: '#ffe7bd', pos: c.clone().add(new THREE.Vector3(0, 0.4, 0)),
        vel: new THREE.Vector3(), size0: 1.3, size1: radius * 2.7,
        life: cfg.shockwave.life, gravity: 0, drag: 0, opacity: 0.82,
        additive: true, fadeIn: 0.01, fadeOutStart: 0.12,
      });

      // Physical debris burst
      this.spawnDebrisBurst(c, cfg.debris.count, {
        matKeys: ['concrete', 'concreteDark', 'asphalt', 'metal', 'asphalt'],
        speedMin: cfg.debris.speedMin, speedMax: cfg.debris.speedMax,
        sizeMin: cfg.debris.sizeMin, sizeMax: cfg.debris.sizeMax, upBias: 0.35,
      });

      // Dynamic light
      const lc = cfg.light;
      const light = new THREE.PointLight(lc.color, lc.intensity * scale, lc.distance, 2);
      light.position.copy(c).add(new THREE.Vector3(0, 1.0, 0));
      this.scene.add(light);
      this.lights.push({ light, age: 0, life: lc.life, intensity: lc.intensity * scale });
      while (this.lights.length > 5) {
        const old = this.lights.shift();
        this.scene.remove(old.light);
      }

      // Scorch mark on the ground if near it
      if (c.y < 2.6 || opts.forceGroundScorch) {
        const sz = U.rand(cfg.scorch.sizeMin, cfg.scorch.sizeMax) * scale;
        this.addGroundScorch(new THREE.Vector3(c.x, 0.074, c.z), sz);
      }
    }

    spawnDustPuff(pos, size, count, color) {
      const n = count === undefined ? 6 : count;
      for (let i = 0; i < n; i++) {
        const a = U.rand(0, 6.28);
        const r = U.rand(0.1, 1.0);
        const pos2 = new THREE.Vector3(pos.x + Math.cos(a) * r, Math.max(0.25, pos.y + U.rand(0, 0.5)), pos.z + Math.sin(a) * r);
        const vel = new THREE.Vector3(Math.cos(a) * U.rand(0.5, 2.0), U.rand(0.4, 1.4), Math.sin(a) * U.rand(0.5, 2.0));
        this.spawnParticle({
          tex: 'smoke', color: color || '#a29a8c', pos: pos2, vel,
          size0: size * U.rand(0.5, 0.8), size1: size * U.rand(1.7, 2.6),
          life: U.rand(0.9, 1.9), gravity: 0.25, drag: 1.5, opacity: 0.5,
          fadeIn: 0.08, fadeOutStart: 0.45, angularVel: U.rand(-0.5, 0.5),
        });
      }
    }

    spawnLeafBurst(pos, count, palette) {
      palette = palette || ['#5fbf4d', '#83c94d', '#3e9f42', '#2e8440'];
      for (let i = 0; i < count; i++) {
        const dir = randomUnitSphere();
        dir.y = Math.abs(dir.y) * 0.9 + 0.15;
        dir.normalize();
        const p = pos.clone().add(new THREE.Vector3(U.rand(-1.2, 1.2), U.rand(-1.0, 0.8), U.rand(-1.2, 1.2)));
        const vel = dir.multiplyScalar(U.rand(1.8, 6.2));
        this.spawnParticle({
          tex: 'leaf', color: U.pick(palette), pos: p, vel,
          size0: U.rand(0.16, 0.36), size1: U.rand(0.15, 0.3),
          life: U.rand(1.5, 2.9), gravity: -3.2, drag: 1.6, opacity: 0.96,
          fadeIn: 0, fadeOutStart: 0.55, angularVel: U.rand(-4, 4),
        });
      }
    }

    spawnPetalBurst(pos, count, colors) {
      colors = colors || ['#ff9cbc', '#ffd1df', '#fff0bd', '#ffc84a'];
      for (let i = 0; i < count; i++) {
        const dir = randomUnitSphere();
        dir.y = Math.abs(dir.y) * 0.8 + 0.1;
        const p = pos.clone().add(new THREE.Vector3(U.rand(-1, 1), U.rand(0, 0.5), U.rand(-1, 1)));
        this.spawnParticle({
          tex: 'petal', color: U.pick(colors), pos: p, vel: dir.multiplyScalar(U.rand(1.4, 4.5)),
          size0: U.rand(0.10, 0.22), size1: U.rand(0.1, 0.2),
          life: U.rand(1.3, 2.4), gravity: -2.4, drag: 1.8, opacity: 0.95,
          fadeIn: 0, fadeOutStart: 0.55, angularVel: U.rand(-5, 5),
        });
      }
    }

    // ---------------------------------------------------------------------
    // Frame update
    // ---------------------------------------------------------------------
    update(dt) {
      this.time += dt;
      this.shake = Math.max(0, this.shake - dt * (1.2 + this.shake * 2.2));

      // Sprites
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.age += dt;
        if (p.age < p.delay) continue;
        if (!p.sprite.visible) p.sprite.visible = true;
        const t = (p.age - p.delay) / p.life;
        if (t >= 1) { this.removeParticleAt(i); continue; }
        p.vel.y += p.gravity * dt;
        if (p.drag) p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
        p.sprite.position.addScaledVector(p.vel, dt);
        if (p.settleY !== undefined && p.sprite.position.y < p.settleY) {
          p.sprite.position.y = p.settleY;
          p.vel.set(0, 0, 0);
        }
        let s;
        if (p.growMode === 'shrink') s = U.lerp(p.size0, p.size1, t);
        else if (p.growMode === 'constant') s = p.size0;
        else s = U.lerp(p.size0, p.size1, U.easeOutCubic(t));
        p.sprite.scale.set(s, s, 1);
        let alpha = p.opacity;
        if (p.fadeIn > 0 && t < p.fadeIn) alpha *= t / p.fadeIn;
        if (t > p.fadeOutStart) alpha *= Math.max(0, 1 - (t - p.fadeOutStart) / (1 - p.fadeOutStart));
        p.sprite.material.opacity = alpha;
        if (p.angularVel) p.sprite.material.rotation += p.angularVel * dt;
      }

      // Debris chunks
      for (let i = this.debris.length - 1; i >= 0; i--) {
        const d = this.debris[i];
        d.age += dt;
        if (d.settled) continue;
        d.vel.y -= 17.0 * dt;
        d.mesh.position.addScaledVector(d.vel, dt);
        d.mesh.rotation.x += d.ang.x * dt;
        d.mesh.rotation.y += d.ang.y * dt;
        d.mesh.rotation.z += d.ang.z * dt;
        const floor = d.mesh.userData.halfY + 0.03;
        if (d.mesh.position.y <= floor) {
          d.mesh.position.y = floor;
          if (d.vel.y < -2.2 && d.bounces < 2) {
            d.vel.y *= -0.28;
            d.vel.x *= 0.62;
            d.vel.z *= 0.62;
            d.ang.multiplyScalar(0.55);
            d.bounces++;
          } else {
            d.vel.set(0, 0, 0);
            d.settled = true;
            // lay settled chunks a little flatter
            d.mesh.rotation.x = Math.round(d.mesh.rotation.x / Math.PI) * Math.PI * 0.5 + U.rand(-0.2, 0.2);
          }
        }
      }

      // Falling large objects
      for (let i = this.falling.length - 1; i >= 0; i--) {
        const f = this.falling[i];
        f.age += dt;
        if (f.settled) continue;
        f.vel.y -= f.gravity * dt;
        f.object.position.addScaledVector(f.vel, dt);
        f.object.rotation.x += f.ang.x * dt;
        f.object.rotation.y += f.ang.y * dt;
        f.object.rotation.z += f.ang.z * dt;
        // Ground contact from the object's actual world-space bounding box so
        // tilted wall panels, roof pieces and deck slabs rest on the surface.
        _fallBox.setFromObject(f.object);
        const penetration = 0.035 - _fallBox.min.y;
        if (penetration >= 0) {
          f.object.position.y += penetration;
          const impact = Math.abs(f.vel.y);
          if (f.allowBounce && f.bounces < 1 && impact > 5) {
            f.vel.y = impact * 0.16;
            f.vel.x *= 0.55;
            f.vel.z *= 0.55;
            f.ang.multiplyScalar(0.35);
            f.bounces++;
          } else {
            f.settled = true;
            f.vel.set(0, 0, 0);
            f.ang.set(0, 0, 0);
            if (f.lowProfile) this.settleLowProfile(f.object);
            else if (f.snapFlat) this.settleSnapFlat(f.object);
            if (f.dust) {
              this.spawnDustPuff(new THREE.Vector3(f.object.position.x, 0.5, f.object.position.z), 2.2, 6, f.color);
            }
            if (f.onSettle) f.onSettle(f.object, impact, f);
          }
        }
      }

      // Tweens (toppling)
      for (let i = this.tweens.length - 1; i >= 0; i--) {
        const tw = this.tweens[i];
        tw.age += dt;
        const local = tw.age - tw.delay;
        if (local < 0) continue;
        const t = U.clamp(local / tw.duration, 0, 1);
        const k = tw.ease ? tw.ease(t) : t;
        if (tw.fromRot && tw.toRot) {
          tw.object.rotation.x = U.lerp(tw.fromRot.x, tw.toRot.x, k);
          tw.object.rotation.y = U.lerp(tw.fromRot.y, tw.toRot.y, k);
          tw.object.rotation.z = U.lerp(tw.fromRot.z, tw.toRot.z, k);
        }
        if (t >= 1) {
          if (tw.onDone) tw.onDone();
          this.tweens.splice(i, 1);
        }
      }

      // Smoke / fire columns
      for (let i = this.smokeEmitters.length - 1; i >= 0; i--) {
        const e = this.smokeEmitters[i];
        e.remaining -= dt;
        e.acc += dt * e.rate;
        let guard = 0;
        while (e.acc >= 1 && guard < 4) {
          e.acc -= 1;
          guard++;
          if (this.particles.length > this.maxParticles - 20) continue;
          const pos = new THREE.Vector3(
            e.pos.x + U.rand(-e.spread, e.spread),
            e.pos.y + U.rand(-0.2, 0.4),
            e.pos.z + U.rand(-e.spread, e.spread)
          );
          this.spawnParticle({
            tex: 'smoke', color: U.pick(e.colors), pos,
            vel: new THREE.Vector3(U.rand(-0.35, 0.35), e.rise * U.rand(0.7, 1.3), U.rand(-0.35, 0.35)),
            size0: e.size * U.rand(0.55, 1.0), size1: e.size * U.rand(2.2, 3.8),
            life: U.rand(1.7, 3.4), gravity: 0.55, drag: 0.32, opacity: e.opacity,
            fadeIn: 0.15, fadeOutStart: 0.48, angularVel: U.rand(-0.4, 0.4),
          });
          if (e.fire && U.chance(0.34)) {
            const fpos = pos.clone();
            this.spawnParticle({
              tex: 'fire', color: U.pick(e.fireColors), pos: fpos,
              vel: new THREE.Vector3(U.rand(-0.3, 0.3), U.rand(1.4, 3.0), U.rand(-0.3, 0.3)),
              size0: e.size * U.rand(0.35, 0.6), size1: e.size * U.rand(0.7, 1.2),
              life: U.rand(0.35, 0.7), gravity: 1.5, drag: 1.2, opacity: 0.9,
              additive: true, fadeIn: 0.05, fadeOutStart: 0.3, angularVel: U.rand(-2, 2),
            });
          }
        }
        if (e.remaining <= 0) this.smokeEmitters.splice(i, 1);
      }

      // Water jets
      this.waterJets.forEach((j) => {
        j.acc += dt * j.rate;
        let guard = 0;
        while (j.acc >= 1 && guard < 6) {
          j.acc -= 1;
          guard++;
          if (this.particles.length > this.maxParticles - 20) continue;
          const pos = j.pos.clone().add(new THREE.Vector3(U.rand(-0.12, 0.12), U.rand(0, 0.15), U.rand(-0.12, 0.12)));
          this.spawnParticle({
            tex: 'water', color: '#c7f1ff', pos,
            vel: new THREE.Vector3(U.rand(-0.9, 0.9), U.rand(4.0, 6.8), U.rand(-0.9, 0.9)),
            size0: U.rand(0.14, 0.24), size1: U.rand(0.20, 0.34),
            life: U.rand(0.65, 0.95), gravity: -12.5, drag: 0.12, opacity: 0.82,
            fadeIn: 0.02, fadeOutStart: 0.58, angularVel: U.rand(-2, 2), growMode: 'constant',
          });
        }
      });

      // Explosion lights
      for (let i = this.lights.length - 1; i >= 0; i--) {
        const l = this.lights[i];
        l.age += dt;
        const t = l.age / l.life;
        if (t >= 1) {
          this.scene.remove(l.light);
          this.lights.splice(i, 1);
        } else {
          l.light.intensity = l.intensity * (1 - t) * (1 - t);
        }
      }
    }

    getShake() {
      return this.shake;
    }
  }

  function randomUnitSphere() {
    const z = U.rand(-1, 1);
    const a = U.rand(0, Math.PI * 2);
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    return new THREE.Vector3(Math.cos(a) * r, z, Math.sin(a) * r);
  }

  CB.EffectSystem = EffectSystem;
  CB.randomUnitSphere = randomUnitSphere;
})();
