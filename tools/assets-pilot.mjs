// Pilot: takes the CC0 Quaternius base body (skeleton, skin weights, proportions) and dresses it:
// smoothed and padded suit, boots, gloves, harness straps, parachute pack and a full-face helmet.
// The suit's colour, normal and AO/roughness maps are painted from 3D position in the body's own uv layout.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import * as THREE from 'three';
import { EXTTextureWebP } from '@gltf-transform/extensions';
import { ROOT, RAW } from './assets-fetch.mjs';
import { readGeometry, io } from './assets-mesh.mjs';
import { dilate } from './assets-image.mjs';

const SRC = path.join(RAW, 'quaternius/universal-base-characters/Universal Base Characters[Standard]/Base Characters/Godot - UE/Superhero_Male_FullBody.gltf');
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); }, mix = (a, b, t) => a + (b - a) * t;

// value noise
const hash = (x, y, z) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function noise(x, y, z) { const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), f = (t) => t * t * (3 - 2 * t), u = f(x - X), v = f(y - Y), w = f(z - Z); const l = (a, b, t) => a + (b - a) * t; return l(l(l(hash(X, Y, Z), hash(X + 1, Y, Z), u), l(hash(X, Y + 1, Z), hash(X + 1, Y + 1, Z), u), v), l(l(hash(X, Y, Z + 1), hash(X + 1, Y, Z + 1), u), l(hash(X, Y + 1, Z + 1), hash(X + 1, Y + 1, Z + 1), u), v), w) * 2 - 1; }
const fbm = (x, y, z, o = 4) => { let s = 0, a = 0.5; for (let i = 0; i < o; i++) { s += a * noise(x, y, z); x = x * 2.03 + 7.1; y = y * 2.03 + 3.7; z = z * 2.03 + 1.3; a *= 0.5; } return s; };

// ---------------------------------------------------------------- mesh as a list of vertices {p, uv, w:Map(joint->weight)}
function readBody(doc) {
  const mesh = doc.getRoot().listNodes().find((n) => n.getName() === 'SuperHero_Male').getMesh().listPrimitives()[0];
  const P = mesh.getAttribute('POSITION'), T = mesh.getAttribute('TEXCOORD_0'), J = mesh.getAttribute('JOINTS_0'), W = mesh.getAttribute('WEIGHTS_0'); const v = [], e = [];
  for (let i = 0; i < P.getCount(); i++) { const w = new Map(); const j = J.getElement(i, []), x = W.getElement(i, []); j.forEach((q, k) => { if (x[k] > 0) w.set(q, (w.get(q) ?? 0) + x[k]); }); v.push({ p: new THREE.Vector3().fromArray(P.getElement(i, e)), uv: T.getElement(i, []), w }); }
  return { v, idx: Array.from(mesh.getIndices().getArray()) };
}
function groups(m) { const map = new Map(); return m.v.map((v) => { const k = `${Math.round(v.p.x * 2e4)},${Math.round(v.p.y * 2e4)},${Math.round(v.p.z * 2e4)}`; if (!map.has(k)) map.set(k, map.size); return map.get(k); }); }
function normals(m, g) {
  const n = Math.max(...g) + 1, N = Array.from({ length: n }, () => new THREE.Vector3()), a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let i = 0; i < m.idx.length; i += 3) { const [x, y, z] = [m.v[m.idx[i]].p, m.v[m.idx[i + 1]].p, m.v[m.idx[i + 2]].p]; a.subVectors(y, x).cross(b.subVectors(z, x)); for (let k = 0; k < 3; k++) N[g[m.idx[i + k]]].add(a); }
  N.forEach((q) => q.normalize()); m.v.forEach((v, i) => { v.n = N[g[i]].clone(); });
}
/** Volume-preserving smoothing; amount(v) 0..1 per vertex. */
function relax(m, g, iterations, amount) {
  const n = Math.max(...g) + 1, first = new Array(n); m.v.forEach((v, i) => { first[g[i]] ??= v; }); const adj = Array.from({ length: n }, () => new Set());
  for (let i = 0; i < m.idx.length; i += 3) for (let k = 0; k < 3; k++) { const a = g[m.idx[i + k]], b = g[m.idx[i + (k + 1) % 3]]; adj[a].add(b); adj[b].add(a); }
  let pos = first.map((v) => v.p.clone()); const s = first.map(amount);
  for (let it = 0; it < iterations * 2; it++) { const f = it % 2 ? -0.52 : 0.5; pos = pos.map((p, i) => { if (!s[i] || !adj[i].size) return p; const c = new THREE.Vector3(); for (const j of adj[i]) c.add(pos[j]); return p.clone().lerp(c.multiplyScalar(1 / adj[i].size), f * s[i]); }); }
  m.v.forEach((v, i) => { v.p.copy(pos[g[i]]); });
}
/** Splits triangles along field = 0 so that every triangle lies on one side; returns the tag per triangle (true = inside, field > 0). */
function split(m, field, tags) {
  const f = m.v.map((v) => field(v)); const cut = new Map(); const idx = [], out = [];
  const edge = (a, b) => { const k = a < b ? `${a},${b}` : `${b},${a}`; if (!cut.has(k)) { const [i, j] = a < b ? [a, b] : [b, a], t = f[i] / (f[i] - f[j]), A = m.v[i], B = m.v[j]; const w = new Map(); for (const [q, x] of A.w) w.set(q, x * (1 - t)); for (const [q, x] of B.w) w.set(q, (w.get(q) ?? 0) + x * t); m.v.push({ p: A.p.clone().lerp(B.p, t), n: A.n.clone().lerp(B.n, t).normalize(), uv: [mix(A.uv[0], B.uv[0], t), mix(A.uv[1], B.uv[1], t)], w, t0: A.t0 ? A.t0.clone().lerp(B.t0, t) : undefined }); f.push(0); cut.set(k, m.v.length - 1); } return cut.get(k); };
  const push = (a, b, c, s, tag) => { idx.push(a, b, c); out.push(s ? tag : null); };
  const res = [];
  for (let i = 0; i < m.idx.length; i += 3) {
    const t = m.idx.slice(i, i + 3), s = t.map((q) => f[q] > 0), old = tags[i / 3]; const c = s[0] + s[1] + s[2];
    if (c === 0 || c === 3) { idx.push(...t); res.push([old, c === 3]); continue; }
    const o = s.findIndex((q) => q === (c === 1)); const a = t[o], b = t[(o + 1) % 3], d = t[(o + 2) % 3], e = edge(a, b), g = edge(a, d);
    idx.push(a, e, g, e, b, d, e, d, g); res.push([old, s[o]], [old, !s[o]], [old, !s[o]]);
  }
  m.idx = idx; return res;
}

// ---------------------------------------------------------------- suit design, all in T-pose metres
const limb = (p) => Math.abs(p.x) > 0.24 && p.y > 1.3;
const strapField = (p) => { // harness: shoulder straps down to the hips, chest strap, leg straps
  const ax = Math.abs(p.x); if (limb(p)) return -1;
  const sx = p.z > -0.02 ? mix(0.105, 0.085, smooth(1.5, 1.2, p.y)) : 0.1; const shoulder = p.y > 1.08 ? 0.021 - Math.abs(ax - sx) : -1;
  const chest = p.z > 0 ? Math.min(0.016 - Math.abs(p.y - 1.33), 0.1 - ax) : -1;
  const hip = 0.021 - Math.abs(p.y - (1.03 + 0.25 * (ax - 0.1)) + (p.z > 0 ? 0 : 0.01)) ; const leg = p.y < 1.0 && p.y > 0.72 ? 0.02 - Math.abs((p.y - 0.85) - (p.x > 0 ? 1 : -1) * (p.x - Math.sign(p.x) * 0.11) * 0.7) : -1;
  return Math.max(shoulder, chest, hip, leg);
};
const accentField = (p) => { // shoulders and outer arms, a leg stripe
  const ax = Math.abs(p.x);
  if (p.y > 1.25 && ax > 0.15) return Math.min(ax - (0.17 + 0.06 * smooth(1.5, 1.36, p.y)), 0.43 - ax + 0.25 * (p.y - 1.455));
  if (p.y < 0.95) return Math.min(ax - 0.115 - 0.055 * smooth(0.45, 0.9, p.y), 0.86 + 0.35 * p.z - p.y, p.y - 0.36);
  return -1;
};
const trimField = (p) => { // gloves, boots, collar, knee and elbow pads
  const ax = Math.abs(p.x); const glove = ax - 0.675, boot = 0.3 - p.y + 0.25 * p.z, collar = Math.min(p.y - 1.525 + 0.35 * Math.max(0, p.z), 0.2 - ax);
  const knee = p.z > -0.03 ? 0.075 - Math.hypot((p.y - 0.55) * 0.8, (ax - 0.114) * 1.1) : -1;
  return Math.max(glove, boot, collar, knee);
};

function paint(p, n) { // -> height (m), albedo multiplier, roughness, ao
  const ax = Math.abs(p.x); let h = 0;
  const strap = strapField(p), acc = accentField(p), trim = trimField(p);
  // Wrinkles run around the limb near each joint.
  const wr = (along, c, w, f, a) => Math.exp(-(((along - c) / w) ** 2)) * a * Math.sin((along + 0.012 * noise(p.x * 22, p.y * 22, p.z * 22)) * f + 3 * noise(p.x * 9, p.y * 9, p.z * 9)) * (0.6 + 0.6 * noise(p.x * 14 + 5, p.y * 14, p.z * 14));
  if (p.y > 1.2 && ax > 0.18) h += wr(ax, 0.463, 0.07, 240, 0.0022) + wr(ax, 0.23, 0.06, 210, 0.0022) + wr(ax, 0.64, 0.05, 280, 0.0014);
  if (p.y < 1.0) h += wr(p.y, 0.5, 0.08, 200, 0.0026) + wr(p.y, 0.92, 0.07, 170, 0.002) + wr(p.y, 0.33, 0.05, 240, 0.0018);
  if (ax < 0.25) h += wr(p.y, 1.08, 0.09, 170, 0.002) + wr(p.y, 1.42, 0.05, 190, 0.0012);
  h += 0.0016 * fbm(p.x * 13, p.y * 13, p.z * 13, 3);
  // Baffled panels on torso and thighs, stitched seams along every colour boundary.
  const isTrim = trim > 0, isStrap = strap > 0; if (!isTrim && !isStrap) { const q = ax < 0.24 && p.y > 1.1 ? p.y / 0.055 : p.y < 0.95 && p.y > 0.6 ? p.y / 0.075 : null; if (q !== null) { const d = Math.abs(q - Math.round(q)); h -= 0.0022 * Math.exp(-((d / 0.06) ** 2)); } }
  const line = (d, w) => Math.exp(-((d / w) ** 2)); const seam = Math.max(line(acc, 0.0026), line(trim, 0.003), line(strap, 0.0022));
  const stitch = Math.max(line(acc - 0.007, 0.0012), line(trim + 0.007, 0.0012)) * (Math.sin((p.x + p.y + p.z) * 900) > 0 ? 1 : 0);
  const zip = p.z > 0.04 && ax < 0.03 && p.y > 0.95 && p.y < 1.52 ? line(ax, 0.004) : 0; h -= 0.003 * seam; h += zip * 0.002;
  if (isTrim && ax > 0.675) h += 0.0008 * Math.sin(p.x * 700) * (n.y > 0.3 ? 1 : 0);
  if (isTrim && p.y < 0.3) { h += 0.002 * line(((p.y * 1000) % 55) / 55 - 0.5, 0.12); }
  const grain = 0.03 * noise(p.x * 400, p.y * 400, p.z * 400), dirt = 0.09 * smooth(0.05, 0.5, fbm(p.x * 5 + 3, p.y * 5, p.z * 5)) + 0.12 * smooth(0.35, 0.02, p.y);
  const web = isStrap && !isTrim ? smooth(0, 0.0015, strap) : 0; h += 0.0022 * web + 0.0004 * web * Math.sin((p.x + p.y) * 1500);
  const alb = clamp(0.93 + grain - dirt - 0.5 * seam - 0.45 * zip + 0.12 * stitch + 28 * Math.min(0, h)) * mix(1, 0.2, web);
  const rough = clamp((isStrap ? 0.62 : isTrim ? 0.58 : 0.72) + 0.1 * noise(p.x * 60, p.y * 60, p.z * 60) + 0.1 * dirt);
  return { h, alb, rough, ao: clamp(1 - 0.35 * seam + 60 * Math.min(0, h)) };
}

/** Bakes the three suit maps in the body's uv space. */
async function bake(m, size) {
  const N = size * size, pos = new Float32Array(N * 3), nor = new Float32Array(N * 3), hit = new Uint8Array(N); let area3 = 0, areaT = 0, overlap = 0;
  for (let i = 0; i < m.idx.length; i += 3) {
    const [a, b, c] = [m.v[m.idx[i]], m.v[m.idx[i + 1]], m.v[m.idx[i + 2]]]; const X = [a, b, c].map((v) => v.uv[0] * size), Y = [a, b, c].map((v) => v.uv[1] * size);
    const A = (X[1] - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (Y[1] - Y[0]); if (Math.abs(A) < 1e-9) continue; area3 += new THREE.Triangle(a.p, b.p, c.p).getArea(); areaT += Math.abs(A) / 2;
    for (let y = Math.max(0, Math.floor(Math.min(...Y) - 1)); y <= Math.min(size - 1, Math.max(...Y) + 1); y++) for (let x = Math.max(0, Math.floor(Math.min(...X) - 1)); x <= Math.min(size - 1, Math.max(...X) + 1); x++) {
      const px = x + 0.5, py = y + 0.5, w1 = ((px - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (py - Y[0])) / A, w2 = ((X[1] - X[0]) * (py - Y[0]) - (px - X[0]) * (Y[1] - Y[0])) / A, w0 = 1 - w1 - w2; if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue;
      const o = y * size + x; if (hit[o] && Math.abs(pos[o * 3] - (a.t0.x * w0 + b.t0.x * w1 + c.t0.x * w2)) > 0.02) overlap++; hit[o] = 1;
      for (let k = 0; k < 3; k++) { const q = 'xyz'[k]; pos[o * 3 + k] = a.t0[q] * w0 + b.t0[q] * w1 + c.t0[q] * w2; nor[o * 3 + k] = a.n[q] * w0 + b.n[q] * w1 + c.n[q] * w2; }
    }
  }
  const mpt = Math.sqrt(area3 / areaT), H = new Float32Array(N), col = Buffer.alloc(N * 4), arm = Buffer.alloc(N * 4), nrm = Buffer.alloc(N * 4); const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < N; i++) { if (!hit[i]) continue; const r = paint(p.fromArray(pos, i * 3), n.fromArray(nor, i * 3)); H[i] = r.h; const s = 255 * r.alb; col[i * 4] = col[i * 4 + 1] = col[i * 4 + 2] = s; col[i * 4 + 3] = 255; arm[i * 4] = 255 * r.ao; arm[i * 4 + 1] = 255 * r.rough; arm[i * 4 + 3] = 255; }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const i = y * size + x; if (!hit[i]) continue; const g = (dx, dy) => { const a = Math.min(size - 1, x + dx), b = Math.min(size - 1, y + dy), c = Math.max(0, x - dx), d = Math.max(0, y - dy), i1 = b * size + a, i0 = d * size + c; return hit[i1] && hit[i0] ? (H[i1] - H[i0]) / (2 * mpt) : 0; }; const dx = -g(1, 0), dy = g(0, 1), l = Math.hypot(dx, dy, 1); nrm[i * 4] = 127.5 + 127.5 * dx / l; nrm[i * 4 + 1] = 127.5 + 127.5 * dy / l; nrm[i * 4 + 2] = 127.5 + 127.5 / l; nrm[i * 4 + 3] = 255; }
  for (const b of [col, arm, nrm]) dilate(b, size, size, 10);
  const enc = (b, q) => sharp(b, { raw: { width: size, height: size, channels: 4 } }).removeAlpha().webp({ quality: q, smartSubsample: true }).toBuffer();
  console.log('  suit bake: mm per texel', (mpt * 1000).toFixed(2), 'overlapping texels', overlap);
  return { color: await enc(col, 86), normal: await enc(nrm, 90), arm: await enc(arm, 86) };
}

const one = (q, w = 1) => new Map([[q, w]]);
/** Grid surface from f(u, v) -> Vector3, with vertex weights from w(p). */
function grid(nu, nv, f, w, wrapU = true) {
  const m = { v: [], idx: [] };
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const p = f(i / nu, j / nv); m.v.push({ p, uv: [i / nu, j / nv], w: w(p) }); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; m.idx.push(a, b, d, a, d, c); }
  const P = m.v.map((v) => v.p); for (let k = 0; k < m.idx.length; k += 3) if (P[m.idx[k]].distanceTo(P[m.idx[k + 1]]) < 1e-6 || P[m.idx[k + 1]].distanceTo(P[m.idx[k + 2]]) < 1e-6 || P[m.idx[k]].distanceTo(P[m.idx[k + 2]]) < 1e-6) m.idx.splice(k, 3), (k -= 3);
  normals(m, groups(m)); return m;
}

export async function buildPilot(id, cfg) {
  const doc = await readGeometry(SRC); const root = doc.getRoot(); const skin = root.listSkins()[0], joints = skin.listJoints(), J = Object.fromEntries(joints.map((n, i) => [n.getName(), i]));
  const body = readBody(doc);
  // Cut away the head: the helmet replaces it. The neck stays, hidden by collar and helmet rim.
  const isHead = (v) => (v.w.get(J.Head) ?? 0) > 0.6 && v.p.y > 1.63; let idx = []; for (let i = 0; i < body.idx.length; i += 3) if (!body.idx.slice(i, i + 3).every((q) => isHead(body.v[q]))) idx.push(...body.idx.slice(i, i + 3)); body.idx = idx;
  const g = groups(body); const hand = (p) => smooth(0.68, 0.74, Math.abs(p.x)), foot = (p) => smooth(0.12, 0.05, p.y);
  relax(body, g, 14, (v) => 0.95 * (1 - 0.92 * hand(v.p))); relax(body, g, 110, (v) => foot(v.p)); normals(body, g);
  body.v.forEach((v) => { const p = v.p; const pad = mix(mix(0.011, 0.0035, hand(p)), 0.02, foot(p)) + (p.y < 1.0 && p.y > 0.1 ? 0.004 : 0) + 0.004 * smooth(0.02, 0, Math.abs(p.y - 0.29)); v.p = p.clone().addScaledVector(v.n, pad); });
  // Flat soles.
  body.v.forEach((v) => { if (v.p.y < 0.02) v.p.y = mix(v.p.y, -0.012, 0.8); });
  normals(body, groups(body)); body.v.forEach((v) => { v.t0 = v.p.clone(); });
  let tags = body.idx.filter((_, i) => i % 3 === 0).map(() => 'suit_main');
  for (const [name, f] of [['suit_accent', accentField], ['suit_trim', trimField]]) tags = split(body, (v) => f(v.t0), tags).map(([o, inside]) => (inside ? name : o));
  const maps = await bake(body, cfg.size);
  // Straps and pads stand proud of the cloth.
  body.v.forEach((v) => { const k = v.t0.z > -0.03 && v.t0.y > 0.4 && v.t0.y < 0.7 ? smooth(0, 0.02, trimField(v.t0)) : 0; v.p.addScaledVector(v.n, 0.009 * k); });
  normals(body, groups(body));

  // Helmet: full-face shell with chin bar, visor recess and a rear spoiler.
  const hc = new THREE.Vector3(0, 1.705, 0.0); const headW = () => one(J.Head);
  const visor = (p) => { const x = p.x / 0.108, y = (p.y - 1.715) / 0.052 + 0.35 * x * x; return p.z > 0.0 ? 1 - Math.sqrt(x ** 4 + Math.abs(y) ** 3) : -1; };
  const shell = grid(68, 44, (u, v) => {
    const a = u * 2 * Math.PI, e = (v - 0.5) * Math.PI * 0.999; const d = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
    const r = new THREE.Vector3(0.127, d.y > 0 ? 0.142 : 0.165, d.z > 0 ? 0.158 : 0.166); const p = new THREE.Vector3(Math.sign(d.x) * Math.abs(d.x) ** 0.94 * r.x, d.y * r.y, d.z * r.z);
    if (d.z > 0 && d.y < 0.1) { const c = smooth(0.1, -0.6, d.y); p.z += 0.022 * c * d.z; p.x *= 1 - 0.18 * c * d.z; }
    if (d.z < 0 && d.y > 0) p.z -= 0.03 * smooth(0.15, 0.5, d.y) * smooth(1, 0.6, d.y) * smooth(-0.3, -0.9, d.z);
    p.y = Math.max(p.y, -0.128); p.add(hc);
    p.addScaledVector(d, 0.0035 * Math.exp(-(((p.x - 0) / 0.012) ** 2)) * (d.y > 0.55 ? 1 : 0)); return p;
  }, headW);
  shell.v.forEach((v) => { v.t0 = v.p.clone(); });
  let ht = shell.idx.filter((_, i) => i % 3 === 0).map(() => 'helmet'); ht = split(shell, (v) => visor(v.t0) + 0.16, ht).map(([o, s]) => (s ? 'suit_trim' : o)); ht = split(shell, (v) => visor(v.t0), ht).map(([o, s]) => (s ? 'visor' : o));
  shell.v.forEach((v) => { const f = visor(v.t0); v.p.addScaledVector(v.n, f > -0.16 && f < 0 ? 0.004 * smooth(-0.16, -0.12, f) * smooth(0, -0.04, f) : f >= 0 ? -0.004 : 0); }); normals(shell, groups(shell));

  // Parachute container on the back, following the spine.
  const spineW = (p) => { const t = smooth(1.12, 1.36, p.y); return new Map([[J.spine_02, 1 - t], [J.spine_03, t]].filter(([, w]) => w > 0)); };
  const pack = grid(40, 26, (u, v) => {
    const a = u * 2 * Math.PI, e = (v - 0.5) * Math.PI * 0.999; const sq = (s, k) => Math.sign(s) * Math.abs(s) ** k; const y = sq(Math.sin(e), 0.35), c = Math.abs(Math.cos(e)) ** 0.35;
    const w = mix(0.128, 0.152, smooth(-1, 1, y)); const p = new THREE.Vector3(sq(Math.sin(a), 0.45) * c * w, 1.275 + y * 0.215, -0.185 + sq(Math.cos(a), 0.5) * c * 0.062);
    p.z += 0.03 * smooth(0.2, 1, y) - 0.012 * smooth(0, -1, y) * -1; if (Math.cos(a) < 0) { p.z -= 0.004 * Math.cos(p.y * 95) * smooth(0.13, 0.08, Math.abs(p.x)); p.z += 0.012 * Math.exp(-(((y + 0.15) / 0.035) ** 2)) + 0.006 * Math.exp(-(((Math.abs(p.x) - 0.09) / 0.008) ** 2)); }
    return p;
  }, spineW);
  const pt = pack.idx.filter((_, i) => i % 3 === 0).map(() => 'pack');

  // ---- write
  for (const n of root.listNodes()) if (n.getMesh()) n.dispose(); for (const m of root.listMeshes()) m.dispose(); for (const m of root.listMaterials()) m.dispose(); for (const a of root.listAnimations()) a.dispose();
  doc.createExtension(EXTTextureWebP).setRequired(true); const buf = root.listBuffers()[0]; const tex = (n, b) => doc.createTexture(n).setImage(new Uint8Array(b)).setMimeType('image/webp');
  const T = { color: tex('suit_color', maps.color), normal: tex('suit_normal', maps.normal), arm: tex('suit_arm', maps.arm) }; const lin = (h) => new THREE.Color(h).toArray();
  const mats = {}; const mat = (n) => (mats[n] ??= (() => { const c = cfg.materials[n]; const m = doc.createMaterial(n).setBaseColorFactor([...lin(c.color), 1]).setRoughnessFactor(c.roughness).setMetallicFactor(c.metalness ?? 0).setDoubleSided(false); if (c.maps) m.setBaseColorTexture(T.color).setNormalTexture(T.normal).setMetallicRoughnessTexture(T.arm).setOcclusionTexture(T.arm); return m; })());
  const scene = root.listScenes()[0]; let total = 0; const box = new THREE.Box3();
  const add = (name, m, tg) => {
    const mesh = doc.createMesh(name);
    for (const s of [...new Set(tg)].sort()) {
      const map = new Map(), P = [], N = [], U = [], Jn = [], W = [], I = [];
      tg.forEach((t, k) => { if (t !== s) return; for (let c = 0; c < 3; c++) { const q = m.idx[k * 3 + c]; if (!map.has(q)) { map.set(q, map.size); const v = m.v[q]; P.push(...v.p.toArray()); box.expandByPoint(v.p); N.push(...v.n.toArray()); U.push(...v.uv); const w = [...v.w].sort((a, b) => b[1] - a[1]).slice(0, 4); while (w.length < 4) w.push([0, 0]); const sum = w.reduce((x, y) => x + y[1], 0); Jn.push(...w.map((x) => x[0])); W.push(...w.map((x) => x[1] / sum)); } I.push(map.get(q)); } });
      const A = (t, a) => doc.createAccessor().setType(t).setArray(a).setBuffer(buf); total += I.length / 3; const M = mat(s);
      mesh.addPrimitive(doc.createPrimitive().setMaterial(M).setAttribute('POSITION', A('VEC3', new Float32Array(P))).setAttribute('NORMAL', A('VEC3', new Float32Array(N))).setAttribute('TEXCOORD_0', A('VEC2', new Float32Array(U))).setAttribute('JOINTS_0', A('VEC4', new Uint8Array(Jn))).setAttribute('WEIGHTS_0', A('VEC4', new Float32Array(W))).setIndices(A('SCALAR', new Uint16Array(I))));
    }
    scene.addChild(doc.createNode(name).setMesh(mesh).setSkin(skin));
  };
  add('PilotBody', body, tags); add('PilotHelmet', shell, ht); add('PilotPack', pack, pt);
  // Straps on the helmet and pack have their own uvs, so suit maps are only used on the body.
  const file = path.join(ROOT, 'public/assets/models/pilot.glb'); fs.mkdirSync(path.dirname(file), { recursive: true }); const { prune } = await import('@gltf-transform/functions'); await doc.transform(prune({ keepLeaves: true })); fs.writeFileSync(file, await io.writeBinary(doc));
  const s = box.getSize(new THREE.Vector3());
  return { file: 'models/pilot.glb', files: ['models/pilot.glb'], rigged: true, kind: 'pilot', use: 'player character; T-pose, facing +Z, feet at the origin', courses: cfg.courses, source: 'Universal Base Characters (Quaternius) + suit, helmet and pack made for this project', size: s.toArray().map((v) => +v.toFixed(3)), lodTriangles: [total], materialSlots: Object.keys(mats), meshes: ['PilotBody', 'PilotHelmet', 'PilotPack'], bones: joints.map((n) => n.getName()), boneMap: { hips: 'pelvis', spine: ['spine_01', 'spine_02', 'spine_03'], neck: 'neck_01', head: 'Head', shoulder: 'clavicle_', upperArm: 'upperarm_', forearm: 'lowerarm_', hand: 'hand_', thigh: 'thigh_', shin: 'calf_', foot: 'foot_', toe: 'ball_', left: '_l suffix', right: '_r suffix' }, bindPositions: Object.fromEntries(joints.map((n) => [n.getName(), n.getWorldTranslation().map((v) => +v.toFixed(3))])), gpu: Math.round(cfg.size ** 2 * 4 * 4 / 3 * 3) };
}
