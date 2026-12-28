// Asset pipeline. node tools/assets.mjs [--only id,id] [--course id] [--kind models|textures|hdris|pilot] [--force]
// Fetches CC0 sources, converts them and writes public/assets + manifest.json. Finished items are skipped.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import * as THREE from 'three';
import * as CFG from './assets-config.mjs';
import { ROOT, RAW, phModel, phTexture, acgTexture, phHdri, phAlphas } from './assets-fetch.mjs';
import { readGeometry, toParts, byMaterial, weld, simplify, simplifyLevel, textureError, makeCollider, bounds, transform, writeGLB, writeCollider, tris, mergeParts, toGeometry, fromGeometry } from './assets-mesh.mjs';
import { textureSet, foliageColor, hdri } from './assets-image.mjs';
import { buildOriginal } from './assets-original.mjs';
import { bakeTree, bakePlant, bakeTufts, loadImage, rng, largestPieces } from './assets-bake.mjs';

const OUT = path.join(ROOT, 'public/assets'), REC = path.join(ROOT, '.cache/built');
const VERSION = 3;
fs.mkdirSync(REC, { recursive: true });
const args = process.argv.slice(2); const opt = (n) => { const i = args.indexOf('--' + n); return i < 0 ? null : args[i + 1]?.startsWith('--') ? true : args[i + 1] ?? true; };
const only = typeof opt('only') === 'string' ? opt('only').split(',') : null, course = opt('course'), kind = opt('kind'), force = args.includes('--force');
const rel = (f) => path.relative(OUT, f).replace(/\\/g, '/');
const sizeOf = (list) => list.reduce((s, f) => s + (fs.existsSync(path.join(OUT, f)) ? fs.statSync(path.join(OUT, f)).size : 0), 0);
const r3 = (v) => +v.toFixed(3);

// ---------------------------------------------------------------- materials of models
const matCache = new Map();
/** Reads the texture file names of a raw glTF per material. */
function rawMaterials(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8')); const dir = path.dirname(file);
  const img = (t) => (t ? path.join(dir, decodeURIComponent(j.images[j.textures[t.index].source].uri)) : null);
  return Object.fromEntries((j.materials ?? []).map((m) => [m.name, { color: img(m.pbrMetallicRoughness?.baseColorTexture), arm: img(m.pbrMetallicRoughness?.metallicRoughnessTexture), normal: img(m.normalTexture), alpha: m.alphaMode && m.alphaMode !== 'OPAQUE', factor: m.pbrMetallicRoughness?.baseColorFactor, metallic: m.pbrMetallicRoughness?.metallicFactor ?? 1, rough: m.pbrMetallicRoughness?.roughnessFactor ?? 1, emissive: img(m.emissiveTexture) }]));
}
const alphaFor = (raw, alphas) => { const k = path.basename(raw.color ?? '').replace(/_diff_\w+\.\w+$/, ''); return alphas[k] ?? null; };

/** Converts one material's textures. Results are shared by every model that uses the same source material. */
function convertMaterial(src, name, raw, alphaFile, size, paint = {}) {
  const key = `${src}/${name}`;
  if (!matCache.has(key)) matCache.set(key, (async () => {
    const base = path.join(OUT, 'textures', 'm_' + `${src}_${name}`.replace(/[^\w]+/g, '_').toLowerCase());
    if (!raw.color) return { color: null, gpu: 0, params: { color: raw.factor?.slice(0, 3) ?? [0.5, 0.5, 0.5], roughness: raw.rough, metalness: raw.metallic } };
    const s = { color: raw.color, normal: raw.normal, arm: raw.arm, opacity: alphaFile, emission: raw.emissive };
    const r = await textureSet(s, base, { size, normalSize: Math.min(size, 1024), armSize: size / 2, opacityInAlpha: !!alphaFile, metal: paint.metal, color: paint.lift ? (i) => i.linear(paint.lift, paint.add ?? 0) : undefined });
    return { gpu: r.gpu, ...Object.fromEntries(Object.entries(r.files).map(([k, f]) => [k, rel(f)])), ...(alphaFile ? { alphaTest: 0.5 } : {}) };
  })());
  return matCache.get(key);
}

function pivot(parts, c) {
  if (c.rotate) transform(parts, new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...c.rotate)));
  if (c.kind === 'cliff') { // one-sided scans: turn the visible side towards +Z
    const f = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
    for (const p of parts) for (let i = 0; i < p.idx.length; i += 3) { a.fromArray(p.pos, p.idx[i] * 3); b.fromArray(p.pos, p.idx[i + 1] * 3).sub(a); d.fromArray(p.pos, p.idx[i + 2] * 3).sub(a); f.add(b.cross(d)); }
    transform(parts, new THREE.Matrix4().makeRotationY(-Math.atan2(f.x, f.z)));
  }
  const s = c.scale ?? 1; const b = bounds(parts), m = b.getCenter(new THREE.Vector3());
  transform(parts, new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(-m.x, c.pivot === 'center' ? -m.y : -b.min.y, -m.z)));
  return parts;
}

/** Scatters several source pieces into one patch. */
function patch(parts, { count, radius }, seed) {
  const r = rng(seed); const nodes = [...new Set(parts.map((p) => p.node))]; const out = [];
  for (let i = 0; i < count; i++) {
    const node = nodes[i % nodes.length], a = i * 2.39996, d = radius * Math.sqrt((i + 0.2) / count); const s = 0.8 + r() * 0.45;
    const set = parts.filter((p) => p.node === node).map((p) => ({ ...p, pos: p.pos.slice(), nor: p.nor.slice() })); const b = bounds(set), c = b.getCenter(new THREE.Vector3());
    const M = new THREE.Matrix4().makeTranslation(Math.cos(a) * d, 0, Math.sin(a) * d).multiply(new THREE.Matrix4().makeRotationY(r() * 6.283)).multiply(new THREE.Matrix4().makeScale(s, s, s)).multiply(new THREE.Matrix4().makeTranslation(-c.x, -b.min.y, -c.z));
    out.push(...transform(set, M));
  }
  return out;
}

async function buildModel(id, c) {
  if (c.kind === 'original') return buildFromScratch(id, c);
  const file = await phModel(c.src, c.res ?? '1k'); const raws = rawMaterials(file);
  const hasAlpha = Object.values(raws).some((m) => m.alpha) || c.kind === 'plant' || c.kind === 'tree'; const alphas = hasAlpha ? await phAlphas(c.src) : {};
  let parts = toParts(await readGeometry(file), c.nodes);
  if (!parts.length) throw new Error('No nodes matched');
  if (c.skip) parts = parts.filter((p) => !c.skip.test(p.mat));
  if (c.cutBelow !== undefined) for (const p of parts) p.idx = p.idx.filter((_, i, a) => { const t = i - (i % 3); return Math.min(p.pos[a[t] * 3 + 1], p.pos[a[t + 1] * 3 + 1], p.pos[a[t + 2] * 3 + 1]) > c.cutBelow; });
  if (c.offsets) for (const p of parts) { const o = Object.entries(c.offsets).find(([k]) => p.node.includes(k))?.[1]; if (o) transform([p], new THREE.Matrix4().makeTranslation(...o)); }
  if (c.patch) parts = patch(parts, c.patch, id.length * 17);
  parts = byMaterial(pivot(parts, c));
  const materials = {}; let lods, colliderParts, extra = {};
  const imagesFor = async (list) => Object.fromEntries(await Promise.all(list.map(async (p) => {
    const raw = raws[p.mat]; if (!raw?.color) return [p.mat, null]; const a = alphaFor(raw, alphas); const img = await loadImage(raw.color);
    if (a) { const m = await sharp(a).greyscale().resize(img.w, img.h).extractChannel(0).raw().toBuffer(); for (let i = 0; i < m.length; i++) img.data[i * 4 + 3] = m[i]; }
    return [p.mat, img];
  })));
  if (c.kind === 'tree') {
    const leaves = parts.filter((p) => c.leaves.test(p.mat)), wood = parts.filter((p) => !c.leaves.test(p.mat)).sort((a, b) => /branch/i.test(a.mat) - /branch/i.test(b.mat));
    if (c.leafless) { // bare tree: keep the wood only
      const limbs = wood.slice(1).map((p) => largestPieces(p, 200000, 0.25)).filter(Boolean); const L0 = [simplify(weld(wood[0]), 4500), ...limbs.map((p) => simplify(weld(p), 5500, { prune: true }))];
      const next = (l, k) => l.map((p) => simplify(p, Math.max(60, Math.round(tris(p) * k)), { prune: true })); lods = [L0, next(L0, 0.28)]; lods.push(next(lods[1], 0.25));
      for (const p of L0) materials[p.mat] = await convertMaterial(c.src, p.mat, raws[p.mat], null, 1024);
      return finish(id, c, lods, L0, materials);
    }
    if (!leaves.length || !wood.length) throw new Error('Tree materials: ' + parts.map((p) => p.mat));
    const t = await bakeTree({ leaves, wood, images: await imagesFor(parts), out: path.join(OUT, 'textures', 'm_' + id.replace(/-/g, '_') + '_foliage'), seed: id.length * 31, ...c.bake });
    lods = t.lods; colliderParts = c.noCollider ? null : t.trunk;
    const f = t.files; const S = c.bake?.atlasSize ?? 2048;
    materials.foliage = { color: rel(f.color), mips: rel(f.mips), normal: rel(f.normal), alphaTest: 0.5, foliage: true, params: { roughness: 0.75, metalness: 0 }, gpu: Math.round(S * S * 4 * 4 / 3 * 1.25) };
    for (const p of wood) if (lods[0].some((q) => q.mat === p.mat)) materials[p.mat] = await convertMaterial(c.src, p.mat, raws[p.mat], null, c.tex ?? 1024);
  } else if (c.tufts) {
    const b = await bakeTufts(parts, await imagesFor(parts), path.join(OUT, 'textures', 'm_' + id.replace(/-/g, '_') + '_cards'), c.tufts, 512);
    lods = b.lods; materials.cards = { color: rel(b.files.color), mips: rel(b.files.mips), normal: rel(b.files.normal), alphaTest: 0.5, foliage: true, params: { roughness: 0.8, metalness: 0 }, gpu: Math.round(1024 * 1024 * 4 * 4 / 3 * 1.25) };
  } else {
    const plant = c.kind === 'plant'; const L0 = parts.map((p) => weld(p)); const total = L0.reduce((s, p) => s + tris(p), 0);
    const level = (from, target) => { const t = from.reduce((s, p) => s + tris(p), 0); return from.map((p) => simplify(p, Math.max(8, Math.round(target * tris(p) / t)), { prune: c.kind === 'prop' || plant, error: plant ? 0.6 : 1 })).filter((p) => tris(p) > 0); };
    lods = []; let cur = L0; const diag = bounds(L0).getSize(new THREE.Vector3()).length();
    c.lods.forEach((n, i) => { const first = i === 0; const next = n >= total ? L0 : plant || c.kind === 'cliff' ? level(cur, n) : simplifyLevel(cur, n, L0, diag * [0.004, 0.013, 0.028][i], true, first ? 15000 : Infinity) ?? (first ? L0 : null); if (next && (first || next !== cur)) { cur = next; lods.push(cur); } });
    if (plant) {
      const b = await bakePlant(parts, await imagesFor(parts), path.join(OUT, 'textures', 'm_' + id.replace(/-/g, '_') + '_cards'), c.cardTile ?? 256);
      lods.push([b.part]); materials.cards = { color: rel(b.files.color), mips: rel(b.files.mips), normal: rel(b.files.normal), alphaTest: 0.5, foliage: true, params: { roughness: 0.8, metalness: 0 }, gpu: Math.round(512 * 512 * 4 * 4 / 3 * 1.25) };
    } else colliderParts = c.kind === 'prop' ? L0 : lods[0];
    for (const p of parts) materials[p.mat] = await convertMaterial(c.src, p.mat, raws[p.mat], alphaFor(raws[p.mat], alphas), c.tex ?? 1024, c.paint);
    if (plant) for (const p of parts) materials[p.mat] = { ...materials[p.mat], doubleSided: true, foliage: true };
  }
  for (const [k, g] of Object.entries(c.glow ?? {})) materials[k] = { ...materials[k], glow: g };
  if (c.colliderSkip) colliderParts = colliderParts.filter((p) => !c.colliderSkip.test(p.mat));
  if (c.kind === 'cliff') for (const k of Object.keys(materials)) materials[k] = { ...materials[k], doubleSided: false };
  return finish(id, c, lods, colliderParts, materials, extra);
}

/** Models built by code and dressed with our texture sets. */
async function buildFromScratch(id, c) {
  const { lods, collider } = buildOriginal(id); const materials = {};
  for (const p of lods[0]) {
    const m = c.mats[p.mat]; if (!m) throw new Error('no material for ' + p.mat);
    if (typeof m !== 'string') { materials[p.mat] = { color: null, gpu: 0, params: m.params, glow: m.glow }; continue; }
    const t = JSON.parse(fs.readFileSync(recFile('textures', m), 'utf8')).data;
    materials[p.mat] = { color: t.color, mips: t.mips, normal: t.normal, arm: t.arm, alphaTest: t.alphaTest, repeat: true, doubleSided: !!t.alphaTest, gpu: t.gpu };
  }
  return finish(id, { ...c, kind: 'prop' }, lods, collider, materials, { source: 'original', original: true });
}

/** Shared last step: collider, files and manifest record. */
export async function finish(id, c, lods, colliderParts, materials, extra = {}) {
  const box = bounds(lods[0]); const size = box.getSize(new THREE.Vector3()), radius = size.length() / 2;
  const col = colliderParts ? makeCollider(colliderParts, c.collider ?? 1500, colliderParts) : null;
  const glb = path.join(OUT, 'models', id + '.glb'); await writeGLB(glb, lods);
  const colFile = path.join(OUT, 'colliders', id + '.bin'); if (col) writeCollider(colFile, col);
  const plant = c.kind === 'plant';
  const dist = c.distances ?? (lods.length === 2 ? [0, r3(Math.max(12, radius * 14))] : [0, r3(Math.max(20, radius * (c.kind === 'tree' ? 7 : 8))), r3(Math.max(60, radius * (c.kind === 'tree' ? 18 : 26)))]);
  const files = [rel(glb), ...(col ? [rel(colFile)] : []), ...Object.values(materials).flatMap((m) => ['color', 'mips', 'normal', 'arm', 'emissive'].map((k) => m[k]).filter(Boolean))];
  return {
    file: rel(glb), collider: col ? rel(colFile) : null, kind: c.kind, use: c.use, courses: c.courses, source: c.src ?? 'original',
    size: size.toArray().map(r3), min: box.min.toArray().map(r3), max: box.max.toArray().map(r3), pivot: c.pivot ?? 'base',
    oneSided: c.kind === 'cliff' ? '+Z' : undefined, lodDistances: dist, lodTriangles: lods.map((l) => Math.round(l.reduce((s, p) => s + tris(p), 0))),
    colliderTriangles: col ? col.idx.length / 3 : 0, colliderDeviation: col ? { p99: r3(col.p99), max: r3(col.max) } : undefined, castShadow: !plant, materials, files, ...extra,
  };
}

// ---------------------------------------------------------------- textures and skies
async function buildTexture(id, c) {
  const src = c.ph ? await phTexture(c.ph) : await acgTexture(c.acg);
  const r = await textureSet(src, path.join(OUT, 'textures', 't_' + id.replace(/-/g, '_')), { color: c.grade ? (i) => i.linear(c.grade.mul, c.grade.add) : undefined, size: c.size ?? 2048, normalSize: c.normalSize ?? c.size ?? 2048, armSize: c.armSize ?? 1024, opacityInAlpha: !!src.opacity });
  const f = Object.fromEntries(Object.entries(r.files).map(([k, v]) => [k, rel(v)]));
  return { ...f, alphaTest: src.opacity ? 0.5 : undefined, tile: c.tile, use: c.use, courses: c.courses, source: c.ph ?? c.acg, gpu: r.gpu, files: Object.values(f) };
}
async function buildHdri(id, c) {
  const [a, b] = await Promise.all([phHdri(c.src, '2k'), phHdri(c.src, '8k')]); const out = path.join(OUT, 'hdri', id);
  const r = await hdri(a, b, out, c);
  return { file: `hdri/${id}.hdr`, background: { '4k': `hdri/${id}_4k.jpg`, '8k': `hdri/${id}_8k.jpg` }, ...r, courses: c.courses, source: c.src, files: [`hdri/${id}.hdr`, `hdri/${id}_4k.jpg`], gpu: 2048 * 1024 * 8 + 4096 * 2048 * 4 };
}

// ---------------------------------------------------------------- run
const recFile = (k, id) => path.join(REC, `${k}__${id}.json`);
async function run(k, table, build) {
  if (typeof kind === 'string' && kind !== k) return;
  const jobs = Object.entries(table).filter(([id, c]) => (!only || only.includes(id)) && (typeof course !== 'string' || c.courses?.includes(course)));
  for (const [id, c] of jobs) {
    const hash = crypto.createHash('sha1').update(VERSION + JSON.stringify(c, (_, v) => (v instanceof RegExp ? v.source : v))).digest('hex');
    const f = recFile(k, id);
    if (!force && fs.existsSync(f)) { const r = JSON.parse(fs.readFileSync(f, 'utf8')); if (r.hash === hash && r.data.files.every((x) => fs.existsSync(path.join(OUT, x)))) continue; }
    const t = Date.now();
    try { const data = await build(id, c); fs.writeFileSync(f, JSON.stringify({ hash, data })); writeManifest(); console.log(`${k} ${id} ${((Date.now() - t) / 1000).toFixed(1)}s ${(sizeOf(data.files) / 1e6).toFixed(2)}MB`, data.lodTriangles ?? '', data.colliderTriangles ? `col ${data.colliderTriangles} dev ${data.colliderDeviation.p99}/${data.colliderDeviation.max} size ${data.size}` : data.sun ? JSON.stringify(data.sun) : ''); } catch (e) { console.error(`FAILED ${k} ${id}: ${e.stack}`); process.exitCode = 1; }
  }
}
export function writeManifest() {
  const m = { version: 1, models: {}, textures: {}, hdris: {} };
  for (const f of fs.readdirSync(REC)) {
    const [k, id] = f.replace('.json', '').split('__'); const table = { models: CFG.MODELS, textures: CFG.TEXTURES, hdris: CFG.HDRIS, pilot: { pilot: 1 } }[k];
    if (!table?.[id]) continue; const d = JSON.parse(fs.readFileSync(path.join(REC, f), 'utf8')).data;
    d.bytes = sizeOf(d.files); (k === 'pilot' ? m.models : m[k])[id] = d;
  }
  // File sizes let the loader report exact progress.
  m.sizes = {}; for (const g of [m.models, m.textures, m.hdris]) for (const d of Object.values(g)) for (const f of [...d.files, ...Object.values(d.background ?? {})]) if (fs.existsSync(path.join(OUT, f))) m.sizes[f] = fs.statSync(path.join(OUT, f)).size;
  fs.writeFileSync(path.join(OUT, 'manifest.json.tmp'), JSON.stringify(m)); fs.renameSync(path.join(OUT, 'manifest.json.tmp'), path.join(OUT, 'manifest.json'));
}
if (process.argv[1]?.replace(/\\/g, '/').endsWith('tools/assets.mjs')) {
  await run('textures', CFG.TEXTURES, buildTexture);
  await run('models', CFG.MODELS, buildModel);
  await run('hdris', CFG.HDRIS, buildHdri);
  if (CFG.PILOT) { const { buildPilot } = await import('./assets-pilot.mjs'); await run('pilot', { pilot: CFG.PILOT }, buildPilot); }
  writeManifest();
}
