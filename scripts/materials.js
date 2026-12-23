/* 材质库：所有贴图来自 ./textures，所有材质在运行时按需组装 */
(function () {
  'use strict';
  const CB = (window.CB = window.CB || {});

  function HexColor(hex) {
    return new THREE.Color(hex);
  }

  class MaterialLibrary {
    constructor(textures) {
      this.tex = textures;
      this.cache = {};
      this.paints = {};
      this.main = {};
      this.model = {};
      this.init();
    }

    /** Clone a texture and set repeat (keeps the shared image, new UV transform). */
    tiledTexture(key, rx, ry) {
      const src = this.tex[key];
      if (!src) return null;
      const t = src.clone();
      t.needsUpdate = true;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.anisotropy = 4;
      return t;
    }

    tiled(key, rx, ry, opts) {
      const id = key + '|' + rx + '|' + ry + '|' + JSON.stringify(opts || {});
      if (this.cache[id]) return this.cache[id];
      const map = this.tiledTexture(key, rx, ry);
      const m = new THREE.MeshStandardMaterial(Object.assign({
        map,
        roughness: 0.88,
        metalness: 0.02,
      }, opts || {}));
      this.cache[id] = m;
      return m;
    }

    std(mapKey, opts) {
      const id = 'std|' + mapKey + '|' + JSON.stringify(opts || {});
      if (this.cache[id]) return this.cache[id];
      const m = new THREE.MeshStandardMaterial(Object.assign({
        map: this.tex[mapKey],
        roughness: 0.82,
        metalness: 0.04,
      }, opts || {}));
      this.cache[id] = m;
      return m;
    }

    color(hex, opts) {
      const id = 'col|' + hex + '|' + JSON.stringify(opts || {});
      if (this.cache[id]) return this.cache[id];
      const m = new THREE.MeshStandardMaterial(Object.assign({
        color: HexColor(hex),
        roughness: 0.72,
        metalness: 0.08,
      }, opts || {}));
      this.cache[id] = m;
      return m;
    }

    basic(hex, opts) {
      const id = 'basic|' + hex + '|' + JSON.stringify(opts || {});
      if (this.cache[id]) return this.cache[id];
      const m = new THREE.MeshBasicMaterial(Object.assign({ color: HexColor(hex) }, opts || {}));
      this.cache[id] = m;
      return m;
    }

    init() {
      const T = this.tex;
      const M = this.main;

      // --- environment -----------------------------------------------------
      M.groundGrass = this.tiled('grass', 72, 72, { roughness: 0.96 });
      M.skyFallback = this.basic('#8edcff');

      // --- buildings -------------------------------------------------------
      M.facade = {};
      [
        'facade_house_beige_ground', 'facade_house_beige_upper',
        'facade_house_brick_ground', 'facade_house_brick_upper',
        'facade_cafe_ground', 'facade_cafe_upper',
        'facade_store', 'facade_office', 'facade_tower', 'facade_midrise',
      ].forEach((k) => {
        const isGlass = k === 'facade_office' || k === 'facade_tower';
        M.facade[k] = this.std(k, {
          roughness: isGlass ? 0.3 : 0.8,
          metalness: isGlass ? 0.45 : 0.03,
        });
      });
      M.roofTile = this.tiled('roof_tile', 2.5, 2.0, { roughness: 0.9 });
      M.roofFlat = this.tiled('roof_flat', 2.0, 2.0, { roughness: 0.95, color: HexColor('#d6d9d6') });
      M.concrete = this.tiled('concrete', 1.6, 1.6, { roughness: 0.92 });
      M.concreteDark = this.tiled('concrete', 1.2, 1.2, { roughness: 0.94, color: HexColor('#b1b3ae') });
      M.sidewalk = this.tiled('sidewalk', 1.0, 1.0, { roughness: 0.93 });
      M.asphaltPlain = this.tiled('asphalt_plain', 4, 4, { roughness: 0.95 });
      M.awning = this.std('awning_stripes', { roughness: 0.85, side: THREE.DoubleSide });

      // --- roads -----------------------------------------------------------
      M.roadBase = {
        road_street: this.std('road_street', { roughness: 0.96 }),
        road_intersection: this.std('road_intersection', { roughness: 0.96 }),
        road_expressway: this.std('road_expressway', { roughness: 0.96 }),
        road_overpass: this.std('road_overpass', { roughness: 0.96 }),
      };
      M.roadScorched = this.std('road_scorched', { roughness: 0.98 });
      M.roadCracked = this.std('road_cracked', { roughness: 0.98 });
      M.crater = new THREE.MeshBasicMaterial({
        map: T.crater, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      });

      // --- signs -----------------------------------------------------------
      M.signs = {};
      ['sign_cafe', 'sign_store', 'sign_office', 'sign_tower', 'sign_sky', 'sign_galaxy', 'sign_expressway', 'sign_mall'].forEach((k) => {
        if (T[k]) {
          M.signs[k] = new THREE.MeshStandardMaterial({
            map: T[k], transparent: true, alphaTest: 0.08, side: THREE.DoubleSide,
            roughness: 0.48, metalness: 0.08, emissive: new THREE.Color('#ffffff'),
            emissiveMap: T[k], emissiveIntensity: 0.28,
          });
        }
      });

      // --- decals ----------------------------------------------------------
      M.scorchDecal = new THREE.MeshBasicMaterial({
        map: T.scorch, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5,
      });
      M.crackDecal = new THREE.MeshBasicMaterial({
        map: T.crack, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
      });

      // --- foliage / flowers ----------------------------------------------
      M.leafSets = [
        [this.color('#0f4a18', { roughness: 0.95 }), this.color('#1b6122', { roughness: 0.95 }), this.color('#0a3a12', { roughness: 0.95 })],
        [this.color('#124e1b', { roughness: 0.95 }), this.color('#236a27', { roughness: 0.95 }), this.color('#0d3f15', { roughness: 0.95 })],
        [this.color('#104f21', { roughness: 0.95 }), this.color('#1d692b', { roughness: 0.95 }), this.color('#0b3b18', { roughness: 0.95 })],
        [this.color('#1c5512', { roughness: 0.95 }), this.color('#2f6b1c', { roughness: 0.95 }), this.color('#143f0e', { roughness: 0.95 })],
      ];
      M.pineLeaves = [
        this.color('#0c3d1d', { roughness: 0.96 }),
        this.color('#115026', { roughness: 0.96 }),
        this.color('#082c15', { roughness: 0.96 }),
      ];
      M.flower = {
        pink: this.color('#ff7da0', { roughness: 0.72, emissive: HexColor('#5a1020'), emissiveIntensity: 0.14 }),
        yellow: this.color('#ffc84a', { roughness: 0.72, emissive: HexColor('#5a3c05'), emissiveIntensity: 0.14 }),
        white: this.color('#fff4dc', { roughness: 0.72 }),
        purple: this.color('#b78cff', { roughness: 0.72 }),
      };
      M.soil = this.color('#4e3a28', { roughness: 1.0 });

      // --- props -----------------------------------------------------------
      M.wood = this.color('#835a33', { roughness: 0.86 });
      M.woodDark = this.color('#5c3f25', { roughness: 0.88 });
      M.red = new THREE.MeshStandardMaterial({ color: HexColor('#c9302a'), roughness: 0.46, metalness: 0.32 });
      M.barrel = this.std('barrel_red', { roughness: 0.48, metalness: 0.35 });
      M.barrelBand = this.color('#4a1311', { roughness: 0.5, metalness: 0.45 });

      // --- debris ----------------------------------------------------------
      M.debris = {
        concrete: this.color('#a8aaa5', { roughness: 0.96 }),
        concreteDark: this.color('#747672', { roughness: 0.96 }),
        brick: this.color('#a85b45', { roughness: 0.95 }),
        asphalt: this.color('#3d4044', { roughness: 0.98 }),
        metal: this.color('#8a969b', { roughness: 0.42, metalness: 0.78 }),
        darkMetal: this.color('#2f3539', { roughness: 0.56, metalness: 0.6 }),
        glass: new THREE.MeshStandardMaterial({ color: HexColor('#9edcf0'), roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.72 }),
        wood: this.color('#7e5b35', { roughness: 0.9 }),
        leaf: this.color('#2e7d32', { roughness: 0.94 }),
        flower: this.color('#ff98b6', { roughness: 0.8 }),
        red: this.color('#c9342c', { roughness: 0.55, metalness: 0.4 }),
        yellow: this.color('#f3c347', { roughness: 0.6 }),
        bark: this.color('#6d4b30', { roughness: 0.98 }),
        steel: this.color('#b4bdc1', { roughness: 0.26, metalness: 0.92 }),
      };

      // --- model materials -------------------------------------------------
      const m = this.model;
      m.gunmetal = new THREE.MeshStandardMaterial({
        map: T.gun_metal, color: HexColor('#aab2b8'), metalness: 0.78, roughness: 0.36,
      });
      m.olive = new THREE.MeshStandardMaterial({
        map: T.gun_olive, color: HexColor('#a8b394'), metalness: 0.32, roughness: 0.62,
      });
      m.steel = new THREE.MeshStandardMaterial({ color: HexColor('#b4bdc1'), metalness: 0.92, roughness: 0.26 });
      m.orange = new THREE.MeshStandardMaterial({
        color: HexColor('#e25a0c'), metalness: 0.35, roughness: 0.42,
        emissive: HexColor('#b23c00'), emissiveIntensity: 0.22,
      });
      m.rubber = new THREE.MeshStandardMaterial({ color: HexColor('#181b1e'), roughness: 0.95, metalness: 0.02 });
      m.glove = new THREE.MeshStandardMaterial({ color: HexColor('#06090c'), roughness: 0.92, metalness: 0.02 });
      m.sleeve = new THREE.MeshStandardMaterial({ color: HexColor('#43596e'), roughness: 0.9 });
      m.green_emit = new THREE.MeshBasicMaterial({ color: HexColor('#9dff78') });

      m.red = M.red;
      m.red_dark = this.color('#8a1f1b', { roughness: 0.5, metalness: 0.35 });
      m.dark_metal = this.color('#2d3338', { roughness: 0.52, metalness: 0.68 });
      m.steel = m.steel;
      m.bark = this.color('#6d4b30', { roughness: 0.98 });
      m.glass = new THREE.MeshStandardMaterial({ color: HexColor('#1d3f55'), metalness: 0.3, roughness: 0.12, transparent: true, opacity: 0.78 });
      m.dark = this.color('#16191c', { roughness: 0.85 });
      m.tire = this.color('#101214', { roughness: 0.98 });
      m.chrome = new THREE.MeshStandardMaterial({ color: HexColor('#d6dde0'), metalness: 0.95, roughness: 0.18 });
      m.headlight = new THREE.MeshStandardMaterial({ color: HexColor('#fff3c4'), emissive: HexColor('#ffe7a0'), emissiveIntensity: 0.9, roughness: 0.3 });
      m.taillight = new THREE.MeshStandardMaterial({ color: HexColor('#ff5c46'), emissive: HexColor('#ff2a1a'), emissiveIntensity: 0.8, roughness: 0.35 });
      m.lamp_emit = new THREE.MeshBasicMaterial({ color: HexColor('#ffecb0') });
      m.lamp_off = new THREE.MeshBasicMaterial({ color: HexColor('#514b3e') });
      m.body = this.carPaint('#e8e2d6');
      m.leaf_a = M.leafSets[0][0];
      m.leaf_b = M.leafSets[0][1];
      m.leaf_c = M.leafSets[0][2];
      // (model constructor aliases shown above are only defaults; per-tree overrides use leafSets/pineLeaves)
      m.burnt = this.color('#2c2725', { roughness: 0.96, metalness: 0.12 });
    }

    carPaint(hex) {
      if (!this.paints[hex]) {
        this.paints[hex] = new THREE.MeshStandardMaterial({
          color: HexColor(hex), roughness: 0.3, metalness: 0.55,
        });
      }
      return this.paints[hex];
    }

    /** Tint/colored material for a text model part lookup. */
    makeSpriteMaterial(texKey, colorHex, additive, opacity) {
      const map = this.tex[texKey];
      return new THREE.SpriteMaterial({
        map,
        color: HexColor(colorHex || '#ffffff'),
        transparent: true,
        opacity: opacity === undefined ? 1 : opacity,
        depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        fog: false,
      });
    }
  }

  CB.MaterialLibrary = MaterialLibrary;
})();
