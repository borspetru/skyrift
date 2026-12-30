import { Euler, Group, Matrix4, Mesh, MeshStandardMaterial, Object3D, Quaternion, Vector3 } from 'three';
import { CollisionWorld } from './CollisionWorld.js';
import { Instancer, LOD_SCALE } from './Instancer.js';
import { GuidePath, yawOf, pitchOf } from './route.js';
import { createNoise, createRng, hashString } from './noise.js';
import { prepareRings, RingField } from './rings.js';
import { standInEffect, standInModel } from './standins.js';
import { boulderGeometry, islandGeometry } from './terrain.js';
import { breathe, slicer } from '../assets/slices.js';

/** Metres from the camera at which unique terrain meshes drop to half and quarter resolution. */
const MESH_LOD = [130, 380];
/** Loaded models switch level earlier than their own distances suggest: nobody studies a leaf at 40 m/s. */
const LOD_BIAS = { tree: 0.36, plant: 0.42, rock: 0.7, cliff: 0.7 };

const vec = (v, out = new Vector3()) => (v?.isVector3 ? out.copy(v) : out.set(...v));

/** Loads a course by id. Works without `assets`, `materials` or `fx` (stand-ins are used), which is how tests run in Node. */
export async function loadCourse(id, opts = {}) {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error(`Bad course id "${id}"`);
  const { default: def } = await import(`./defs/${id}.js`);
  return createCourse(def, opts);
}

/**
 * Builds a course from a CourseDef object. Its `build(ctx)` may be a generator function: every bare `yield` is a place where the page
 * may draw the loading screen (Node goes straight through). Once `cancelled()` is true everything made so far is freed and the
 * result is null.
 */
export async function createCourse(def, { assets = null, materials = null, fx = null, quality = null, onProgress = () => {}, cancelled = () => false } = {}) {
  const wanted = def.assets ?? [];
  let loaded = [];
  if (assets && wanted.length) {
    // An id that does not exist should cost one stand-in, not the whole course.
    const m = await assets.manifest?.();
    const known = (a) => !m || !!(m.models?.[a] ?? m.textures?.[a] ?? m.hdris?.[a]);
    loaded = wanted.filter(known);
    if (loaded.length < wanted.length) console.warn(`[course] not in the asset manifest: ${wanted.filter((a) => !known(a)).join(', ')}`);
    await assets.load(loaded, (p) => onProgress(p * 0.72));
  }
  onProgress(0.72);
  await breathe();
  if (cancelled()) { assets?.unload?.(loaded); return null; }
  const course = new Course(def, { assets, materials, fx, quality, loaded });
  const slice = slicer(), t0 = performance.now(); let t1 = t0;
  /** Runs a generator to its end in short pieces. False = cancelled on the way. */
  const run = async (steps, report) => {
    while (!steps.next().done) {
      const rest = slice();
      if (!rest) continue;
      report();
      await rest;
      if (cancelled()) return false;
    }
    return true;
  };
  try {
    const work = def.build(course.ctx);
    if (typeof work?.next !== 'function') await work;
    else if (!(await run(work, () => onProgress(0.72 + 0.23 * (1 - Math.exp((t0 - performance.now()) / 1500)))))) { course.dispose(); return null; }
    t1 = performance.now();
    if (!(await run(course.finalise(), () => onProgress(0.97)))) { course.dispose(); return null; }
  } catch (err) { course.dispose(); throw err; }
  course.timing = { build: Math.round(t1 - t0), finalise: Math.round(performance.now() - t1) }; // ms including the pauses, for reports
  onProgress(1);
  return course;
}

class Course {
  constructor(def, { assets, materials, fx, quality, loaded }) {
    this.def = def;
    this.group = new Group();
    this.group.name = `course:${def.id}`;
    this.collision = new CollisionWorld();
    this.rings = prepareRings(def.rings);
    this.start = { pos: new Vector3(...def.start.pos), yaw: def.start.yaw ?? 0, pitch: def.start.pitch ?? 0, speed: def.start.speed ?? 30 };
    this.path = new GuidePath(def.path);
    this.shortcuts = (def.shortcuts ?? []).map((s) => ({ ...s, line: new GuidePath(s.path) }));
    this.dares = (def.dares ?? []).map((s) => ({ ...s, line: new GuidePath(s.path) }));
    this.lodMeshes = [];
    this.cues = []; // things to hear, collected by Session
    this.assets = assets;
    this.quality = quality;
    this.loaded = loaded;
    this.instancer = new Instancer(this.group);
    this.movers = [];
    this.winds = [];
    this.updaters = [];
    this.steppers = [];
    this.effects = [];
    this.owned = []; // geometries and materials to dispose
    this.bounds = def.bounds ?? defaultBounds(def);
    this.ringField = new RingField(this.rings, fx);
    this.group.add(this.ringField.group);
    this.ctx = createContext(this, { assets, materials, fx, quality });
    this.respawns = this.rings.map((r) => this.#respawnPose(r));
  }

  #respawnPose(ring) {
    const s = this.path.project(ring.center), d = this.path.tangentAt(s + 6, new Vector3());
    return { pos: ring.center.clone(), yaw: yawOf(d), pitch: Math.max(-0.6, Math.min(0.15, pitchOf(d))), speed: 36 };
  }

  /** After the finish the glider follows the rest of the path, then circles in the most open air near its end. */
  #findOrbit() {
    const end = this.path.points.at(-1), d = this.path.tangentAt(this.path.length, new Vector3()).setY(0).normalize(), p = new Vector3();
    let best = null;
    for (const radius of [120, 80, 50]) for (const side of [1, -1]) {
      const c = [end.x - d.z * side * radius, end.y, end.z + d.x * side * radius]; // side 1 = right-hand circle
      let clear = Infinity;
      for (let i = 0; i < 28; i++) clear = Math.min(clear, this.collision.distance(p.set(c[0] + Math.cos(i * 0.2244) * radius, c[1], c[2] + Math.sin(i * 0.2244) * radius), 45, 0));
      if (!best || clear > best.clear + 5) best = { center: c, radius, side, clear };
    }
    return best;
  }

  /** Generator like `build`: see createCourse. */
  *finalise() {
    yield* this.instancer.build();
    this.collision.build();
    yield;
    this.outro = this.def.outro ?? this.#findOrbit();
    this.group.updateMatrixWorld(true);
  }

  /** Back to the state at the start of a run or respawn: triggers re-armed, per-run mechanics cleared. */
  reset() {
    for (const m of this.movers) m.triggeredAt = null;
    for (const s of this.steppers) s.reset?.();
    this.cues.length = 0; // nothing from before the run should sound during it
    this.collision.invalidate();
  }

  /** Deterministic course logic. `player` is the FlightState; triggers react to its position. */
  step(dt, t, player = null) {
    this.collision.time = t;
    if (player) for (const m of this.movers) {
      if (m.trigger && m.triggeredAt === null && zoneDepth(m.trigger, player.pos) > 0) { m.triggeredAt = t; if (m.cue) this.cues.push(m.cue); }
    }
    for (const s of this.steppers) s.step(dt, t, player);
  }

  /** Sum of all wind accelerations at a point. */
  wind(pos, t, out) {
    out.set(0, 0, 0);
    for (const w of this.winds) {
      const depth = zoneDepth(w.shape, pos);
      if (depth <= 0) continue;
      if (typeof w.accel === 'function') { tmp.set(0, 0, 0); w.accel(pos, t, tmp); } else tmp.set(w.accel[0], w.accel[1], w.accel[2]);
      const k = w.edge > 0 ? Math.min(1, depth / w.edge) : 1; // fades in, so gusts never hit like a wall
      out.addScaledVector(tmp, k * k * (3 - 2 * k));
    }
    return out;
  }

  /** Visuals only. */
  update(dt, t, camera) {
    this.instancer.update(camera, LOD_SCALE[this.quality?.preset] ?? 1);
    const lod = LOD_SCALE[this.quality?.preset] ?? 1;
    for (const m of this.lodMeshes) {
      const d = (Math.hypot(m.x - camera.position.x, m.y - camera.position.y, m.z - camera.position.z) - m.r) / lod;
      const level = d < MESH_LOD[0] ? 0 : d < MESH_LOD[1] ? 1 : 2;
      if (level !== m.level) { m.level = level; m.levels.forEach((o, i) => { o.visible = i === level; }); }
    }
    for (const m of this.movers) if (m.object) m.pose(m.time(t), m.object.position, m.object.quaternion);
    this.ringField.update(dt, t, camera);
    for (const e of this.effects) e.update?.(dt, t, camera);
    for (const fn of this.updaters) fn(dt, t, camera);
  }

  setRingProgress(i) { this.ringField.setProgress(i); }

  dispose() {
    this.group.removeFromParent();
    this.instancer.dispose();
    this.ringField.dispose();
    for (const e of this.effects) e.dispose?.();
    for (const o of this.owned) o.dispose?.();
    this.collision.dispose();
    this.lodMeshes.length = this.movers.length = this.winds.length = this.updaters.length = this.steppers.length = this.effects.length = this.owned.length = 0;
    if (this.assets && this.loaded.length) this.assets.unload?.(this.loaded);
  }
}

function defaultBounds(def) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of [def.start.pos, ...def.path, ...(def.shortcuts ?? []).flatMap((s) => s.path)]) {
    for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]); }
  }
  return { min: [min[0] - 260, min[1] - 90, min[2] - 260], max: [max[0] + 260, max[1] + 160, max[2] + 260] };
}

const tmp = new Vector3();
const levelsOf = (g) => (g.userData.lods ?? []).map((geometry, i) => ({ geometry, distance: MESH_LOD[i] }));

/**
 * How deep a point is inside a zone in metres (<= 0 outside).
 * Zones: {type:'sphere', pos, radius} | {type:'box', pos, half:[x,y,z], yaw} | {type:'cylinder', pos (centre), radius, height, yaw?}
 */
export function zoneDepth(z, p) {
  const x = p.x - z.pos[0], y = p.y - z.pos[1], w = p.z - z.pos[2];
  if (z.type === 'sphere') return z.radius - Math.hypot(x, y, w);
  if (z.type === 'cylinder') return Math.min(z.radius - Math.hypot(x, w), z.height / 2 - Math.abs(y));
  if (z.type === 'box') {
    const c = Math.cos(z.yaw ?? 0), s = Math.sin(z.yaw ?? 0);
    const lx = c * x - s * w, lz = s * x + c * w;
    return Math.min(z.half[0] - Math.abs(lx), z.half[1] - Math.abs(y), z.half[2] - Math.abs(lz));
  }
  throw new Error(`Unknown zone type "${z.type}"`);
}

/** The object handed to a course's `build(ctx)`. See README.md for how to use it. */
function createContext(course, { assets, materials, fx, quality }) {
  const seed = hashString(course.def.id);
  const rng = createRng(seed), noise = createNoise(seed ^ 0x5bd1e995);
  const { group, collision, instancer } = course;
  const lines = [course.path, ...course.shortcuts.map((s) => s.line), ...course.dares.map((s) => s.line)];
  const prepared = new Map(), models = new Map(), custom = new Map();
  const missing = new Set();

  /** A model's levels of detail with game-ready materials. */
  function model(id, matOpts = null) {
    const key = id + (matOpts ? JSON.stringify(matOpts) : '');
    if (models.has(key)) return models.get(key);
    let src = null;
    try { src = assets?.model(id) ?? null; } catch { src = null; }
    if (!src) {
      if (assets && !missing.has(id)) { missing.add(id); console.warn(`[course] model "${id}" is not available, using a stand-in`); }
      src = standInModel(id);
    }
    const prep = (m) => {
      if (!materials?.prepare) return m;
      const k = m.uuid + key;
      if (!prepared.has(k)) {
        // Loaded materials are shared by the asset manager and prepare() works in place, so work on a copy.
        const copy = m.clone();
        course.owned.push(copy);
        const base = m.userData?.foliage ? { noise: 0.3, wind: true, sss: { color: '#b9d86a', strength: 0.8 } } : { noise: 0.3 };
        prepared.set(k, materials.prepare(copy, { ...base, ...matOpts }) ?? copy);
      }
      return prepared.get(k);
    };
    const out = {
      ...src, lods: src.lods.map((l) => ({ distance: l.distance ?? 0, parts: l.parts.map((p) => ({ geometry: p.geometry, material: prep(p.material) })) })),
    };
    models.set(key, out);
    return out;
  }

  const placement = ({ pos, rot = 0, scale = 1, matrix }) => {
    if (matrix) return matrix;
    const e = typeof rot === 'number' ? new Euler(0, rot, 0, 'YXZ') : Array.isArray(rot) ? new Euler(rot[0], rot[1], rot[2], 'YXZ') : rot;
    const q = e.isQuaternion ? e : new Quaternion().setFromEuler(e);
    return new Matrix4().compose(vec(pos), q, typeof scale === 'number' ? new Vector3(scale, scale, scale) : vec(scale));
  };

  const ctx = {
    group, assets, materials, quality, noise, rng, collision,
    /** Hands over something with dispose() that you made yourself. */
    own: (thing) => { course.owned.push(thing); return thing; },
    path: course.path,
    rings: course.rings,

    /** Instanced model. `rot` is a yaw, [x, y, z] angles or a quaternion. `material` holds options for materials.prepare. */
    addModel(id, { pos, rot, scale, matrix, collide = true, kind = 'static', obstacle, material = null, maxDistance, castShadow, lodBias } = {}) {
      const m = placement({ pos, rot, scale, matrix });
      const src = model(id, material);
      instancer.add(`${id}|${material ? JSON.stringify(material) : ''}|${maxDistance ?? ''}|${castShadow ?? ''}|${lodBias ?? ''}`, src, m, { maxDistance, castShadow, lodBias: lodBias ?? LOD_BIAS[src.info?.kind] });
      if (collide && src.collider) return collision.addStatic(src.collider, m, { kind, id: obstacle });
      return 0;
    },

    /** Your own geometry, drawn many times. The terrain builders' coarser levels are used by themselves; otherwise `lod` = [{geometry, distance}]. */
    addInstanced(geometry, material, { pos, rot, scale, matrix, collide = true, kind = 'static', obstacle, maxDistance, castShadow, lod = levelsOf(geometry) } = {}) {
      const m = placement({ pos, rot, scale, matrix });
      const key = `geo:${geometry.uuid}:${material.uuid}`;
      if (!custom.has(key)) {
        custom.set(key, { lods: [{ distance: 0, parts: [{ geometry, material }] }, ...lod.map((l) => ({ distance: l.distance, parts: [{ geometry: l.geometry, material }] }))] });
        course.owned.push(geometry, ...lod.map((l) => l.geometry));
      }
      instancer.add(key, custom.get(key), m, { maxDistance, castShadow });
      return collide ? collision.addStatic(geometry, m, { kind, id: obstacle }) : 0;
    },

    /** A mesh of your own. Its geometry is used as the collider as it stands, so keep it under about 40k triangles. */
    addMesh(mesh, { collide = true, kind = 'static', obstacle } = {}) {
      group.add(mesh);
      mesh.updateWorldMatrix(true, true);
      let id = obstacle ?? 0;
      const found = [];
      mesh.traverse((o) => { if (o.isMesh) found.push(o); });
      for (const o of found) {
        course.owned.push(o.geometry);
        o.castShadow = o.userData.castShadow ?? true; o.receiveShadow = true;
        o.matrixAutoUpdate = false;
        if (collide) id = collision.addStatic(o.geometry, o.matrixWorld, { kind, id: id || undefined });
        const lods = o.geometry.userData.lods;
        if (!lods) continue;
        const levels = [o, ...lods.map((g) => {
          const m = new Mesh(g, o.material);
          m.matrixAutoUpdate = false; m.matrix.copy(o.matrix); m.castShadow = o.castShadow; m.receiveShadow = true; m.visible = false;
          o.parent.add(m);
          course.owned.push(g);
          return m;
        })];
        const b = tmp.copy(o.geometry.boundingSphere.center).applyMatrix4(o.matrixWorld);
        course.lodMeshes.push({ levels, level: 0, x: b.x, y: b.y, z: b.z, r: o.geometry.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis() });
      }
      return id;
    },

    addCollider(geometry, matrix = null, { kind = 'static', obstacle } = {}) { return collision.addStatic(geometry, matrix, { kind, id: obstacle }); },

    /**
     * Moving obstacle. `pose(t, outPos, outQuat)` must depend on nothing but t. With `trigger` (a zone), t instead counts
     * from the moment the player enters the zone and is -1 before that.
     */
    addMover({ object = null, shape, pose, kind = 'mover', bounds, trigger = null, collide = true, cue = null }) {
      const m = {
        object, pose, trigger, cue, triggeredAt: null,
        time: (t) => (m.trigger ? (m.triggeredAt === null || t < m.triggeredAt ? -1 : t - m.triggeredAt) : t),
      };
      course.movers.push(m);
      if (object) { group.add(object); object.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } }); }
      if (collide) m.collider = collision.addMover({ shape, pose, kind, bounds, time: m.time });
      return m;
    },

    /** Wind zone. `accel` is [x, y, z] or fn(pos, t, out), in m/s2; `edge` = metres over which it fades in. */
    addWind({ shape, accel, edge = 8 }) { course.winds.push({ shape, accel, edge }); },

    onUpdate(fn) { course.updaters.push(fn); },
    /** Something to hear, such as { type: 'thunder', pos }. Sent on the bus as `course:cue` at the next step of a run. */
    cue(c) { course.cues.push(c); },
    /** Deterministic per-step logic: { step(dt, t, player), reset() }. For anything that affects the run. */
    onStep(logic) { course.steppers.push(typeof logic === 'function' ? { step: logic } : logic); },

    /** A loose object made from a model, for movers. */
    makeObject(id, { scale = 1, material = null, lod = 0 } = {}) {
      const src = model(id, material), g = new Group();
      const inner = new Group();
      inner.scale.setScalar(scale);
      for (const p of src.lods[Math.min(lod, src.lods.length - 1)]?.parts ?? []) inner.add(new Mesh(p.geometry, p.material));
      g.add(inner);
      return g;
    },
    modelInfo: (id) => model(id),

    /**
     * Surface material from a texture set, e.g. material('rock_strata', { triplanar: true, scale: 0.2 }).
     * `top: 'grass_id'` or `{ textures, scale, slope, tint }` blends a second set onto upward faces.
     * `scale` is repeats per metre and defaults to the texture's natural size.
     * `color` is used alone if the textures are missing. `vertexColors` defaults to on, for the terrain builders.
     */
    material(textures, { color = '#9a948a', vertexColors = true, roughness = 0.95, metalness = 0, ...opts } = {}) {
      const key = JSON.stringify([textures, color, vertexColors, roughness, metalness, opts]);
      if (custom.has(key)) return custom.get(key);
      const setOf = (id) => { try { return (id && assets?.textureSet(id)) || null; } catch { return null; } };
      const set = setOf(textures);
      if (opts.top) {
        const t = typeof opts.top === 'string' ? { textures: opts.top } : opts.top, topSet = setOf(t.textures);
        opts.top = topSet && set ? { ...t, scale: t.scale ?? 1 / (topSet.tile ?? 4), set: topSet } : undefined;
      }
      if (set) opts.scale ??= opts.triplanar ? 1 / (set.tile ?? 4) : 1;
      let m;
      if (set && materials?.fromTextureSet) { m = materials.fromTextureSet(set, opts); course.owned.push(m); }
      else {
        if (assets && textures && !missing.has(textures)) { missing.add(textures); console.warn(`[course] texture set "${textures}" is not available`); }
        m = new MeshStandardMaterial({ color, roughness, metalness });
        m = materials?.prepare?.(m, opts) ?? m;
        course.owned.push(m);
      }
      m.vertexColors = vertexColors;
      custom.set(key, m);
      return m;
    },

    /** Floating island with matching colliders. Returns { pos, radius, heightAt(worldX, worldZ), id }. */
    addIsland({ pos, rot = 0, grass, rock, ...shape }) {
      const at = vec(pos);
      const near = islandGeometry({ noise, ...shape });
      const root = new Group();
      root.position.copy(at); root.rotation.y = rot;
      root.add(new Mesh(near.top, grass), new Mesh(near.rock, rock));
      const id = ctx.addMesh(root);
      const c = Math.cos(rot), s = Math.sin(rot);
      return {
        id, pos: at, radius: shape.radius, group: root, rim: near.rim,
        heightAt(x, z) {
          const dx = x - at.x, dz = z - at.z;
          const h = near.heightAt(c * dx - s * dz, s * dx + c * dz);
          return h === null ? null : h + at.y;
        },
      };
    },

    /** Noise-shaped boulder. For many copies make the geometry once and use addInstanced. */
    addBoulder({ pos, rot = 0, material, ...shape }) {
      const mesh = new Mesh(boulderGeometry({ noise, ...shape }), material);
      mesh.position.copy(vec(pos)); mesh.rotation.y = rot;
      return ctx.addMesh(mesh);
    },

    /**
     * Random placements on a surface that keep clear of the flying line.
     * @param {{count:number, area:{pos:number[], radius:number}, heightAt:(x,z)=>number|null, spacing?:number, clear?:number,
     *   place:(p:{x,y,z,slope,rng,u})=>void, maxSlope?:number, key?:string}} o  `clear` = metres kept free around every guide line
     */
    scatter({ count, area, heightAt, spacing = 3, clear = 14, place, maxSlope = 0.6, key = 'scatter' }) {
      const c = area.pos.isVector3 ? area.pos.toArray() : area.pos, r = rng.fork(`${key}:${c.join()}`), R = area.radius;
      // Only the bits of the guide lines that pass over this area matter; their samples are 3 m apart.
      const near = [];
      if (clear > 0) for (const l of lines) for (const p of l.points) if (Math.abs(p.x - c[0]) < R + clear && Math.abs(p.z - c[2]) < R + clear) near.push(p);
      const clear2 = clear * clear, taken = new Map(), cell = (x, z) => Math.round(x) * 100003 + Math.round(z);
      const crowded = (x, z) => {
        const i = Math.floor(x / spacing), j = Math.floor(z / spacing);
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const p of taken.get(cell(i + a, j + b)) ?? []) if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < spacing * spacing) return true;
        return false;
      };
      let done = 0;
      for (let i = 0; i < count * 6 && done < count; i++) {
        const a = r() * Math.PI * 2, u = Math.sqrt(r()), x = c[0] + Math.cos(a) * u * R, z = c[2] + Math.sin(a) * u * R;
        if (crowded(x, z)) continue;
        const y = heightAt(x, z);
        if (y === null || near.some((p) => (p.x - x) ** 2 + (p.y - y - 2) ** 2 + (p.z - z) ** 2 < clear2)) continue;
        const hx = heightAt(x + 1, z), hz = heightAt(x, z + 1);
        if (hx === null || hz === null) continue;
        const slope = Math.hypot(hx - y, hz - y);
        if (slope > maxSlope) continue;
        const k = cell(Math.floor(x / spacing), Math.floor(z / spacing));
        if (!taken.has(k)) taken.set(k, []);
        taken.get(k).push([x, z]);
        done++;
        place({ x, y, z, slope, rng: r, u });
      }
      return done;
    },

    /** Metres from a point to the nearest guide line (main path and shortcuts). */
    clearance(pos) {
      let d = Infinity;
      for (const l of lines) d = Math.min(d, l.distanceTo(vec(pos, tmp)));
      return d;
    },

    fx: wrapEffects(course, fx),
  };
  return ctx;
}

/**
 * ctx.fx: every `create*` call adds the effect to the course, updates it and disposes it for you.
 * Effects the renderer does not have (or that fail) become harmless stand-ins.
 */
function wrapEffects(course, fx) {
  const warned = new Set();
  return new Proxy({}, {
    get(_, name) {
      if (typeof name !== 'string') return undefined;
      if (!name.startsWith('create')) return (...args) => fx?.[name]?.(...args);
      return (opts = {}) => {
        let handle = null;
        try { handle = fx?.[name]?.(opts) ?? null; } catch (err) { if (!warned.has(name)) console.warn(`[course] effect ${name} failed`, err); warned.add(name); }
        handle ??= standInEffect(name, opts);
        handle.object3D ??= new Object3D();
        course.group.add(handle.object3D);
        course.effects.push(handle);
        if (opts.geometry) course.owned.push(opts.geometry); // effects leave a geometry they were given alone
        return handle;
      };
    },
  });
}

