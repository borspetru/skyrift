// Frame cost at 1920x1080, alone on the GPU, uncapped, flying through the showcase.
// node tests/render-perf.mjs presets [env]   -> ms and FPS per preset
// node tests/render-perf.mjs passes [env] [preset]   -> GPU ms per pass
// node tests/render-perf.mjs effects [env]   -> cost of each effect: High with one thing switched off
import { launch, openPage } from '../tools/browser.mjs';
const [mode = 'presets', env = 'gardens', preset = 'high'] = process.argv.slice(2);
const browser = await launch({ width: 1920, height: 1080, uncapped: true, exclusive: true });
try {
  const page = await openPage(browser);
  const open = async (p) => {
    await page.goto(`http://localhost:5173/tests/render.html?hold=1&fly=1&speed=55&env=${env}&preset=${p}`);
    await page.waitForFunction('window.ready === true', { timeout: 100000 });
    await page.evaluate(() => {
      const gl = R.webgl.getContext(), px = new Uint8Array(4);
      window.sync = () => { R.webgl.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
      // Whole frames, CPU and GPU together, over one lap of the flight path; blocks give a worst case too
      window.lap = () => {
        for (let i = 0; i < 12; i++) step(1 / 60);
        sync(); const blocks = []; let cpu = 0;
        for (let b = 0; b < 12; b++) { const t0 = performance.now(); for (let i = 0; i < 15; i++) { const c = performance.now(); step(1 / 30); cpu += performance.now() - c; } sync(); blocks.push((performance.now() - t0) / 15); }
        return { ms: blocks.reduce((x, y) => x + y) / 12, worst: Math.max(...blocks), cpu: cpu / 180, calls: R.stats.calls, mtris: R.stats.triangles / 1e6, size: `${R.stats.width}x${R.stats.height}`, lost: gl.isContextLost() };
      };
    });
  };
  const show = (n, r, base) => console.log(n.padEnd(22), `${r.ms.toFixed(2)} ms  ${(1000 / r.ms).toFixed(0)} fps  worst ${r.worst.toFixed(1)}  cpu ${r.cpu.toFixed(1)}  ${r.calls} calls  ${r.mtris.toFixed(1)}M tris  ${r.size}${base ? `  effect costs ${(base.ms - r.ms).toFixed(2)} ms` : ''}${r.lost ? '  CONTEXT LOST' : ''}`);
  if (mode === 'presets') for (const p of ['low', 'medium', 'high', 'ultra']) { await open(p); show(`${env} ${p}`, await page.evaluate(() => lap())); }
  if (mode === 'passes') {
    await open(preset);
    const r = await page.evaluate(async () => {
      R.timer.profile = true; R.timer.reset();
      for (let i = 0; i < 180; i++) { step(1 / 30); if (i % 4 === 3) { sync(); await new Promise((f) => setTimeout(f, 0)); } }
      return Object.fromEntries(Object.entries(R.timer.passes).map(([k, v]) => [k, [+v.ms.toFixed(2), v.n]]));
    });
    console.log(env, preset, JSON.stringify(r), 'sum', Object.values(r).reduce((a, [ms]) => a + ms, 0).toFixed(2));
  }
  if (mode === 'effects') {
    await open('high');
    const run = (o) => page.evaluate((o) => { const keep = { ...settings }; Object.assign(settings, o); R.applySettings(); const r = lap(); Object.assign(settings, keep); R.applySettings(); return r; }, o);
    await run({}); const base = await run({}); show('high, everything on', base);
    for (const [k, off] of Object.entries({ shadows: 0, ao: false, reflections: false, volumetrics: false, motionBlur: false, bloom: false, sss: false, particles: 0, antialias: false })) { await run({ [k]: off }); show(`${k} off`, await run({ [k]: off }), base); }
  }
} finally { await browser.close(); }
