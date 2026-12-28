// Photosensitivity check: measures the brightness of real frames over time and counts flashes, for the whole frame and per tile.
// node tests/render-flash.mjs [courseId] [--s 0,1200] [--tag name]      Camera stands still; 60 simulated frames per second.
// A flash is a rise and a fall of relative luminance. WCAG 2.3.1 allows at most three in any second, where a flash counts from a
// change of 0.1 upwards over a quarter of the central view. The whole-frame count here starts at a change of only 0.01.
import fs from 'node:fs';
import { launch, openPage } from '../tools/browser.mjs';
const args = process.argv.slice(2), id = args[0] && !args[0].startsWith('--') ? args[0] : 'storm-spire', opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const places = opt('s', '0').split(',').map(Number), tag = opt('tag', '');
const TW = 16, TH = 9;

/** Turning points at least `min` apart; returns the times of each rise-and-fall. */
function flashes(v, min) {
  const at = []; let lo = v[0], hi = v[0], dir = 0;
  for (let i = 1; i < v.length; i++) {
    if (dir >= 0 && v[i] > hi) hi = v[i];
    if (dir <= 0 && v[i] < lo) lo = v[i];
    if (dir >= 0 && hi - v[i] >= min) { if (dir > 0) at.push(i); dir = -1; lo = v[i]; } else if (dir <= 0 && v[i] - lo >= min) { dir = 1; hi = v[i]; }
  }
  return at;
}
const perSecond = (at) => { let m = 0; for (let i = 0; i < at.length; i++) { let n = 1; while (i + n < at.length && at[i + n] - at[i] < 60) n++; m = Math.max(m, n); } return m; };

const browser = await launch({ width: 960, height: 540 });
let bad = 0;
try {
  const page = await openPage(browser, `http://localhost:5173/tests/course.html?course=${id}&still`);
  await page.waitForFunction('window.__ready || window.__failed', { timeout: 100000 });
  const failed = await page.evaluate('window.__failed'); if (failed) throw new Error(failed);
  for (const s of places) for (const scene of ['course', 'one strike', 'one strike close', 'twelve strikes in two seconds']) {
    const rows = await page.evaluate(async ({ s, scene, TW, TH }) => {
      const v = __view, R = v.renderer, cv = document.createElement('canvas'); cv.width = TW * 4; cv.height = TH * 4;
      const c = cv.getContext('2d', { willReadFrequently: true }), out = [];
      await v.shoot({ s, t: 1 });
      const lin = Array.from({ length: 256 }, (_, i) => { const x = i / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
      const cam = R.camera, f = cam.getWorldDirection(cam.position.clone()), p = cam.position, frames = scene === 'course' ? 1500 : scene.startsWith('twelve') ? 420 : 120;
      const strike = (d, side) => { const x = p.x + f.x * d - f.z * side, z = p.z + f.z * d + f.x * side; R.fx.lightning({ from: [x, p.y + d * 0.45, z], to: [x + 12, p.y - d * 0.3, z], duration: 0.7 }); };
      for (let i = 0; i < frames; i++) {
        if (scene === 'one strike' && i === 20) strike(260, 0);
        if (scene === 'one strike close' && i === 20) strike(45, 8);
        if (scene.startsWith('twelve') && i >= 20 && i < 140 && (i - 20) % 10 === 0) strike(120 + ((i * 37) % 200), ((i * 53) % 160) - 80);
        v.drawTimed(s); c.drawImage(R.canvas, 0, 0, cv.width, cv.height);
        const d = c.getImageData(0, 0, cv.width, cv.height).data, t = new Float32Array(TW * TH);
        for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) { const k = (y * cv.width + x) * 4; t[(y >> 2) * TW + (x >> 2)] += (0.2126 * lin[d[k]] + 0.7152 * lin[d[k + 1]] + 0.0722 * lin[d[k + 2]]) / 16; }
        out.push(Array.from(t, (x) => +x.toFixed(4)));
        if (i % 30 === 0) await new Promise((r) => setTimeout(r, 0));
      }
      return out;
    }, { s, scene, TW, TH });
    const mean = rows.map((t) => t.reduce((a, b) => a + b) / t.length), step = Math.max(...mean.slice(1).map((x, i) => Math.abs(x - mean[i])));
    const small = flashes(mean, 0.01), tiles = Array.from({ length: TW * TH }, (_, k) => perSecond(flashes(rows.map((t) => t[k]), 0.1)));
    const over = tiles.filter((n) => n > 3).length / tiles.length, most = Math.max(...tiles), ok = perSecond(small) <= 3 && over === 0;
    if (!ok) bad++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${id} s=${s} ${scene}: mean brightness ${Math.min(...mean).toFixed(3)}..${Math.max(...mean).toFixed(3)}, largest step in one frame ${step.toFixed(3)}, whole-frame flashes ${small.length} (at most ${perSecond(small)} a second), tiles: at most ${most} a second, ${(over * 100).toFixed(0)}% of the picture over the limit`);
    fs.mkdirSync('.cache/flash', { recursive: true }); fs.writeFileSync(`.cache/flash/${id}-${s}-${scene.replaceAll(' ', '-')}${tag && `-${tag}`}.json`, JSON.stringify({ mean, tiles }));
  }
  const problems = [...new Set(page.problems)].filter((x) => !/favicon|404 \(Not Found\)/.test(x)); if (problems.length) console.log('problems:', problems.slice(0, 5).map((x) => x.slice(0, 900)).join('\n'));
} finally { await browser.close(); }
console.log(bad ? `${bad} failed` : 'all passed'); process.exitCode = bad ? 1 : 0;
