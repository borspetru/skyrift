// Models with no suitable CC0 source, built here from scratch: gears, tower crane, lattice mast, water tower, ice formations.
// They are dressed with the downloaded PBR texture sets; uvs are laid out in metres so detail size is correct at scale 1.
import * as THREE from 'three';
import { mergeParts, fromGeometry, simplify, weld, computeNormals } from './assets-mesh.mjs';
import { rng } from './assets-bake.mjs';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
/** Box-projected uvs in metres. Shared vertices must already be split at hard edges. */
function boxUV(p, tile) {
  for (let i = 0; i < p.pos.length / 3; i++) { const [x, y, z] = p.pos.subarray(i * 3, i * 3 + 3), [a, b, c] = p.nor.subarray(i * 3, i * 3 + 3).map(Math.abs); const u = a > b && a > c ? [z, y] : b > c ? [x, z] : [x, y]; p.uv[i * 2] = u[0] / tile; p.uv[i * 2 + 1] = u[1] / tile; }
  return p;
}
const part = (g, mat, tile, m) => { if (m) g.applyMatrix4(m); const p = fromGeometry(g, mat); return tile ? boxUV(p, tile) : p; };
/** Straight member between two points with a rectangular section. */
function beam(a, b, w, h, mat, tile = 2) {
  const d = b.clone().sub(a), l = d.length(); const g = new THREE.BoxGeometry(w, h, l); const q = new THREE.Matrix4().lookAt(a, b, Math.abs(d.y) > l * 0.98 ? V(1, 0, 0) : V(0, 1, 0)); const p = fromGeometry(g, mat);
  for (let i = 0; i < p.pos.length / 3; i++) { const z = p.pos[i * 3 + 2], s = Math.abs(p.nor[i * 3]) > 0.5 ? p.pos[i * 3 + 1] : p.pos[i * 3]; p.uv[i * 2] = s / tile; p.uv[i * 2 + 1] = z / tile; }
  const m = q.setPosition(a.clone().add(b).multiplyScalar(0.5)), v = V(), nm = new THREE.Matrix3().getNormalMatrix(m);
  for (let i = 0; i < p.pos.length; i += 3) { v.fromArray(p.pos, i).applyMatrix4(m).toArray(p.pos, i); v.fromArray(p.nor, i).applyMatrix3(nm).normalize().toArray(p.nor, i); } return p;
}
const box = (w, h, d, x, y, z, mat, tile) => part(new THREE.BoxGeometry(w, h, d), mat, tile, new THREE.Matrix4().makeTranslation(x, y, z));
const cyl = (r0, r1, h, n, x, y, z, mat, tile, open = false) => { const p = part(new THREE.CylinderGeometry(r0, r1, h, n, 1, open), mat, null, new THREE.Matrix4().makeTranslation(x, y, z)); const c = Math.max(1, Math.round(2 * Math.PI * Math.max(r0, r1) / tile)); for (let i = 0; i < p.uv.length; i += 2) { p.uv[i] *= c; p.uv[i + 1] *= h / tile; } return p; };
const group = (list) => { const m = new Map(); for (const p of list) (m.get(p.mat) ?? m.set(p.mat, []).get(p.mat)).push(p); return [...m].map(([k, l]) => mergeParts(l, k)); };

function gear({ r, depth, teeth, spokes }) {
  const make = (seg, bevel) => {
    const s = new THREE.Shape(); const ri = r * (1 - 1.9 / teeth), n = teeth;
    for (let i = 0; i < n; i++) { const a = (i / n) * 2 * Math.PI, w = (2 * Math.PI) / n; const P = (q, rr) => [Math.cos(a + q * w) * rr, Math.sin(a + q * w) * rr]; if (!i) s.moveTo(...P(0, ri)); else s.lineTo(...P(0, ri)); s.lineTo(...P(0.22, ri)); s.lineTo(...P(0.34, r)); s.lineTo(...P(0.62, r)); s.lineTo(...P(0.74, ri)); }
    s.closePath(); const r1 = r * 0.3, r2 = r * 0.76;
    for (let i = 0; i < spokes; i++) { const a0 = ((i + 0.16) / spokes) * 2 * Math.PI, a1 = ((i + 0.84) / spokes) * 2 * Math.PI, o0 = ((i + 0.09) / spokes) * 2 * Math.PI, o1 = ((i + 0.91) / spokes) * 2 * Math.PI; const h = new THREE.Path(); h.moveTo(Math.cos(a0) * r1, Math.sin(a0) * r1); h.lineTo(Math.cos(o0) * r2, Math.sin(o0) * r2); h.absarc(0, 0, r2, o0, o1, false); h.lineTo(Math.cos(a1) * r1, Math.sin(a1) * r1); h.absarc(0, 0, r1, a1, a0, true); s.holes.push(h); }
    const hub = new THREE.Path(); hub.absarc(0, 0, r * 0.09, 0, Math.PI * 2, true); s.holes.push(hub);
    const b = bevel ? r * 0.018 : 0; const g = new THREE.ExtrudeGeometry(s, { depth: depth - 2 * b, bevelEnabled: !!bevel, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: bevel, curveSegments: seg }); g.translate(0, 0, -(depth - 2 * b) / 2);
    const out = [part(g, 'body', 3)]; for (const z of [-1, 1]) { const c = new THREE.CylinderGeometry(r * 0.2, r * 0.23, depth * 0.35, bevel ? 28 : 14); c.rotateX((z * Math.PI) / 2); c.translate(0, 0, z * depth * 0.62); out.push(part(c, 'hub', 3)); if (bevel > 1) for (let i = 0; i < 8; i++) { const a = (i / 8) * 2 * Math.PI; const q = new THREE.CylinderGeometry(r * 0.018, r * 0.018, depth * 0.12, 6); q.rotateX(Math.PI / 2); q.translate(Math.cos(a) * r * 0.15, Math.sin(a) * r * 0.15, z * depth * 0.84); out.push(part(q, 'hub', 3)); } }
    return group(out);
  };
  return { lods: [make(10, 2), make(5, 1), make(2, 0)], collider: make(3, 0) };
}

/** Square lattice column from y0 to y1. */
function lattice(out, half, y0, y1, bay, w, mat, detail) {
  const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]], n = Math.round((y1 - y0) / bay);
  for (const [x, z] of c) out.push(beam(V(x * half(y0), y0, z * half(y0)), V(x * half(y1), y1, z * half(y1)), w, w, mat));
  for (let i = 0; i <= n; i++) { const y = y0 + (i / n) * (y1 - y0), h = half(y); for (let k = 0; k < 4; k++) { const [a, b] = c[k], [d, e] = c[(k + 1) % 4]; if (detail > 0 || i % 2 === 0) out.push(beam(V(a * h, y, b * h), V(d * h, y, e * h), w * 0.6, w * 0.6, mat)); if (i < n && detail > -1) { const y2 = y + (y1 - y0) / n, h2 = half(y2); const f = (i + k) % 2; out.push(beam(V((f ? a : d) * h, y, (f ? b : e) * h), V((f ? d : a) * h2, y2, (f ? e : b) * h2), w * 0.55, w * 0.55, mat)); } } }
}

const BUILD = {
  'gear-large': () => gear({ r: 5, depth: 1.2, teeth: 28, spokes: 6 }),
  'gear-small': () => gear({ r: 2.5, depth: 1.2, teeth: 14, spokes: 5 }),
  'crane-mast'() {
    const make = (d) => { const o = []; lattice(o, () => 1.4, 0, 42, 3, 0.26, 'paint', d); o.push(box(4.4, 0.8, 4.4, 0, 0.4, 0, 'rust', 2), box(3.8, 0.6, 3.8, 0, 42.2, 0, 'rust', 2)); if (d > 0) { for (let y = 0.5; y < 41.5; y += 0.5) o.push(beam(V(-0.25, y, 1.15), V(0.25, y, 1.15), 0.04, 0.04, 'rust')); for (const x of [-0.27, 0.27]) o.push(beam(V(x, 0, 1.15), V(x, 42, 1.15), 0.06, 0.06, 'rust')); for (const y of [15, 30]) for (const s of [-1, 1]) o.push(box(2.6, 0.08, 0.9, 0, y, s * 0.8, 'rust', 2)); } return group(o); };
    return { lods: [make(1), make(0), make(-1)], collider: make(0) };
  },
  'crane-jib'() {
    const make = (d) => {
      const o = [], L = 40, B = -13, n = 14; const top = (x) => 2.1 - 0.7 * (x / L);
      for (const z of [-0.85, 0.85]) o.push(beam(V(B, 0, z), V(L, 0, z), 0.22, 0.22, 'paint')); o.push(beam(V(1, top(1), 0), V(L, top(L), 0), 0.24, 0.24, 'paint'));
      for (let i = 0; i <= n; i++) { const x = 1 + (i / n) * (L - 1), x2 = 1 + ((i + 0.5) / n) * (L - 1); if (d >= 0) o.push(beam(V(x, 0, -0.85), V(x, 0, 0.85), 0.12, 0.12, 'paint')); if (i < n) for (const z of [-0.85, 0.85]) { o.push(beam(V(x, 0, z), V(x2, top(x2), 0), 0.12, 0.12, 'paint')); if (d >= 0) o.push(beam(V(x2, top(x2), 0), V(1 + ((i + 1) / n) * (L - 1), 0, z), 0.12, 0.12, 'paint')); } }
      const apex = V(0, 7, 0); for (const z of [-0.85, 0.85]) { o.push(beam(V(-1.2, 0, z), apex, 0.2, 0.2, 'paint'), beam(V(1.2, 0, z), apex, 0.2, 0.2, 'paint')); }
      o.push(beam(apex, V(L * 0.68, top(L * 0.68), 0), 0.09, 0.09, 'rust'), beam(apex, V(B + 1.5, 0.1, 0), 0.09, 0.09, 'rust'));
      for (let i = 0; i < 4; i++) o.push(box(1.1, 2.6, 2, B + 0.9 + i * 1.18, -0.7, 0, 'weight', 3)); o.push(box(B * -1 - 5, 0.1, 1.5, (B - 5) / 2 + 3.4, 0.16, 0, 'rust', 2), box(2.2, 2.2, 1.9, 1.6, -1.3, 1.75, 'paint', 3), box(3, 1.4, 1.5, -4.5, 0.85, 0, 'rust', 2), box(2.6, 0.7, 2.6, 0, -0.35, 0, 'rust', 2));
      if (d >= 0) { const tx = 27; o.push(box(1.6, 0.4, 2, tx, -0.35, 0, 'rust', 2), beam(V(tx, -0.4, 0.2), V(tx, -9, 0.1), 0.05, 0.05, 'rust'), beam(V(tx, -0.4, -0.2), V(tx, -9, -0.1), 0.05, 0.05, 'rust'), box(0.7, 0.9, 0.5, tx, -9.4, 0, 'paint', 3)); }
      return group(o);
    };
    return { lods: [make(0), make(-1)], collider: make(0) };
  },
  'lattice-mast'() {
    const make = (d) => { const o = [], h = (y) => 1.3 - (y / 26) * 1.0; lattice(o, h, 0, 26, 2.6, 0.16, 'paint', d); o.push(beam(V(0, 25, 0), V(0, 32, 0), 0.12, 0.12, 'paint')); for (const [y, a, r] of [[14, 0.4, 1.1], [19, 2.6, 0.8], [22, 4.4, 0.7]]) { const g = new THREE.SphereGeometry(r, d > 0 ? 24 : 10, d > 0 ? 8 : 4, 0, Math.PI * 2, 0, 0.75); g.translate(0, -r, 0); g.scale(1.3, 0.9, 1.3); g.rotateX(-Math.PI / 2); g.rotateY(a + Math.PI); g.translate(Math.sin(a) * (h(y) + 0.7), y, Math.cos(a) * (h(y) + 0.7)); const p = part(g, 'dish', 2); const f = { ...p, nor: p.nor.map((v) => -v), idx: p.idx.slice().reverse() }; o.push(p, f, beam(V(Math.sin(a) * h(y) * 0.9, y, Math.cos(a) * h(y) * 0.9), V(Math.sin(a) * (h(y) + 0.8), y, Math.cos(a) * (h(y) + 0.8)), 0.12, 0.12, 'paint')); } const b = new THREE.SphereGeometry(0.22, 12, 8); b.translate(0, 32.1, 0); o.push(part(b, 'beacon', 1)); return group(o); };
    return { lods: [make(1), make(0), make(-1)], collider: make(0) };
  },
  'water-tower'() {
    const make = (n, d) => { const o = []; for (let k = 0; k < 4; k++) { const a = Math.PI / 4 + (k * Math.PI) / 2, b = a + Math.PI / 2; const P = (q, y) => V(Math.cos(q) * (2 - y * 0.05), y, Math.sin(q) * (2 - y * 0.05)); o.push(beam(P(a, 0), P(a, 4), 0.22, 0.22, 'rust'), beam(P(a, 2), P(b, 2), 0.14, 0.14, 'rust')); if (d) o.push(beam(P(a, 0), P(b, 2), 0.06, 0.06, 'rust'), beam(P(b, 0), P(a, 2), 0.06, 0.06, 'rust'), beam(P(a, 2), P(b, 4), 0.06, 0.06, 'rust')); }
      o.push(cyl(2.3, 2.3, 0.25, n, 0, 4.1, 0, 'rust', 2), cyl(2, 2.05, 4, n, 0, 6.2, 0, 'planks', 2)); for (const y of [4.7, 5.6, 6.5, 7.4]) if (d) o.push(cyl(2.08, 2.09, 0.09, n, 0, y, 0, 'rust', 2)); o.push(cyl(0.12, 2.3, 1.4, n, 0, 8.9, 0, 'roof', 2)); if (d) for (let y = 0.4; y < 8; y += 0.4) o.push(beam(V(-0.22, y, 2.3), V(0.22, y, 2.3), 0.04, 0.04, 'rust')); if (d) for (const x of [-0.24, 0.24]) o.push(beam(V(x, 0, 2.3), V(x, 8.2, 2.3), 0.05, 0.05, 'rust')); return group(o); };
    return { lods: [make(40, 1), make(20, 0), make(10, 0)], collider: make(20, 0) };
  },
  'catwalk'() {
    const make = (d) => { const o = []; const top = new THREE.BoxGeometry(6, 0.06, 2); o.push(part(top, 'grate', 1.5), beam(V(-3, -0.15, -0.95), V(3, -0.15, -0.95), 0.1, 0.24, 'rust'), beam(V(-3, -0.15, 0.95), V(3, -0.15, 0.95), 0.1, 0.24, 'rust')); for (const x of [-2.9, 0, 2.9]) { o.push(beam(V(x, -0.15, -0.95), V(x, -0.15, 0.95), 0.08, 0.16, 'rust')); if (d) for (const z of [-0.95, 0.95]) o.push(beam(V(x, 0, z), V(x, 1.1, z), 0.06, 0.06, 'paint')); } if (d) for (const z of [-0.95, 0.95]) for (const y of [0.55, 1.1]) o.push(beam(V(-3, y, z), V(3, y, z), 0.05, 0.05, 'paint')); return group(o); };
    return { lods: [make(1), make(0)], collider: make(1) };
  },
  // Ice: noisy tapered crystals. seedling list = [x, z, height, radius, lean]
  icicles: () => ice({ n: 11, down: true, seed: 5, spread: 1.5, h: [1.2, 4.2], r: [0.14, 0.34] }),
  'ice-spire': () => ice({ n: 8, seed: 11, spread: 1.7, h: [2.2, 8.5], r: [0.5, 1.15], facets: 6 }),
  'ice-shards': () => ice({ n: 14, seed: 23, spread: 2.4, h: [0.8, 3], r: [0.22, 0.55], facets: 5, lean: 0.55 }),
};

function ice({ n, down, seed, spread, h, r, facets = 0, lean = 0.12 }) {
  const r0 = rng(seed); const list = Array.from({ length: n }, (_, i) => { const a = i * 2.39996 + r0(), d = spread * Math.sqrt(i / n); const f = 1 - (d / spread) * 0.65; return { x: Math.cos(a) * d, z: Math.sin(a) * d, h: h[0] + (h[1] - h[0]) * f * (0.75 + r0() * 0.4), r: r[0] + (r[1] - r[0]) * f * (0.8 + r0() * 0.4), lx: Math.cos(a) * lean * (d / spread) + (r0() - 0.5) * 0.08, lz: Math.sin(a) * lean * (d / spread) + (r0() - 0.5) * 0.08, p: r0() * 6.28 }; });
  const make = (seg, rings, mat = 'ice') => {
    const out = list.map((c) => {
      const s = facets || seg; const g = new THREE.CylinderGeometry(1, 1, 1, s, rings, true); const p = fromGeometry(g, mat); const N = p.pos.length / 3;
      for (let i = 0; i < N; i++) {
        const a = Math.atan2(p.pos[i * 3], p.pos[i * 3 + 2]), t = p.pos[i * 3 + 1] + 0.5; let rad;
        if (facets) rad = t < 0.72 ? 1 - 0.12 * t : 0.914 * (1 - (t - 0.72) / 0.28) * (1 + 0.35 * Math.sin(a + c.p) * (t < 0.99 ? 1 : 0) * ((t - 0.72) / 0.28)); else rad = (1 - t) ** 0.75 * (1 + 0.16 * Math.sin(t * 26 + c.p) * (1 - t) + 0.12 * Math.sin(a * 3 + t * 7 + c.p)) + 0.02 * (1 - t);
        const y = t * c.h, q = Math.max(0, rad) * c.r; p.pos[i * 3] = c.x + Math.sin(a) * q + c.lx * y; p.pos[i * 3 + 1] = (down ? -1 : 1) * y - (down ? 0 : 0.15); p.pos[i * 3 + 2] = c.z + Math.cos(a) * q + c.lz * y;
        p.uv[i * 2] *= Math.max(1, Math.round((2 * Math.PI * c.r) / 2)); p.uv[i * 2 + 1] = y / 2;
      }
      if (down) for (let i = 0; i < p.idx.length; i += 3) { const x = p.idx[i]; p.idx[i] = p.idx[i + 1]; p.idx[i + 1] = x; }
      if (facets) { // flat crystal faces
        const F = { mat, pos: new Float32Array(p.idx.length * 3), nor: new Float32Array(p.idx.length * 3), uv: new Float32Array(p.idx.length * 2), idx: Uint32Array.from(p.idx, (_, i) => i) }; p.idx.forEach((v, i) => { F.pos.set(p.pos.subarray(v * 3, v * 3 + 3), i * 3); F.uv.set(p.uv.subarray(v * 2, v * 2 + 2), i * 2); }); return computeNormals(F);
      } return computeNormals(p);
    }); return [mergeParts(out)];
  };
  return facets ? { lods: [make(facets, 8), make(facets, 4)], collider: make(facets, 4) } : { lods: [make(14, 16), make(8, 7), make(5, 3)], collider: make(6, 6) };
}

/** Rust-streaked water tower planks etc. are texture sets; c.mats maps material name -> texture set id or plain parameters. */
export function buildOriginal(id) {
  if (!BUILD[id]) throw new Error('No builder for ' + id);
  return BUILD[id]();
}
