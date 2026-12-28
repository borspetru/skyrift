import { BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, Vector3 } from 'three';
import { clamp, createRng, mix, smoothstep } from './noise.js';

/**
 * Terrain builders. Each returns plain geometry with position, normal, uv and colour, in local space.
 * The same geometry is used for drawing and for collision, so what you see is exactly what you hit.
 * Displacement is therefore always in the geometry; textures only add shading detail.
 *
 * Colours are albedo multipliers around 1 (a tint over the texture), for variation at the scale of metres.
 */

const TAU = Math.PI * 2;
const asColor = (c) => (Array.isArray(c) ? c : new Color(c).toArray());

/** Every builder is a grid, so coarser levels are just another index over the same vertices: every 2nd or 4th row and column. */
const STRIDES = [1, 2, 4];
const rowsWith = (count, stride) => { const out = []; for (let j = 0; j < count; j += stride) out.push(j); if (out.at(-1) !== count - 1) out.push(count - 1); return out; };

/** Two triangles per cell between rings `a` and `b` (offsets of their first vertex) of a closed loop of `segs` vertices. */
function strip(idx, a, b, segs, stride, flip = false) {
  for (let i = 0; i < segs; i += stride) {
    const i1 = (i + stride) % segs;
    if (flip) idx.push(a + i, b + i, b + i1, a + i, b + i1, a + i1); else idx.push(a + i, b + i1, b + i, a + i, a + i1, b + i1);
  }
}
/** Triangles from a centre vertex to a ring. */
function fan(idx, centre, ring, segs, stride, flip = false) {
  for (let i = 0; i < segs; i += stride) { const i1 = (i + stride) % segs; if (flip) idx.push(centre, ring + i1, ring + i); else idx.push(centre, ring + i, ring + i1); }
}

/** @param {(stride:number)=>number[]} indexAt `userData.lods` of the result holds the coarser versions. */
function finish(pos, uv, indexAt, colorAt) {
  const g = new BufferGeometry(), n = pos.length / 3;
  const toIndex = (list) => new BufferAttribute(n > 65535 ? new Uint32Array(list) : new Uint16Array(list), 1);
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(toIndex(indexAt(1)));
  g.computeVertexNormals();
  const col = new Float32Array(n * 3), out = [1, 1, 1];
  const p = g.attributes.position.array, nm = g.attributes.normal.array;
  for (let i = 0, o = 0; i < n; i++, o += 3) {
    out[0] = out[1] = out[2] = 1;
    colorAt?.(p[o], p[o + 1], p[o + 2], nm[o + 1], out, i);
    col[o] = out[0]; col[o + 1] = out[1]; col[o + 2] = out[2];
  }
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  g.userData.lods = STRIDES.slice(1).map((stride) => {
    const f = new BufferGeometry();
    for (const k of Object.keys(g.attributes)) f.setAttribute(k, g.attributes[k]);
    f.setIndex(toIndex(indexAt(stride)));
    f.boundingSphere = g.boundingSphere.clone(); f.boundingBox = g.boundingBox.clone();
    return f;
  });
  return g;
}

/** Offset of a rock surface at a point: big lumps, sharp erosion and horizontal strata. About -1..1. */
export function rockRelief(noise, x, y, z, scale = 1, strata = 0.35) {
  const s = 1 / (14 * scale);
  const lumps = noise.fbm(x * s, y * s * 0.7, z * s, 3);
  const ridge = noise.ridged(x * s * 1.7 + 31, y * s * 0.8, z * s * 1.7, 3) * 1.6 - 0.8;
  const warp = noise.noise3(x * s * 0.5, 7.7, z * s * 0.5) * 3;
  const bed = noise.noise3(3.3, (y + warp * scale) / (3.4 * scale), 9.1);
  return lumps * 0.75 + ridge * 0.45 + bed * strata * 2;
}

function rockColor(noise, x, y, z, ny, out, { moss = 0, tintA, tintB, scale = 1 }) {
  const a = tintA, b = tintB;
  const k = clamp(0.5 + noise.fbm(x * 0.03 + 40, y * 0.11 / scale, z * 0.03, 2) * 1.3, 0, 1);
  const shade = 0.88 + 0.24 * clamp(0.5 + noise.noise3(x * 0.11, y * 0.11, z * 0.11), 0, 1);
  for (let i = 0; i < 3; i++) out[i] = mix(a[i], b[i], k) * shade;
  if (moss > 0 && ny > 0) {
    const m = moss * smoothstep(0.35, 0.8, ny + noise.noise3(x * 0.08, y * 0.08, z * 0.08) * 0.4);
    out[0] = mix(out[0], 0.55, m); out[1] = mix(out[1], 0.75, m); out[2] = mix(out[2], 0.35, m);
  }
}

const ROCK_TINT = { tintA: [1.06, 1.02, 0.96], tintB: [0.82, 0.8, 0.8] };
const rockTint = (tint) => (tint ? { tintA: asColor(tint[0]), tintB: asColor(tint[1]) } : ROCK_TINT);

/** Ways an island can hang: [depth relative to `depth`, rock wall below the rim in metres, roots, raggedness of the coast]. */
const FORMS = {
  spike: { deep: 1.15, wall: 5, roots: 1, wide: 0.95, sharp: 1.25 },
  twin: { deep: 0.95, wall: 7, roots: 2, wide: 0.62, sharp: 1.15 },
  slab: { deep: 0.42, wall: 11, roots: 4, wide: 0.6, sharp: 0.7 },
  roots: { deep: 0.9, wall: 6, roots: 5, wide: 0.42, sharp: 1.3 },
  keel: { deep: 0.8, wall: 9, roots: 3, wide: 0.55, sharp: 0.9 },
};
export const ISLAND_FORMS = Object.keys(FORMS);

/**
 * Floating island: a gently rolling grassy top, a rock wall under the rim, and an eroded underside made of hanging roots.
 * Local origin is the middle of the top, at the height of the rim.
 *
 * @param {object} o
 * @param {object} o.noise   from ctx.noise
 * @param {number} o.radius  rim radius
 * @param {number} [o.depth] how far the rock hangs down (default 1.1 x radius)
 * @param {'spike'|'twin'|'slab'|'roots'|'keel'} [o.form] silhouette below; picked from `key` when left out
 * @param {number} [o.wall]  height of the steep rock band under the rim
 * @param {number} [o.hills] height of the rolling top
 * @param {number} [o.irregular] 0 = round, 0.4 = very ragged coast
 * @param {[number,number]} [o.stretch] x and z scale of the outline
 * @param {number} [o.key]   changes the noise so islands differ
 * @param {number} [o.detail] mesh density multiplier (1 = about 3 m triangles)
 * @param {(x:number, z:number, h:number)=>number} [o.shape] reshape the top: return the new height (terraces, craters, ponds)
 * @returns {{top:BufferGeometry, rock:BufferGeometry, heightAt:(x:number,z:number)=>number|null, rim:(angle:number)=>number}}
 */
export function islandGeometry({
  noise, radius, depth = radius * 1.1, hills = radius * 0.1, irregular = 0.3, stretch = [1, 1], key = 0,
  detail = 1, shape = null, form = null, wall = null, strata = 0.22, rockTint: tint = null, moss = 0.5,
}) {
  const k = key * 13.37, pick = createRng(Math.round(key * 7919) ^ 0x2f6e2b1);
  const F = FORMS[form ?? ISLAND_FORMS[Math.floor(pick() * ISLAND_FORMS.length)]];
  const rim = (a) => {
    const c = Math.cos(a), s = Math.sin(a);
    // Broad bays and headlands first, then a little detail.
    return radius * Math.max(0.45, 1 + irregular * (1.5 * noise.noise3(c * 0.9 + k, s * 0.9 - k, k * 0.5) + 0.8 * noise.noise3(c * 2.1 - k, s * 2.1, k * 0.3 + 5) + 0.35 * noise.noise3(c * 5, s * 5 + k, 8)));
  };
  const lip = Math.min(1.6, radius * 0.05);
  const height = (x, z, r) => {
    const ex = x / stretch[0], ez = z / stretch[1];
    const u = Math.hypot(ex, ez) / (r ?? rim(Math.atan2(ez, ex)));
    let h = hills * (0.55 + noise.fbm(x / 38 + k, k, z / 38, 2)) * (1 - smoothstep(0.35, 1, u));
    h += noise.noise3(x / 9, k + 3, z / 9) * 0.35;
    if (shape) h = shape(x, z, h);
    return h - lip * smoothstep(0.9, 1, u);
  };

  const segs = clamp(Math.round((TAU * radius * Math.max(...stretch)) / (3.2 / detail) / 4) * 4, 16, 200);
  const rings = clamp(Math.round(radius / (3.4 / detail)), 4, 52);
  const cs = [], sn = [], edge = [];
  for (let i = 0; i < segs; i++) { const a = (i / segs) * TAU; cs.push(Math.cos(a)); sn.push(Math.sin(a)); edge.push(rim(a)); }

  // ---- top: concentric rings, denser towards the rim ----
  const pos = [0, height(0, 0, radius), 0], uv = [0, 0];
  for (let j = 1; j <= rings; j++) {
    const u = Math.pow(j / rings, 0.85);
    for (let i = 0; i < segs; i++) {
      const x = cs[i] * edge[i] * u * stretch[0], z = sn[i] * edge[i] * u * stretch[1];
      pos.push(x, height(x, z, edge[i]), z); uv.push(x / 4, z / 4);
    }
  }
  const top = finish(pos, uv, (stride) => {
    const idx = [], at = rowsWith(rings, stride);
    fan(idx, 0, 1 + at[0] * segs, segs, stride, true);
    for (let j = 1; j < at.length; j++) strip(idx, 1 + at[j - 1] * segs, 1 + at[j] * segs, segs, stride);
    return idx;
  }, (x, y, z, ny, out) => {
    const n = clamp(0.5 + noise.fbm(x * 0.035 + k, 11, z * 0.035, 2) * 1.4, 0, 1);
    const fine = 0.9 + 0.2 * (0.5 + noise.noise3(x * 0.3, 5, z * 0.3));
    out[0] = mix(0.82, 1.18, n) * fine; out[1] = mix(0.95, 1.08, n) * fine; out[2] = mix(0.8, 0.86, n) * fine;
    const bare = smoothstep(0.86, 0.6, ny); // steep ground shows earth
    out[0] = mix(out[0], 1.0, bare); out[1] = mix(out[1], 0.72, bare); out[2] = mix(out[2], 0.55, bare);
  });

  // ---- underside: a wall below the rim, then a hanging surface shaped by a few roots ----
  const drop = Math.min(wall ?? F.wall * clamp(radius / 40, 0.35, 1.5), depth * 0.5);
  const roots = [], n0 = Math.min(F.roots, radius < 18 ? 2 : 9);
  for (let i = 0; i < n0; i++) {
    const a = pick() * TAU + (i * TAU) / n0, d = i === 0 ? pick() * 0.22 : pick.range(0.3, 0.62);
    roots.push({ x: Math.cos(a) * d * radius, z: Math.sin(a) * d * radius, h: i === 0 ? 1 : pick.range(0.45, 0.85), w: radius * F.wide * pick.range(0.8, 1.2) });
  }
  const hang = (x, z, u) => {
    let sum = 0.14 * (1 - u * u);
    // Warped so that no root is a clean cone, and stepped where harder layers of rock stick out.
    const f = 2.6 / radius, wx = x + radius * 0.2 * noise.noise3(x * f, k + 9, z * f), wz = z + radius * 0.2 * noise.noise3(z * f, k - 9, x * f);
    for (const r of roots) { const d = 1 - Math.hypot(wx - r.x, wz - r.z) / r.w; if (d > 0) sum = Math.max(sum, r.h * Math.pow(d, F.sharp)); }
    return Math.max(0, sum + 0.035 * Math.sin(sum * 19 + k)) * smoothstep(1, 0.72, u);
  };
  const wallRows = Math.max(2, Math.round(drop / (3.2 / detail))), underRows = clamp(Math.round(((radius + depth * F.deep) * 0.75) / (3.2 / detail)), 5, 48);
  const rows = wallRows + underRows, amp = Math.min(radius * 0.17, 7.5), size = clamp(radius / 40, 0.5, 1.6);
  const rp = [], ru = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i < segs; i++) {
    if (j === 0) { // welded to the rim of the top
      const o = (1 + (rings - 1) * segs + i) * 3;
      rp.push(pos[o], pos[o + 1], pos[o + 2]); ru.push((i / segs) * 12, 0); continue;
    }
    const inWall = j <= wallRows, w = j / wallRows, u = inWall ? 1 : 1 - (j - wallRows) / (underRows + 0.6);
    const r0 = edge[i] * u, bx = cs[i] * r0, bz = sn[i] * r0;
    const y = -lip - (inWall ? drop * w : drop + depth * F.deep * hang(bx, bz, u));
    const rel = rockRelief(noise, bx + k * 7, y, bz - k * 7, size, strata) * amp;
    // The wall bulges and undercuts; roots are eroded sideways and downwards.
    const r = Math.max(0, r0 + (inWall ? rel * 0.55 * Math.min(1, w * 1.6) - 0.6 * w : rel * Math.min(1, u * 1.5)));
    rp.push(cs[i] * r * stretch[0], y + (inWall ? 0 : rel * 0.5 * (1 - u)), sn[i] * r * stretch[1]); ru.push((i / segs) * 12, y / 8);
  }
  const bottom = rp.length / 3;
  let by = 0;
  for (let i = 0; i < segs; i++) by += rp[(bottom - segs + i) * 3 + 1] / segs;
  rp.push(0, by - 0.5, 0); ru.push(0, by / 8);
  const cols = { ...rockTint(tint), moss, scale: 1 };
  const rock = finish(rp, ru, (stride) => {
    const idx = [], at = rowsWith(rows + 1, stride);
    for (let j = 1; j < at.length; j++) strip(idx, at[j - 1] * segs, at[j] * segs, segs, stride);
    fan(idx, bottom, rows * segs, segs, stride);
    return idx;
  }, (x, y, z, ny, out) => rockColor(noise, x, y, z, ny, out, cols));

  return {
    top, rock, rim,
    heightAt(x, z) {
      const ex = x / stretch[0], ez = z / stretch[1], r = rim(Math.atan2(ez, ex));
      return Math.hypot(ex, ez) <= r ? height(x, z, r) : null;
    },
  };
}

/** Frames along a curve that never flip (parallel transport), as {p, n, b, t}. */
function framesAlong(points, count, up = null) {
  const curve = points instanceof CatmullRomCurve3 ? points
    : new CatmullRomCurve3(points.map((p) => (Array.isArray(p) ? new Vector3(...p) : p)), false, 'centripetal');
  const len = curve.getLength();
  const out = [];
  let n = null;
  for (let j = 0; j <= count; j++) {
    const p = curve.getPointAt(j / count), t = curve.getTangentAt(j / count);
    if (up) n = new Vector3(...up).cross(t).normalize();
    else if (!n) n = (Math.abs(t.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)).cross(t).normalize();
    else n = n.clone().addScaledVector(t, -n.dot(t)).normalize();
    out.push({ p, t, n, b: new Vector3().crossVectors(t, n) });
  }
  return { frames: out, length: len };
}

/**
 * Solid rock following a line: arches, pillars, roots, bridges. Ends are closed.
 * @param {object} o
 * @param {number[][]} o.path
 * @param {number|((u:number)=>number)} o.radius along the line, u = 0..1
 * @param {number} [o.relief] roughness in metres
 * @param {number} [o.chunky] how much the thickness varies along the line, 0..1
 * @param {number} [o.squash] width of the cross-section relative to its height
 */
export function rockTubeGeometry({ noise, path, radius, relief = 1.2, squash = 1, key = 0, detail = 1, strata = 0.16, chunky = 0.3, rockTint: tint = null, moss = 0.6 }) {
  const base = typeof radius === 'function' ? radius : () => radius;
  const rad = (u) => base(u) * (1 + chunky * 1.7 * noise.fbm(u * 5 + key * 3.1, key, 1.7, 2));
  let max = 0;
  for (let i = 0; i <= 20; i++) max = Math.max(max, rad(i / 20));
  const segs = clamp(Math.round((TAU * max) / (2.2 / detail) / 4) * 4, 8, 64);
  const probe = framesAlong(path, 8).length;
  const rows = clamp(Math.round(probe / (2.3 / detail)), 4, 200);
  const { frames } = framesAlong(path, rows);
  const pos = [], uv = [], k = key * 9.71;
  frames.forEach((f, j) => {
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * TAU, r0 = rad(j / rows);
      const dx = f.n.x * Math.cos(a) * squash + f.b.x * Math.sin(a), dy = f.n.y * Math.cos(a) * squash + f.b.y * Math.sin(a), dz = f.n.z * Math.cos(a) * squash + f.b.z * Math.sin(a);
      const x = f.p.x + dx * r0, y = f.p.y + dy * r0, z = f.p.z + dz * r0;
      const r = Math.max(r0 * 0.35, r0 + rockRelief(noise, x + k, y, z - k, 0.55, strata) * relief);
      pos.push(f.p.x + dx * r, f.p.y + dy * r, f.p.z + dz * r);
      uv.push((i / segs) * 4, ((j / rows) * probe) / 6);
    }
  });
  const cap = (row, dir) => {
    const f = frames[row], e = rad(row / rows) * 0.35 * dir;
    pos.push(f.p.x + f.t.x * e, f.p.y + f.t.y * e, f.p.z + f.t.z * e); uv.push(0, 0);
    return pos.length / 3 - 1;
  };
  const first = cap(0, -1), last = cap(rows, 1);
  const cols = { ...rockTint(tint), moss, scale: 1 };
  return finish(pos, uv, (stride) => {
    const idx = [], at = rowsWith(rows + 1, stride);
    for (let j = 1; j < at.length; j++) strip(idx, at[j - 1] * segs, at[j] * segs, segs, stride);
    fan(idx, first, 0, segs, stride, true); fan(idx, last, rows * segs, segs, stride);
    return idx;
  }, (x, y, z, ny, out) => rockColor(noise, x + k, y, z, ny, out, cols));
}

/** Arch in the local XY plane, feet at y = 0 (and running `sink` metres below), centred on the origin; fly through along Z. */
export function archGeometry({ span, height, thickness, sink = 8, lean = 0, ...rest }) {
  const w = span / 2 + thickness, h = height + thickness;
  const path = [[-w * 1.06, -sink, 0]];
  for (let i = 0; i <= 8; i++) {
    const a = Math.PI * (1 - i / 8);
    path.push([Math.cos(a) * w, Math.pow(Math.sin(a), 0.85) * h, lean * Math.sin(a)]);
  }
  path.push([w * 1.06, -sink, 0]);
  const foot = thickness * 1.45;
  return rockTubeGeometry({ relief: thickness * 0.4, ...rest, path, radius: (u) => mix(thickness, foot, Math.pow(Math.abs(u * 2 - 1), 3)) });
}

/**
 * Passage through rock. With `outer` it is a free-standing block with a hole through it; without, only the inside
 * of the tunnel is built, for use inside a mountain.
 * @param {object} o
 * @param {number|((u:number, a:number)=>number)} o.inner clear radius along the line (a = angle around it); relief only ever digs outwards from this
 * @param {number|((u:number, a:number)=>number)} [o.outer] a = PI/2 is up, 3PI/2 down, 0 and PI the sides
 */
export function tunnelGeometry({ noise, path, inner, outer = null, relief = 1.5, key = 0, detail = 1, strata = 0.35, rockTint: tint = null, moss = 0.3 }) {
  const fi = typeof inner === 'function' ? inner : () => inner;
  const fo = outer === null ? null : typeof outer === 'function' ? outer : () => outer;
  const max = fi(0.5, 0);
  const segs = clamp(Math.round((TAU * max * (fo ? 1.5 : 1)) / (2.2 / detail) / 4) * 4, 16, 96);
  const probe = framesAlong(path, 8).length;
  const rows = clamp(Math.round(probe / (2.4 / detail)), 4, 240);
  const { frames } = framesAlong(path, rows, [0, 1, 0]);
  const pos = [], uv = [], k = key * 5.33;
  const put = (f, u, i, r0, amp, out) => {
    const a = (i / segs) * TAU, c = Math.cos(a), s = Math.sin(a);
    const dx = f.n.x * c + f.b.x * s, dy = f.n.y * c + f.b.y * s, dz = f.n.z * c + f.b.z * s;
    const n = rockRelief(noise, f.p.x + dx * r0 + k, f.p.y + dy * r0, f.p.z + dz * r0, out ? 1 : 0.6, strata);
    const r = out ? r0 + n * amp : r0 + Math.max(0, 0.6 + n * 0.7) * amp;
    pos.push(f.p.x + dx * r, f.p.y + dy * r, f.p.z + dz * r);
    uv.push((i / segs) * 6, (u * probe) / 6);
  };
  const angle = (i) => (i / segs) * TAU;
  // Rows run through the hole, then (with an outer shell) back along the outside, closing on themselves.
  for (let j = 0; j <= rows; j++) for (let i = 0; i < segs; i++) put(frames[j], j / rows, i, fi(j / rows, angle(i)), relief, false);
  let total = rows + 1;
  if (fo) {
    // Faces slope back from the mouth and the outside spans only the middle part, which rounds off the block.
    const mid = 6, inset = 0.2;
    const f = { p: new Vector3(), n: null, b: null };
    const shell = (u, w, i) => {
      const a = angle(i), row = clamp(Math.round(u * rows), 0, rows), base = frames[row], end = u < 0.5 ? 0 : 1;
      const ragged = noise.fbm(Math.cos(a) * 1.8 + k, Math.sin(a) * 1.8, end * 3 + w, 3) * 0.16 * Math.min(1, w * 2.5) * Math.max(0, 1 - Math.abs(u - end) * 2.2);
      const su = clamp(u + ragged, 0, 1) * rows, j0 = Math.min(rows - 1, Math.floor(su));
      f.p.lerpVectors(frames[j0].p, frames[j0 + 1].p, su - j0); f.n = base.n; f.b = base.b;
      put(f, u, i, mix(fi(end, a) + relief * 0.6, fo(u, a), Math.pow(w, 0.8)), relief * mix(0.6, 2.4, w), true);
    };
    for (let m = 1; m <= mid; m++, total++) { const w = m / (mid + 1); for (let i = 0; i < segs; i++) shell(1 - inset * w * w, w, i); }
    const outerRows = Math.max(4, Math.round(rows / 1.6));
    for (let j = outerRows; j >= 0; j--, total++) for (let i = 0; i < segs; i++) shell(mix(inset, 1 - inset, j / outerRows), 1, i);
    for (let m = mid; m >= 1; m--, total++) { const w = m / (mid + 1); for (let i = 0; i < segs; i++) shell(inset * w * w, w, i); }
  }
  const cols = { ...rockTint(tint), moss, scale: 1 };
  return finish(pos, uv, (stride) => {
    const idx = [], at = rowsWith(total, stride);
    for (let j = 1; j < at.length; j++) strip(idx, at[j - 1] * segs, at[j] * segs, segs, stride, true); // faces the inside of the hole
    if (fo) strip(idx, at.at(-1) * segs, 0, segs, stride, true);
    return idx;
  }, (x, y, z, ny, out) => rockColor(noise, x, y, z, ny, out, cols));
}

/**
 * Heightfield: ground, canyon floors, dunes. Local XZ grid centred on the origin.
 * @param {object} o
 * @param {(x:number,z:number)=>number} o.height
 * @param {(x:number,y:number,z:number,slopeY:number,out:number[])=>void} [o.color]
 */
export function heightfieldGeometry({ width, depth, cell = 4, height, color = null }) {
  const nx = Math.max(1, Math.round(width / cell)), nz = Math.max(1, Math.round(depth / cell));
  const pos = [], uv = [];
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = (i / nx - 0.5) * width, z = (j / nz - 0.5) * depth;
    pos.push(x, height(x, z), z); uv.push(x / 4, z / 4);
  }
  return finish(pos, uv, (stride) => {
    const idx = [], xs = rowsWith(nx + 1, stride), zs = rowsWith(nz + 1, stride);
    for (let j = 1; j < zs.length; j++) for (let i = 1; i < xs.length; i++) {
      const a = zs[j - 1] * (nx + 1) + xs[i - 1], b = zs[j - 1] * (nx + 1) + xs[i], c = zs[j] * (nx + 1) + xs[i - 1], d = zs[j] * (nx + 1) + xs[i];
      idx.push(a, c, b, b, c, d);
    }
    return idx;
  }, color);
}

/** Boulder: a sphere pushed in and out by the rock relief. */
export function boulderGeometry({ noise, radius, key = 0, detail = 1, relief = 0.45, squash = 0.8, rockTint: tint = null, moss = 0.5 }) {
  const segs = clamp(Math.round((TAU * radius) / (1.8 / detail) / 4) * 4, 8, 64), rows = Math.max(5, segs >> 1), k = key * 7.77;
  const pos = [], uv = [];
  const push = (x, y, z) => {
    const s = 26 / radius; // sample as if it were a 26 m rock so small boulders keep their character
    const r = radius * (1 + relief * 0.55 * rockRelief(noise, x * s + k, y * s, z * s - k, 1));
    pos.push(x * r, y * r * squash, z * r); uv.push(Math.atan2(z, x) * 2, y * 2);
  };
  push(0, 1, 0);
  for (let j = 1; j < rows; j++) for (let i = 0; i < segs; i++) {
    const a = (i / segs) * TAU, b = (j / rows) * Math.PI;
    push(Math.cos(a) * Math.sin(b), Math.cos(b), Math.sin(a) * Math.sin(b));
  }
  push(0, -1, 0);
  const last = pos.length / 3 - 1;
  const cols = { ...rockTint(tint), moss, scale: 1 };
  return finish(pos, uv, (stride) => {
    const idx = [], at = rowsWith(rows - 1, stride);
    fan(idx, 0, 1, segs, stride, true);
    for (let j = 1; j < at.length; j++) strip(idx, 1 + at[j - 1] * segs, 1 + at[j] * segs, segs, stride);
    fan(idx, last, 1 + (rows - 2) * segs, segs, stride);
    return idx;
  }, (x, y, z, ny, out) => rockColor(noise, x + k, y, z, ny, out, cols));
}
