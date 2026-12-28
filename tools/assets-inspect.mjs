// Lists nodes, triangle counts, bounds and materials of raw glTF files: node tools/assets-inspect.mjs <file>...
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const f of process.argv.slice(2)) {
  const doc = await io.read(f); const root = doc.getRoot();
  console.log('##', f.split(/[\\/]/).pop(), 'mats', root.listMaterials().map((m) => `${m.getName()}[${m.getAlphaMode()}${m.getDoubleSided() ? ',2s' : ''}]`).join(' '), 'skins', root.listSkins().length);
  for (const n of root.listNodes()) {
    const m = n.getMesh(); if (!m) continue;
    const b = getBounds(n); const s = b.max.map((v, i) => (v - b.min[i]).toFixed(2)).join('x');
    console.log(' ', n.getName(), m.listPrimitives().map((p) => `${(p.getIndices()?.getCount() ?? 0) / 3}t:${p.getMaterial()?.getName()}`).join(' '), s, 'min', b.min.map((v) => v.toFixed(1)).join(','));
  }
}
