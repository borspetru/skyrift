// Measures how much each LOD's texture mapping differs from LOD0, as a share of the surface: node tools/assets-lods.mjs [ids]
import fs from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { textureError, deviation, mergeParts } from './assets-mesh.mjs';
const dir = new URL('../public/assets/', import.meta.url), m = JSON.parse(fs.readFileSync(new URL('manifest.json', dir), 'utf8')); await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }); const only = process.argv[2]?.split(',');
for (const [id, e] of Object.entries(m.models)) {
  if (e.rigged || Object.values(e.materials).some((x) => x.foliage) || (only && !only.includes(id))) continue;
  const doc = await io.readBinary(new Uint8Array(fs.readFileSync(new URL(e.file, dir)))); const lods = [];
  for (const n of doc.getRoot().listNodes()) {
    const k = n.getName().match(/^lod(\d):(.*)$/); if (!k || !n.getMesh()) continue; const M = n.getWorldMatrix(), pr = n.getMesh().listPrimitives()[0]; const a = (s, c) => { const at = pr.getAttribute(s), o = new Float32Array(at.getCount() * c), t = []; for (let i = 0; i < at.getCount(); i++) { at.getElement(i, t); for (let j = 0; j < c; j++) o[i * c + j] = t[j]; } return o; };
    const p = a('POSITION', 3); for (let i = 0; i < p.length; i += 3) { const [x, y, z] = p.subarray(i, i + 3); for (let j = 0; j < 3; j++) p[i + j] = M[j] * x + M[4 + j] * y + M[8 + j] * z + M[12 + j]; }
    (lods[+k[1]] ??= []).push({ mat: k[2], pos: p, nor: a('NORMAL', 3), uv: a('TEXCOORD_0', 2), idx: Uint32Array.from(pr.getIndices().getArray()) });
  }
  const size = Math.hypot(...e.size); const row = lods.slice(1).map((l, i) => { const u = textureError(lods[0], l), d = deviation(mergeParts(lods[0]), mergeParts(l)); return `LOD${i + 1} ${e.lodTriangles[i + 1]} tris texture ${(u * 100).toFixed(1)}% shape ${((d.p99 / size) * 100).toFixed(1)}%${u > 0.05 ? ' <<' : ''}`; });
  console.log(id.padEnd(17), String(e.lodTriangles[0]).padStart(6), '|', row.join(' | '));
}
