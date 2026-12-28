import { Box3, BufferAttribute, BufferGeometry, DoubleSide, Matrix4, Quaternion, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { FIXED_DT } from '../core/constants.js';
import { closestOnTriangle, cp, createHit, grd, shapeDistance, sweepShape, sweepTriangle } from './sweep.js';

/**
 * Everything the player can hit.
 *
 * Static geometry: one triangle BVH per unique geometry, shared by all its placements, with a tree of world-space
 * boxes on top. Movers: analytic shapes (or a rigid mesh) whose pose is a function of simulation time.
 *
 * All queries take the time `t` at the END of the step, and sweeps cover [t - dt, t], so a fast mover cannot jump
 * over the player either. No query allocates.
 */
export class CollisionWorld {
  constructor() {
    this.statics = [];
    this.movers = [];
    this.nodes = null;
    /** Simulation time of the course's latest step; undefined before the first one. */
    this.time = undefined;
    this._nextId = 1;
    this._last = { point: new Vector3(), normal: new Vector3(), kind: 'static', id: 0, fraction: 0, speed: 0 };
    this._near = { distance: Infinity, id: 0, kind: 'static', point: new Vector3() };
  }

  /**
   * @param {BufferGeometry} geometry collider triangles (not modified)
   * @param {Matrix4|null} matrix world placement; any scale is allowed
   * @param {{kind?:string, id?:number, solid?:boolean}} opts `id` groups several pieces into one obstacle for near misses
   */
  addStatic(geometry, matrix = null, { kind = 'static', id } = {}) {
    const bvh = bvhFor(geometry);
    const identity = !matrix || isIdentity(matrix);
    const m = identity ? IDENTITY : matrix.clone();
    const box = bvh.getBoundingBox(new Box3());
    if (!identity) box.applyMatrix4(m);
    const item = {
      bvh, identity, box, kind, id: id ?? this._nextId++,
      m: m.elements, inv: identity ? IDENTITY : m.clone().invert(), matrix: m,
    };
    this.statics.push(item);
    this.nodes = null;
    return item.id;
  }

  /**
   * @param {{shape:object, pose:(t:number, pos:Vector3, quat:Quaternion)=>void, kind?:string,
   *   bounds?:{center:number[], radius:number}, time?:(t:number)=>number, active?:(t:number)=>boolean}} def
   *   `bounds` (a sphere the mover never leaves) lets far-away movers be skipped without evaluating them.
   */
  addMover(def) {
    const shape = prepareShape(def.shape);
    const mover = {
      def, shape, kind: def.kind ?? 'mover', id: this._nextId++, radius: shapeRadius(shape),
      bounds: def.bounds ? { x: def.bounds.center[0], y: def.bounds.center[1], z: def.bounds.center[2], r: def.bounds.radius } : null,
      // Two cached poses: the start and end of the current step.
      a: { t: NaN, pos: new Vector3(), quat: new Quaternion() },
      b: { t: NaN, pos: new Vector3(), quat: new Quaternion() },
      recent: null,
    };
    this.movers.push(mover);
    return mover;
  }

  build() {
    this.nodes = buildTree(this.statics);
    return this;
  }

  /** Forget cached mover poses. Call when a mover's behaviour changes outside of `t` (a trigger reset, for example). */
  invalidate() {
    for (const m of this.movers) { m.a.t = NaN; m.b.t = NaN; }
  }

  /**
   * Sphere moving p0 -> p1 during [t - dt, t]. Returns the first contact or null.
   * The returned object is reused by the next call; `fraction` is how far along the move the contact happened.
   */
  sweep(p0, p1, radius, t = 0, dt = FIXED_DT) {
    resetHit(hit);
    let item = null;
    const dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z;
    q.min.set(Math.min(p0.x, p1.x) - radius, Math.min(p0.y, p1.y) - radius, Math.min(p0.z, p1.z) - radius);
    q.max.set(Math.max(p0.x, p1.x) + radius, Math.max(p0.y, p1.y) + radius, Math.max(p0.z, p1.z) + radius);
    const n = this._collect(q);
    for (let i = 0; i < n; i++) {
      const s = this.statics[found[i]];
      const before = hit.t, depth = hit.depth;
      sweepBvh(s, p0.x, p0.y, p0.z, dx, dy, dz, radius);
      if (hit.t < before || hit.depth > depth) item = s;
    }
    let speed = 0;
    for (const m of this.movers) {
      if (m.bounds && !nearBounds(m.bounds, p0, radius + Math.abs(dx) + Math.abs(dy) + Math.abs(dz))) continue;
      const a = this._pose(m, t - dt), b = this._pose(m, t);
      const reach = m.radius + radius;
      if (segmentPointDistanceSq(p0.x - a.pos.x, p0.y - a.pos.y, p0.z - a.pos.z,
        p1.x - b.pos.x, p1.y - b.pos.y, p1.z - b.pos.z) > reach * reach) continue;
      // Solve in the mover's own frame, where it stands still and only the player moves.
      l0.copy(p0).sub(a.pos).applyQuaternion(qi.copy(a.quat).conjugate());
      l1.copy(p1).sub(b.pos).applyQuaternion(qi.copy(b.quat).conjugate());
      const before = hit.t;
      if (m.shape.type === 'mesh') {
        sweepBvh(m.shape.item, l0.x, l0.y, l0.z, l1.x - l0.x, l1.y - l0.y, l1.z - l0.z, radius);
      } else sweepShape(m.shape, l0.x, l0.y, l0.z, l1.x - l0.x, l1.y - l0.y, l1.z - l0.z, radius, hit);
      if (hit.t < before) {
        item = m;
        n3.set(hit.nx, hit.ny, hit.nz).applyQuaternion(b.quat);
        p3.set(hit.px, hit.py, hit.pz).applyQuaternion(b.quat).add(b.pos);
        hit.nx = n3.x; hit.ny = n3.y; hit.nz = n3.z; hit.px = p3.x; hit.py = p3.y; hit.pz = p3.z;
        speed = dt > 0 ? a.pos.distanceTo(b.pos) / dt : 0;
      }
    }
    if (!item) return null;
    const out = this._last;
    out.point.set(hit.px, hit.py, hit.pz);
    out.normal.set(hit.nx, hit.ny, hit.nz);
    out.kind = item.kind; out.id = item.id; out.fraction = Math.max(0, Math.min(1, hit.t));
    out.speed = item.shape ? speed : 0;
    return out;
  }

  /** Distance from `pos` to the nearest surface, or `maxDist` if nothing is that close. */
  distance(pos, maxDist, t = 0) {
    return Math.min(maxDist, this.nearest(pos, maxDist, t).distance);
  }

  /** Like `distance`, and says which obstacle it is. Returns a reused object; `distance` is Infinity when nothing is in range. */
  nearest(pos, maxDist, t = 0) {
    const out = this._near;
    out.distance = Infinity; out.id = 0;
    let best = maxDist;
    q.min.set(pos.x - best, pos.y - best, pos.z - best);
    q.max.set(pos.x + best, pos.y + best, pos.z + best);
    const n = this._collect(q);
    for (let i = 0; i < n; i++) {
      const s = this.statics[found[i]];
      if (boxDistanceSq(s.box, pos) >= best * best) continue;
      const d = nearestBvh(s, pos.x, pos.y, pos.z, best);
      if (d < best) { best = d; out.distance = d; out.id = s.id; out.kind = s.kind; out.point.set(nr.x, nr.y, nr.z); }
    }
    for (const m of this.movers) {
      if (m.bounds && !nearBounds(m.bounds, pos, best)) continue;
      const b = this._pose(m, t);
      const reach = m.radius + best;
      if (b.pos.distanceToSquared(pos) > reach * reach) continue;
      l0.copy(pos).sub(b.pos).applyQuaternion(qi.copy(b.quat).conjugate());
      let d;
      if (m.shape.type === 'mesh') {
        d = nearestBvh(m.shape.item, l0.x, l0.y, l0.z, best);
        p3.set(nr.x, nr.y, nr.z);
      } else {
        d = shapeDistance(m.shape, l0.x, l0.y, l0.z);
        p3.set(l0.x - grd.x * d, l0.y - grd.y * d, l0.z - grd.z * d);
        d = Math.max(0, d);
      }
      if (d < best) {
        best = d; out.distance = d; out.id = m.id; out.kind = m.kind;
        out.point.copy(p3).applyQuaternion(b.quat).add(b.pos);
      }
    }
    return out;
  }

  /**
   * Distance along a unit direction to the first surface within `max`, or null. Only static geometry, unless `t` is given:
   * then movers count too, where they are at time `t`. Outside a run's own step, pass `this.time`.
   */
  raycast(origin, dir, max, t) {
    const ex = origin.x + dir.x * max, ey = origin.y + dir.y * max, ez = origin.z + dir.z * max;
    q.min.set(Math.min(origin.x, ex), Math.min(origin.y, ey), Math.min(origin.z, ez));
    q.max.set(Math.max(origin.x, ex), Math.max(origin.y, ey), Math.max(origin.z, ez));
    let best = max, any = false;
    const n = this._collect(q);
    for (let i = 0; i < n; i++) {
      const s = this.statics[found[i]];
      worldRay.origin.copy(origin); worldRay.direction.copy(dir);
      const at = s.box.containsPoint(origin) ? origin : worldRay.intersectBox(s.box, p3);
      if (!at || at.distanceTo(origin) > best) continue;
      ray.origin.copy(origin); ray.direction.copy(dir);
      let scale = 1;
      if (!s.identity) {
        ray.origin.applyMatrix4(s.inv);
        p3.copy(origin).add(dir).applyMatrix4(s.inv).sub(ray.origin);
        scale = p3.length() || 1; // local units per world metre along this ray
        ray.direction.copy(p3).divideScalar(scale);
      }
      const h = s.bvh.raycastFirst(ray, DoubleSide, 0, best * scale);
      if (h && h.distance / scale < best) { best = h.distance / scale; any = true; }
    }
    if (t !== undefined) for (const m of this.movers) {
      const d = this._raycastMover(m, origin, dir, best, t);
      if (d < best) { best = d; any = true; }
    }
    return any ? best : null;
  }

  /** Distance to one mover, or Infinity. */
  _raycastMover(m, origin, dir, max, t) {
    const b = m.bounds;
    if (b && raySphereMisses(origin, dir, max, b.x, b.y, b.z, b.r)) return Infinity;
    const pose = this._pose(m, t);
    if (raySphereMisses(origin, dir, max, pose.pos.x, pose.pos.y, pose.pos.z, m.radius)) return Infinity;
    qi.copy(pose.quat).conjugate();
    l0.copy(origin).sub(pose.pos).applyQuaternion(qi);
    l1.copy(dir).applyQuaternion(qi);
    if (m.shape.type === 'mesh') {
      ray.origin.copy(l0); ray.direction.copy(l1);
      const h = m.shape.item.bvh.raycastFirst(ray, DoubleSide, 0, max);
      return h ? h.distance : Infinity;
    }
    // Steps as far as the distance to the shape allows; from inside, that leads to the way out, as with meshes.
    for (let s = 0, i = 0; s < max && i < 200; i++) {
      const d = Math.abs(shapeDistance(m.shape, l0.x + l1.x * s, l0.y + l1.y * s, l0.z + l1.z * s));
      if (d < 1e-4) return s;
      s += d;
    }
    return Infinity;
  }

  /** Triangle count and bounds, for reports and the debug overlay. */
  stats() {
    let placed = 0, triangles = 0;
    const seen = new Set();
    for (const s of this.statics) {
      const n = s.bvh.geometry.index.count / 3;
      placed += n;
      if (!seen.has(s.bvh)) { seen.add(s.bvh); triangles += n; }
    }
    return { statics: this.statics.length, movers: this.movers.length, triangles, placed }; // `triangles` = held in memory
  }

  dispose() { this.statics.length = 0; this.movers.length = 0; this.nodes = null; }

  _pose(m, t) {
    // Two poses are kept; the one not used last is overwritten, so the start and end of a step never collide.
    if (Math.abs(m.b.t - t) < 1e-9) return (m.recent = m.b);
    if (Math.abs(m.a.t - t) < 1e-9) return (m.recent = m.a);
    const slot = m.recent === m.a ? m.b : m.a;
    m.recent = slot;
    slot.t = t;
    m.def.pose(m.def.time ? m.def.time(t) : t, slot.pos, slot.quat);
    return slot;
  }

  _collect(box) {
    const tree = this.nodes ?? (this.build(), this.nodes);
    if (!this.statics.length) return 0;
    const { bounds, child, count, order } = tree;
    let n = 0, sp = 0;
    stack[sp++] = 0;
    while (sp) {
      const i = stack[--sp], b = i * 6;
      if (bounds[b] > box.max.x || bounds[b + 3] < box.min.x || bounds[b + 1] > box.max.y ||
        bounds[b + 4] < box.min.y || bounds[b + 2] > box.max.z || bounds[b + 5] < box.min.z) continue;
      if (count[i]) {
        for (let k = child[i], e = k + count[i]; k < e; k++) {
          if (this.statics[order[k]].box.intersectsBox(box) && n < found.length) found[n++] = order[k];
        }
      } else { stack[sp++] = child[i]; stack[sp++] = child[i] + 1; }
    }
    return n;
  }
}

// ---- scratch ----
const IDENTITY = new Matrix4();
const hit = createHit(); hit.depth = 0;
const nr = { x: 0, y: 0, z: 0 };
const q = new Box3();
const l0 = new Vector3(), l1 = new Vector3(), n3 = new Vector3(), p3 = new Vector3();
const qi = new Quaternion();
const ray = new Ray(), worldRay = new Ray();
const stack = new Int32Array(256);
const found = new Int32Array(8192);

function resetHit(h) { h.t = 2; h.depth = 0; }

function nearBounds(b, p, extra) {
  const dx = p.x - b.x, dy = p.y - b.y, dz = p.z - b.z, r = b.r + extra;
  return dx * dx + dy * dy + dz * dz < r * r;
}

/** Squared distance from the origin to the segment a -> b. */
function segmentPointDistanceSq(ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const dd = dx * dx + dy * dy + dz * dz;
  const t = dd > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy + az * dz) / dd)) : 0;
  const x = ax + dx * t, y = ay + dy * t, z = az + dz * t;
  return x * x + y * y + z * z;
}

/** True if a ray of length `max` stays clear of a sphere. */
function raySphereMisses(o, d, max, x, y, z, r) {
  return segmentPointDistanceSq(o.x - x, o.y - y, o.z - z, o.x + d.x * max - x, o.y + d.y * max - y, o.z + d.z * max - z) > r * r;
}

function boxDistanceSq(b, p) {
  const x = Math.max(b.min.x - p.x, 0, p.x - b.max.x);
  const y = Math.max(b.min.y - p.y, 0, p.y - b.max.y);
  const z = Math.max(b.min.z - p.z, 0, p.z - b.max.z);
  return x * x + y * y + z * z;
}

function isIdentity(m) {
  for (let i = 0; i < 16; i++) if (Math.abs(m.elements[i] - IDENTITY.elements[i]) > 1e-9) return false;
  return true;
}

// Shared shapecast callbacks: the current query lives in module variables so no closures are created per step.
const S = { item: null, box: new Box3(), ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: 0, r: 0, best: 0 };
const boundsTest = (box) => box.intersectsBox(S.box);

const sweepCallbacks = {
  intersectsBounds: boundsTest,
  intersectsTriangle(tri) {
    const { a, b, c } = tri;
    if (S.item.identity) {
      sweepTriangle(S.ox, S.oy, S.oz, S.dx, S.dy, S.dz, S.r, a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, hit);
    } else {
      const e = S.item.m;
      sweepTriangle(S.ox, S.oy, S.oz, S.dx, S.dy, S.dz, S.r,
        e[0] * a.x + e[4] * a.y + e[8] * a.z + e[12], e[1] * a.x + e[5] * a.y + e[9] * a.z + e[13], e[2] * a.x + e[6] * a.y + e[10] * a.z + e[14],
        e[0] * b.x + e[4] * b.y + e[8] * b.z + e[12], e[1] * b.x + e[5] * b.y + e[9] * b.z + e[13], e[2] * b.x + e[6] * b.y + e[10] * b.z + e[14],
        e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12], e[1] * c.x + e[5] * c.y + e[9] * c.z + e[13], e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14], hit);
    }
    return false;
  },
};

const nearCallbacks = {
  intersectsBounds: boundsTest,
  intersectsTriangle(tri) {
    const { a, b, c } = tri;
    let d2;
    if (S.item.identity) d2 = closestOnTriangle(S.ox, S.oy, S.oz, a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    else {
      const e = S.item.m;
      d2 = closestOnTriangle(S.ox, S.oy, S.oz,
        e[0] * a.x + e[4] * a.y + e[8] * a.z + e[12], e[1] * a.x + e[5] * a.y + e[9] * a.z + e[13], e[2] * a.x + e[6] * a.y + e[10] * a.z + e[14],
        e[0] * b.x + e[4] * b.y + e[8] * b.z + e[12], e[1] * b.x + e[5] * b.y + e[9] * b.z + e[13], e[2] * b.x + e[6] * b.y + e[10] * b.z + e[14],
        e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12], e[1] * c.x + e[5] * c.y + e[9] * c.z + e[13], e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14]);
    }
    if (d2 < S.best * S.best) {
      S.best = Math.sqrt(d2); nr.x = cp.x; nr.y = cp.y; nr.z = cp.z;
      setLocalBox(S.item, S.ox - S.best, S.oy - S.best, S.oz - S.best, S.ox + S.best, S.oy + S.best, S.oz + S.best);
    }
    return false;
  },
};

function setLocalBox(item, x0, y0, z0, x1, y1, z1) {
  S.box.min.set(x0, y0, z0); S.box.max.set(x1, y1, z1);
  if (!item.identity) S.box.applyMatrix4(item.inv);
}

function sweepBvh(item, ox, oy, oz, dx, dy, dz, r) {
  S.item = item; S.ox = ox; S.oy = oy; S.oz = oz; S.dx = dx; S.dy = dy; S.dz = dz; S.r = r;
  setLocalBox(item, Math.min(ox, ox + dx) - r, Math.min(oy, oy + dy) - r, Math.min(oz, oz + dz) - r,
    Math.max(ox, ox + dx) + r, Math.max(oy, oy + dy) + r, Math.max(oz, oz + dz) + r);
  item.bvh.shapecast(sweepCallbacks);
}

function nearestBvh(item, x, y, z, max) {
  S.item = item; S.ox = x; S.oy = y; S.oz = z; S.best = max;
  setLocalBox(item, x - max, y - max, z - max, x + max, y + max, z + max);
  item.bvh.shapecast(nearCallbacks);
  return S.best;
}

const bvhCache = new WeakMap();
function bvhFor(geometry) {
  let bvh = bvhCache.get(geometry);
  if (!bvh) { bvh = new MeshBVH(toColliderGeometry(geometry), { targetLeafSize: 6 }); bvhCache.set(geometry, bvh); }
  return bvh;
}

/** Copy of just the positions and index, so building a BVH never reorders a geometry that is also drawn. */
export function toColliderGeometry(geometry, matrix = null) {
  const src = geometry.attributes.position, count = src.count;
  const pos = new Float32Array(count * 3);
  const v = new Vector3();
  for (let i = 0; i < count; i++) {
    v.set(src.getX(i), src.getY(i), src.getZ(i));
    if (matrix) v.applyMatrix4(matrix);
    pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
  }
  const n = geometry.index ? geometry.index.count : count;
  const index = count > 65535 ? new Uint32Array(n) : new Uint16Array(n);
  for (let i = 0; i < n; i++) index[i] = geometry.index ? geometry.index.getX(i) : i;
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(pos, 3));
  out.setIndex(new BufferAttribute(index, 1));
  return out;
}

function prepareShape(shape) {
  if (shape.type === 'compound') {
    return {
      type: 'compound',
      parts: shape.parts.map((p) => {
        const m = new Matrix4().compose(new Vector3(...(p.pos ?? [0, 0, 0])),
          p.quat ? new Quaternion(...p.quat) : new Quaternion(), new Vector3(1, 1, 1));
        const inner = prepareShape(p.shape);
        return { shape: inner, inv: m.clone().invert().elements, reach: m.elements.slice(12, 15), r: shapeRadius(inner) };
      }),
    };
  }
  if (shape.type === 'mesh') {
    const bvh = bvhFor(shape.geometry);
    return { type: 'mesh', item: { bvh, identity: true, m: IDENTITY.elements, inv: IDENTITY } };
  }
  return shape;
}

/** Radius of a sphere around the shape's origin that contains it. */
export function shapeRadius(shape) {
  switch (shape.type) {
    case 'sphere': return shape.radius;
    case 'box': return Math.hypot(...shape.half);
    case 'capsule': return shape.radius + shape.halfHeight;
    case 'compound': return Math.max(...shape.parts.map((p) => Math.hypot(...p.reach) + p.r));
    case 'mesh': {
      const b = shape.item.bvh.getBoundingBox(new Box3());
      return Math.hypot(Math.max(-b.min.x, b.max.x), Math.max(-b.min.y, b.max.y), Math.max(-b.min.z, b.max.z));
    }
    default: throw new Error(`Unknown shape type "${shape.type}"`);
  }
}

/** Flat tree of boxes over the placements: median split on the longest axis, up to 4 per leaf. */
function buildTree(items) {
  const n = items.length;
  const order = Int32Array.from(items, (_, i) => i);
  const max = Math.max(1, 2 * n);
  const bounds = new Float32Array(max * 6), child = new Int32Array(max), count = new Int32Array(max);
  let used = 1;
  const centre = items.map((i) => i.box.getCenter(new Vector3()));
  const box = new Box3(), span = new Vector3();
  const todo = n ? [[0, 0, n]] : [];
  while (todo.length) {
    const [node, from, to] = todo.pop();
    box.makeEmpty();
    for (let i = from; i < to; i++) box.union(items[order[i]].box);
    // Rounded outwards: Float32 must not shrink a box and lose a contact on its face.
    bounds.set([box.min.x - 0.01, box.min.y - 0.01, box.min.z - 0.01, box.max.x + 0.01, box.max.y + 0.01, box.max.z + 0.01], node * 6);
    if (to - from <= 4) { child[node] = from; count[node] = to - from; continue; }
    box.getSize(span);
    const axis = span.x > span.y && span.x > span.z ? 'x' : span.y > span.z ? 'y' : 'z';
    const part = Array.from(order.subarray(from, to)).sort((a, b) => centre[a][axis] - centre[b][axis] || a - b);
    order.set(part, from);
    const mid = (from + to) >> 1;
    child[node] = used;
    todo.push([used, from, mid], [used + 1, mid, to]);
    used += 2;
  }
  return { bounds, child, count, order };
}
