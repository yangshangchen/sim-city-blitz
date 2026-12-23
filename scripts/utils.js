/* 通用数学与几何辅助 —— 模拟城市大作战 */
(function () {
  'use strict';

  const CB = (window.CB = window.CB || {});
  const TAU = Math.PI * 2;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const invLerp = (a, b, v) => (b === a ? 0 : (v - a) / (b - a));
  const smoothstep = (a, b, v) => {
    const t = clamp(invLerp(a, b, v), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const damp = (current, target, lambda, dt) => lerp(current, target, 1 - Math.exp(-lambda * dt));
  const rand = (a, b) => a + Math.random() * (b - a);
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const chance = (p) => Math.random() < p;
  const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  const easeInQuad = (t) => {
    t = clamp(t, 0, 1);
    return t * t;
  };

  /** Seconds -> "m:ss" */
  function formatTime(sec) {
    sec = Math.max(0, Math.ceil(sec));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  function formatNumber(n) {
    return Math.round(n).toLocaleString('en-US');
  }

  function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  // -------------------------------------------------------------------------
  // AABB helpers. Boxes are plain objects: { min: Vector3, max: Vector3 }.
  // -------------------------------------------------------------------------
  function makeBox(cx, cy, cz, sx, sy, sz) {
    return {
      min: new THREE.Vector3(cx - sx / 2, cy - sy / 2, cz - sz / 2),
      max: new THREE.Vector3(cx + sx / 2, cy + sy / 2, cz + sz / 2),
    };
  }

  function copyBox(b) {
    return { min: b.min.clone(), max: b.max.clone() };
  }

  function boxFromMinMax(minX, minY, minZ, maxX, maxY, maxZ) {
    return {
      min: new THREE.Vector3(minX, minY, minZ),
      max: new THREE.Vector3(maxX, maxY, maxZ),
    };
  }

  function closestPointOnAABB(p, box, out) {
    const o = out || new THREE.Vector3();
    o.x = clamp(p.x, box.min.x, box.max.x);
    o.y = clamp(p.y, box.min.y, box.max.y);
    o.z = clamp(p.z, box.min.z, box.max.z);
    return o;
  }

  function distancePointToAABB(p, box) {
    const cx = clamp(p.x, box.min.x, box.max.x);
    const cy = clamp(p.y, box.min.y, box.max.y);
    const cz = clamp(p.z, box.min.z, box.max.z);
    const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  function closestPointAndDistance(p, box) {
    const cx = clamp(p.x, box.min.x, box.max.x);
    const cy = clamp(p.y, box.min.y, box.max.y);
    const cz = clamp(p.z, box.min.z, box.max.z);
    const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
    return {
      dist: Math.sqrt(dx * dx + dy * dy + dz * dz),
      point: new THREE.Vector3(cx, cy, cz),
    };
  }

  function boxCenter(box, out) {
    const o = out || new THREE.Vector3();
    return o.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2);
  }

  /** Outward normal of the nearest AABB face for a point on / near the box. */
  function aabbNormalAt(box, point) {
    const eps = 0.06;
    const d = [
      { n: new THREE.Vector3(-1, 0, 0), v: Math.abs(point.x - box.min.x) },
      { n: new THREE.Vector3(1, 0, 0), v: Math.abs(point.x - box.max.x) },
      { n: new THREE.Vector3(0, -1, 0), v: Math.abs(point.y - box.min.y) },
      { n: new THREE.Vector3(0, 1, 0), v: Math.abs(point.y - box.max.y) },
      { n: new THREE.Vector3(0, 0, -1), v: Math.abs(point.z - box.min.z) },
      { n: new THREE.Vector3(0, 0, 1), v: Math.abs(point.z - box.max.z) },
    ];
    d.sort((a, b) => a.v - b.v);
    return d[0].n;
  }

  /** Ray vs AABB. dir need not be normalized. Returns {t, point} or null. */
  function rayAABB(origin, dir, box, tMax) {
    let tmin = 0;
    let tmax = tMax === undefined ? Infinity : tMax;
    const axes = ['x', 'y', 'z'];
    for (let i = 0; i < 3; i++) {
      const a = axes[i];
      const o = origin[a], d = dir[a];
      if (Math.abs(d) < 1e-8) {
        if (o < box.min[a] || o > box.max[a]) return null;
      } else {
        let t1 = (box.min[a] - o) / d;
        let t2 = (box.max[a] - o) / d;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) return null;
      }
    }
    if (tmax < 0) return null;
    const t = tmin >= 0 ? tmin : tmax;
    if (t < 0 || t > tMax) return null;
    return { t, point: origin.clone().addScaledVector(dir, t) };
  }

  function aabbOverlap2D(a, b) {
    return a.min.x <= b.max.x && a.max.x >= b.min.x && a.min.z <= b.max.z && a.max.z >= b.min.z;
  }

  // -------------------------------------------------------------------------
  // Keyframe sampling for JSON animation clips.
  // -------------------------------------------------------------------------
  function sampleTrack(keys, time, fallback) {
    if (!keys || !keys.length) return fallback || [0, 0, 0];
    if (time <= keys[0].t) return keys[0].v.slice();
    const last = keys[keys.length - 1];
    if (time >= last.t) return last.v.slice();
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i], b = keys[i + 1];
      if (time >= a.t && time <= b.t) {
        const t = (time - a.t) / Math.max(1e-6, b.t - a.t);
        return [lerp(a.v[0], b.v[0], t), lerp(a.v[1], b.v[1], t), lerp(a.v[2], b.v[2], t)];
      }
    }
    return last.v.slice();
  }

  function sampleClip(clip, time) {
    const out = { pos: [0, 0, 0], rot: [0, 0, 0] };
    if (!clip) return out;
    const tracks = clip.tracks || {};
    out.pos = sampleTrack(tracks.pos, time, [0, 0, 0]);
    out.rot = sampleTrack(tracks.rot, time, [0, 0, 0]);
    return out;
  }

  function disposeObject3D(root) {
    root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      // Materials are shared in this project, so they are intentionally not disposed here.
    });
  }

  CB.U = {
    TAU, clamp, lerp, invLerp, smoothstep, damp, rand, randInt, pick, chance,
    easeOutCubic, easeInQuad, formatTime, formatNumber,
    escapeHtml,
    makeBox, copyBox, boxFromMinMax, closestPointOnAABB, distancePointToAABB,
    closestPointAndDistance, boxCenter, aabbNormalAt, rayAABB, aabbOverlap2D,
    sampleTrack, sampleClip, disposeObject3D,
  };
})();
