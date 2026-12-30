import { DynamicDrawUsage, Frustum, InstancedBufferAttribute, InstancedMesh, Matrix4, Sphere, Vector3 } from 'three';

/** Draw distance and LOD distance multipliers per graphics preset. */
export const LOD_SCALE = { low: 0.55, medium: 0.8, high: 1, ultra: 1.5, custom: 1 };

/**
 * Shadow casters: distances from the camera (metres) by which they are sorted. Each shadow cascade only draws the
 * prefix it can reach, always at a coarse level of detail.
 */
const SHADOW_BINS = [55, 210, 480];
const FINE_SHADOW_RADIUS = 90; // cascades wider than this use the coarsest level

const CELL = 70; // metres; instances are culled a cell at a time first

/**
 * Draws thousands of copies of models. Every frame it picks, per instance, whether it is visible and at which
 * level of detail, and packs the survivors into InstancedMeshes. GPU buffers are only touched when that choice changes.
 */
export class Instancer {
  constructor(group) {
    this.group = group;
    this.batches = [];
    this.pending = new Map();
    this.frustum = new Frustum();
    this.stats = { instances: 0, drawn: 0 };
  }

  /**
   * @param {string} key    placements with the same key share meshes
   * @param {{lods:{parts:{geometry, material}[], distance:number}[]}} model `distance` = where that level starts
   * @param {Matrix4} matrix
   * @param {{maxDistance?:number, castShadow?:boolean, lodBias?:number}} opts `lodBias` < 1 switches to coarser levels sooner
   */
  add(key, model, matrix, opts = {}) {
    let b = this.pending.get(key);
    if (!b) { b = { model, opts, matrices: [] }; this.pending.set(key, b); }
    b.matrices.push(matrix.clone());
  }

  /** Creates the GPU objects for everything added since the last call. A generator, so that loading can pause between models. */
  *build() {
    for (const [key, { model, opts, matrices }] of this.pending) if (model.lods.length) { this.#batch(key, model, opts, matrices); yield; }
    this.pending.clear();
  }

  #batch(key, model, opts, matrices) {
    const base = new Sphere(), s = new Sphere();
    let first = true;
    for (const part of model.lods[0].parts) {
      part.geometry.computeBoundingSphere();
      if (first) { base.copy(part.geometry.boundingSphere); first = false; } else base.union(part.geometry.boundingSphere);
    }
    // Sort by cell so that a cell is one contiguous run.
    const p = new Vector3();
    const items = matrices.map((m) => {
      p.setFromMatrixPosition(m);
      return { m, cell: `${Math.floor(p.x / CELL)},${Math.floor(p.y / CELL)},${Math.floor(p.z / CELL)}` };
    }).sort((a, b) => (a.cell < b.cell ? -1 : a.cell > b.cell ? 1 : 0));
    const n = items.length;
    const data = new Float32Array(n * 16), spheres = new Float32Array(n * 4), cells = [];
    items.forEach(({ m, cell }, i) => {
      m.toArray(data, i * 16);
      s.copy(base).applyMatrix4(m);
      spheres.set([s.center.x, s.center.y, s.center.z, s.radius], i * 4);
      let c = cells.at(-1);
      if (!c || c.key !== cell) { c = { key: cell, from: i, to: i, sphere: s.clone() }; cells.push(c); } else c.sphere.union(s);
      c.to = i + 1;
    });
    const casts = opts.castShadow ?? true;
    const lods = model.lods.map((lod) => {
      const attr = new InstancedBufferAttribute(new Float32Array(n * 16), 16);
      attr.setUsage(DynamicDrawUsage);
      const meshes = lod.parts.map(({ geometry, material }) => {
        const mesh = new InstancedMesh(geometry, material, n);
        mesh.name = `${key.split("|")[0]}#${model.lods.indexOf(lod)}`;
        mesh.instanceMatrix = attr; // all parts of a level move together, so they share one buffer
        mesh.count = 0;
        mesh.visible = false;
        mesh.frustumCulled = false;
        mesh.matrixAutoUpdate = false;
        mesh.castShadow = casts && model.lods.length === 1;
        mesh.receiveShadow = true;
        this.group.add(mesh);
        return mesh;
      });
      return { attr, meshes, start: lod.distance ?? 0, count: 0, chosen: new Int32Array(n).fill(-1), changed: false };
    });
    const shadow = casts && model.lods.length > 1 ? this.#casters(key, model, n) : null;
    this.batches.push({ n, data, spheres, cells, lods, shadow, maxDistance: opts.maxDistance ?? 1400, radius: base.radius, bias: opts.lodBias ?? 1 });
    this.stats.instances += n;
  }

  /**
   * Meshes that exist only in shadow maps: their instance count is 0 except while a cascade is being drawn.
   * Level 1 serves the nearest cascade and the coarsest level the wider ones.
   */
  #casters(key, model, n) {
    const attr = new InstancedBufferAttribute(new Float32Array(n * 16), 16);
    attr.setUsage(DynamicDrawUsage);
    const shadow = { attr, meshes: [], prefix: [0, 0, 0], chosen: new Int32Array(n).fill(-1), bins: SHADOW_BINS.map(() => new Int32Array(n)) };
    const last = model.lods.length - 1;
    for (const fine of last > 1 ? [true, false] : [null]) for (const { geometry, material } of model.lods[fine ? 1 : last].parts) {
      const mesh = new InstancedMesh(geometry, material, n);
      mesh.name = `${key.split('|')[0]}#shadow`;
      mesh.instanceMatrix = attr;
      mesh.count = 0;
      mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.castShadow = true;
      mesh.onBeforeShadow = (r, o, camera, shadowCamera) => {
        const reach = shadowCamera.right; // radius of this cascade
        if (fine !== null && fine !== reach < FINE_SHADOW_RADIUS) { mesh.count = 0; return; }
        const bin = SHADOW_BINS.findIndex((d) => d >= reach * 1.16);
        mesh.count = shadow.prefix[bin < 0 ? SHADOW_BINS.length - 1 : bin];
      };
      mesh.onAfterShadow = () => { mesh.count = 0; };
      this.group.add(mesh);
      shadow.meshes.push(mesh);
    }
    return shadow;
  }

  /**
   * @param {import('three').Camera} camera
   * @param {number} lodScale from LOD_SCALE
   */
  update(camera, lodScale = 1) {
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const planes = this.frustum.planes;
    const cx = camera.matrixWorld.elements[12], cy = camera.matrixWorld.elements[13], cz = camera.matrixWorld.elements[14];
    let drawn = 0;
    for (const b of this.batches) {
      for (const l of b.lods) { l.count = 0; l.changed = false; }
      const far = b.maxDistance * lodScale, sh = b.shadow;
      binned[0] = binned[1] = binned[2] = 0;
      for (const cell of b.cells) {
        const c = cell.sphere.center, cr = cell.sphere.radius;
        const cd = Math.hypot(c.x - cx, c.y - cy, c.z - cz);
        if (cd - cr > far) continue;
        // Near objects just off screen are kept: their shadows may still fall into view.
        const inside = classify(planes, c.x, c.y, c.z, cr + shadowMargin(cd - cr));
        if (inside < 0) continue;
        for (let i = cell.from; i < cell.to; i++) {
          const o = i * 4, x = b.spheres[o], y = b.spheres[o + 1], z = b.spheres[o + 2], r = b.spheres[o + 3];
          const d = Math.hypot(x - cx, y - cy, z - cz);
          if (d - r > far) continue;
          if (inside === 0 && classify(planes, x, y, z, r + shadowMargin(d - r)) < 0) continue;
          // Distances are tuned for the model at scale 1, so bigger copies switch further away.
          const scaled = d / (lodScale * b.bias * Math.max(0.5, r / b.radius));
          if (sh) {
            const bin = d - r < SHADOW_BINS[0] ? 0 : d - r < SHADOW_BINS[1] ? 1 : d - r < SHADOW_BINS[2] ? 2 : -1;
            if (bin >= 0) sh.bins[bin][binned[bin]++] = i;
          }
          let k = b.lods.length - 1;
          while (k > 0 && scaled < b.lods[k].start) k--;
          const l = b.lods[k];
          if (l.chosen[l.count] !== i) {
            l.chosen[l.count] = i;
            l.changed = true;
            const src = i * 16, dst = l.count * 16, arr = l.attr.array;
            for (let e = 0; e < 16; e++) arr[dst + e] = b.data[src + e];
          }
          l.count++;
        }
      }
      for (const l of b.lods) {
        if (l.changed) { l.attr.clearUpdateRanges(); l.attr.addUpdateRange(0, l.count * 16); l.attr.needsUpdate = true; }
        for (const m of l.meshes) { m.count = l.count; m.visible = l.count > 0; }
        drawn += l.count;
      }
      if (sh) packCasters(b, sh);
    }
    this.stats.drawn = drawn;
  }

  dispose() {
    for (const b of this.batches) for (const m of [...b.lods.flatMap((l) => l.meshes), ...(b.shadow?.meshes ?? [])]) { m.removeFromParent(); m.dispose(); }
    this.batches.length = 0;
  }
}

const viewProj = new Matrix4();
const binned = [0, 0, 0];

/** Writes the casters nearest bin first, so that every cascade can draw a prefix of one buffer. */
function packCasters(b, sh) {
  let n = 0, changed = false;
  const arr = sh.attr.array;
  for (let bin = 0; bin < SHADOW_BINS.length; bin++) {
    for (let j = 0; j < binned[bin]; j++, n++) {
      const i = sh.bins[bin][j];
      if (sh.chosen[n] === i) continue;
      sh.chosen[n] = i; changed = true;
      for (let e = 0; e < 16; e++) arr[n * 16 + e] = b.data[i * 16 + e];
    }
    sh.prefix[bin] = n;
  }
  if (changed) { sh.attr.clearUpdateRanges(); sh.attr.addUpdateRange(0, n * 16); sh.attr.needsUpdate = true; }
}

const shadowMargin = (d) => (d < 160 ? 35 : 0);

/** 1 = fully inside, 0 = crossing, -1 = outside. The far plane is ignored; distance culling handles it. */
function classify(planes, x, y, z, r) {
  let result = 1;
  for (let i = 0; i < 6; i++) {
    if (i === 4) continue;
    const p = planes[i], d = p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant;
    if (d < -r) return -1;
    if (d < r) result = 0;
  }
  return result;
}
