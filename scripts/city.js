/* 城市生成器：街区、道路网、高架桥、建筑、植被、道具、天空与远景 */
(function () {
  'use strict';
  const CB = (window.CB = window.CB || {});
  const U = CB.U;

  class CityBuilder {
    constructor(scene, materials, textures, modelFactory, assets, data) {
      this.scene = scene;
      this.M = materials;
      this.T = textures;
      this.factory = modelFactory;
      this.assets = assets;
      this.data = data;
      this.world = null;
      this.nextPropIndex = {};
      this.blockTop = 0.145;
    }

    build() {
      const world = {
        scene: this.scene,
        data: this.data,
        materials: this.M,
        destructibles: [],
        colliders: [],
        landmarks: new Map(),
        clouds: [],
        timers: [],
        playerPos: new THREE.Vector3(),
        stats: {},
      };
      world.schedule = (delay, fn) => {
        world.timers.push({ t: delay, fn });
      };
      world.addCollider = (owner, minX, maxX, minZ, maxZ) => {
        const c = { owner, minX, maxX, minZ, maxZ, active: true };
        world.colliders.push(c);
        if (owner) owner.collider = c;
        return c;
      };
      this.world = world;

      this.buildSky(world);
      this.buildGround(world);
      this.buildBlocks(world);
      this.buildRoads(world);
      this.buildOverpass(world);
      this.buildBuildings(world);
      this.buildTrees(world);
      this.buildBushes(world);
      this.buildFlowerbeds(world);
      this.buildProps(world);
      this.buildBackdrop(world);

      world.stats = {
        destructibles: world.destructibles.length,
        buildings: world.destructibles.filter((d) => d.type === 'building').length,
        roads: world.destructibles.filter((d) => d.type === 'road').length,
        trees: world.destructibles.filter((d) => d.type === 'tree').length,
        props: world.destructibles.filter((d) => ['hydrant', 'lamp', 'vehicle', 'barrel', 'bench', 'billboard'].indexOf(d.type) >= 0).length,
        overpassSections: world.destructibles.filter((d) => d.type === 'overpass').length,
        pillars: world.destructibles.filter((d) => d.type === 'pillar').length,
        colliders: world.colliders.length,
      };
      return world;
    }

    // ---------------------------------------------------------------------
    // Sky, sun, clouds
    // ---------------------------------------------------------------------
    buildSky(world) {
      const sky = this.data.sky;
      const sunDir = new THREE.Vector3(sky.sunDir[0], sky.sunDir[1], sky.sunDir[2]).normalize();

      const skyMat = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          topColor: { value: new THREE.Color(sky.top) },
          horizonColor: { value: new THREE.Color(sky.horizon) },
          sunColor: { value: new THREE.Color(sky.sunColor) },
          sunDir: { value: sunDir.clone() },
        },
        vertexShader: [
          'varying vec3 vWorldPosition;',
          'void main() {',
          '  vec4 wp = modelMatrix * vec4(position, 1.0);',
          '  vWorldPosition = wp.xyz;',
          '  gl_Position = projectionMatrix * viewMatrix * wp;',
          '}',
        ].join('\n'),
        fragmentShader: [
          'uniform vec3 topColor;',
          'uniform vec3 horizonColor;',
          'uniform vec3 sunColor;',
          'uniform vec3 sunDir;',
          'varying vec3 vWorldPosition;',
          'void main() {',
          '  vec3 d = normalize(vWorldPosition);',
          '  float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);',
          '  vec3 col = mix(horizonColor, topColor, pow(h, 0.62));',
          '  float sd = max(dot(d, normalize(sunDir)), 0.0);',
          '  col += sunColor * pow(sd, 260.0) * 2.2;',
          '  col += sunColor * pow(sd, 12.0) * 0.22;',
          '  col = mix(col, vec3(0.82, 0.93, 0.98), pow(h, 9.0) * 0.12);',
          '  gl_FragColor = vec4(col, 1.0);',
          '}',
        ].join('\n'),
      });
      const dome = new THREE.Mesh(new THREE.SphereGeometry(430, 32, 20), skyMat);
      dome.renderOrder = -10;
      this.scene.add(dome);
      world.skyDome = dome;

      this.scene.fog = new THREE.Fog(sky.fog, sky.fogNear, sky.fogFar);

      const hemi = new THREE.HemisphereLight(sky.ambient, sky.ambientGround, 0.80);
      this.scene.add(hemi);
      world.hemiLight = hemi;

      const sun = new THREE.DirectionalLight(sky.sunLight, 1.40);
      sun.position.copy(sunDir).multiplyScalar(120);
      sun.target.position.set(0, 0, -10);
      sun.castShadow = true;
      sun.shadow.mapSize.width = 2048;
      sun.shadow.mapSize.height = 2048;
      sun.shadow.camera.left = -115;
      sun.shadow.camera.right = 115;
      sun.shadow.camera.top = 115;
      sun.shadow.camera.bottom = -115;
      sun.shadow.camera.near = 20;
      sun.shadow.camera.far = 320;
      sun.shadow.bias = -0.00035;
      if ('normalBias' in sun.shadow) sun.shadow.normalBias = 0.02;
      this.scene.add(sun);
      this.scene.add(sun.target);
      world.sunLight = sun;

      // Sun glow sprite in the sky
      const sunSprite = new THREE.Sprite(this.M.makeSpriteMaterial('glow', '#fff4c8', true, 0.95));
      sunSprite.position.copy(sunDir).multiplyScalar(360);
      sunSprite.scale.set(130, 130, 1);
      sunSprite.renderOrder = -8;
      this.scene.add(sunSprite);

      // Clouds — bright, soft, drifting slowly. A hand-placed group sits in the
      // northern sky so it is reliably visible from the playable district.
      const cloudTex = this.T.cloud;
      const addCloud = (x, y, z, sc, opacity, speed) => {
        const mat = new THREE.SpriteMaterial({
          map: cloudTex, color: new THREE.Color('#ffffff'),
          transparent: true, opacity: opacity, depthWrite: false, fog: false,
        });
        const s = new THREE.Sprite(mat);
        s.position.set(x, y, z);
        s.scale.set(sc, sc * 0.46, 1);
        s.renderOrder = -7;
        this.scene.add(s);
        world.clouds.push({ sprite: s, speed: speed, startX: x, range: 560 });
      };
      [
        [-170, 118, -280, 200, 0.86, 2.2],
        [30, 104, -315, 230, 0.9, 2.8],
        [190, 96, -230, 170, 0.82, 2.0],
        [-55, 152, -360, 190, 0.78, 1.8],
        [300, 120, -150, 170, 0.8, 2.4],
        [-310, 108, -120, 160, 0.8, 2.1],
        [112, 165, -260, 150, 0.72, 1.7],
      ].forEach((c) => addCloud(c[0], c[1], c[2], c[3], c[4], c[5]));
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + U.rand(-0.3, 0.3);
        const rad = U.rand(280, 390);
        const sc = U.rand(100, 180);
        addCloud(Math.cos(ang) * rad, U.rand(90, 160), Math.sin(ang) * rad - 40, sc, U.rand(0.55, 0.78), U.rand(1.6, 3.2));
      }
    }

    buildGround(world) {
      const groundMat = this.M.main.groundGrass;
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(620, 620), groundMat);
      ground.rotation.x = -Math.PI / 2;
      ground.position.set(0, -0.03, -20);
      ground.receiveShadow = true;
      this.scene.add(ground);
      world.ground = ground;

      // little grass rim strips beside the expressway (visual only)
      const stripMat = this.M.tiled('grass', 14, 1.2, { roughness: 0.96 });
      [-76.3, -96.8].forEach((z) => {
        const strip = new THREE.Mesh(new THREE.PlaneGeometry(220, 3.2), stripMat);
        strip.rotation.x = -Math.PI / 2;
        strip.position.set(0, -0.015, z);
        strip.receiveShadow = true;
        this.scene.add(strip);
      });
    }

    buildBlocks(world) {
      const M = this.M;
      this.data.blocks.forEach((b) => {
        const w = b.x1 - b.x0;
        const d = b.z1 - b.z0;
        const cx = (b.x0 + b.x1) / 2;
        const cz = (b.z0 + b.z1) / 2;

        // Sidewalk plinth around the whole block
        const slabMat = M.tiled('sidewalk', Math.max(1, w / 4), Math.max(1, d / 4), { roughness: 0.92, color: new THREE.Color('#e4e1d8') });
        const slab = new THREE.Mesh(new THREE.BoxGeometry(w, 0.14, d), slabMat);
        slab.position.set(cx, 0.07, cz);
        slab.receiveShadow = true;
        slab.castShadow = false;
        this.scene.add(slab);

        // Inner lot surface
        const iw = Math.max(2, w - 4.6);
        const id = Math.max(2, d - 4.6);
        let inner;
        if (b.surface === 'grass' || b.surface === 'park') {
          inner = new THREE.Mesh(new THREE.PlaneGeometry(iw, id), M.tiled('grass', Math.max(1, iw / 4.5), Math.max(1, id / 4.5), { roughness: 0.96 }));
        } else if (b.surface === 'plaza') {
          inner = new THREE.Mesh(new THREE.PlaneGeometry(iw, id), M.tiled('sidewalk', Math.max(1, iw / 3.2), Math.max(1, id / 3.2), { roughness: 0.9, color: new THREE.Color('#f4e8d4') }));
        } else {
          // parking lot
          inner = new THREE.Mesh(new THREE.PlaneGeometry(iw, id), M.tiled('asphalt_plain', Math.max(1, iw / 5), Math.max(1, id / 5), { roughness: 0.95, color: new THREE.Color('#c8c8c4') }));
        }
        inner.rotation.x = -Math.PI / 2;
        inner.position.set(cx, 0.146, cz);
        inner.receiveShadow = true;
        this.scene.add(inner);

        // park footpath
        if (b.surface === 'park') {
          const pathMat = M.tiled('sidewalk', 1.2, Math.max(1, (id - 8) / 3.2), { roughness: 0.9, color: new THREE.Color('#f1e3ce') });
          const path = new THREE.Mesh(new THREE.PlaneGeometry(3.4, Math.max(6, id - 9)), pathMat);
          path.rotation.x = -Math.PI / 2;
          path.rotation.z = 0.06;
          path.position.set(cx - 1.5, 0.149, cz);
          path.receiveShadow = true;
          this.scene.add(path);
        }
      });
    }

    // ---------------------------------------------------------------------
    // Roads — 12 m aligned cells, each cell is one destructible road segment
    // ---------------------------------------------------------------------
    buildRoads(world) {
      const M = this.M;
      const occupied = new Set();
      const cell = 12;
      const roads = this.data.roads;

      const isIntersectionCell = (x, z) => {
        for (const r of roads) {
          if (r.axis === 'z' && r.kind === 'street') {
            if (Math.abs(x - r.center) < 0.5 && z >= r.from - 0.5 && z <= r.to + 0.5) return true;
          }
        }
        return false;
      };

      const addRoad = (rd, x, z, isVertical) => {
        const key = x.toFixed(1) + ',' + z.toFixed(1);
        if (occupied.has(key)) return;
        occupied.add(key);

        const express = rd.kind === 'expressway';
        let texKey = express ? 'road_expressway' : 'road_street';
        if (!express && !isVertical && isIntersectionCell(x, z)) texKey = 'road_intersection';

        const pw = cell;
        const pd = express ? rd.width : cell;
        const geo = new THREE.PlaneGeometry(pw, pd);
        const mesh = new THREE.Mesh(geo, M.main.roadBase[texKey]);
        mesh.rotation.set(-Math.PI / 2, 0, isVertical ? Math.PI / 2 : 0);
        mesh.position.set(x, 0.036, z);
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        this.scene.add(mesh);

        const id = 'road_' + rd.id + '_' + Math.round(x) + '_' + Math.round(z);
        const hp = express ? 150 : 120;
        const d = {
          id,
          name: rd.name + (express ? ' 路段' : ' 路段'),
          type: 'road',
          roadKind: rd.kind,
          group: mesh,
          mesh,
          originalMaterial: mesh.material,
          center: new THREE.Vector3(x, 0.05, z),
          box: U.makeBox(x, 0.08, z, cell, 0.2, pd),
          hp,
          maxHp: hp,
          state: 0,
          dead: false,
          damageMult: 1.0,
          scoreValue: express ? 110 : 70,
          weight: express ? 110 : 70,
          craterSize: express ? [10.6, 17.8] : [10.6, 10.6],
          craterAdded: false,
          isVertical,
          texKey,
        };
        world.destructibles.push(d);

        // faint tyre/rubber edge stripes are baked in the texture; random pothole chips
        if (U.chance(0.18)) {
          const chip = this.makeBoxMesh(0.8, 0.02, 0.5, M.main.roadCracked);
          chip.position.set(x + U.rand(-3, 3), 0.041, z + U.rand(-3, 3));
          chip.rotation.y = U.rand(0, 3.1);
          chip.receiveShadow = true;
          this.scene.add(chip);
        }
      };

      roads.forEach((rd) => {
        for (let p = rd.from; p <= rd.to + 0.001; p += cell) {
          if (rd.axis === 'x') addRoad(rd, p, rd.center, false);
          else addRoad(rd, rd.center, p, true);
        }
      });
      world.roadOccupied = occupied;
    }

    // ---------------------------------------------------------------------
    // Overpass — 14 destructible deck sections over Central Road
    // ---------------------------------------------------------------------
    buildOverpass(world) {
      const op = this.data.overpass;
      const M = this.M;
      const L = op.sectionLength;
      const width = op.width;
      const deckY = op.deckY;

      for (let i = 0; i < op.sections; i++) {
        const z = op.zStart + L * (i + 0.5);
        const group = new THREE.Group();
        group.position.set(op.x, deckY, z);

        // main deck slab
        const deck = new THREE.Mesh(new THREE.BoxGeometry(width, 0.55, L - 0.25), M.main.concrete);
        deck.castShadow = true;
        deck.receiveShadow = true;
        group.add(deck);

        // underside beam
        const beam = new THREE.Mesh(new THREE.BoxGeometry(width - 1.1, 0.4, L - 0.6), M.main.concreteDark);
        beam.position.y = -0.43;
        beam.castShadow = true;
        group.add(beam);

        // road surface
        const top = new THREE.Mesh(new THREE.PlaneGeometry(width - 0.25, L - 0.35), M.main.roadBase.road_overpass);
        top.rotation.x = -Math.PI / 2;
        top.rotation.z = Math.PI / 2;
        top.position.y = 0.284;
        top.receiveShadow = true;
        group.add(top);

        // side parapets + metal rail
        [-1, 1].forEach((sx) => {
          const parapet = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.62, L - 0.25), M.main.concreteDark);
          parapet.position.set(sx * (width / 2 - 0.15), 0.55, 0);
          parapet.castShadow = true;
          group.add(parapet);
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, L - 0.3), M.model.steel);
          rail.position.set(sx * (width / 2 - 0.15), 0.98, 0);
          rail.castShadow = true;
          group.add(rail);
        });

        this.scene.add(group);

        const d = {
          id: 'overpass_' + i,
          name: '中央高架桥 · 第 ' + (i + 1) + ' 跨',
          type: 'overpass',
          group,
          x: op.x,
          z,
          originalY: deckY,
          width,
          length: L,
          tiltDir: i % 2 === 0 ? 1 : -1,
          box: U.fromMinMax(
            op.x - width / 2 - 0.25, deckY - 0.75, z - L / 2,
            op.x + width / 2 + 0.25, deckY + 0.62, z + L / 2
          ),
          hp: 300,
          maxHp: 300,
          state: 0,
          dead: false,
          damageMult: 1.0,
          scoreValue: 900,
          weight: 900,
        };
        world.destructibles.push(d);
      }

      // pillars
      op.pillarsZ.forEach((z, idx) => {
        const group = new THREE.Group();
        group.position.set(op.x, 0.14, z);
        const h = op.pillarHeight;
        const shaft = new THREE.Mesh(new THREE.BoxGeometry(1.05, h, 1.05), M.main.concrete);
        shaft.position.y = h / 2;
        shaft.castShadow = true;
        shaft.receiveShadow = true;
        group.add(shaft);
        const capital = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.36, 1.5), M.main.concreteDark);
        capital.position.y = h - 0.18;
        capital.castShadow = true;
        group.add(capital);
        const foot = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.45, 1.6), M.main.concreteDark);
        foot.position.y = 0.225;
        foot.castShadow = true;
        group.add(foot);
        const strip = new THREE.Mesh(new THREE.BoxGeometry(1.11, 0.5, 1.11), M.model.orange);
        strip.position.y = 3.2;
        group.add(strip);
        this.scene.add(group);

        const d = {
          id: 'pillar_' + idx,
          name: '高架桥墩',
          type: 'pillar',
          group,
          x: op.x,
          z,
          tiltDir: idx % 2 === 0 ? 1 : -1,
          center: new THREE.Vector3(op.x, 4.2, z),
          box: U.makeBox(op.x, 4.1, z, 1.5, 8.1, 1.5),
          hp: 320,
          maxHp: 320,
          state: 0,
          dead: false,
          damageMult: 1.0,
          scoreValue: 380,
          weight: 380,
        };
        d.collider = world.addCollider(d, op.x - 0.78, op.x + 0.78, z - 0.78, z + 0.78);
        world.destructibles.push(d);
      });
    }

    // ---------------------------------------------------------------------
    // Buildings
    // ---------------------------------------------------------------------
    buildBuildings(world) {
      const baseY = 0.15;
      this.data.buildings.forEach((def) => {
        const d = this.createBuilding(world, def, baseY);
        world.destructibles.push(d);
        if (this.data.landmarks && this.data.landmarks.indexOf(def.id) >= 0) {
          world.landmarks.set(def.id, d);
        }
      });
    }

    createBuilding(world, def, baseY) {
      const M = this.M;
      const group = new THREE.Group();
      group.position.set(def.x, baseY, def.z);
      if (def.rot) group.rotation.y = def.rot;
      this.scene.add(group);

      const kind = def.kind;
      const style = def.style || kind;
      const w = def.w, dep = def.d;
      const floors = def.floors;
      const fh = def.floorH;
      const modules = [];

      const facadeMats = (floorIndex) => {
        let groundKey, upperKey;
        if (kind === 'house') {
          groundKey = 'facade_house_' + style + '_ground';
          upperKey = 'facade_house_' + style + '_upper';
        } else if (kind === 'cafe') {
          groundKey = 'facade_cafe_ground';
          upperKey = 'facade_cafe_upper';
        } else if (kind === 'store') {
          groundKey = upperKey = 'facade_store';
        } else if (kind === 'office') {
          groundKey = upperKey = 'facade_office';
        } else if (kind === 'tower') {
          groundKey = upperKey = 'facade_tower';
        } else {
          groundKey = upperKey = 'facade_midrise';
        }
        const side = M.main.facade[floorIndex === 0 ? groundKey : upperKey];
        return [side, side, M.main.roofFlat, M.main.concrete, side, side];
      };

      // Simple foundation plinth (kept as rubble base after collapse)
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.35, 0.45, dep + 0.35), M.main.concreteDark);
      plinth.position.y = 0.225;
      plinth.receiveShadow = true;
      plinth.castShadow = true;
      group.add(plinth);

      // Floor modules
      for (let i = 0; i < floors; i++) {
        const geo = new THREE.BoxGeometry(w, fh - 0.04, dep);
        const mesh = new THREE.Mesh(geo, facadeMats(i));
        mesh.position.y = i * fh + fh / 2;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.name = def.id + '_floor_' + i;
        group.add(mesh);
        modules.push({ mesh, h: fh, kind: 'floor', floor: i });
      }

      const topY = floors * fh;
      let roofModule = null;

      if (kind === 'house') {
        const roofH = 2.5;
        const roofMesh = this.createGableRoof(w + 0.9, dep + 0.9, roofH, M.main.roofTile);
        roofMesh.position.y = topY + roofH / 2;
        roofMesh.castShadow = true;
        roofMesh.receiveShadow = true;
        roofMesh.name = def.id + '_roof';
        // chimney
        const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.5, 0.72), M.main.facade.facade_house_brick_upper);
        chimney.position.set(w * 0.24, roofH * 0.34, dep * 0.08);
        chimney.castShadow = true;
        roofMesh.add(chimney);
        group.add(roofMesh);
        roofModule = { mesh: roofMesh, h: roofH, kind: 'roof' };
        modules.push(roofModule);
      } else if (kind === 'cafe') {
        const roofH = 0.42;
        const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.7, roofH, dep + 0.7), M.main.roofFlat);
        roof.position.y = topY + roofH / 2;
        roof.castShadow = true;
        roof.receiveShadow = true;
        roof.name = def.id + '_roof';
        group.add(roof);
        roofModule = { mesh: roof, h: roofH, kind: 'roof' };
        modules.push(roofModule);
        // corner parapets
        const pMat = M.main.concreteDark;
        [[-(w / 2 + 0.15), 0, 0.3, dep + 0.7], [(w / 2 + 0.15), 0, 0.3, dep + 0.7], [0, -(dep / 2 + 0.15), w + 0.7, 0.3]].forEach((p) => {
          const m = new THREE.Mesh(new THREE.BoxGeometry(p[2], 0.5, p[3]), pMat);
          m.position.set(p[0], topY + 0.7, p[1]);
          m.castShadow = true;
          roof.add(m);
        });
        // striped awning on the front
        if (def.awning) {
          const aw = new THREE.Group();
          const stripe = new THREE.Mesh(new THREE.BoxGeometry(w * 0.8, 0.09, 1.6), M.main.awning);
          stripe.position.set(0, 3.08, 0.55);
          stripe.rotation.x = 0.2;
          stripe.castShadow = true;
          aw.add(stripe);
          const valance = new THREE.Mesh(new THREE.BoxGeometry(w * 0.8, 0.24, 0.06), M.main.awning);
          valance.position.set(0, 2.9, 1.36);
          aw.add(valance);
          aw.position.set(0, 0, dep / 2 + 0.02);
          group.add(aw);
          // Building-destruction code hides this group when destroyed.
          // Store it on the destructible after creation below.
        }
      } else if (kind === 'store') {
        const roofH = 0.4;
        const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.85, roofH, dep + 0.85), M.main.roofFlat);
        roof.position.y = topY + roofH / 2;
        roof.castShadow = true;
        roof.receiveShadow = true;
        roof.name = def.id + '_roof';
        group.add(roof);
        roofModule = { mesh: roof, h: roofH, kind: 'roof' };
        modules.push(roofModule);
        // rooftop AC units
        [-w * 0.25, w * 0.22].forEach((ax, i) => {
          const ac = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.8, 1.0), M.model.dark_metal);
          ac.position.set(ax, 0.55, -dep * 0.18 + i * 0.5);
          ac.castShadow = true;
          roof.add(ac);
        });
      } else if (kind === 'office') {
        const crownH = 2.2;
        const crownSide = M.main.facade.facade_office;
        const crown = new THREE.Mesh(new THREE.BoxGeometry(w * 0.64, crownH, dep * 0.64),
          [crownSide, crownSide, M.main.roofFlat, M.main.concrete, crownSide, crownSide]);
        crown.position.y = topY + crownH / 2;
        crown.castShadow = true;
        crown.receiveShadow = true;
        crown.name = def.id + '_crown';
        const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 4.5, 8), M.model.steel);
        antenna.position.y = crownH / 2 + 2.25;
        antenna.castShadow = true;
        crown.add(antenna);
        const tip = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), M.model.orange);
        tip.position.y = crownH / 2 + 4.5;
        crown.add(tip);
        group.add(crown);
        roofModule = { mesh: crown, h: crownH, kind: 'roof' };
        modules.push(roofModule);
      } else if (kind === 'tower') {
        const roofH = 0.45;
        const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, roofH, dep + 0.5), M.main.roofFlat);
        roof.position.y = topY + roofH / 2;
        roof.castShadow = true;
        roof.receiveShadow = true;
        roof.name = def.id + '_roof';
        var towerRoofH = roofH;
        if (def.crown) {
          const crown = new THREE.Mesh(new THREE.BoxGeometry(w * 0.5, 1.8, dep * 0.5), M.main.concreteDark);
          crown.position.y = 0.9;
          crown.castShadow = true;
          roof.add(crown);
          const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 3.8, 8), M.model.steel);
          ant.position.y = 1.8 + 1.9;
          crown.add(ant);
        }
        if (def.roofTank) {
          const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 2.6, 14), M.main.concreteDark);
          tank.position.set(w * 0.2, 0.45 + 1.3, -dep * 0.12);
          tank.castShadow = true;
          roof.add(tank);
          const lid = new THREE.Mesh(new THREE.ConeGeometry(1.38, 0.6, 14), M.model.dark_metal);
          lid.position.set(w * 0.2, 0.45 + 2.9, -dep * 0.12);
          roof.add(lid);
          var towerTopExtra = 2.6;
        }
        group.add(roof);
        roofModule = { mesh: roof, h: roofH, kind: 'roof' };
        modules.push(roofModule);
      } else {
        // midrise
        const roofH = 0.42;
        const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.55, roofH, dep + 0.55), M.main.roofFlat);
        roof.position.y = topY + roofH / 2;
        roof.castShadow = true;
        roof.receiveShadow = true;
        roof.name = def.id + '_roof';
        roofModule = { mesh: roof, h: roofH, kind: 'roof' };
        modules.push(roofModule);
        [-w * 0.24, w * 0.2].forEach((ax) => {
          const ac = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.7, 0.95), M.model.dark_metal);
          ac.position.set(ax, 0.52, -dep * 0.16);
          ac.castShadow = true;
          roof.add(ac);
        });
        group.add(roof);
      }

      // Signage, mounted on the front (+Z) face just below the roofline
      if (def.sign) {
        const signMat = M.main.signs[def.sign.replace('.png', '')];
        if (signMat && signMat.map && signMat.map.image) {
          const aspect = signMat.map.image.width / signMat.map.image.height;
          const widths = { cafe: 8.8, store: 9.4, office: 11.5, tower: 9.6, midrise: 10.0 };
          const sw = Math.min(widths[kind] || 8.5, w * 0.8);
          const sh = sw / aspect;
          let signY;
          if (kind === 'cafe') signY = topY - 0.7;
          else if (kind === 'store') signY = topY - 0.48;
          else signY = topY - 1.55;
          const hostModule = modules[floors - 1]; // highest storey
          const sign = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), signMat);
          sign.position.set(0, signY - hostModule.mesh.position.y, dep / 2 + 0.11);
          sign.renderOrder = 2;
          hostModule.mesh.add(sign);
        }
      }

      // Estimated top (for smoke columns and labels); antenna/tank extras included approximately
      let topLocal = 0;
      modules.forEach((m) => { topLocal = Math.max(topLocal, m.mesh.position.y + m.h / 2); });
      let height = topLocal;

      const palettes = {
        house: ['concrete', 'concreteDark', 'glass', 'wood'],
        cafe: ['brick', 'concrete', 'glass', 'wood'],
        store: ['concrete', 'metal', 'glass', 'concreteDark'],
        office: ['concrete', 'glass', 'metal', 'concreteDark'],
        tower: ['concrete', 'concreteDark', 'glass', 'metal'],
        midrise: ['concrete', 'brick', 'glass', 'metal'],
      };

      const d = {
        id: def.id,
        name: def.name,
        type: 'building',
        kind,
        x: def.x,
        z: def.z,
        w,
        d: dep,
        baseY,
        floors,
        group,
        modules,
        activeModules: modules.slice(),
        wallDecals: [],
        box: U.fromMinMax(def.x - w / 2, baseY, def.z - dep / 2, def.x + w / 2, baseY + height, def.z + dep / 2),
        hp: def.hp,
        maxHp: def.hp,
        state: 0,
        dead: false,
        damageMult: 1.0,
        scoreValue: def.score,
        weight: def.score,
        debrisPalette: palettes[kind] || palettes.midrise,
        dustColor: kind === 'house' && style === 'brick' ? '#a38577' : '#a59f93',
        awningMesh: null,
      };

      // find awning group if present (only cafe)
      if (kind === 'cafe' && def.awning) {
        group.children.forEach((c) => { if (c.type === 'Group' && c !== roofModule.mesh) d.awningMesh = c; });
      }
      d.collider = world.addCollider(d, def.x - w / 2, def.x + w / 2, def.z - dep / 2, def.z + dep / 2);
      return d;
    }

    /** Triangular-prism gable roof, ridge along X. Geometry is centered at y=0. */
    createGableRoof(w, d, h, material) {
      const hw = w / 2, hd = d / 2, hh = h / 2;
      const A = [-hw, -hh, -hd], B = [hw, -hh, -hd], C = [hw, -hh, hd], D = [-hw, -hh, hd];
      const E = [-hw, hh, 0], F = [hw, hh, 0];
      const tris = [
        D, C, F, D, F, E,       // front slope (+Z)
        B, A, E, B, E, F,       // back slope (-Z)
        A, D, E,                // left gable (-X)
        B, F, C,                // right gable (+X)
      ];
      const pos = [];
      const uv = [];
      tris.forEach((p) => {
        pos.push(p[0], p[1], p[2]);
        uv.push((p[0] / w + 0.5) * 2.4, (p[2] / d + 0.5) * 2.2 + (p[1] / h) * 0.25);
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, material);
      return mesh;
    }

    // ---------------------------------------------------------------------
    // Trees, bushes, flowers
    // ---------------------------------------------------------------------
    buildTrees(world) {
      const M = this.M.main;
      const treeModel = this.assets.models['tree'];
      const pineModel = this.assets.models['tree_pine'];
      const baseY = 0.145;

      this.data.trees.forEach((t, idx) => {
        const isPine = t.model === 'tree_pine';
        const variant = ((t.variant || 0) % 4 + 4) % 4;
        let overrides, leafPalette;
        if (isPine) {
          overrides = { leaf_a: M.pineLeaves[0], leaf_b: M.pineLeaves[1], leaf_c: M.pineLeaves[2] };
          leafPalette = ['#2b6b3b', '#388049', '#235530'];
        } else {
          const set = M.leafSets[variant];
          overrides = { leaf_a: set[0], leaf_b: set[1], leaf_c: set[2] };
          leafPalette = ['#3f9a3b', '#5eb24a', '#2f7f31', '#226b2a'];
        }
        const built = this.factory.build(isPine ? pineModel : treeModel, { materials: overrides });
        const group = built.group;
        const s = t.scale || 1;
        group.position.set(t.x, baseY, t.z);
        group.rotation.y = U.rand(0, Math.PI * 2);
        group.scale.setScalar(s);
        this.scene.add(group);

        const canopyParts = built.parts
          .filter((p) => p.name.indexOf('canopy_') === 0 || p.name.indexOf('tier_') === 0)
          .sort((a, b) => a.position.y - b.position.y);

        const height = (isPine ? 7.1 : 6.7) * s;
        const radius = 2.15 * s;
        const d = {
          id: 'tree_' + idx,
          name: isPine ? '松柏' : '阔叶行道树',
          type: 'tree',
          group,
          x: t.x,
          z: t.z,
          scale: s,
          baseY,
          canopyParts,
          leafPalette,
          baseRot: { x: 0, y: group.rotation.y, z: 0 },
          toppleAxis: U.chance(0.5) ? 'x' : 'z',
          toppleSign: U.chance(0.5) ? 1 : -1,
          box: U.makeBox(t.x, baseY + height * 0.52, t.z, radius * 2, height, radius * 2),
          hp: 150,
          maxHp: 150,
          state: 0,
          dead: false,
          damageMult: 0.38,
          scoreValue: 170,
          weight: 170,
        };
        d.collider = world.addCollider(d, t.x - 0.34 * s, t.x + 0.34 * s, t.z - 0.34 * s, t.z + 0.34 * s);
        world.destructibles.push(d);
      });
    }

    buildBushes(world) {
      const M = this.M.main;
      const baseY = 0.145;
      const geo = new THREE.IcosahedronGeometry(0.7, 1);
      this.data.bushes.forEach((b, idx) => {
        const group = new THREE.Group();
        const s = b.scale || 1;
        group.position.set(b.x, baseY, b.z);
        group.rotation.y = U.rand(0, 6.28);
        const set = M.leafSets[idx % M.leafSets.length];
        const clumps = [];
        const offsets = [[0, 0.55, 0], [0.6, 0.45, 0.2], [-0.55, 0.42, -0.15], [0.15, 0.5, -0.55]];
        offsets.forEach((o, i) => {
          const m = new THREE.Mesh(geo, set[i % set.length]);
          m.position.set(o[0] * s, o[1] * s, o[2] * s);
          m.scale.set(s * U.rand(0.85, 1.15), s * U.rand(0.68, 0.9), s * U.rand(0.85, 1.15));
          m.rotation.set(U.rand(0, 1), U.rand(0, 3), U.rand(0, 1));
          m.castShadow = true;
          m.receiveShadow = true;
          group.add(m);
          clumps.push(m);
        });
        this.scene.add(group);
        const d = {
          id: 'bush_' + idx,
          name: '灌木丛',
          type: 'bush',
          group,
          x: b.x,
          z: b.z,
          baseY,
          scale: s,
          clumps,
          leafPalette: ['#3f9a3b', '#2f7f31', '#226b2a', '#5eb24a'],
          box: U.makeBox(b.x, baseY + 0.7 * s, b.z, 2.0 * s, 1.55 * s, 2.0 * s),
          hp: 34,
          maxHp: 34,
          state: 0,
          dead: false,
          damageMult: 1.25,
          scoreValue: 45,
          weight: 45,
        };
        world.destructibles.push(d);
      });
    }

    buildFlowerbeds(world) {
      const lib = this.M;
      const M = lib.main;
      const baseY = 0.145;
      const stemMat = M.leafSets[0][2];
      const headGeo = new THREE.IcosahedronGeometry(0.17, 0);
      const stemGeo = new THREE.CylinderGeometry(0.028, 0.036, 0.42, 6);
      this.data.flowerbeds.forEach((f, idx) => {
        const group = new THREE.Group();
        group.position.set(f.x, baseY, f.z);
        group.rotation.y = f.rot || 0;
        const soil = new THREE.Mesh(new THREE.BoxGeometry(f.w, 0.2, f.d), lib.main.soil);
        soil.position.y = 0.1;
        soil.receiveShadow = true;
        soil.castShadow = true;
        group.add(soil);

        const paletteName = f.color || 'mixed';
        const colors = paletteName === 'pink' ? ['pink', 'pink', 'white']
          : paletteName === 'yellow' ? ['yellow', 'yellow', 'white'] : ['pink', 'yellow', 'purple'];
        const petalColors = paletteName === 'pink' ? ['#ff9cbc', '#ffd1df', '#fff0bd']
          : paletteName === 'yellow' ? ['#ffd45c', '#ffe9a0', '#fff2c0']
            : ['#ff9cbc', '#ffd45c', '#b78cff', '#fff0bd'];
        const flowerHeads = [];
        [-f.w * 0.3, 0, f.w * 0.3].forEach((fx, i) => {
          const cluster = new THREE.Group();
          cluster.position.set(fx + U.rand(-0.15, 0.15), 0.2, U.rand(-f.d * 0.18, f.d * 0.18));
          const stem = new THREE.Mesh(stemGeo, stemMat);
          stem.position.y = 0.21;
          cluster.add(stem);
          const cname = colors[i % colors.length];
          const head = new THREE.Mesh(headGeo, M.flower[cname]);
          head.position.y = 0.48;
          head.scale.set(1, 0.55, 1);
          head.rotation.set(U.rand(-0.3, 0.3), U.rand(0, 3), U.rand(-0.3, 0.3));
          head.castShadow = false;
          cluster.add(head);
          const heart = new THREE.Mesh(new THREE.IcosahedronGeometry(0.065, 0), M.flower.yellow);
          heart.position.y = 0.51;
          cluster.add(heart);
          group.add(cluster);
          flowerHeads.push(cluster);
        });
        this.scene.add(group);
        const d = {
          id: 'flower_' + idx,
          name: '花圃',
          type: 'flowerbed',
          group,
          x: f.x,
          z: f.z,
          baseY,
          flowerHeads,
          petalColors,
          box: U.makeBox(f.x, baseY + 0.45, f.z, Math.max(f.w, f.d), 0.9, Math.max(f.w, f.d)),
          hp: 28,
          maxHp: 28,
          state: 0,
          dead: false,
          damageMult: 1.4,
          scoreValue: 35,
          weight: 35,
        };
        world.destructibles.push(d);
      });
    }

    // ---------------------------------------------------------------------
    // Props: hydrants, lamps, cars, barrels, benches, billboards
    // ---------------------------------------------------------------------
    buildProps(world) {
      const baseY = 0.145;
      const hydrantModel = this.assets.models['hydrant'];
      const sedanModel = this.assets.models['sedan'];
      const lampModel = this.assets.models['street_lamp'];

      this.data.props.forEach((p, idx) => {
        const id = p.type + '_' + idx;
        if (p.type === 'hydrant') {
          const built = this.factory.build(hydrantModel, {});
          const group = built.group;
          group.position.set(p.x, baseY, p.z);
          this.scene.add(group);
          const d = {
            id, name: '消防栓', type: 'hydrant', group,
            partsByName: built.partsByName,
            x: p.x, z: p.z, baseY,
            tiltDir: U.chance(0.5) ? 1 : -1,
            box: U.makeBox(p.x, baseY + 0.58, p.z, 0.95, 1.16, 0.95),
            hp: 160, maxHp: 160, state: 0, dead: false,
            damageMult: 0.45, scoreValue: 220, weight: 220,
          };
          d.collider = world.addCollider(d, p.x - 0.26, p.x + 0.26, p.z - 0.26, p.z + 0.26);
          world.destructibles.push(d);
        } else if (p.type === 'lamp') {
          const built = this.factory.build(lampModel, {});
          const group = built.group;
          group.position.set(p.x, baseY, p.z);
          group.rotation.y = p.rot || 0;
          this.scene.add(group);
          const d = {
            id, name: '城市路灯', type: 'lamp', group,
            bulbMesh: built.partsByName.bulb,
            x: p.x, z: p.z, baseY,
            tiltDir: U.chance(0.5) ? 1 : -1,
            box: U.makeBox(p.x, baseY + 2.7, p.z, 2.4, 5.4, 2.4),
            hp: 110, maxHp: 110, state: 0, dead: false,
            damageMult: 0.4, scoreValue: 140, weight: 140,
          };
          world.destructibles.push(d);
        } else if (p.type === 'car') {
          const bodyMat = this.M.carPaint(p.color || '#e8e2d6');
          const built = this.factory.build(sedanModel, { materials: { body: bodyMat } });
          const group = built.group;
          group.position.set(p.x, baseY, p.z);
          group.rotation.y = p.rot || 0;
          this.scene.add(group);
          const bodyParts = built.parts.filter((m) => m.userData.materialKey === 'body');
          const glassParts = built.parts.filter((m) => m.userData.materialKey === 'glass');
          const swapped = Math.abs(Math.sin(p.rot || 0)) > 0.7;
          const w = swapped ? 4.5 : 2.0;
          const dep = swapped ? 2.0 : 4.5;
          const d = {
            id, name: p.name || '城市轿车', type: 'vehicle', group,
            bodyParts, glassParts,
            x: p.x, z: p.z, baseY,
            tiltDir: U.chance(0.5) ? 1 : -1,
            pendingBlast: false,
            box: U.makeBox(p.x, baseY + 0.82, p.z, w, 1.65, dep),
            hp: 170, maxHp: 170, state: 0, dead: false,
            damageMult: 0.55, scoreValue: 380, weight: 380,
          };
          d.collider = world.addCollider(d, p.x - w / 2, p.x + w / 2, p.z - dep / 2, p.z + dep / 2);
          world.destructibles.push(d);
        } else if (p.type === 'barrel') {
          const group = new THREE.Group();
          group.position.set(p.x, baseY, p.z);
          const body = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 1.12, 18), this.M.main.barrel);
          body.position.y = 0.56;
          body.castShadow = true;
          body.receiveShadow = true;
          group.add(body);
          [0.06, 1.05].forEach((y) => {
            const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.405, 0.405, 0.075, 18), this.M.main.barrelBand);
            ring.position.y = y;
            group.add(ring);
          });
          const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.385, 0.385, 0.2, 18, 1, true), this.M.model.orange);
          stripe.position.y = 0.56;
          stripe.visible = false; // painted band already in texture
          this.scene.add(group);
          const d = {
            id, name: '红色油桶', type: 'barrel', group,
            x: p.x, z: p.z, baseY,
            fusing: false, detonated: false, fuseTimer: 0,
            box: U.makeBox(p.x, baseY + 0.56, p.z, 0.88, 1.18, 0.88),
            hp: 30, maxHp: 30, state: 0, dead: false,
            damageMult: 1.2, scoreValue: 260, weight: 260,
          };
          world.destructibles.push(d);
        } else if (p.type === 'bench') {
          const group = new THREE.Group();
          group.position.set(p.x, baseY, p.z);
          group.rotation.y = p.rot || 0;
          const seat = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.12, 0.58), this.M.main.wood);
          seat.position.y = 0.55;
          seat.castShadow = true;
          group.add(seat);
          [-0.86, 0.86].forEach((lx) => {
            [-0.2, 0.2].forEach((lz) => {
              const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.1), this.M.model.dark_metal);
              leg.position.set(lx, 0.25, lz);
              leg.castShadow = true;
              group.add(leg);
            });
          });
          const back = new THREE.Group();
          [0.78, 0.98, 1.18].forEach((y) => {
            const slat = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.15, 0.07), this.M.main.wood);
            slat.position.set(0, y, -0.28);
            slat.castShadow = true;
            back.add(slat);
          });
          [-0.86, 0.86].forEach((lx) => {
            const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.7, 0.08), this.M.model.dark_metal);
            strut.position.set(lx, 0.86, -0.27);
            back.add(strut);
          });
          group.add(back);
          this.scene.add(group);
          const d = {
            id, name: '公园长椅', type: 'bench', group, backMesh: back,
            x: p.x, z: p.z, baseY,
            tiltDir: U.chance(0.5) ? 1 : -1,
            box: U.makeBox(p.x, baseY + 0.68, p.z, 2.4, 1.36, 1.2),
            hp: 90, maxHp: 90, state: 0, dead: false,
            damageMult: 0.8, scoreValue: 90, weight: 90,
          };
          world.destructibles.push(d);
        } else if (p.type === 'billboard') {
          const group = new THREE.Group();
          group.position.set(p.x, baseY, p.z);
          group.rotation.y = p.rot || 0;
          const signW = p.w || 9;
          const signH = p.h || 3.5;
          const bottomY = 3.0;
          const signCenterY = bottomY + signH / 2;
          const postTop = bottomY + signH * 0.92;
          [-signW * 0.34, signW * 0.34].forEach((px) => {
            const post = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, postTop, 10), this.M.model.dark_metal);
            post.position.set(px, postTop / 2, 0);
            post.castShadow = true;
            group.add(post);
          });
          [signCenterY - signH * 0.32, signCenterY + signH * 0.32].forEach((y) => {
            const bar = new THREE.Mesh(new THREE.BoxGeometry(signW * 0.82, 0.14, 0.14), this.M.model.dark_metal);
            bar.position.set(0, y, 0.03);
            bar.castShadow = true;
            group.add(bar);
          });
          const back = new THREE.Mesh(new THREE.BoxGeometry(signW, signH, 0.16), this.M.model.dark_metal);
          back.position.set(0, signCenterY, -0.1);
          back.castShadow = true;
          group.add(back);
          const signMat = this.M.main.signs[(p.sign || '').replace('.png', '')];
          if (signMat) {
            const sign = new THREE.Mesh(new THREE.PlaneGeometry(signW, signH), signMat);
            sign.position.set(0, signCenterY, 0.01);
            sign.renderOrder = 2;
            group.add(sign);
          }
          this.scene.add(group);
          const d = {
            id, name: p.name || '广告牌', type: 'billboard', group,
            x: p.x, z: p.z, baseY, w: signW, h: signH,
            tiltDir: U.chance(0.5) ? 1 : -1,
            box: U.makeBox(p.x, baseY + postTop * 0.55, p.z, signW + 0.6, postTop + signH * 0.4, 1.5),
            hp: 300, maxHp: 300, state: 0, dead: false,
            damageMult: 1.0, scoreValue: 320, weight: 320,
          };
          world.destructibles.push(d);
        }
      });
    }

    // ---------------------------------------------------------------------
    // Distant skyline + hills (background only, out of reach)
    // ---------------------------------------------------------------------
    buildBackdrop(world) {
      const M = this.M;
      const colors = ['#9ab5c8', '#a6c0d1', '#90acbf', '#b0c9d8', '#97b2c5'];
      for (let i = 0; i < 38; i++) {
        const x = -185 + i * 10 + U.rand(-3, 3);
        const z = -135 - U.rand(0, 45);
        const w = U.rand(8, 18);
        const h = U.rand(22, 64);
        const dep = U.rand(8, 16);
        const col = new THREE.Color(U.pick(colors));
        const mat = M.tiled('backdrop_facade', Math.max(1, Math.round(w / 5)), Math.max(1, Math.round(h / 5)), {
          color: col, roughness: 0.95, metalness: 0.02,
        });
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, dep), mat);
        m.position.set(x, h / 2, z);
        this.scene.add(m);
      }
      // side skyline clusters
      for (let side = -1; side <= 1; side += 2) {
        for (let i = 0; i < 9; i++) {
          const z = -120 + i * 22 + U.rand(-5, 5);
          const h = U.rand(18, 46);
          const w = U.rand(9, 16);
          const col = new THREE.Color(U.pick(colors));
          const mat = M.tiled('backdrop_facade', Math.max(1, Math.round(w / 5)), Math.max(1, Math.round(h / 5)), {
            color: col, roughness: 0.95, metalness: 0.02,
          });
          const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, w * 0.8), mat);
          m.position.set(side * (128 + U.rand(0, 26)), h / 2, z);
          this.scene.add(m);
        }
      }
      // far green-blue hills
      const hillMat = M.color('#5a9b78', { roughness: 1.0 });
      const hillGeo = new THREE.IcosahedronGeometry(1, 1);
      [[-210, -260, 90, 32], [-70, -290, 120, 42], [80, -280, 100, 36], [220, -250, 95, 30]].forEach((h) => {
        const m = new THREE.Mesh(hillGeo, hillMat);
        m.position.set(h[0], h[3] * 0.14, h[1]);
        m.scale.set(h[2], h[3], h[2] * 0.55);
        this.scene.add(m);
      });
    }

    makeBoxMesh(w, h, d, mat) {
      return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    }
  }

  // A fix for older code paths calling U.fromMinMax: aliases into utils.
  if (!U.fromMinMax) {
    U.fromMinMax = function (minX, minY, minZ, maxX, maxY, maxZ) {
      return U.boxFromMinMax(minX, minY, minZ, maxX, maxY, maxZ);
    };
  }

  CB.CityBuilder = CityBuilder;
})();
