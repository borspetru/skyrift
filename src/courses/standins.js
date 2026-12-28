import { Color, ConeGeometry, CylinderGeometry, Group, IcosahedronGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry, SphereGeometry, Vector3 } from 'three';

/**
 * Simple shapes used when a model or an effect is not available: in Node, in isolated tests, or if a file is missing.
 * They keep a course flyable; they are not meant to be seen in the finished game.
 */

const cache = new Map();

export function standInModel(id) {
  if (cache.has(id)) return cache.get(id);
  const tree = /tree|pine|fir|birch|palm|oak|maple/.test(id);
  const parts = [];
  if (tree) {
    parts.push({ geometry: new CylinderGeometry(0.25, 0.4, 5, 7).translate(0, 2.5, 0), material: new MeshStandardMaterial({ color: '#7a5a3c' }) });
    parts.push({ geometry: new ConeGeometry(2.4, 6, 9).translate(0, 6.5, 0), material: new MeshStandardMaterial({ color: '#4f9a4a', flatShading: true }) });
  } else {
    parts.push({ geometry: new IcosahedronGeometry(1.5, 1).translate(0, 0.8, 0), material: new MeshStandardMaterial({ color: '#8d8a84', flatShading: true }) });
  }
  const model = {
    standIn: true, lods: [{ parts, distance: 0 }],
    collider: tree ? new ConeGeometry(2.2, 9, 7).translate(0, 5, 0) : parts[0].geometry,
    size: tree ? new Vector3(4.8, 9.5, 4.8) : new Vector3(3, 3, 3),
  };
  cache.set(id, model);
  return model;
}

const flat = (color, opacity = 1) => new MeshBasicMaterial({ color: new Color(color), transparent: opacity < 1, opacity, depthWrite: opacity >= 1, side: 2 });

const STAND_IN_FX = {
  createWater: ({ geometry, size = 100, color = '#3f9fc4' } = {}) => new Mesh(geometry ?? new PlaneGeometry(...[].concat(size, size).slice(0, 2)).rotateX(-Math.PI / 2),
    new MeshStandardMaterial({ color, roughness: 0.08, metalness: 0.1 })),
  createWaterfall: ({ width = 10, height = 50 } = {}) => new Mesh(new PlaneGeometry(width, height).translate(0, -height / 2, 0), flat('#dff4ff', 0.75)),
  createCloudBank: ({ center = [0, 0, 0], size = [80, 20, 80] } = {}) => {
    const g = new Group(), m = flat('#ffffff', 0.35);
    for (let i = 0; i < 5; i++) {
      const s = new Mesh(new SphereGeometry(1, 16, 10), m);
      s.scale.set(size[0] * 0.35, size[1] * 0.4, size[2] * 0.35);
      s.position.set((((i * 37) % 10) / 10 - 0.5) * size[0] * 0.7, 0, (((i * 53) % 10) / 10 - 0.5) * size[2] * 0.7);
      g.add(s);
    }
    g.position.set(...(center.toArray?.() ?? center));
    return g;
  },
};

/** Handle in the same form as the renderer's effects: { object3D, update, dispose }. */
export function standInEffect(name, opts) {
  const object3D = typeof document !== 'undefined' && STAND_IN_FX[name] ? STAND_IN_FX[name](opts) : new Object3D();
  return {
    object3D, standIn: true, update() {},
    dispose() { object3D.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); },
  };
}
