// Pre-fetches raw sources in the background: node tools/assets-raw.mjs ph:<model> tex:<id> acg:<id> hdri:<id>[@res]
import { phModel, phTexture, acgTexture, phHdri } from './assets-fetch.mjs';
await Promise.all(process.argv.slice(2).map(async (a) => {
  const [k, v] = a.split(':'); const [id, res] = v.split('@');
  try {
    if (k === 'ph') await phModel(id, res ?? '1k');
    if (k === 'tex') await phTexture(id, res ?? '2k');
    if (k === 'acg') await acgTexture(id, res ?? '2K');
    if (k === 'hdri') { await phHdri(id, res ?? '8k'); await phHdri(id, '2k'); }
    console.log('ok', a);
  } catch (e) { console.log('FAIL', a, e.message); }
}));
