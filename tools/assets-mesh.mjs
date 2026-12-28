// Mesh helpers for the asset pipeline: reading, welding, simplifying, colliders, writing GLB.
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { quantize, reorder } from '@gltf-transform/functions';
import { MeshoptSimplifier as S, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import fs from 'node:fs';
import path from 'node:path';

await Promise.all([S.ready, MeshoptEncoder.ready, MeshoptDecoder.ready]);
S.useExperimentalFeatures = true;
export const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

/** Reads a .gltf without its images (geometry only). */
export async function readGeometry(file) {
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  const resources = {};
  for (const b of json.buffers) resources[b.uri] = new Uint8Array(fs.readFileSync(path.join(path.dirname(file), decodeURIComponent(b.uri))));
  delete json.images; delete json.textures; delete json.samplers;
  for (const m of json.materials ?? []) {
    for (const k of ['normalTexture', 'occlusionTexture', 'emissiveTexture']) delete m[k];
    delete m.extensions;
    if (m.pbrMetallicRoughness) { delete m.pbrMetallicRoughness.baseColorTexture; delete m.pbrMetallicRoughness.metallicRoughnessTexture; }
  }
  return io.readJSON({ json, resources });
}

/** World-space parts [{node, mat, pos, nor, uv, idx}]. UVs are flipped to the bottom-left origin used by three.js primitives. */
export function toParts(doc, filter = /./) {
  const out = [];
  const m = new THREE.Matrix4(), nm = new THREE.Matrix3(), v = new THREE.Vector3();
  for (const node of doc.getRoot().listNodes()) {
    if (!node.getMesh() || !filter.test(node.getName())) continue;
    m.fromArray(node.getWorldMatrix()); nm.getNormalMatrix(m);
    const flip = m.determinant() < 0;
    for (const p of node.getMesh().listPrimitives()) {
      const P = p.getAttribute('POSITION'), N = p.getAttribute('NORMAL'), T = p.getAttribute('TEXCOORD_0');
      const n = P.getCount(); const e = [];
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        P.getElement(i, e); v.fromArray(e).applyMatrix4(m).toArray(pos, i * 3);
        if (N) { N.getElement(i, e); v.fromArray(e).applyMatrix3(nm).normalize().toArray(nor, i * 3); }
        if (T) { T.getElement(i, e); uv[i * 2] = e[0]; uv[i * 2 + 1] = 1 - e[1]; }
      }
      const src = p.getIndices(); const idx = src ? Uint32Array.from(src.getArray()) : Uint32Array.from({ length: n }, (_, i) => i);
      if (flip) for (let i = 0; i < idx.length; i += 3) { const t = idx[i]; idx[i] = idx[i + 1]; idx[i + 1] = t; }
      const part = { node: node.getName(), mat: p.getMaterial()?.getName() ?? 'default', pos, nor, uv, idx };
      if (!N) computeNormals(part);
      out.push(part);
    }
  }
  return out;
}

export function computeNormals(p) {
  const g = toGeometry({ ...p, nor: null }); g.computeVertexNormals(); p.nor = g.attributes.normal.array;
  return p;
}
export function toGeometry(p) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p.pos, 3));
  if (p.nor) g.setAttribute('normal', new THREE.BufferAttribute(p.nor, 3));
  if (p.uv) g.setAttribute('uv', new THREE.BufferAttribute(p.uv, 2));
  g.setIndex(new THREE.BufferAttribute(p.idx, 1));
  return g;
}
export function fromGeometry(g, mat = 'default') {
  g = g.index ? g : g.clone();
  const n = g.attributes.position.count;
  return { mat, pos: new Float32Array(g.attributes.position.array), nor: new Float32Array(g.attributes.normal.array), uv: g.attributes.uv ? new Float32Array(g.attributes.uv.array) : new Float32Array(n * 2), idx: g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: n }, (_, i) => i) };
}
export const tris = (p) => p.idx.length / 3;

export function mergeParts(list, mat) {
  let nv = 0, ni = 0; for (const p of list) { nv += p.pos.length / 3; ni += p.idx.length; }
  const o = { mat: mat ?? list[0].mat, pos: new Float32Array(nv * 3), nor: new Float32Array(nv * 3), uv: new Float32Array(nv * 2), idx: new Uint32Array(ni) };
  let v = 0, i = 0;
  for (const p of list) {
    o.pos.set(p.pos, v * 3); o.nor.set(p.nor, v * 3); o.uv.set(p.uv, v * 2);
    for (let k = 0; k < p.idx.length; k++) o.idx[i + k] = p.idx[k] + v;
    v += p.pos.length / 3; i += p.idx.length;
  }
  return o;
}
export function byMaterial(parts) {
  const m = new Map(); for (const p of parts) { if (!m.has(p.mat)) m.set(p.mat, []); m.get(p.mat).push(p); }
  return [...m].map(([k, l]) => (l.length > 1 ? mergeParts(l, k) : l[0]));
}

/** Merges identical vertices. mode 'full' keeps normals and uvs apart, 'position' looks only at positions. */
export function weld(p, mode = 'full', eps = 1e-5) {
  const n = p.pos.length / 3; const cap = 1 << Math.ceil(Math.log2(n * 2 + 2));
  const table = new Int32Array(cap).fill(-1), remap = new Uint32Array(n), keep = new Uint32Array(n); let c = 0;
  const K = mode === 'full' ? 8 : 3, keys = new Int32Array(n * K), k = new Int32Array(K);
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < 3; a++) k[a] = Math.round(p.pos[i * 3 + a] / eps);
    if (K === 8) { for (let a = 0; a < 3; a++) k[3 + a] = Math.round(p.nor[i * 3 + a] * 256); k[6] = Math.round(p.uv[i * 2] * 65536); k[7] = Math.round(p.uv[i * 2 + 1] * 65536); }
    let h = 2166136261; for (let a = 0; a < K; a++) h = Math.imul(h ^ k[a], 16777619) ^ (h >>> 13);
    let s = (h >>> 0) & (cap - 1);
    for (;;) {
      const t = table[s];
      if (t < 0) { table[s] = c; keys.set(k, c * K); keep[c] = i; remap[i] = c++; break; }
      let same = true; for (let a = 0; a < K; a++) if (keys[t * K + a] !== k[a]) { same = false; break; }
      if (same) { remap[i] = t; break; }
      s = (s + 1) & (cap - 1);
    }
  }
  const o = { ...p, pos: new Float32Array(c * 3), nor: new Float32Array(c * 3), uv: new Float32Array(c * 2) };
  for (let i = 0; i < c; i++) { const j = keep[i]; for (let a = 0; a < 3; a++) { o.pos[i * 3 + a] = p.pos[j * 3 + a]; o.nor[i * 3 + a] = p.nor[j * 3 + a]; } o.uv[i * 2] = p.uv[j * 2]; o.uv[i * 2 + 1] = p.uv[j * 2 + 1]; }
  const idx = []; let w = 0; const tmp = new Uint32Array(p.idx.length);
  for (let i = 0; i < p.idx.length; i += 3) { const a = remap[p.idx[i]], b = remap[p.idx[i + 1]], d = remap[p.idx[i + 2]]; if (a !== b && b !== d && a !== d) { tmp[w++] = a; tmp[w++] = b; tmp[w++] = d; } }
  o.idx = tmp.slice(0, w);
  return o;
}

export function compact(p) {
  const n = p.pos.length / 3, map = new Int32Array(n).fill(-1); let c = 0; const idx = new Uint32Array(p.idx.length);
  for (let i = 0; i < p.idx.length; i++) { const v = p.idx[i]; if (map[v] < 0) map[v] = c++; idx[i] = map[v]; }
  const o = { ...p, idx, pos: new Float32Array(c * 3), nor: new Float32Array(c * 3), uv: new Float32Array(c * 2) };
  for (let i = 0; i < n; i++) { const j = map[i]; if (j < 0) continue; for (let a = 0; a < 3; a++) { o.pos[j * 3 + a] = p.pos[i * 3 + a]; o.nor[j * 3 + a] = p.nor[i * 3 + a]; } o.uv[j * 2] = p.uv[i * 2]; o.uv[j * 2 + 1] = p.uv[i * 2 + 1]; }
  return o;
}

/** Quadric simplification that respects normals and uvs. Falls back to permissive seams when stuck. */
export function simplify(p, target, { error = 1, prune = false, wn = 0.5, wu = 0.5 } = {}) {
  if (tris(p) <= target) return p;
  const n = p.pos.length / 3, attr = new Float32Array(n * 5);
  for (let i = 0; i < n; i++) { attr.set(p.nor.subarray(i * 3, i * 3 + 3), i * 5); attr[i * 5 + 3] = p.uv[i * 2]; attr[i * 5 + 4] = p.uv[i * 2 + 1]; }
  const run = (flags) => S.simplifyWithAttributes(p.idx, p.pos, 3, attr, 5, [wn, wn, wn, wu, wu], null, target * 3, error, flags);
  const f = prune ? ['Prune'] : [];
  let [idx, err] = run(f);
  // Pruning may throw away whole pieces of small or multi-part models: keep them instead when too much is lost.
  if (prune && idx.length / 3 < target * 0.75) { const [i2, e2] = run([]); if (i2.length > idx.length) [idx, err] = [i2, e2]; }
  if (idx.length / 3 > target * 1.25) [idx, err] = run([...f, 'Permissive']);
  const o = compact({ ...p, idx }); o.error = err;
  return o;
}

/** Share of the surface of l whose texture coordinates differ visibly from the same place on ref. */
export function textureError(ref, l) {
  let bad = 0, area = 0; const r = (() => { let a = 9; return () => { a = (a * 16807) % 2147483647; return a / 2147483647; }; })();
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), P = new THREE.Vector3(), N = new THREE.Vector3(), M = new THREE.Vector3(), w = new THREE.Vector3(), hit = {};
  for (const p of l) {
    const q = mergeParts(ref.filter((x) => x.mat === p.mat)); const g = toGeometry({ pos: q.pos, idx: Uint32Array.from(q.idx) }), bvh = new MeshBVH(g), I = g.index.array; const n = p.idx.length / 3, areas = new Float32Array(n); let total = 0;
    const tri = (pos, idx, t) => { A.fromArray(pos, idx[t * 3] * 3); B.fromArray(pos, idx[t * 3 + 1] * 3); C.fromArray(pos, idx[t * 3 + 2] * 3); };
    for (let t = 0; t < n; t++) { tri(p.pos, p.idx, t); areas[t] = N.subVectors(B, A).cross(M.subVectors(C, A)).length() / 2; total += areas[t]; }
    for (let t = 0; t < n; t++) {
      const k = Math.min(200, Math.ceil((areas[t] / total) * 4000)); area += areas[t];
      for (let i = 0; i < k; i++) {
        let u = r(), v = r(); if (u + v > 1) { u = 1 - u; v = 1 - v; } tri(p.pos, p.idx, t); N.subVectors(B, A).cross(M.subVectors(C, A)).normalize();
        P.set(0, 0, 0).addScaledVector(A, 1 - u - v).addScaledVector(B, u).addScaledVector(C, v); const uv = (o) => p.uv[p.idx[t * 3] * 2 + o] * (1 - u - v) + p.uv[p.idx[t * 3 + 1] * 2 + o] * u + p.uv[p.idx[t * 3 + 2] * 2 + o] * v; const U = uv(0), W = uv(1);
        bvh.closestPointToPoint(P, hit); const f = hit.faceIndex; tri(q.pos, I, f); M.subVectors(B, A).cross(w.subVectors(C, A)).normalize(); if (M.dot(N) < 0.5) continue; // thin sheet: the nearest face is the other side
        THREE.Triangle.getBarycoord(hit.point, A, B, C, w); if (!Number.isFinite(w.x)) continue;
        const du = q.uv[I[f * 3] * 2] * w.x + q.uv[I[f * 3 + 1] * 2] * w.y + q.uv[I[f * 3 + 2] * 2] * w.z - U, dv = q.uv[I[f * 3] * 2 + 1] * w.x + q.uv[I[f * 3 + 1] * 2 + 1] * w.y + q.uv[I[f * 3 + 2] * 2 + 1] * w.z - W;
        if (Math.hypot(du, dv) > 0.035) bad += areas[t] / k;
      }
    }
  }
  return area ? bad / area : 0;
}

/**
 * Simplifies a multi-part model as a whole. Tries several strategies, keeps the one that follows ref best, and
 * raises the triangle count until the deviation is at most tol. Returns null when that needs nearly as many as before.
 */
export function simplifyLevel(from, target, ref, tol, prune, limit = Infinity) {
  const total = from.reduce((n, p) => n + tris(p), 0), refM = mergeParts(ref);
  let fallback = null; // best result found, used when tol cannot be met below the triangle limit
  for (let t = target; t < total * 0.72 && t <= limit; t = Math.ceil(t * 1.35)) {
    let best = null;
    for (const [flags, wn, wu] of [...(prune ? [[['Prune'], 1, 0.5], [['Prune'], 0.5, 4]] : []), [[], 1, 0.5], [[], 0.5, 4], [['Permissive'], 0.5, 4], [['Regularize'], 1, 2]]) {
      const l = from.map((p) => {
        const want = Math.max(12, Math.round((t * tris(p)) / total)); if (tris(p) <= want) return p;
        const n = p.pos.length / 3, attr = new Float32Array(n * 5); for (let i = 0; i < n; i++) { attr.set(p.nor.subarray(i * 3, i * 3 + 3), i * 5); attr[i * 5 + 3] = p.uv[i * 2]; attr[i * 5 + 4] = p.uv[i * 2 + 1]; }
        const [idx] = S.simplifyWithAttributes(p.idx, p.pos, 3, attr, 5, [wn, wn, wn, wu, wu], null, want * 3, 1, flags); return compact({ ...p, idx });
      }).filter((p) => tris(p) > 0);
      const n = l.reduce((q, p) => q + tris(p), 0); if (!n || n > t * 1.3) continue;
      const e = deviation(refM, mergeParts(l)), u = textureError(ref, l), d = Math.max(e.p99, e.max * 0.4, u > 0.04 ? tol * (1 + u) : 0); // the maximum catches single stray faces
      if (!best || d < best.d) best = { l, d };
    }
    if (best && best.d <= tol) return best.l;
    if (best && (!fallback || best.d < fallback.d)) fallback = best;
  }
  return limit < Infinity ? fallback?.l ?? null : null;
}

/** Position-only collider with at most maxTris triangles. Reports the measured deviation from ref (both ways, 99.5th percentile and max). */
export function makeCollider(parts, maxTris, refParts) {
  let c = weld(mergeParts(parts), 'position', 1e-4);
  if (tris(c) > maxTris) {
    // Try with and without dropping small loose pieces, and keep whichever follows the visible surface best.
    const ref = mergeParts(refParts ?? parts); let best = null;
    for (const run of [() => S.simplify(c.idx, c.pos, 3, maxTris * 3, 1, ['Prune']), () => S.simplify(c.idx, c.pos, 3, maxTris * 3, 1, []), () => S.simplify(c.idx, c.pos, 3, maxTris * 3, 1, ['Permissive'])]) {
      const [idx] = run(); if (!idx.length || idx.length / 3 > maxTris * 1.05) continue;
      const k = compact({ ...c, idx }); const d = deviation(ref, k).p99; if (!best || d < best.d) best = { k, d };
    }
    if (!best) { const [idx] = S.simplifySloppy(c.idx, c.pos, 3, null, maxTris * 3, 1); best = { k: compact({ ...c, idx }) }; }
    c = best.k;
  }
  const dev = deviation(mergeParts(refParts ?? parts), c);
  return { pos: c.pos, idx: c.idx, ...dev };
}

/** Distances between surface samples of a and surface b, and back. */
export function deviation(a, b) {
  const dir = (from, to) => {
    const bvh = new MeshBVH(toGeometry({ pos: to.pos, idx: Uint32Array.from(to.idx) }));
    const v = new THREE.Vector3(), t = {}; const d = []; const nt = from.idx.length / 3, step = Math.max(1, Math.floor(nt / 4000));
    for (let i = 0; i < nt; i += step) {
      v.set(0, 0, 0); for (let k = 0; k < 3; k++) { const q = from.idx[i * 3 + k] * 3; v.x += from.pos[q] / 3; v.y += from.pos[q + 1] / 3; v.z += from.pos[q + 2] / 3; }
      d.push(bvh.closestPointToPoint(v, t)?.distance ?? 0);
    }
    return d.sort((x, y) => x - y);
  };
  const x = dir(a, b), y = dir(b, a); const q = (l, f) => l[Math.min(l.length - 1, Math.floor(l.length * f))] ?? 0;
  return { p99: Math.max(q(x, 0.99), q(y, 0.99)), max: Math.max(q(x, 1), q(y, 1)) };
}

export function bounds(parts) {
  const b = new THREE.Box3(), v = new THREE.Vector3();
  for (const p of parts) for (let i = 0; i < p.pos.length; i += 3) b.expandByPoint(v.fromArray(p.pos, i));
  return b;
}
export function transform(parts, matrix) {
  const v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(matrix);
  for (const p of parts) for (let i = 0; i < p.pos.length; i += 3) { v.fromArray(p.pos, i).applyMatrix4(matrix).toArray(p.pos, i); v.fromArray(p.nor, i).applyMatrix3(nm).normalize().toArray(p.nor, i); }
  return parts;
}

/** Writes GLB with one node per LOD part, named lod<i>:<material>. Quantized and meshopt-compressed. */
export async function writeGLB(file, lods) {
  const doc = new Document(); const buf = doc.createBuffer(); const scene = doc.createScene();
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  const mats = new Map();
  lods.forEach((parts, i) => parts.forEach((p) => {
    if (!mats.has(p.mat)) mats.set(p.mat, doc.createMaterial(p.mat));
    const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buf);
    const n = p.pos.length / 3;
    const prim = doc.createPrimitive().setMaterial(mats.get(p.mat))
      .setAttribute('POSITION', acc('VEC3', p.pos)).setAttribute('NORMAL', acc('VEC3', p.nor)).setAttribute('TEXCOORD_0', acc('VEC2', p.uv))
      .setIndices(acc('SCALAR', n < 65535 ? Uint16Array.from(p.idx) : p.idx));
    scene.addChild(doc.createNode(`lod${i}:${p.mat}`).setMesh(doc.createMesh(`lod${i}:${p.mat}`).addPrimitive(prim)));
  }));
  await doc.transform(reorder({ encoder: MeshoptEncoder }), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12, pattern: /^(POSITION|NORMAL|TEXCOORD_0)$/ }));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, await io.writeBinary(doc));
}

/** Collider file: uint32 vertex count, uint32 index count, float32 positions, uint32 indices (little endian). */
export function writeCollider(file, c) {
  const nv = c.pos.length / 3; const b = Buffer.alloc(8 + c.pos.byteLength + c.idx.length * 4);
  b.writeUInt32LE(nv, 0); b.writeUInt32LE(c.idx.length, 4);
  Buffer.from(c.pos.buffer, c.pos.byteOffset, c.pos.byteLength).copy(b, 8);
  const i = Uint32Array.from(c.idx); Buffer.from(i.buffer).copy(b, 8 + c.pos.byteLength);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, b);
}
