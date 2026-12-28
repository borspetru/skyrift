// node tests/course-fps.mjs <courseId> [--preset high]   Uncapped frame times along the path at 1080p, alone on the GPU.
import { launch, openPage } from '../tools/browser.mjs';
const args = process.argv.slice(2), id = args[0], preset = args.includes('--preset') ? args[args.indexOf('--preset') + 1] : 'high';
const browser = await launch({ width: 1920, height: 1080, uncapped: true, exclusive: true });
try {
  const page = await openPage(browser, `http://localhost:5173/tests/course.html?course=${id}&preset=${preset}&still`);
  await page.waitForFunction('window.__ready || window.__failed', { timeout: 100000 });
  const rows = await page.evaluate(async () => {
    const v = window.__view, gl = v.renderer.camera && document.getElementById('view').getContext('webgl2'), out = [], px = new Uint8Array(4);
    for (let s = 0; s < v.length; s += v.length / 14) {
      await v.shoot({ s });
      // readPixels waits for the GPU, so this is the full cost of a frame.
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const n = 24, t0 = performance.now(); let cpu = 0;
      for (let i = 0; i < n; i++) { cpu += v.drawTimed(s + i * 0.6); }
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      out.push({ s: Math.round(s), ms: +((performance.now() - t0) / n).toFixed(1), courseCpu: +(cpu / n).toFixed(2), calls: v.renderer.stats.calls, tris: +(v.renderer.stats.triangles / 1e6).toFixed(2) });
    }
    return out;
  });
  for (const r of rows) console.log(JSON.stringify(r));
  const ms = rows.map((r) => r.ms); console.log(`${id} ${preset}: mean ${(ms.reduce((a, b) => a + b) / ms.length).toFixed(1)} ms, worst ${Math.max(...ms)} ms`);
} finally { await browser.close(); }
