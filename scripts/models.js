/* 程序化模型装配器：把 models/*.json 的零件描述拼成 THREE.Group */
(function () {
  'use strict';
  const CB = (window.CB = window.CB || {});
  const U = CB.U;

  class ModelFactory {
    constructor(materialLibrary) {
      this.materials = materialLibrary;
      this.geometryCache = new Map();
    }

    geometryKey(part) {
      switch (part.primitive) {
        case 'box': return 'box|' + (part.size || []).join(',');
        case 'cylinder': return 'cyl|' + [part.radius, part.radiusTop, part.radiusBottom, part.length || part.height, part.axis || 'y'].join(',');
        case 'cone': return 'cone|' + [part.radius, part.height, part.axis || 'y'].join(',');
        case 'icosahedron': return 'ico|' + [part.radius, part.detail || 1].join(',');
        default: return 'box|0.1,0.1,0.1';
      }
    }

    getGeometry(part) {
      const key = this.geometryKey(part);
      if (this.geometryCache.has(key)) return this.geometryCache.get(key);
      let g;
      if (part.primitive === 'box') {
        const s = part.size || [0.1, 0.1, 0.1];
        g = new THREE.BoxGeometry(s[0], s[1], s[2]);
      } else if (part.primitive === 'cylinder') {
        const rt = part.radiusTop !== undefined ? part.radiusTop : part.radius;
        const rb = part.radiusBottom !== undefined ? part.radiusBottom : part.radius;
        const len = part.length !== undefined ? part.length : part.height;
        g = new THREE.CylinderGeometry(rt, rb, len, part.segments || 16, 1, false);
        const axis = part.axis || 'y';
        if (axis === 'x') g.rotateZ(Math.PI / 2);
        else if (axis === 'z') g.rotateX(Math.PI / 2);
      } else if (part.primitive === 'cone') {
        g = new THREE.ConeGeometry(part.radius, part.height, part.segments || 12, 1, false);
        const axis = part.axis || 'y';
        if (axis === 'x') g.rotateZ(-Math.PI / 2);
        else if (axis === 'z') g.rotateX(Math.PI / 2);
      } else if (part.primitive === 'icosahedron') {
        g = new THREE.IcosahedronGeometry(part.radius, part.detail === undefined ? 1 : part.detail);
      } else {
        g = new THREE.BoxGeometry(0.1, 0.1, 0.1);
      }
      g.computeBoundingBox();
      this.geometryCache.set(key, g);
      return g;
    }

    resolveMaterial(name, overrides) {
      const lib = this.materials;
      if (overrides && overrides.materials && overrides.materials[name]) return overrides.materials[name];
      if (lib.model[name]) return lib.model[name];
      if (lib.main[name]) return lib.main[name];
      if (lib.debris && lib.debris[name]) return lib.debris[name];
      return lib.color('#b0b0b0');
    }

    /**
     * Build a model from JSON description.
     * opts: { viewmodel, noShadow, materials: {name: material}, scale }
     */
    build(model, opts) {
      opts = opts || {};
      const group = new THREE.Group();
      group.name = model.name || 'model';
      const parts = [];
      const partsByName = {};
      const viewmodel = !!opts.viewmodel;
      const castShadow = !viewmodel && opts.noShadow !== true;

      (model.parts || []).forEach((part) => {
        const geo = this.getGeometry(part);
        const mat = this.resolveMaterial(part.mat, opts);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = part.name || 'part';
        mesh.userData.partName = mesh.name;
        mesh.userData.materialKey = part.mat;
        mesh.position.set(part.pos[0], part.pos[1], part.pos[2]);
        if (part.rot) mesh.rotation.set(part.rot[0], part.rot[1], part.rot[2]);
        if (part.scale) mesh.scale.set(part.scale[0], part.scale[1], part.scale[2]);
        mesh.castShadow = castShadow && part.castShadow !== false;
        mesh.receiveShadow = !viewmodel && part.receiveShadow !== false;
        group.add(mesh);
        parts.push(mesh);
        partsByName[mesh.name] = mesh;
      });

      // Compute a compact height estimate from the parts' bounding boxes.
      let maxY = 0;
      group.children.forEach((m) => {
        m.updateMatrix();
        const bb = m.geometry.boundingBox;
        if (bb) {
          const top = m.position.y + Math.max(Math.abs(bb.min.y), Math.abs(bb.max.y)) * (m.scale.y || 1);
          maxY = Math.max(maxY, top);
        }
      });
      group.userData.height = maxY;
      group.userData.parts = parts;
      group.userData.partsByName = partsByName;
      if (opts.scale) group.scale.setScalar(opts.scale);
      return { group, parts, partsByName, height: maxY, model };
    }
  }

  CB.ModelFactory = ModelFactory;
})();
