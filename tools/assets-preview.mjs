// Downloads preview thumbnails and tiles them into one labelled sheet, for choosing assets.
// usage: node tools/assets-preview.mjs <out.jpg> <columns> <tile> <id|label=url> ...
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
const [out, cols, tile, ...ids] = process.argv.slice(2);
const T = +tile, C = +cols;
const dir = 'D:/Code/skyrift/.cache/prev'; fs.mkdirSync(dir, { recursive: true });
const comps = [];
let next = 0;
async function worker() {
  while (next < ids.length) {
    const i = next++;
    const eq = ids[i].indexOf('=http');
    const label = eq > 0 ? ids[i].slice(0, eq) : ids[i];
    const url = eq > 0 ? ids[i].slice(eq + 1) : `https://cdn.polyhaven.com/asset_img/thumbs/${label}.png?width=512&height=512`;
    const f = path.join(dir, label.replace(/[^\w.-]/g, '_') + '.img');
    try {
      if (!fs.existsSync(f)) {
        const r = await fetch(url, { headers: { 'User-Agent': 'asset-pipeline/1.0' } });
        if (!r.ok) throw new Error(r.status);
        fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
      }
      const img = await sharp(f).resize(T, T, { fit: 'contain', background: '#777' }).flatten({ background: '#777' }).toBuffer();
      const x = (i % C) * T, y = Math.floor(i / C) * (T + 18);
      comps.push({ input: img, left: x, top: y + 18 });
      comps.push({ input: Buffer.from(`<svg width="${T}" height="18"><rect width="100%" height="100%" fill="#111"/><text x="3" y="13" font-size="12" font-family="Arial" fill="#fff">${label.slice(0, Math.floor(T / 6.5))}</text></svg>`), left: x, top: y });
    } catch (e) { console.log('FAIL', label, e.message); }
  }
}
await Promise.all([1, 2, 3, 4].map(worker));
await sharp({ create: { width: C * T, height: Math.ceil(ids.length / C) * (T + 18), channels: 3, background: '#333' } }).composite(comps).jpeg({ quality: 82 }).toFile(out);
