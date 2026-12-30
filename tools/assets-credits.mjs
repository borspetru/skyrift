// Writes CREDITS.md from the asset tables, so the list always matches what the game contains.
import fs from 'node:fs';
import { HDRIS, TEXTURES, MODELS } from './assets-config.mjs';

const ph = (k) => JSON.parse(fs.readFileSync(new URL(`../.cache/ph_${k}.json`, import.meta.url), 'utf8'));
const P = { models: ph('models'), textures: ph('textures'), hdris: ph('hdris') };
const CC0 = '[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)';
const rows = { hdris: new Map(), textures: new Map(), models: new Map() }, own = [];
function add(kind, id, slug, acg) {
  const m = rows[kind]; const r = m.get(slug); if (r) return void r.ids.push(id);
  if (acg) return void m.set(slug, { ids: [id], name: slug, by: 'Lennart Demes, ambientCG', url: `https://ambientcg.com/a/${slug}` });
  const a = P[kind][slug]; if (!a) throw new Error(`No source record for ${slug}`);
  m.set(slug, { ids: [id], name: a.name, by: `${Object.keys(a.authors).join(', ')}, Poly Haven`, url: `https://polyhaven.com/a/${slug}` });
}
for (const [id, h] of Object.entries(HDRIS)) add('hdris', id, h.src);
for (const [id, t] of Object.entries(TEXTURES)) add('textures', id, t.acg ?? t.ph, !!t.acg);
for (const [id, m] of Object.entries(MODELS)) if (m.kind === 'original') own.push(id); else add('models', id, m.src);
const table = (m) => ['| Asset | Author | Source | Licence | Used in the game as |', '|---|---|---|---|---|', ...[...m.values()].map((r) => `| ${r.name} | ${r.by} | ${r.url} | ${CC0} | ${r.ids.join(', ')} |`)].join('\n');
const text = `# Credits

SKYRIFT uses the free assets below. All of them are published under CC0 1.0 (public domain dedication): no
attribution is required, but these people deserve it. The files in the game are edited versions: simplified,
resized, recoloured or combined.

Licence statements: https://polyhaven.com/license, https://docs.ambientcg.com/license/,
https://quaternius.com/packs/universalbasecharacters.html (the download also contains a CC0 licence file).

## Pilot

| Asset | Author | Source | Licence | Used in the game as |
|---|---|---|---|---|
| Universal Base Characters | Quaternius | https://quaternius.com/packs/universalbasecharacters.html | ${CC0} | body and skeleton of the pilot |
| Universal Animation Library (Standard) | Quaternius | https://quaternius.com/packs/universalanimationlibrary.html | ${CC0} | closing and opening of the tuck in the backflip: hips, knees and spine, 0.35 s of the clip "Roll" |

The helmet, backpack, suit cut and suit textures were made for SKYRIFT.

The rest of the backflip (arms, head, the swing at the start, the braking at the end) and the whole twist were made for
SKYRIFT from descriptions of how gymnasts and divers move, not from a recording: the free library has no flip and no twist.
How fast the body turns is calculated from its weight distribution (segment weights after Winter, Biomechanics and Motor
Control of Human Movement), so it spins faster with the limbs drawn in.

## Skies

${table(rows.hdris)}

## Surface textures

${table(rows.textures)}

## 3D models

${table(rows.models)}

## Made for SKYRIFT

These shapes were built by code in \`tools/assets-original.mjs\` because no suitable free model was found. Their
surfaces use the textures listed above.

${own.map((id) => `- ${id}`).join('\n')}

## Software

| Library | License | Used for |
|---|---|---|
| [three.js](https://threejs.org) | MIT | 3D drawing |
| [postprocessing](https://github.com/pmndrs/postprocessing) | Zlib | bloom, colours and smooth edges |
| [N8AO](https://github.com/N8python/n8ao) | CC0 1.0 | ambient occlusion |
| [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) | MIT | collisions |
| [PeerJS](https://peerjs.com) | MIT | connecting players online |
`;
fs.writeFileSync(new URL('../CREDITS.md', import.meta.url), text);
console.log(`CREDITS.md: ${rows.hdris.size} skies, ${rows.textures.size} texture sets, ${rows.models.size} models, ${own.length} own`);
