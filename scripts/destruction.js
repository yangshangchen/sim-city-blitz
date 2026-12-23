/* 可破坏系统：伤害衰减、状态机、坍塌/碎裂/残骸/连锁爆炸 */
(function () {
  'use strict';
  const CB = (window.CB = window.CB || {});
  const U = CB.U;

  class DestructionSystem {
    constructor(world, effects, materials, audio, explosionCfg, destructionCfg) {
      this.world = world;
      this.effects = effects;
      this.materials = materials;
      this.audio = audio;
      this.exCfg = explosionCfg;
      this.dCfg = destructionCfg;
      this.onStateChange = null; // set by main: (d, oldState, newState, ctx) => void
      this.onPlayerDamage = null; // set by main: (amount, sourcePos) => void
      this.chainCount = 0;
      this.lastChainAt = 0;
      this.explosionCount = 0;
      this.tmp = new THREE.Vector3();
    }

    stateForRatio(r) {
      const th = this.dCfg.thresholds;
      if (r > th.light) return 0;
      if (r > th.partial) return 1;
      if (r > th.destroyed) return 2;
      return 3;
    }

    /**
     * Central blast entry point. All damage is distance-falloff based, with an
     * extra bonus for the directly hit destructible.
     */
    explode(center, radius, power, directObj, source) {
      const chain = source === 'barrel' || source === 'chain' || source === 'vehicle';
      this.explosionCount++;
      const baseRadius = this.exCfg.radius || radius;
      const upgradeVisual = U.clamp(radius / baseRadius, 1.0, 1.45);
      this.effects.explodeVisual(center, radius, {
        chain,
        visualScale: (source === 'vehicle' ? 0.78 : 1.0) * upgradeVisual,
        shakeMul: source === 'vehicle' ? 0.65 : 1.0,
      });
      this.audio.play(chain ? 'explosion_chain' : 'explosion', {
        volume: chain ? 0.82 : 0.95,
        rate: U.rand(0.94, 1.07),
      });

      if (this.onPlayerDamage) {
        const distToPlayer = center.distanceTo(this.world.playerPos || center);
        const selfRadius = radius * 0.62;
        if (distToPlayer < selfRadius) {
          const falloff = Math.pow(Math.max(0, 1 - distToPlayer / selfRadius), 1.4);
          this.onPlayerDamage(this.exCfg.selfDamage * falloff, center);
        }
      }

      const list = this.world.destructibles;
      let affected = 0;
      for (let i = 0; i < list.length; i++) {
        const d = list[i];
        if (d.dead || d.state >= 3 || d.noDamage) continue;

        if (d.type === 'barrel') {
          if (d.fusing) continue;
          const cp0 = U.closestPointAndDistance(center, d.box);
          if (cp0.dist <= radius) {
            this.igniteBarrel(d);
            affected++;
          }
          continue;
        }

        const cp = U.closestPointAndDistance(center, d.box);
        if (cp.dist > radius) continue;
        let falloff = cp.dist <= 0.0001 ? 1 : Math.pow(Math.max(0, 1 - cp.dist / radius), this.exCfg.falloffPower);
        let dmg = power * falloff * (d.damageMult === undefined ? 1 : d.damageMult);
        if (directObj === d) {
          dmg += power * this.exCfg.directBonus * (d.damageMult === undefined ? 1 : d.damageMult);
        }
        if (dmg < 0.5) continue;
        affected++;
        this.applyDamage(d, dmg, {
          center: center.clone(),
          radius,
          point: cp.point,
          dist: cp.dist,
          direct: directObj === d,
          source: source || 'player',
        });
      }
      return affected;
    }

    applyDamage(d, amount, ctx) {
      if (!d || d.dead || d.state >= 3) return;
      d.hp = Math.max(0, d.hp - amount);
      const ratio = d.maxHp > 0 ? d.hp / d.maxHp : 0;
      const newState = this.stateForRatio(ratio);
      if (newState > d.state) {
        this.transition(d, newState, ctx || {});
      }
    }

    transition(d, newState, ctx) {
      const oldState = d.state;
      d.state = newState;
      if (newState >= 3) d.dead = true;
      else if (newState > 0) d.dead = false;

      switch (d.type) {
        case 'building': this.buildingVisual(d, newState, ctx); break;
        case 'road': this.roadVisual(d, newState, ctx); break;
        case 'overpass': this.overpassVisual(d, newState, ctx); break;
        case 'pillar': this.pillarVisual(d, newState, ctx); break;
        case 'tree': this.treeVisual(d, newState, ctx); break;
        case 'hydrant': this.hydrantVisual(d, newState, ctx); break;
        case 'vehicle': this.vehicleVisual(d, newState, ctx); break;
        case 'lamp': this.lampVisual(d, newState, ctx); break;
        case 'bench': this.benchVisual(d, newState, ctx); break;
        case 'billboard': this.billboardVisual(d, newState, ctx); break;
        case 'bush': this.bushVisual(d, newState, ctx); break;
        case 'flowerbed': this.flowerbedVisual(d, newState, ctx); break;
        default: break;
      }

      if (this.onStateChange) this.onStateChange(d, oldState, newState, ctx);
    }

    // ---------------------------------------------------------------------
    // Buildings
    // ---------------------------------------------------------------------
    buildingVisual(d, newState, ctx) {
      const c = ctx.center || new THREE.Vector3(d.x, 2, d.z);
      const point = ctx.point || this.tmp.set(d.x, 1, d.z + d.d / 2);
      const normal = U.aabbNormalAt(d.box, point);

      if (newState === 1) {
        // light damage: scorch + crack decals, a few chips and a thin smoke wisp
        if (!d.wallDecals) d.wallDecals = [];
        const scorch = this.effects.addWallDecal(point, normal, 'scorch', U.rand(2.0, 3.2));
        const crack = this.effects.addWallDecal(point, normal, 'crack', U.rand(1.5, 2.5));
        d.wallDecals.push(scorch, crack);
        const p = point.clone().addScaledVector(normal, 0.3);
        p.y = Math.max(0.5, p.y);
        this.effects.spawnDebrisBurst(p, 3, {
          matKeys: d.debrisPalette || ['concrete', 'brick', 'glass'],
          speedMin: 1.2, speedMax: 4.2, sizeMin: 0.1, sizeMax: 0.3, upBias: 0.15,
        });
        this.effects.spawnDustPuff(p, 1.1, 3, d.dustColor || '#a39a8c');
        this.effects.addSmokeColumn(point.clone(), 9, 1.8, { size: 1.2, rate: 1.8, colors: ['#6f6b65', '#85807a'] });
        return;
      }

      // partial / destroyed: collapse from the roof down
      if (d.wallDecals && d.wallDecals.length) {
        d.wallDecals.forEach((m) => this.effects.removeDecal(m));
        d.wallDecals = [];
      }

      const total = d.modules.length;
      const targetKeep = newState === 2
        ? Math.floor(total * (1 - this.dCfg.building.partialFraction))
        : 0;
      const targetDetach = total - targetKeep;

      while (d.activeModules.length > total - targetDetach) {
        const mod = d.activeModules.pop();
        if (!mod) break;
        this.dropBuildingModule(d, mod, c);
      }

      this.audio.playThrottled('collapse', 0.35, { volume: 0.85, rate: U.rand(0.9, 1.06) });

      // dust cloud along the remaining roofline / base
      const topY = this.getBuildingTop(d);
      const topPos = new THREE.Vector3(d.x, topY, d.z);
      this.effects.spawnDustPuff(topPos, newState === 2 ? 2.6 : 3.4, newState === 2 ? 6 : 10, d.dustColor || '#a39a8c');
      this.effects.spawnDustPuff(new THREE.Vector3(d.x, 0.7, d.z), 2.4, 6, d.dustColor || '#a39a8c');

      if (newState === 2) {
        this.effects.spawnSmokeColumn(topPos, this.dCfg.building.smokeLifePartial, 4.2, {
          size: 1.9, colors: ['#45413d', '#57514b', '#6e665d'], fire: d.type === 'building' && d.kind !== 'house',
        });
      } else {
        this.effects.spawnSmokeColumn(topPos, this.dCfg.building.smokeLifeDestroyed, 6.0, {
          size: 2.6, colors: ['#3d3935', '#514b45', '#6a6259'], fire: true,
        });
        // lose any awning still attached to the group
        if (d.awningMesh) {
          const wp = new THREE.Vector3();
          d.awningMesh.getWorldPosition(wp);
          d.awningMesh.visible = false;
          this.effects.spawnDebrisBurst(wp, 6, { matKeys: ['wood', 'metal'], speedMin: 2, speedMax: 7, sizeMin: 0.15, sizeMax: 0.45, upBias: 0.2 });
        }
        // broad rubble field around the footprint
        for (let i = 0; i < 3; i++) {
          const p = new THREE.Vector3(
            d.x + U.rand(-d.w * 0.5, d.w * 0.5),
            0.8,
            d.z + U.rand(-d.d * 0.5, d.d * 0.5)
          );
          this.effects.spawnDebrisBurst(p, Math.max(3, Math.round(12 / 3)), {
            matKeys: d.debrisPalette || ['concrete', 'concreteDark', 'brick', 'glass'],
            speedMin: 2, speedMax: 7, sizeMin: 0.16, sizeMax: 0.62, upBias: 0.25,
          });
        }
      }

      if (d.collider) d.collider.active = false;
    }

    getBuildingTop(d) {
      if (!d.activeModules || !d.activeModules.length) return d.baseY + 0.4;
      const topMod = d.activeModules[d.activeModules.length - 1];
      return d.baseY + topMod.mesh.position.y + topMod.h * 0.5;
    }

    dropBuildingModule(d, mod, blastCenter) {
      const mesh = mod.mesh;
      mesh.updateMatrixWorld(true);
      const parent = mesh.parent;
      const worldPos = new THREE.Vector3();
      mesh.getWorldPosition(worldPos);

      const dir = new THREE.Vector3(worldPos.x - blastCenter.x, 0, worldPos.z - blastCenter.z);
      if (dir.lengthSq() < 0.01) {
        dir.set(U.rand(-1, 1), 0, U.rand(-1, 1));
      }
      dir.normalize();
      const dustColor = d.dustColor || '#a39a8c';
      const palette = d.debrisPalette || ['concrete', 'concreteDark', 'brick', 'glass'];

      this.effects.spawnDebrisBurst(worldPos, 4, {
        matKeys: palette,
        speedMin: 2.2, speedMax: 7.5, sizeMin: 0.12, sizeMax: 0.46, upBias: 0.15, spread: 0.6,
      });

      const isFloor = mod.kind === 'floor' && mesh.geometry && mesh.geometry.parameters &&
        mesh.geometry.parameters.width && mesh.geometry.parameters.depth;

      if (isFloor) {
        // Break each storey into several smaller structural chunks instead of
        // dropping one intact 15 x 11 m slab. This reads as a real collapse and
        // keeps the facade texture on every broken piece.
        const w = mesh.geometry.parameters.width;
        const h = mesh.geometry.parameters.height;
        const dep = mesh.geometry.parameters.depth;
        const nx = Math.min(3, Math.max(2, Math.round(w / 8)));
        const nz = Math.min(3, Math.max(2, Math.round(dep / 8)));
        const ny = h >= 2.8 ? 2 : 1;
        const mats = mesh.material;
        const groupMatrix = parent ? parent.matrixWorld.clone() : new THREE.Matrix4();

        // Signs attached to the top storey come loose and fall on their own.
        mesh.children.slice().forEach((child) => {
          child.updateMatrixWorld(true);
          const wp = new THREE.Vector3();
          child.getWorldPosition(wp);
          this.effects.scene.attach(child);
          const v = new THREE.Vector3(
            dir.x * U.rand(2.0, 5.0) + U.rand(-1, 1),
            U.rand(0.8, 3.0),
            dir.z * U.rand(2.0, 5.0) + U.rand(-1, 1)
          );
          const av = new THREE.Vector3(U.rand(-2.2, 2.2), U.rand(-1.2, 1.2), U.rand(-2.2, 2.2));
          this.effects.dropObject(child, { velocity: v, angularVelocity: av, dust: false, lowProfile: true, randomYaw: true });
        });

        for (let ix = 0; ix < nx; ix++) {
          for (let iz = 0; iz < nz; iz++) {
            for (let iy = 0; iy < ny; iy++) {
              const cw = w / nx;
              const ch = h / ny;
              const cd = dep / nz;
              const geo = new THREE.BoxGeometry(Math.max(0.4, cw - 0.05), Math.max(0.35, ch - 0.04), Math.max(0.4, cd - 0.05));
              const chunk = new THREE.Mesh(geo, mats);
              chunk.castShadow = true;
              chunk.receiveShadow = true;
              const local = new THREE.Vector3(
                (ix + 0.5) * cw - w / 2,
                mesh.position.y - h / 2 + (iy + 0.5) * ch,
                (iz + 0.5) * cd - dep / 2
              );
              local.applyMatrix4(groupMatrix);
              chunk.position.copy(local);
              chunk.quaternion.setFromRotationMatrix(groupMatrix);
              this.effects.scene.add(chunk);

              const cd2 = new THREE.Vector3(local.x - blastCenter.x, 0, local.z - blastCenter.z);
              if (cd2.lengthSq() < 0.01) cd2.set(U.rand(-1, 1), 0, U.rand(-1, 1));
              cd2.normalize();
              const horizontal = U.rand(2.2, 6.0);
              const vel = new THREE.Vector3(
                cd2.x * horizontal + U.rand(-1.0, 1.0),
                U.rand(0.2, 2.4),
                cd2.z * horizontal + U.rand(-1.0, 1.0)
              );
              const sign = U.chance(0.5) ? 1 : -1;
              const ang = new THREE.Vector3(
                U.rand(1.3, 3.3) * sign,
                U.rand(-1.4, 1.4),
                U.rand(1.0, 2.8) * (U.chance(0.5) ? 1 : -1)
              );
              this.effects.dropObject(chunk, {
                velocity: vel,
                angularVelocity: ang,
                dust: false,
                lowProfile: true,
                randomYaw: true,
                onSettle: (obj) => {
                  const p = obj.position;
                  this.audio.playThrottled('collapse', 0.2, { volume: 0.44, rate: U.rand(0.82, 1.16) });
                  this.effects.spawnDustPuff(new THREE.Vector3(p.x, 0.4, p.z), 1.25, 2, dustColor);
                  if (U.chance(0.65)) {
                    this.effects.spawnDebrisBurst(new THREE.Vector3(p.x, 0.4, p.z), 2, {
                      matKeys: palette, speedMin: 1.2, speedMax: 4.5, sizeMin: 0.1, sizeMax: 0.36, upBias: 0.1, spread: 0.7,
                    });
                  }
                },
              });
            }
          }
        }
        this.effects.spawnDustPuff(worldPos, 1.7, 3, dustColor);

        if (mesh.parent) mesh.parent.remove(mesh);
        mesh.geometry.dispose();
        return;
      }

      // Roof slabs, crowns, gable roofs: keep the whole mesh (with roof tank,
      // antenna and AC children) and let it tumble as one heavy piece.
      this.effects.scene.attach(mesh);
      const horizontal = U.rand(1.4, 4.4);
      const vel = new THREE.Vector3(
        dir.x * horizontal + U.rand(-0.8, 0.8),
        U.rand(0.0, 2.4),
        dir.z * horizontal + U.rand(-0.8, 0.8)
      );
      const ang = new THREE.Vector3(U.rand(-1.6, 1.6), U.rand(-0.9, 0.9), U.rand(-1.6, 1.6));
      const half = Math.max(0.25, mod.h * 0.36);

      const settledPos = new THREE.Vector3();
      this.effects.dropObject(mesh, {
        velocity: vel,
        angularVelocity: ang,
        groundOffset: half,
        dust: true,
        lowProfile: true,
        randomYaw: true,
        color: dustColor,
        onSettle: (obj, impact) => {
          obj.getWorldPosition(settledPos);
          this.audio.playThrottled('collapse', 0.28, { volume: 0.62, rate: U.rand(0.85, 1.15) });
          this.effects.spawnDustPuff(new THREE.Vector3(settledPos.x, 0.5, settledPos.z), 1.8, 5, dustColor);
          this.effects.spawnDebrisBurst(new THREE.Vector3(settledPos.x, 0.5, settledPos.z), 3, {
            matKeys: palette,
            speedMin: 1.5, speedMax: 5, sizeMin: 0.1, sizeMax: 0.45, upBias: 0.1,
          });
        },
      });
    }

    // ---------------------------------------------------------------------
    // Roads
    // ---------------------------------------------------------------------
    roadVisual(d, newState, ctx) {
      const M = this.materials.main;
      if (newState === 1) {
        d.mesh.material = M.roadScorched;
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.center.x, 0.3, d.center.z), 3, {
          matKeys: ['asphalt'], speedMin: 1, speedMax: 4, sizeMin: 0.1, sizeMax: 0.28, upBias: 0.1,
        });
        return;
      }
      if (newState === 2) {
        d.mesh.material = M.roadCracked;
        d.mesh.position.y -= this.dCfg.road.partialDrop;
        d.mesh.rotation.z += U.rand(-0.022, 0.022);
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.center.x, 0.35, d.center.z), 5, {
          matKeys: ['asphalt', 'concreteDark'], speedMin: 1.5, speedMax: 5, sizeMin: 0.12, sizeMax: 0.42, upBias: 0.15,
        });
        this.effects.spawnDustPuff(new THREE.Vector3(d.center.x, 0.25, d.center.z), 1.5, 3, '#8b847a');
        return;
      }
      // destroyed
      d.mesh.visible = false;
      if (!d.craterAdded) {
        d.craterAdded = true;
        const geo = new THREE.PlaneGeometry(d.craterSize[0], d.craterSize[1]);
        const crater = new THREE.Mesh(geo, M.crater);
        crater.rotation.x = -Math.PI / 2;
        crater.rotation.z = U.rand(0, 6.28);
        crater.position.set(d.center.x, 0.057, d.center.z);
        crater.renderOrder = 1;
        this.effects.scene.add(crater);
        d.craterMesh = crater;
      }
      const c = new THREE.Vector3(d.center.x, 0.3, d.center.z);
      this.effects.spawnDebrisBurst(c, this.dCfg.road.rubbleCount, {
        matKeys: ['asphalt', 'concreteDark', 'concrete'],
        speedMin: 2, speedMax: 6.5, sizeMin: 0.15, sizeMax: 0.55, upBias: 0.25, spread: 3.2,
      });
      this.effects.spawnDustPuff(c, 2.0, 5, '#8b847a');
    }

    // ---------------------------------------------------------------------
    // Overpass / pillars
    // ---------------------------------------------------------------------
    overpassVisual(d, newState, ctx) {
      const cfg = this.dCfg.overpass;
      const c = ctx.center || new THREE.Vector3(d.x, d.originalY + 0.8, d.z);
      if (newState === 1) {
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, d.group.position.y, d.z), 3, {
          matKeys: ['concrete', 'concreteDark', 'metal'], speedMin: 1.2, speedMax: 4.5, sizeMin: 0.12, sizeMax: 0.35, upBias: 0.1,
        });
        this.effects.spawnDustPuff(new THREE.Vector3(d.x, d.group.position.y, d.z), 1.5, 3, '#a9a59d');
        return;
      }
      if (newState === 2) {
        d.group.position.y -= cfg.partialSag;
        d.group.rotation.z = d.tiltDir * cfg.partialTilt;
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, d.group.position.y, d.z), 7, {
          matKeys: ['concrete', 'concreteDark', 'metal'], speedMin: 1.5, speedMax: 6, sizeMin: 0.14, sizeMax: 0.5, upBias: 0.15, spread: 4,
        });
        this.effects.spawnDustPuff(new THREE.Vector3(d.x, d.group.position.y, d.z), 2.2, 5, '#a9a59d');
        return;
      }
      // destroyed: the whole deck section free-falls and shatters on the street
      this.effects.spawnDebrisBurst(this.tmp.set(d.x, d.group.position.y, d.z).clone(), 10, {
        matKeys: ['concrete', 'concreteDark', 'metal'], speedMin: 2, speedMax: 8, sizeMin: 0.16, sizeMax: 0.62, upBias: 0.2, spread: 4.5,
      });
      this.effects.spawnDustPuff(new THREE.Vector3(d.x, d.group.position.y - 0.5, d.z), 3.2, 8, '#a9a59d');

      const dir = new THREE.Vector3(d.x - c.x, 0, d.z - c.z);
      if (dir.lengthSq() < 0.01) dir.set(U.rand(-1, 1), 0, U.rand(-1, 1));
      dir.normalize();
      const vel = new THREE.Vector3(dir.x * U.rand(0.6, 2.0), -0.8, dir.z * U.rand(0.6, 2.0));
      const ang = new THREE.Vector3(U.rand(-0.55, 0.55), U.rand(-0.2, 0.2), d.tiltDir * U.rand(0.35, 0.85));
      const fx = this.effects;
      fx.dropObject(d.group, {
        velocity: vel,
        angularVelocity: ang,
        gravity: cfg.fallGravity,
        groundOffset: 0.62,
        allowBounce: true,
        dust: true,
        color: '#a9a59d',
        onSettle: (obj) => {
          // Settle flat on the roadway instead of balancing on one corner.
          obj.rotation.x = 0;
          obj.rotation.z = Math.round(obj.rotation.z / Math.PI) * Math.PI;
          obj.updateMatrixWorld(true);
          const bb = new THREE.Box3().setFromObject(obj);
          obj.position.y += 0.04 - bb.min.y;
          const p = obj.position.clone();
          this.audio.playThrottled('collapse', 0.3, { volume: 1.0, rate: U.rand(0.8, 0.95) });
          fx.spawnDustPuff(new THREE.Vector3(p.x, 0.6, p.z), 3.4, 10, '#a9a59d');
          fx.spawnDebrisBurst(new THREE.Vector3(p.x, 0.7, p.z), cfg.debrisCount, {
            matKeys: ['concrete', 'concreteDark', 'asphalt', 'metal'],
            speedMin: 2, speedMax: 8, sizeMin: 0.15, sizeMax: 0.7, upBias: 0.2, spread: 4.8,
          });
        },
      });
    }

    pillarVisual(d, newState, ctx) {
      const c = d.center || new THREE.Vector3(d.x, 4, d.z);
      if (newState === 1) {
        d.group.rotation.z = 0.025 * d.tiltDir;
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, 2, d.z), 3, {
          matKeys: ['concrete', 'concreteDark'], speedMin: 1, speedMax: 4, sizeMin: 0.12, sizeMax: 0.35, upBias: 0.1,
        });
        return;
      }
      if (newState === 2) {
        d.group.rotation.z = 0.11 * d.tiltDir;
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, 3, d.z), 5, {
          matKeys: ['concrete', 'concreteDark'], speedMin: 1.5, speedMax: 5.5, sizeMin: 0.14, sizeMax: 0.5, upBias: 0.1, spread: 1.5,
        });
        this.effects.spawnDustPuff(new THREE.Vector3(d.x, 2.2, d.z), 2.0, 4, '#a9a59d');
        return;
      }
      if (d.collider) d.collider.active = false;
      this.effects.topple(d.group, 'z', d.tiltDir * 1.42, 1.05, {
        onDone: () => {
          this.audio.playThrottled('collapse', 0.35, { volume: 0.9, rate: U.rand(0.82, 0.98) });
          this.effects.spawnDustPuff(new THREE.Vector3(d.x + d.tiltDir * 2.5, 0.6, d.z), 3.0, 8, '#a9a59d');
          this.effects.spawnDebrisBurst(new THREE.Vector3(d.x + d.tiltDir * 3.0, 0.6, d.z), 8, {
            matKeys: ['concrete', 'concreteDark', 'metal'], speedMin: 1.5, speedMax: 6, sizeMin: 0.16, sizeMax: 0.6, upBias: 0.15, spread: 2.2,
          });
        },
      });
      this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, 5.2, d.z), 6, {
        matKeys: ['concrete', 'concreteDark'], speedMin: 1.5, speedMax: 6, sizeMin: 0.14, sizeMax: 0.5, upBias: 0.1, spread: 1.5,
      });
    }

    // ---------------------------------------------------------------------
    // Trees & vegetation
    // ---------------------------------------------------------------------
    detachCanopyParts(d, count) {
      let dropped = 0;
      while (dropped < count && d.canopyParts.length) {
        const mesh = d.canopyParts.pop();
        if (!mesh) break;
        mesh.updateMatrixWorld(true);
        const wp = new THREE.Vector3();
        mesh.getWorldPosition(wp);
        this.effects.scene.attach(mesh);
        mesh.geometry.computeBoundingSphere();
        const radius = (mesh.geometry.boundingSphere ? mesh.geometry.boundingSphere.radius : 1) * Math.max(0.1, mesh.scale.y);
        const vel = new THREE.Vector3(U.rand(-3.2, 3.2), U.rand(-0.5, 2.0), U.rand(-3.2, 3.2));
        const ang = new THREE.Vector3(U.rand(-2.5, 2.5), U.rand(-1.5, 1.5), U.rand(-2.5, 2.5));
        this.effects.dropObject(mesh, {
          velocity: vel,
          angularVelocity: ang,
          gravity: 15,
          groundOffset: Math.max(0.35, radius * 0.55),
          dust: false,
          allowBounce: false,
          lowProfile: true,
          randomYaw: true,
          onSettle: (obj) => {
            this.effects.spawnLeafBurst(obj.position.clone(), 5, d.leafPalette);
            this.effects.spawnDebrisBurst(obj.position.clone(), 2, {
              matKeys: ['leaf', 'wood'], speedMin: 1.2, speedMax: 4, sizeMin: 0.12, sizeMax: 0.3, upBias: 0.1,
            });
          },
        });
        this.effects.spawnLeafBurst(wp, 8, d.leafPalette);
        dropped++;
      }
      return dropped;
    }

    treeVisual(d, newState, ctx) {
      const palette = d.leafPalette;
      const s = d.scale || 1;
      if (newState === 1) {
        this.detachCanopyParts(d, Math.max(1, Math.ceil(d.canopyParts.length * 0.22)));
        this.effects.spawnLeafBurst(new THREE.Vector3(d.x, d.baseY + 4.8 * s, d.z), this.dCfg.tree.leafBurst * 0.5, palette);
      } else if (newState === 2) {
        this.detachCanopyParts(d, Math.ceil(d.canopyParts.length * 0.55));
        this.effects.spawnLeafBurst(new THREE.Vector3(d.x, d.baseY + 4.8 * s, d.z), this.dCfg.tree.leafBurst, palette);
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, d.baseY + 0.8, d.z), 3, {
          matKeys: ['wood', 'leaf'], speedMin: 1.5, speedMax: 5, sizeMin: 0.14, sizeMax: 0.35, upBias: 0.15,
        });
      } else {
        this.detachCanopyParts(d, d.canopyParts.length);
        this.effects.spawnLeafBurst(new THREE.Vector3(d.x, d.baseY + 4.6 * s, d.z), this.dCfg.tree.leafBurst, palette);
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, d.baseY + 2.2 * s, d.z), this.dCfg.tree.logCount, {
          matKeys: ['wood', 'bark'], speedMin: 2, speedMax: 6, sizeMin: 0.22, sizeMax: 0.55, upBias: 0.2,
        });
      }

      // tilt / topple around the tree base
      const target = newState === 1 ? 0.06 : newState === 2 ? 0.19 : this.dCfg.tree.destroyedTilt;
      const from = { x: d.group.rotation.x, y: d.group.rotation.y, z: d.group.rotation.z };
      const to = { x: d.baseRot.x, y: d.baseRot.y, z: d.baseRot.z };
      to[d.toppleAxis] += d.toppleSign * target;
      this.effects.addTween({
        object: d.group,
        fromRot: from,
        toRot: to,
        duration: newState === 3 ? 1.0 : 0.35,
        ease: (t) => t * t * (newState === 3 ? 1.5 : 1),
        onDone: newState === 3 ? () => {
          this.audio.playThrottled('collapse', 0.35, { volume: 0.45, rate: U.rand(1.0, 1.2) });
          this.effects.spawnDustPuff(new THREE.Vector3(d.x + d.toppleSign * (d.toppleAxis === 'x' ? 0 : 2.6 * s), 0.5, d.z + d.toppleSign * (d.toppleAxis === 'x' ? 2.6 * s : 0)), 1.6, 4, '#8f8778');
        } : undefined,
      });

      if (newState === 3 && d.collider) d.collider.active = false;
      if (newState >= 2) {
        d.box.max.x = d.x + 0.5 * s;
        d.box.min.x = d.x - 0.5 * s;
        d.box.max.z = d.z + 0.5 * s;
        d.box.min.z = d.z - 0.5 * s;
        d.box.max.y = d.baseY + 3.2 * s;
      }
    }

    bushVisual(d, newState, ctx) {
      const total = d.clumps.length;
      const hideCount = newState === 1 ? Math.ceil(total * 0.35) : newState === 2 ? Math.ceil(total * 0.7) : total;
      for (let i = 0; i < hideCount; i++) {
        const c = d.clumps.pop();
        if (c) c.visible = false;
      }
      this.effects.spawnLeafBurst(new THREE.Vector3(d.x, d.baseY + 0.5, d.z), newState === 3 ? 20 : 10, d.leafPalette);
      if (newState >= 2) {
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, 0.4, d.z), 4, {
          matKeys: ['leaf', 'wood'], speedMin: 1.5, speedMax: 5, sizeMin: 0.1, sizeMax: 0.28, upBias: 0.2, spread: 1.2,
        });
      }
    }

    flowerbedVisual(d, newState, ctx) {
      const total = d.flowerHeads.length;
      const hideCount = newState === 1 ? Math.ceil(total / 3) : newState === 2 ? Math.ceil(total * 2 / 3) : total;
      for (let i = 0; i < hideCount; i++) {
        const f = d.flowerHeads.pop();
        if (f) f.visible = false;
      }
      const y = d.baseY + 0.55;
      this.effects.spawnPetalBurst(new THREE.Vector3(d.x, y, d.z), newState === 3 ? 28 : 12, d.petalColors);
      if (newState === 3) {
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, 0.35, d.z), 5, {
          matKeys: ['leaf', 'flower'], speedMin: 1, speedMax: 4, sizeMin: 0.08, sizeMax: 0.22, upBias: 0.1, spread: 1.6,
        });
      }
    }

    // ---------------------------------------------------------------------
    // Hydrants
    // ---------------------------------------------------------------------
    hydrantVisual(d, newState, ctx) {
      const cfg = this.dCfg.hydrant;
      const P = d.partsByName || {};
      const top = new THREE.Vector3(d.x, d.baseY + 0.95, d.z);
      if (newState === 1) {
        d.group.rotation.z = 0.10 * d.tiltDir;
        this.effects.setWaterJet(d.id, top, cfg.waterRateLight);
        this.effects.spawnDebrisBurst(top, 2, { matKeys: ['metal', 'red'], speedMin: 1.5, speedMax: 4.5, sizeMin: 0.08, sizeMax: 0.2, upBias: 0.2 });
        this.effects.spawnDustPuff(top, 0.8, 2, '#b9b4aa');
        return;
      }
      if (newState === 2) {
        d.group.rotation.z = 0.30 * d.tiltDir;
        if (P.top_nut) P.top_nut.visible = false;
        if (P.dome) P.dome.visible = false;
        this.effects.setWaterJet(d.id, top, cfg.waterRatePartial);
        this.audio.play('water_burst', { volume: 0.5, rate: 1.1 });
        this.effects.spawnDebrisBurst(top, 4, { matKeys: ['metal', 'red'], speedMin: 2, speedMax: 6, sizeMin: 0.1, sizeMax: 0.28, upBias: 0.2 });
        return;
      }
      d.group.rotation.z = 1.32 * d.tiltDir;
      ['top_nut', 'dome', 'cap_left', 'cap_right', 'cap_front', 'cap_front_nut'].forEach((k) => { if (P[k]) P[k].visible = false; });
      this.effects.setWaterJet(d.id, top, cfg.waterRateDestroyed);
      this.audio.play('water_burst', { volume: 0.85, rate: 0.95 });
      this.effects.spawnDebrisBurst(top, 7, { matKeys: ['metal', 'red', 'steel'], speedMin: 2.5, speedMax: 8, sizeMin: 0.1, sizeMax: 0.32, upBias: 0.25 });
      this.effects.spawnDustPuff(new THREE.Vector3(d.x, d.baseY + 0.4, d.z), 1.4, 4, '#b9b4aa');
      if (d.collider) d.collider.active = false;
    }

    // ---------------------------------------------------------------------
    // Vehicles
    // ---------------------------------------------------------------------
    vehicleVisual(d, newState, ctx) {
      const burnt = this.materials.model.burnt;
      if (newState === 1) {
        d.group.rotation.z = 0.03 * d.tiltDir;
        this.effects.addSmokeColumn(new THREE.Vector3(d.x, d.baseY + 1.6, d.z), 8, 2.2, { size: 1.1, colors: ['#5f5b57', '#79736c'] });
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, d.baseY + 1.2, d.z), 3, { matKeys: ['metal', 'glass'], speedMin: 1.5, speedMax: 5, sizeMin: 0.1, sizeMax: 0.3, upBias: 0.2 });
        return;
      }
      d.bodyParts.forEach((m) => { m.material = burnt; });
      d.glassParts.forEach((m) => { m.visible = false; });
      if (newState === 2) {
        d.group.rotation.z = 0.10 * d.tiltDir;
        this.effects.addSmokeColumn(new THREE.Vector3(d.x, d.baseY + 1.7, d.z), 16, 4.0, { size: 1.5, colors: ['#403c38', '#5c5650', '#787067'], fire: true });
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, d.baseY + 1.1, d.z), 5, { matKeys: ['metal', 'glass', 'darkMetal'], speedMin: 2, speedMax: 6.5, sizeMin: 0.12, sizeMax: 0.4, upBias: 0.2 });
        return;
      }
      d.group.rotation.z = 0.22 * d.tiltDir;
      d.group.position.y -= 0.12;
      if (d.collider) d.collider.active = false;
      this.effects.addSmokeColumn(new THREE.Vector3(d.x, d.baseY + 1.8, d.z), 24, 5.5, { size: 1.9, colors: ['#35312e', '#514b46', '#6d645a'], fire: true });
      this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, d.baseY + 1.2, d.z), 8, { matKeys: ['metal', 'glass', 'darkMetal'], speedMin: 2.5, speedMax: 8, sizeMin: 0.12, sizeMax: 0.48, upBias: 0.2 });
      this.audio.playThrottled('collapse', 0.4, { volume: 0.65, rate: 1.1 });

      if (!d.pendingBlast) {
        d.pendingBlast = true;
        const cfg = this.dCfg.vehicle;
        const blastPos = new THREE.Vector3(d.x, d.baseY + 1.0, d.z);
        this.world.schedule(cfg.secondaryDelay, () => {
          this.explode(blastPos, cfg.radius, cfg.power, null, 'vehicle');
        });
      }
    }

    // ---------------------------------------------------------------------
    // Lamps, benches, billboards
    // ---------------------------------------------------------------------
    lampVisual(d, newState, ctx) {
      if (d.bulbMesh && this.materials.model.lamp_off) d.bulbMesh.material = this.materials.model.lamp_off;
      if (newState === 1) {
        d.group.rotation.z = 0.08 * d.tiltDir;
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, d.baseY + 3, d.z), 2, { matKeys: ['metal', 'glass'], speedMin: 1, speedMax: 4, sizeMin: 0.08, sizeMax: 0.22, upBias: 0.1 });
        return;
      }
      if (newState === 2) {
        d.group.rotation.z = 0.36 * d.tiltDir;
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, d.baseY + 4.4, d.z), 4, { matKeys: ['metal', 'glass', 'darkMetal'], speedMin: 1.5, speedMax: 5, sizeMin: 0.1, sizeMax: 0.3, upBias: 0.15 });
        this.effects.spawnDustPuff(new THREE.Vector3(d.x, 0.5, d.z), 1.2, 3, '#a29b90');
        return;
      }
      this.effects.topple(d.group, 'z', d.tiltDir * 1.44, 0.95, {
        onDone: () => {
          this.audio.playThrottled('collapse', 0.3, { volume: 0.5, rate: 1.2 });
          this.effects.spawnDustPuff(new THREE.Vector3(d.x + d.tiltDir * 4.2, 0.4, d.z), 1.6, 4, '#a29b90');
        },
      });
      this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, d.baseY + 4.2, d.z), 6, { matKeys: ['metal', 'glass', 'darkMetal'], speedMin: 2, speedMax: 6.5, sizeMin: 0.1, sizeMax: 0.35, upBias: 0.15 });
      if (d.collider) d.collider.active = false;
    }

    benchVisual(d, newState, ctx) {
      if (newState === 1) {
        d.group.rotation.z = 0.05 * d.tiltDir;
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, 0.6, d.z), 2, { matKeys: ['wood', 'darkMetal'], speedMin: 1.2, speedMax: 4, sizeMin: 0.1, sizeMax: 0.3, upBias: 0.15 });
        return;
      }
      if (newState === 2) {
        d.group.rotation.z = 0.22 * d.tiltDir;
        if (d.backMesh) d.backMesh.visible = false;
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, 0.7, d.z), 4, { matKeys: ['wood', 'darkMetal'], speedMin: 1.5, speedMax: 5, sizeMin: 0.12, sizeMax: 0.4, upBias: 0.15 });
        return;
      }
      d.group.visible = false;
      this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, 0.7, d.z), 8, { matKeys: ['wood', 'darkMetal'], speedMin: 2, speedMax: 6.5, sizeMin: 0.14, sizeMax: 0.5, upBias: 0.2, spread: 1.2 });
      this.effects.spawnDustPuff(new THREE.Vector3(d.x, 0.5, d.z), 1.3, 3, '#9a9185');
    }

    billboardVisual(d, newState, ctx) {
      if (newState === 1) {
        d.group.rotation.z = 0.035 * d.tiltDir;
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, d.baseY + 5, d.z), 2, { matKeys: ['metal', 'darkMetal'], speedMin: 1, speedMax: 4, sizeMin: 0.08, sizeMax: 0.24, upBias: 0.1 });
        return;
      }
      if (newState === 2) {
        d.group.rotation.z = 0.12 * d.tiltDir;
        this.effects.spawnDebrisBurst(new THREE.Vector3(d.x, d.baseY + 5.5, d.z), 5, { matKeys: ['metal', 'darkMetal', 'glass'], speedMin: 1.5, speedMax: 6, sizeMin: 0.1, sizeMax: 0.35, upBias: 0.15, spread: 2 });
        this.effects.spawnDustPuff(new THREE.Vector3(d.x, 0.6, d.z), 1.6, 3, '#a29b90');
        return;
      }
      this.effects.topple(d.group, 'z', d.tiltDir * 1.36, 1.1, {
        onDone: () => {
          this.audio.playThrottled('collapse', 0.4, { volume: 0.8, rate: 0.9 });
          this.effects.spawnDustPuff(new THREE.Vector3(d.x + d.tiltDir * d.w * 0.5, 0.6, d.z), 2.8, 7, '#a29b90');
          this.effects.spawnDebrisBurst(new THREE.Vector3(d.x + d.tiltDir * d.w * 0.5, 0.7, d.z), 8, { matKeys: ['metal', 'darkMetal', 'glass'], speedMin: 2, speedMax: 7, sizeMin: 0.12, sizeMax: 0.45, upBias: 0.2, spread: 2.4 });
        },
      });
      if (d.collider) d.collider.active = false;
    }

    // ---------------------------------------------------------------------
    // Chain-reaction barrels
    // ---------------------------------------------------------------------
    igniteBarrel(d) {
      if (d.fusing || d.dead || d.state >= 3) return;
      const cfg = this.dCfg.barrel;
      d.fusing = true;
      d.fuseTimer = U.rand(cfg.fuseMin, cfg.fuseMax);
      d.fusePos = new THREE.Vector3(d.x, d.baseY + 0.65, d.z);
      d.fuseParticle = this.effects.spawnParticle({
        tex: 'glow', color: '#ffdc8a', pos: d.fusePos.clone(), vel: new THREE.Vector3(),
        size0: 0.6, size1: 1.6, life: d.fuseTimer + 0.05, opacity: 1, additive: true,
        fadeIn: 0.1, fadeOutStart: 0.7,
      });
      this.audio.play('barrel_fuse', { volume: 0.62, rate: U.rand(0.95, 1.12) });
      this.world.schedule(d.fuseTimer, () => this.detonateBarrel(d));
    }

    detonateBarrel(d) {
      if (d.detonated || d.state >= 3) return;
      const cfg = this.dCfg.barrel;
      d.detonated = true;
      d.fusing = false;
      d.dead = true;
      d.state = 3;
      d.group.visible = false;

      const now = performance.now() / 1000;
      this.chainCount = now - this.lastChainAt < 1.6 ? this.chainCount + 1 : 1;
      this.lastChainAt = now;

      const pos = d.fusePos.clone();
      this.transitionEffectsForBarrel(d, pos);
      this.explode(pos, cfg.radius, cfg.power, null, 'barrel');
    }

    transitionEffectsForBarrel(d, pos) {
      this.effects.spawnDebrisBurst(pos, 8, {
        matKeys: ['darkMetal', 'red', 'metal'], speedMin: 3, speedMax: 10, sizeMin: 0.12, sizeMax: 0.42, upBias: 0.25,
      });
      if (this.onStateChange) this.onStateChange(d, 0, 3, { center: pos, chain: true });
    }
  }

  CB.DestructionSystem = DestructionSystem;
})();
