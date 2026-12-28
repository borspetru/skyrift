// Foliage baking: renders dense leaf geometry into card textures with a small software rasterizer,
// then rebuilds the plant from a few hundred cards that keep the original silhouette.
import sharp from 'sharp';
import * as THREE from 'three';
import { foliageColor, dilate } from './assets-image.mjs';
import { mergeParts, simplify, compact, weld, tris, bounds } from './assets-mesh.mjs';

export function rng(seed = 1) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export async function loadImage(file, max = 1024) {
  const { data, info } = await sharp(file).resize(max, max, { fit: 'inside', withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}

/** Renders parts orthographically. view: {center, right, up, dir (towards the viewer), half}. Returns {rgba, nrm} of size s*s. */
export function raster(parts, images, view, s, { ss = 2, cut = 110, snow = 0 } = {}) {
  const S = s * ss, z = new Float32Array(S * S).fill(-Infinity), col = new Uint8Array(S * S * 4), nr = new Float32Array(S * S * 3);
  const { center: c, right: r, up: u, dir: d, half } = view; const k = S / (2 * half);
  const X = new Float32Array(3), Y = new Float32Array(3), Z = new Float32Array(3);
  let zmin = Infinity, zmax = -Infinity;
  for (const p of parts) {
    const img = images[p.mat], sel = p.sel; const nt = sel ? sel.length : p.idx.length / 3;
    for (let q = 0; q < nt; q++) {
      const t = (sel ? sel[q] : q) * 3; const ia = p.idx[t], ib = p.idx[t + 1], ic = p.idx[t + 2];
      for (let a = 0; a < 3; a++) { const i = (a === 0 ? ia : a === 1 ? ib : ic) * 3; const x = p.pos[i] - c.x, y = p.pos[i + 1] - c.y, w = p.pos[i + 2] - c.z; X[a] = (x * r.x + y * r.y + w * r.z + half) * k; Y[a] = (half - (x * u.x + y * u.y + w * u.z)) * k; Z[a] = x * d.x + y * d.y + w * d.z; }
      const x0 = Math.max(0, Math.floor(Math.min(X[0], X[1], X[2]))), x1 = Math.min(S - 1, Math.ceil(Math.max(X[0], X[1], X[2]))), y0 = Math.max(0, Math.floor(Math.min(Y[0], Y[1], Y[2]))), y1 = Math.min(S - 1, Math.ceil(Math.max(Y[0], Y[1], Y[2])));
      const A = (X[1] - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (Y[1] - Y[0]); if (Math.abs(A) < 1e-9) continue;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5;
        const b1 = ((px - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (py - Y[0])) / A, b2 = ((X[1] - X[0]) * (py - Y[0]) - (px - X[0]) * (Y[1] - Y[0])) / A, b0 = 1 - b1 - b2;
        if (b0 < -1e-4 || b1 < -1e-4 || b2 < -1e-4) continue;
        const zz = Z[0] * b0 + Z[1] * b1 + Z[2] * b2, o = y * S + x; if (zz <= z[o]) continue;
        let R = 128, G = 128, B = 128;
        if (img) {
          const U = p.uv[ia * 2] * b0 + p.uv[ib * 2] * b1 + p.uv[ic * 2] * b2, V = 1 - (p.uv[ia * 2 + 1] * b0 + p.uv[ib * 2 + 1] * b1 + p.uv[ic * 2 + 1] * b2);
          const tx = Math.min(img.w - 1, Math.floor((U - Math.floor(U)) * img.w)), ty = Math.min(img.h - 1, Math.floor((V - Math.floor(V)) * img.h)), g = (ty * img.w + tx) * 4;
          if (img.data[g + 3] < cut) continue; R = img.data[g]; G = img.data[g + 1]; B = img.data[g + 2];
        }
        z[o] = zz; if (zz < zmin) zmin = zz; if (zz > zmax) zmax = zz;
        col[o * 4] = R; col[o * 4 + 1] = G; col[o * 4 + 2] = B; col[o * 4 + 3] = 255;
        const nx = p.nor[ia * 3] * b0 + p.nor[ib * 3] * b1 + p.nor[ic * 3] * b2, ny = p.nor[ia * 3 + 1] * b0 + p.nor[ib * 3 + 1] * b1 + p.nor[ic * 3 + 1] * b2, nz = p.nor[ia * 3 + 2] * b0 + p.nor[ib * 3 + 2] * b1 + p.nor[ic * 3 + 2] * b2;
        if (snow) { // snow settles on whatever faces up, in clumps
          const wx = c.x + r.x * (px / k - half) + u.x * (half - py / k), wy = c.y + r.y * (px / k - half) + u.y * (half - py / k); const f = Math.min(1, Math.max(0, (Math.abs(ny) / (Math.hypot(nx, ny, nz) || 1) - 0.18) * 2.2 + 0.35 * Math.sin(wx * 9 + zz * 7) * Math.sin(wy * 11 - zz * 5))) * snow;
          col[o * 4] += (232 - col[o * 4]) * f; col[o * 4 + 1] += (240 - col[o * 4 + 1]) * f; col[o * 4 + 2] += (250 - col[o * 4 + 2]) * f;
        }
        let a = nx * r.x + ny * r.y + nz * r.z, b = nx * u.x + ny * u.y + nz * u.z, e = nx * d.x + ny * d.y + nz * d.z; if (e < 0) { a = -a; b = -b; e = -e; }
        nr[o * 3] = a; nr[o * 3 + 1] = b; nr[o * 3 + 2] = e + 0.25;
      }
    }
  }
  const rgba = Buffer.alloc(s * s * 4), nrm = Buffer.alloc(s * s * 4); const range = Math.max(1e-6, zmax - zmin);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    let R = 0, G = 0, B = 0, n = 0, a = 0, b = 0, e = 0;
    for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) { const o = (y * ss + j) * S + x * ss + i; if (!col[o * 4 + 3]) continue; const ao = 0.68 + 0.32 * (z[o] - zmin) / range; R += col[o * 4] * ao; G += col[o * 4 + 1] * ao; B += col[o * 4 + 2] * ao; a += nr[o * 3]; b += nr[o * 3 + 1]; e += nr[o * 3 + 2]; n++; }
    const o = (y * s + x) * 4; const L = Math.hypot(a, b, e) || 1;
    if (n) { rgba[o] = R / n; rgba[o + 1] = G / n; rgba[o + 2] = B / n; }
    rgba[o + 3] = 255 * n / (ss * ss); nrm[o] = n ? 127.5 + 127.5 * a / L : 128; nrm[o + 1] = n ? 127.5 + 127.5 * b / L : 128; nrm[o + 2] = n ? 127.5 + 127.5 * e / L : 255; nrm[o + 3] = rgba[o + 3];
  }
  return { rgba, nrm };
}

export class Atlas {
  constructor(size) { this.size = size; this.rgba = Buffer.alloc(size * size * 4); this.nrm = Buffer.alloc(size * size * 4); }
  put(img, s, x, y) { for (let j = 0; j < s; j++) { img.rgba.copy(this.rgba, ((y + j) * this.size + x) * 4, j * s * 4, (j + 1) * s * 4); img.nrm.copy(this.nrm, ((y + j) * this.size + x) * 4, j * s * 4, (j + 1) * s * 4); } }
  /** uv rectangle [u0, v0, u1, v1] with v up, inset by a texel or two. */
  rect(x, y, s) { const i = 1.5, S = this.size; return [(x + i) / S, 1 - (y + s - i) / S, (x + s - i) / S, 1 - (y + i) / S]; }
  async write(out, normalSize) {
    const files = await foliageColor(this.rgba, this.size, this.size, out);
    dilate(this.nrm, this.size, this.size, 12);
    for (let i = 3; i < this.nrm.length; i += 4) this.nrm[i] = 255;
    await sharp(this.nrm, { raw: { width: this.size, height: this.size, channels: 4 } }).removeAlpha().resize(normalSize, normalSize).webp({ quality: 85 }).toFile(out + '_normal.webp');
    return { ...files, normal: out + '_normal.webp' };
  }
}

/** Collects two-sided cards: each quad is emitted for both faces with the same normals, so foliage lights evenly with FrontSide. */
export class Cards {
  constructor(mat) { this.mat = mat; this.p = []; this.n = []; this.t = []; this.i = []; }
  quad(c, r, u, hw, hh, rect, normalAt) {
    const b = this.p.length / 3; const v = new THREE.Vector3();
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      v.copy(c).addScaledVector(r, x * hw).addScaledVector(u, y * hh); this.p.push(v.x, v.y, v.z);
      const n = normalAt(v); this.n.push(n.x, n.y, n.z);
      this.t.push(x < 0 ? rect[0] : rect[2], y < 0 ? rect[1] : rect[3]);
    }
    this.i.push(b, b + 1, b + 2, b, b + 2, b + 3, b, b + 2, b + 1, b, b + 3, b + 2);
  }
  part() { return { mat: this.mat, pos: new Float32Array(this.p), nor: new Float32Array(this.n), uv: new Float32Array(this.t), idx: new Uint32Array(this.i) }; }
}


/** Component ids without welding away uv seams: triangles of p grouped by connected position. */
function triangleGroups(p) {
  const n = p.pos.length / 3; const key = new Map(); const rep = new Uint32Array(n);
  for (let i = 0; i < n; i++) { const k = Math.round(p.pos[i * 3] * 1e4) * 73856093 ^ Math.round(p.pos[i * 3 + 1] * 1e4) * 19349663 ^ Math.round(p.pos[i * 3 + 2] * 1e4) * 83492791; const e = key.get(k); if (e === undefined) { key.set(k, i); rep[i] = i; } else rep[i] = e; }
  const par = Uint32Array.from({ length: n }, (_, i) => i); const find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  for (let i = 0; i < p.idx.length; i += 3) { const a = find(rep[p.idx[i]]); par[find(rep[p.idx[i + 1]])] = a; par[find(rep[p.idx[i + 2]])] = a; }
  const map = new Map(); for (let t = 0; t < p.idx.length / 3; t++) { const r = find(rep[p.idx[t * 3]]); let l = map.get(r); if (!l) map.set(r, l = []); l.push(t); }
  return [...map.values()];
}
export function pickTriangles(p, list) { const idx = new Uint32Array(list.length * 3); list.forEach((t, i) => { idx[i * 3] = p.idx[t * 3]; idx[i * 3 + 1] = p.idx[t * 3 + 1]; idx[i * 3 + 2] = p.idx[t * 3 + 2]; }); return compact({ ...p, idx }); }

/** Largest connected pieces first, up to maxTris. Used to keep limbs and drop twigs. */
export function largestPieces(p, maxTris, minSize = 0) {
  const g = triangleGroups(p); const box = new THREE.Box3(), v = new THREE.Vector3(), sz = new THREE.Vector3();
  const s = g.map((l) => { box.makeEmpty(); for (const t of l) for (let k = 0; k < 3; k++) box.expandByPoint(v.fromArray(p.pos, p.idx[t * 3 + k] * 3)); return { l, d: box.getSize(sz).length() }; }).sort((a, b) => b.d - a.d);
  const out = []; for (const e of s) { if (out.length && (out.length + e.l.length > maxTris || e.d < minSize)) break; for (const t of e.l) out.push(t); }
  return out.length ? pickTriangles(p, out) : null;
}

function kmeans(points, k, rand, iters = 10) {
  const n = points.length / 3, step = Math.max(1, Math.floor(n / 24000)); const c = new Float32Array(k * 3);
  // Farthest-ish seeding: best of a few random picks spreads the clusters.
  for (let i = 0; i < k; i++) { let bd = -1, bi = 0; for (let t = 0; t < 12; t++) { const j = Math.floor(rand() * n); let m = Infinity; for (let q = 0; q < i; q++) m = Math.min(m, (points[j * 3] - c[q * 3]) ** 2 + (points[j * 3 + 1] - c[q * 3 + 1]) ** 2 + (points[j * 3 + 2] - c[q * 3 + 2]) ** 2); if (m > bd) { bd = m; bi = j; } } c.set(points.subarray(bi * 3, bi * 3 + 3), i * 3); }
  const near = (x, y, z) => { let b = 0, bd = Infinity; for (let q = 0; q < k; q++) { const d = (x - c[q * 3]) ** 2 + (y - c[q * 3 + 1]) ** 2 + (z - c[q * 3 + 2]) ** 2; if (d < bd) { bd = d; b = q; } } return b; };
  for (let it = 0; it < iters; it++) { const s = new Float64Array(k * 4); for (let i = 0; i < n; i += step) { const q = near(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]); s[q * 4] += points[i * 3]; s[q * 4 + 1] += points[i * 3 + 1]; s[q * 4 + 2] += points[i * 3 + 2]; s[q * 4 + 3]++; } for (let q = 0; q < k; q++) if (s[q * 4 + 3]) for (let a = 0; a < 3; a++) c[q * 3 + a] = s[q * 4 + a] / s[q * 4 + 3]; }
  return { c, near };
}

/**
 * Turns a dense tree or bush into {lods, trunk, files}.
 * leaves: parts with leaf materials; wood: trunk and branch parts. images: {material: loaded image}.
 * k: cluster counts for LOD0 and LOD1; droop tilts card axes down for conifers.
 */
export async function bakeTree({ leaves, wood, images, out, seed = 7, k = [170, 60], atlasSize = 2048, droop = 0, trunkTris = [5000, 1400], limbTris = 3500, cardScale = [1.25, 1.35], snow = 0 }) {
  const rand = rng(seed); const box = bounds([...leaves, ...wood]); const crown = bounds(leaves);
  const size = box.getSize(new THREE.Vector3()), cc = crown.getCenter(new THREE.Vector3());
  const leaf = mergeParts(leaves.map((p) => ({ ...p })), leaves[0].mat); const leafMat = leaf.mat;
  const nt = tris(leaf); const cen = new Float32Array(nt * 3);
  for (let t = 0; t < nt; t++) for (let a = 0; a < 3; a++) cen[t * 3 + a] = (leaf.pos[leaf.idx[t * 3] * 3 + a] + leaf.pos[leaf.idx[t * 3 + 1] * 3 + a] + leaf.pos[leaf.idx[t * 3 + 2] * 3 + a]) / 3;
  const cluster = (K) => {
    const km = kmeans(cen, K, rand); const m = Array.from({ length: K }, () => []); for (let t = 0; t < nt; t++) m[km.near(cen[t * 3], cen[t * 3 + 1], cen[t * 3 + 2])].push(t);
    return m.map((l, q) => { const c = new THREE.Vector3().fromArray(km.c, q * 3); const d = l.map((t) => Math.hypot(cen[t * 3] - c.x, cen[t * 3 + 1] - c.y, cen[t * 3 + 2] - c.z)).sort((a, b) => a - b); return { c, l, r: d[Math.floor(d.length * 0.92)] ?? 0 }; }).filter((e) => e.l.length > nt / K / 25);
  };
  const growth = (c) => { const y = droop ? c.y - Math.hypot(c.x - cc.x, c.z - cc.z) * droop : crown.min.y - size.y * 0.15; return new THREE.Vector3(c.x - (droop ? cc.x : box.min.x * 0 + cc.x * 0.5), droop ? c.y - y - 2 * droop * Math.hypot(c.x - cc.x, c.z - cc.z) : c.y - y, c.z - (droop ? cc.z : cc.z * 0.5)).normalize(); };
  const basis = (U, spin) => { const h = Math.abs(U.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0); const R = new THREE.Vector3().crossVectors(h, U).normalize().applyAxisAngle(U, spin); return { R, D: new THREE.Vector3().crossVectors(R, U).normalize() }; };
  const atlas = new Atlas(atlasSize), T = atlasSize / 4;
  const L0 = cluster(k[0]), L1 = cluster(k[1]);
  // Representative clumps: well filled, mid sized, far apart.
  const med = [...L0].sort((a, b) => a.r - b.r)[Math.floor(L0.length / 2)].r;
  const cand = L0.filter((e) => e.r < med * 1.25 && e.r > med * 0.7).sort((a, b) => b.l.length / b.r ** 2 - a.l.length / a.r ** 2).slice(0, Math.max(14, L0.length >> 1));
  const reps = [cand[0]]; while (reps.length < 7) { let b = cand[0], bd = -1; for (const e of cand) { const d = Math.min(...reps.map((q) => q.c.distanceTo(e.c))); if (d > bd) { bd = d; b = e; } } reps.push(b); }
  const solid = wood.filter((p) => images[p.mat]), twigs = solid.length > 1 ? solid.slice(1) : []; // the trunk itself stays out of the leaf cards
  const rects = reps.map((e, i) => {
    const U = growth(e.c), { R, D } = basis(U, 0); const half = e.r * 1.2;
    const near = (p) => { const sel = []; for (let t = 0; t < p.idx.length / 3; t++) { const q = p.idx[t * 3] * 3; if (Math.hypot(p.pos[q] - e.c.x, p.pos[q + 1] - e.c.y, p.pos[q + 2] - e.c.z) < half * 0.95) sel.push(t); } return { ...p, sel }; };
    const lf = { ...leaf, sel: [] }; for (let t = 0; t < nt; t++) if (Math.hypot(cen[t * 3] - e.c.x, cen[t * 3 + 1] - e.c.y, cen[t * 3 + 2] - e.c.z) < half * 0.97) lf.sel.push(t);
    const img = raster([lf, ...twigs.map(near)], images, { center: e.c, right: R, up: U, dir: D, half }, T, { snow });
    const x = (i % 4) * T, y = Math.floor(i / 4) * T; atlas.put(img, T, x, y); return atlas.rect(x, y, T);
  });
  const mid = box.getCenter(new THREE.Vector3()), half = Math.max(size.x, size.y, size.z) / 2 * 1.02; const all = [leaf, ...solid];
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  atlas.put(raster(all, images, { center: mid, right: V(1, 0, 0), up: V(0, 1, 0), dir: V(0, 0, 1), half }, T * 2, { snow }), T * 2, 0, T * 2);
  atlas.put(raster(all, images, { center: mid, right: V(0, 0, -1), up: V(0, 1, 0), dir: V(1, 0, 0), half }, T * 2, { snow }), T * 2, T * 2, T * 2);
  atlas.put(raster(all, images, { center: mid, right: V(1, 0, 0), up: V(0, 0, -1), dir: V(0, 1, 0), half }, T, { snow }), T, T * 3, T);
  const files = await atlas.write(out, atlasSize / 2);
  const round = (v) => { const n = v.clone().sub(V(cc.x, crown.min.y + (crown.max.y - crown.min.y) * 0.35, cc.z)); n.y += size.y * 0.12; return n.normalize(); };
  const cards = (list, scale, quads) => { const C = new Cards('foliage'); for (const e of list) { const U = growth(e.c), { R, D } = basis(U, rand() * Math.PI); const h = Math.min(e.r, med * 2.4) * scale; for (let q = 0; q < quads; q++) { const rc = rects[Math.floor(rand() * rects.length)]; const tilt = (rand() - 0.5) * 0.5; if (q < 2) { const r = q ? D : R, u = U.clone().applyAxisAngle(r, tilt); C.quad(e.c, r, u, h, h, rc, round); } else C.quad(e.c, R, D.clone().applyAxisAngle(R, tilt), h, h, rc, round); } } return C.part(); };
  const far = new Cards('foliage'); const fr = atlas.rect(0, T * 2, T * 2), sr = atlas.rect(T * 2, T * 2, T * 2), tr = atlas.rect(T * 3, T, T);
  far.quad(mid, V(1, 0, 0), V(0, 1, 0), half, half, fr, round); far.quad(mid, V(0, 0, -1), V(0, 1, 0), half, half, sr, round);
  // A flat card fills the crown when seen from above. Conifers do without: it would look like a plate from the side.
  if (!droop) far.quad(V(mid.x, crown.min.y + (crown.max.y - crown.min.y) * 0.6, mid.z), V(1, 0, 0), V(0, 0, -1), half * 0.72, half * 0.72, tr, round);
  // Solid wood: trunk plus the limbs big enough to see.
  const w0 = [], w1 = [];
  wood.forEach((p, i) => {
    const main = i === 0; const src = main ? p : largestPieces(p, 160000, size.y * 0.1); if (!src) return;
    const a = simplify(weld(src), main ? trunkTris[0] : limbTris, { prune: !main }); w0.push(a);
    w1.push(simplify(a, main ? trunkTris[1] : Math.round(limbTris / 5), { prune: true }));
  });
  return { lods: [[...w0, cards(L0, cardScale[0], 3)], [...w1, cards(L1, cardScale[1], 3)], [far.part()]], files, trunk: [w0[0]] };
}

/** Card version of a small plant or patch: three vertical crossed cards plus one flat card. */
export async function bakePlant(parts, images, out, tile = 256, n = 3) {
  const box = bounds(parts), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3()); const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const half = Math.max(Math.hypot(size.x, size.z) / 2, size.y / 2) * 1.02; const atlas = new Atlas(tile * 2); const C = new Cards('cards');
  const up = (v) => v.clone().sub(c).multiplyScalar(0.9 / half).add(V(0, 0.75, 0)).normalize();
  for (let i = 0; i < n; i++) { const a = i * Math.PI / n + 0.3; const R = V(Math.cos(a), 0, -Math.sin(a)), D = V(Math.sin(a), 0, Math.cos(a)); const x = (i % 2) * tile, y = (i >> 1) * tile; atlas.put(raster(parts, images, { center: c, right: R, up: V(0, 1, 0), dir: D, half }, tile, { ss: 3 }), tile, x, y); C.quad(c, R, V(0, 1, 0), half, half, atlas.rect(x, y, tile), up); }
  atlas.put(raster(parts, images, { center: c, right: V(1, 0, 0), up: V(0, 0, -1), dir: V(0, 1, 0), half }, tile, { ss: 3 }), tile, tile, tile);
  C.quad(V(c.x, box.min.y + size.y * 0.45, c.z), V(1, 0, 0), V(0, 0, -1), half, half, atlas.rect(tile, tile, tile), up);
  return { files: await atlas.write(out, tile), part: C.part(), half, center: c, height: size.y };
}

/**
 * Dense ground cover from few triangles: one clump is painted from three sides, then many upright cards are scattered
 * over a disc. A far version uses fewer, wider cards.
 */
export async function bakeTufts(parts, images, out, { n = 36, radius = 1, seed = 3, tall = 1 }, tile = 256) {
  const { files, half, height } = await bakePlant(parts, images, out, tile); const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const fill = Math.min(1, (height * 1.04) / (2 * half)); // cards cover only the painted band of the square tile
  const uv = (i) => { const x = (i % 2) * 0.5, y = (i >> 1) * 0.5; const q = new Atlas(tile * 2).rect(x * tile * 2, y * tile * 2, tile), m = (q[1] + q[3]) / 2, d = ((q[3] - q[1]) / 2) * fill; return [q[0], m - d, q[2], m + d]; };
  const make = (count, grow) => {
    const rand = rng(seed), C = new Cards('cards');
    for (let i = 0; i < count; i++) {
      const a = i * 2.39996, d = radius * Math.sqrt((i + 0.4) / count), yaw = rand() * Math.PI, k = (0.75 + rand() * 0.5) * (1 - 0.3 * (d / radius)); const p = V(Math.cos(a) * d, 0, Math.sin(a) * d);
      const up = (v) => V(v.x * 0.3, 1, v.z * 0.3).normalize(); const h = half * k;
      C.quad(p.clone().setY(h * fill * tall * 0.94), V(Math.cos(yaw), 0, -Math.sin(yaw)), V((rand() - 0.5) * 0.3, 1, (rand() - 0.5) * 0.3).normalize(), h * grow, h * fill * tall, uv(i % 3), up);
    }
    return C.part();
  };
  return { files, lods: [[make(n, 1)], [make(Math.ceil(n * 0.36), 1.6)]] };
}
