/* 程序合成音效播放器 —— 所有 WAV 均由 tools/generate_audio.py 生成 */
(function () {
  'use strict';
  const CB = (window.CB = window.CB || {});

  const FILES = {
    fire_launcher: 'fire_launcher.wav',
    explosion: 'explosion.wav',
    explosion_chain: 'explosion_chain.wav',
    collapse: 'collapse.wav',
    reload: 'reload.wav',
    mode_switch: 'mode_switch.wav',
    ui_click: 'ui_click.wav',
    hitmarker: 'hitmarker.wav',
    barrel_fuse: 'barrel_fuse.wav',
    water_burst: 'water_burst.wav',
    ambient_city: 'ambient_city.wav',
    footstep: 'footstep.wav',
    weapon_upgrade: 'weapon_upgrade.wav',
    match_start: 'match_start.wav',
  };

  class AudioManager {
    constructor(basePath) {
      this.basePath = basePath || './assets/audio/';
      this.cache = {};
      this.muted = false;
      this.masterVolume = 0.82;
      this.ambient = null;
      this.lastPlayed = {};
    }

    preload() {
      Object.keys(FILES).forEach((key) => {
        const a = new Audio(this.basePath + FILES[key]);
        a.preload = 'auto';
        if (key === 'ambient_city') a.loop = true;
        this.cache[key] = a;
      });
    }

    /** Play a one-shot sound; clones let rapid explosions overlap. */
    play(key, opts) {
      if (this.muted) return;
      const base = this.cache[key];
      if (!base) return;
      opts = opts || {};
      const node = base.cloneNode(true);
      node.volume = Math.max(0, Math.min(1, (opts.volume === undefined ? 0.9 : opts.volume) * this.masterVolume));
      node.playbackRate = opts.rate || 1;
      try {
        const p = node.play();
        if (p && p.catch) p.catch(() => {});
      } catch (e) { /* autoplay guard */ }
    }

    /** Rate-limit very chatty sounds (footsteps, collapse impacts). */
    playThrottled(key, intervalSec, opts) {
      const now = performance.now() / 1000;
      if (this.lastPlayed[key] && now - this.lastPlayed[key] < intervalSec) return;
      this.lastPlayed[key] = now;
      this.play(key, opts);
    }

    startAmbient() {
      if (this.muted || !this.cache.ambient_city) return;
      if (!this.ambient) {
        this.ambient = this.cache.ambient_city.cloneNode(true);
        this.ambient.loop = true;
        this.ambient.volume = 0.26 * this.masterVolume;
      }
      try {
        const p = this.ambient.play();
        if (p && p.catch) p.catch(() => {});
      } catch (e) { /* ignored */ }
    }

    stopAmbient() {
      if (this.ambient) this.ambient.pause();
    }

    setMuted(muted) {
      this.muted = muted;
      if (muted) {
        if (this.ambient) this.ambient.pause();
      } else {
        this.startAmbient();
      }
    }

    toggleMute() {
      this.setMuted(!this.muted);
      return this.muted;
    }
  }

  CB.AudioManager = AudioManager;
})();
