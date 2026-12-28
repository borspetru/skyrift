// Renders contact sheets: node tools/assets-sheet.mjs <out> <models|textures> <sky> <id,id,...> [query]
import { launch, openPage } from './browser.mjs';
const [out, mode, sky, ids, extra = ''] = process.argv.slice(2);
const b = await launch({ width: 1240, height: 800 });
try {
  const p = await openPage(b, `http://localhost:5173/tools/assets-sheet.html?mode=${mode}&sky=${sky}&ids=${ids}&${extra}`);
  await p.waitForFunction('window.done', { timeout: 90000 });
  console.log(JSON.stringify(await p.evaluate('window.done')), p.problems.slice(0, 8));
  const h = await p.evaluate('[document.querySelector("canvas").clientWidth, document.querySelector("canvas").clientHeight]');
  await p.setViewport({ width: h[0], height: h[1] });
  await p.screenshot({ path: `shots/${out}.jpg`, type: 'jpeg', quality: 85 });
} finally { await b.close(); }
