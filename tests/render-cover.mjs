// Rain and snow stay outdoors. For places along each course: how many drops within 20 m are drawn, how many of those have something
// solid straight above them, and how long the height map takes. node tests/render-cover.mjs
import { launch, openPage } from '../tools/browser.mjs';
const browser = await launch({ width: 960, height: 540 }); let bad = 0;
try {
  for (const [id, shortcut] of [['storm-spire', false], ['storm-spire', true], ['neon-city', false], ['neon-city', true], ['frost-caverns', false]]) {
    const page = await openPage(browser, `http://localhost:5173/tests/course.html?course=${id}&still${shortcut ? '&shortcut' : ''}`);
    await page.waitForFunction('window.__ready || window.__failed', { timeout: 100000 });
    const r = await page.evaluate(async () => {
      const v = __view, R = v.renderer, P = R.camera.position.constructor, W = v.course.collision, c = R.cover, gl = R.webgl.getContext(), px = new Uint8Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const t0 = performance.now(); c.build(v.course); R.webgl.readRenderTargetPixels(c.target, 0, 0, 1, 1, new Uint16Array(4)); const ms = performance.now() - t0;
      const w = c.target.width, h = c.target.height, map = new Uint16Array(w * h); R.webgl.readRenderTargetPixels(c.target, 0, 0, w, h, map);
      const half = (x) => { const e = (x >> 10) & 31, f = x & 1023; return e ? 2 ** (e - 15) * (1 + f / 1024) : (f / 1024) * 2 ** -14; };
      const { uMap, uBase } = c.material.uniforms, m = uMap.value, a = new P(), b = new P(), rows = [];
      let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let s = 20; s < v.length; s += v.length / 40) {
        v.drawTimed(s); const cam = R.camera.position; let wet = 0, wrong = 0, dry = 0, lost = 0;
        for (let i = 0; i < 120; i++) {
          a.set(cam.x + (rnd() - 0.5) * 40, cam.y + (rnd() - 0.5) * 24, cam.z + (rnd() - 0.5) * 40);
          const x = Math.floor((a.x - m.x) * m.z * w), z = Math.floor((a.z - m.y) * m.w * h), inside = x >= 0 && z >= 0 && x < w && z < h;
          const covered = inside && a.y - uBase.value < half(map[z * w + x]) - 1;
          const hit = !!W.sweep(a, b.set(a.x, a.y + 900, a.z), 0.02, 5);
          if (covered) { dry++; if (!hit) lost++; } else { wet++; if (hit) wrong++; }
        }
        rows.push([Math.round(s), dry, lost, wet, wrong]);
      }
      return { rows, ms: +ms.toFixed(0), size: `${w}x${h}`, texel: +c.texel.toFixed(2), statics: W.statics.length };
    });
    const sum = (k) => r.rows.reduce((n, x) => n + x[k], 0), leak = sum(4) / (sum(4) + sum(1) - sum(2) || 1);
    if (leak > 0.1) bad++;
    console.log(`${leak > 0.1 ? 'FAIL' : 'ok  '} ${id}${shortcut ? ' shortcut' : ''}: map ${r.size}, ${r.texel} m per texel, built in ${r.ms} ms; ${sum(1)} points dry (${sum(2)} of them open above), ${sum(3)} wet; ${(leak * 100).toFixed(1)}% of the sheltered points still get rain. Worst places: ${r.rows.sort((a, b) => b[4] - a[4]).slice(0, 4).map((x) => `${x[0]} m: ${x[4]}`).join(', ')}`);
    await page.close();
  }
} finally { await browser.close(); }
process.exitCode = bad ? 1 : 0;
