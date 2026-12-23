/* 第一人称玩家控制器：指针锁定视角、WASD、冲刺、跳跃、AABB 碰撞与镜头震动 */
(function () {
  'use strict';
  const CB = (window.CB = window.CB || {});
  const U = CB.U;

  class Player {
    constructor(camera, domElement, world, audio, sceneData) {
      this.camera = camera;
      this.dom = domElement;
      this.world = world;
      this.audio = audio;
      this.sceneData = sceneData;

      const spawn = sceneData.world.spawn;
      this.groundY = sceneData.world.groundY;
      this.eyeHeight = sceneData.world.eyeHeight;
      this.bounds = sceneData.world.playerBounds;
      this.feet = new THREE.Vector3(spawn.x, this.groundY, spawn.z);
      this.yaw = spawn.yaw || 0;
      this.pitch = spawn.pitch || 0;
      this.vel = new THREE.Vector3();
      this.yVel = 0;
      this.onGround = true;
      this.jumpQueued = false;

      this.sensitivity = 0.00215;
      this.radius = 0.42;
      this.walkSpeed = 5.0;
      this.sprintSpeed = 7.4;
      this.aimSpeed = 3.1;

      this.keys = {};
      this.enabled = false;
      this.locked = false;
      this.aiming = false;
      this.aimBlend = 0;
      this.sprinting = false;
      this.moving = false;
      this.walkTime = 0;
      this.bob = 0;
      this.stepTimer = 0;
      this.shakeTime = 0;
      this.shakeOffset = { x: 0, y: 0, roll: 0 };
      this.landKick = 0;
      this.distanceWalked = 0;

      this.camera.rotation.order = 'YXZ';
      this.bind();
    }

    bind() {
      this.onMouseMove = (e) => {
        if (!this.enabled) return;
        if (!this.locked && !this.forceLook) return;
        const mx = e.movementX || 0;
        const my = e.movementY || 0;
        this.yaw -= mx * this.sensitivity * (this.aiming ? 0.72 : 1.0);
        this.pitch -= my * this.sensitivity * (this.aiming ? 0.72 : 1.0);
        this.pitch = U.clamp(this.pitch, -1.35, 1.35);
      };
      document.addEventListener('mousemove', this.onMouseMove);

      this.onKeyDown = (e) => {
        if (!this.enabled) return;
        if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space', 'KeyC'].indexOf(e.code) >= 0) {
          if (e.code === 'Space') {
            if (!e.repeat) this.jumpQueued = true;
            e.preventDefault();
          }
          this.keys[e.code] = true;
        }
      };
      this.onKeyUp = (e) => {
        if (this.keys[e.code]) this.keys[e.code] = false;
      };
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
      window.addEventListener('blur', () => { this.keys = {}; });

      this.onPointerLockChange = () => {
        this.locked = document.pointerLockElement === this.dom;
        if (this.onLockChange) this.onLockChange(this.locked);
      };
      document.addEventListener('pointerlockchange', this.onPointerLockChange);
    }

    requestLock() {
      try {
        const p = this.dom.requestPointerLock();
        if (p && p.catch) p.catch(() => {});
      } catch (e) { /* headless / unsupported */ }
    }

    setEnabled(enabled) {
      this.enabled = enabled;
      if (!enabled) {
        this.keys = {};
        this.aiming = false;
        this.jumpQueued = false;
      }
    }

    setAiming(aiming) {
      this.aiming = !!aiming;
    }

    collidesAt(x, z) {
      const b = this.bounds;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return true;
      const r = this.radius;
      const r2 = r * r;
      const cols = this.world.colliders;
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i];
        if (!c.active) continue;
        const nx = U.clamp(x, c.minX, c.maxX);
        const nz = U.clamp(z, c.minZ, c.maxZ);
        const dx = x - nx, dz = z - nz;
        if (dx * dx + dz * dz < r2) return true;
      }
      return false;
    }

    update(dt, effects) {
      this.aimBlend = U.damp(this.aimBlend, this.aiming ? 1 : 0, 12, dt);

      if (!this.enabled) {
        this.updateCamera(dt, effects, 0);
        return;
      }

      const k = this.keys;
      const fwdInput = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0);
      const strafeInput = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0);
      this.sprinting = !!(k.ShiftLeft || k.ShiftRight) && fwdInput > 0 && !this.aiming;
      const maxSpeed = this.aiming ? this.aimSpeed : (this.sprinting ? this.sprintSpeed : this.walkSpeed);

      const sinY = Math.sin(this.yaw), cosY = Math.cos(this.yaw);
      // yaw=0 looks toward -Z (north)
      let wishX = (-sinY) * fwdInput + cosY * strafeInput;
      let wishZ = (-cosY) * fwdInput + (-sinY) * strafeInput;
      const wishLen = Math.hypot(wishX, wishZ);
      if (wishLen > 0.001) {
        wishX /= wishLen;
        wishZ /= wishLen;
      }
      const accel = this.onGround ? 18 : 6;
      this.vel.x = U.damp(this.vel.x, wishX * maxSpeed, accel, dt);
      this.vel.z = U.damp(this.vel.z, wishZ * maxSpeed, accel, dt);

      // Jump + gravity
      if (this.jumpQueued) {
        if (this.onGround) {
          this.yVel = 5.6;
          this.onGround = false;
          this.landKick = -0.05;
        }
        this.jumpQueued = false;
      }
      if (!this.onGround) {
        this.yVel -= 16.5 * dt;
        this.feet.y += this.yVel * dt;
        if (this.feet.y <= this.groundY) {
          const impact = -this.yVel;
          this.feet.y = this.groundY;
          this.yVel = 0;
          this.onGround = true;
          this.landKick = Math.min(0.09, impact * 0.012);
        }
      } else {
        this.feet.y = this.groundY;
      }

      // Horizontal movement, axis-separated collision
      const moveX = this.vel.x * dt;
      const moveZ = this.vel.z * dt;
      if (moveX !== 0) {
        const nx = this.feet.x + moveX;
        if (!this.collidesAt(nx, this.feet.z)) {
          this.feet.x = nx;
          this.distanceWalked += Math.abs(moveX);
        } else {
          this.vel.x = 0;
        }
      }
      if (moveZ !== 0) {
        const nz = this.feet.z + moveZ;
        if (!this.collidesAt(this.feet.x, nz)) {
          this.feet.z = nz;
          this.distanceWalked += Math.abs(moveZ);
        } else {
          this.vel.z = 0;
        }
      }

      const speed2D = Math.hypot(this.vel.x, this.vel.z);
      this.moving = speed2D > 0.5 && this.onGround;

      // Head bob + footstep audio
      if (this.moving) {
        this.walkTime += dt * (this.sprinting ? 11.5 : 8.5);
        const targetBob = Math.sin(this.walkTime) * (this.sprinting ? 0.055 : 0.038) * (1 - this.aimBlend * 0.55);
        this.bob = U.damp(this.bob, targetBob, 14, dt);
        this.stepTimer -= dt;
        if (this.stepTimer <= 0) {
          this.stepTimer = this.sprinting ? 0.31 : 0.43;
          this.audio.playThrottled('footstep', 0.22, { volume: this.sprinting ? 0.36 : 0.25, rate: U.rand(0.88, 1.12) });
        }
      } else {
        this.bob = U.damp(this.bob, 0, 10, dt);
        this.stepTimer = Math.min(this.stepTimer, 0.14);
      }
      this.landKick = U.damp(this.landKick, 0, 12, dt);

      this.updateCamera(dt, effects, speed2D);
    }

    updateCamera(dt, effects, speed2D) {
      const eye = this.camera.position;
      eye.x = this.feet.x;
      eye.y = this.feet.y + this.eyeHeight + this.bob + this.landKick - this.aimBlend * 0.035;
      eye.z = this.feet.z;

      // Explosion shake
      let sx = 0, sy = 0, sroll = 0;
      const shake = effects ? effects.getShake() : 0;
      if (shake > 0.001) {
        const amp = Math.min(0.09, shake * 0.055);
        this.shakeTime += dt * 52;
        sx = Math.sin(this.shakeTime * 1.7) * amp;
        sy = Math.cos(this.shakeTime * 1.3) * amp;
        sroll = Math.sin(this.shakeTime * 0.9) * amp * 1.4;
        eye.x += Math.sin(this.shakeTime * 2.1) * amp * 0.4;
        eye.y += Math.cos(this.shakeTime * 1.9) * amp * 0.4;
      }
      this.camera.rotation.set(this.pitch + sx, this.yaw + sy, sroll);
    }

    getForward(out) {
      return (out || new THREE.Vector3()).set(
        -Math.sin(this.yaw) * Math.cos(this.pitch),
        Math.sin(this.pitch),
        -Math.cos(this.yaw) * Math.cos(this.pitch)
      ).normalize();
    }

    getAimDir(out) {
      return this.getForward(out);
    }
  }

  CB.Player = Player;
})();
