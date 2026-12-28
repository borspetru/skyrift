// node tests/course-budget.mjs <courseId> [--preset high] [--top 12]
// Where the triangles go: total per frame (all passes) along the path, the biggest meshes, and the build time in Chrome.
import { launch, openPage } from '../tools/browser.mjs';
const args = process.argv.slice(2), id = args[0], opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const browser = await launch({ width: 960, height: 540 });
try {
  const page = await openPage(browser, `http://localhost:5173/tests/course.html?course=${id}&still&preset=${opt('preset', 'high')}`);
  await page.waitForFunction('window.__ready || window.__failed', { timeout: 100000 });
  const r = await page.evaluate(async () => {
    const v = window.__view, rows = [], n = 16;
    for (let k = 0; k < n; k++) {
      const s = (k + 0.4) * v.length / n; await v.shoot({ s });
      let sum = 0, peak = 0; // average over frames, because far shadow cascades refresh in turns
      for (let i = 0; i < 12; i++) { v.drawTimed(s + i * 0.6); sum += v.renderer.stats.triangles; peak = Math.max(peak, v.renderer.stats.triangles); }
      if (v.renderer.lost) throw new Error(`WebGL context lost at s = ${s}: the numbers would be stale`);
      const parts = new Map(); let main = 0, cast = 0;
      v.course.group.traverse((o) => {
        if (!o.isMesh || !o.visible || !o.geometry.index && !o.geometry.attributes.position) return;
        const g = o.geometry, tri = (g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3 * (o.isInstancedMesh ? o.count : 1);
        main += tri; if (o.castShadow) cast += tri;
        const key = (o.name || o.material?.name || `terrain`).replace(/^geo:[^#]*/, 'geo'); parts.set(key, (parts.get(key) ?? 0) + tri);
      });
      rows.push({ s: Math.round(s), mean: Math.round(sum / 12), peak, main: Math.round(main), casters: Math.round(cast), calls: v.renderer.stats.calls, top: [...parts].sort((a, b) => b[1] - a[1]).slice(0, 7).map(([a, b]) => `${a} ${(b / 1e3).toFixed(0)}k`).join(', ') });
    }
    return { rows, loadMs: v.loadMs, timing: v.course.timing, col: v.course.collision.stats() };
  });
  for (const x of r.rows) console.log(`s ${String(x.s).padStart(4)}  frame ${(x.mean / 1e6).toFixed(2)}M (peak ${(x.peak / 1e6).toFixed(2)}M)  in view ${(x.main / 1e3).toFixed(0)}k, casters ${(x.casters / 1e3).toFixed(0)}k, ${x.calls} calls | ${x.top}`);
  console.log(`worst mean ${(Math.max(...r.rows.map((x) => x.mean)) / 1e6).toFixed(2)}M, average ${(r.rows.reduce((a, x) => a + x.mean, 0) / r.rows.length / 1e6).toFixed(2)}M; loaded in ${r.loadMs.toFixed(0)} ms`, JSON.stringify(r.timing ?? {}), JSON.stringify(r.col));
  const bad = page.problems.filter((p) => !p.includes('404')); if (bad.length) console.log('problems:', [...new Set(bad)].slice(0, 8).join('\n'));
} finally { await browser.close(); }
