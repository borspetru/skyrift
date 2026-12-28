// GPU and CPU milliseconds of each preset on a real course: 1920x1080, uncapped, alone on the GPU, 12 places along the path.
// node tests/render-presets.mjs [courseId]
import { launch, openPage } from '../tools/browser.mjs';
const [course = 'cloud-gardens'] = process.argv.slice(2);
const browser = await launch({ width: 1920, height: 1080, uncapped: true, exclusive: true });
try {
  const page = await openPage(browser, `http://localhost:5173/tests/course.html?course=${course}&still`);
  await page.waitForFunction('window.__ready || window.__failed', { timeout: 100000 });
  for (const preset of ['low', 'medium', 'high', 'ultra']) {
    const r = await page.evaluate(async (preset) => {
      const { PRESETS } = await import('/src/save/settingsSchema.js');
      const v = __view, R = v.renderer, gl = R.webgl.getContext(), px = new Uint8Array(4), sync = () => { R.webgl.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
      Object.assign(R.getSettings(), PRESETS[preset], { preset, autoResolution: false }); if (v.course) v.course.quality = R.getSettings();
      R.applySettings(); R.resize(); await R.warmUp();
      const spots = []; let cpu = 0, n = 0; const passes = {};
      for (let i = 0; i < 12; i++) {
        const s = (v.length * (i + 0.5)) / 12; await v.shoot({ s }); for (let k = 0; k < 4; k++) v.drawTimed(s + k); sync();
        const t0 = performance.now(); for (let k = 0; k < 24; k++) v.drawTimed(s + 4 + k * 0.6); sync(); spots.push((performance.now() - t0) / 24); cpu += R.stats.cpuMs; n++;
      }
      R.timer.profile = true; R.timer.reset();
      for (let k = 0; k < 220; k++) { v.drawTimed((v.length * k) / 220); if (k % 4 === 0) await new Promise((r) => setTimeout(r, 1)); }
      const gpu = Object.fromEntries(Object.entries(R.timer.passes).map(([k, p]) => [k, +p.ms.toFixed(2)])); R.timer.profile = false; R.timer.reset();
      return { frame: +(spots.reduce((a, b) => a + b) / 12).toFixed(2), worst: +Math.max(...spots).toFixed(2), renderCpu: +(cpu / n).toFixed(2), gpuTotal: +Object.values(gpu).reduce((a, b) => a + b, 0).toFixed(2), size: `${R.stats.width}x${R.stats.height}`, calls: R.stats.calls, lost: gl.isContextLost(), gpu };
    }, preset);
    console.log(preset, JSON.stringify(r));
  }
} finally { await browser.close(); }
