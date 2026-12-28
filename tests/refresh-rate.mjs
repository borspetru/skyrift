// Prints how fast an empty page can draw here: the ceiling for any FPS figure from a vsynced test.
import { launch } from '../tools/browser.mjs';
const browser = await launch({ width: 1920, height: 1080, exclusive: true });
try {
  const page = await browser.newPage();
  console.log(await page.evaluate(() => new Promise((done) => {
    const t = []; const f = (n) => { t.push(n); t.length < 240 ? requestAnimationFrame(f) : done({ hz: +(239000 / (t.at(-1) - t[0])).toFixed(2) }); }; requestAnimationFrame(f);
  })));
} finally { await browser.close(); }
