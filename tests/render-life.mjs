// Behaviour over time: live toggles, resize, bad pixels, lost context, course changes, automatic resolution.
// node tests/render-life.mjs [env]
import { launch, openPage } from '../tools/browser.mjs';
const env = process.argv[2] ?? 'gardens';
const browser = await launch({ width: 1280, height: 720 });
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed++; console.log(ok ? 'PASS' : 'FAIL', name, typeof info === 'string' ? info : JSON.stringify(info)); };
try {
  const page = await openPage(browser);
  await page.goto(`http://localhost:5173/tests/render.html?hold=1&env=${env}`);
  await page.waitForFunction('window.ready === true', { timeout: 100000 });
  await page.evaluate(() => {
    const gl = R.webgl.getContext();
    // Mean display colour and a hash-like spread, read back from the canvas right after drawing
    window.look = () => { step(0); const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, a = new Uint8Array(w * h * 4); R.webgl.setRenderTarget(null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, a);
      let s = 0, black = 0; for (let i = 0; i < a.length; i += 4) { const v = a[i] + a[i + 1] + a[i + 2]; s += v; if (v === 0) black++; } return { w, h, mean: s / (w * h * 3), black, a }; };
    window.diff = (x, y) => { let d = 0; for (let i = 0; i < x.a.length; i += 4) d += Math.abs(x.a[i] - y.a[i]) + Math.abs(x.a[i + 1] - y.a[i + 1]) + Math.abs(x.a[i + 2] - y.a[i + 2]); return d / (x.w * x.h * 3); };
    window.brief = (x) => ({ w: x.w, h: x.h, mean: +x.mean.toFixed(1), black: x.black });
  });

  // Every setting changes the picture while running, and changing it back restores it
  const tog = await page.evaluate(() => {
    const out = {}; step(1 / 60); const base = look();
    out.repeat = diff(base, look());
    for (const [k, v] of Object.entries({ shadows: 0, ao: false, reflections: false, volumetrics: false, bloom: false, sss: false, particles: 0, antialias: false })) {
      const old = settings[k]; settings[k] = v; R.applySettings(); step(0); const off = look(); settings[k] = old; R.applySettings(); step(0); step(0); out[k] = [diff(base, off), diff(base, look())];
    }
    return out;
  });
  check('a paused frame repeats exactly', tog.repeat < 0.05, tog.repeat.toFixed(3));
  for (const [k, v] of Object.entries(tog)) if (k !== 'repeat') check(`toggle ${k}`, v[0] > 0.005 && v[1] < 0.3, `changes picture by ${v[0].toFixed(3)}, after restoring ${v[1].toFixed(3)}`);

  // Bad pixels in the HDR buffer
  const bad = await page.evaluate(() => { const rt = R.post.hdr, n = rt.width * rt.height * 4, a = new Uint16Array(n); step(1 / 60); R.webgl.readRenderTargetPixels(rt, 0, 0, rt.width, rt.height, a); let c = 0; for (let i = 0; i < n; i++) if ((a[i] & 0x7c00) === 0x7c00) c++; return c; });
  check('no NaN or infinite HDR pixels', bad === 0, String(bad));

  await page.setViewport({ width: 1000, height: 800 });
  const rs = await page.evaluate(() => { R.resize(); step(1 / 60); return { ...brief(look()), aspect: R.camera.aspect }; });
  check('resize', rs.w === 1000 && rs.h === 800 && Math.abs(rs.aspect - 1.25) < 0.01 && rs.mean > 5, rs);
  await page.setViewport({ width: 1280, height: 720 });

  const lost = await page.evaluate(async () => {
    R.resize(); step(0); step(0); const before = look(), ext = R.webgl.getContext().getExtension('WEBGL_lose_context');
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    ext.loseContext(); await wait(200); step(1 / 60); const flagged = R.lost; ext.restoreContext();
    // Surface textures are decoded again in the background, so give the picture time to come back
    let after, tookMs = 0; do { await wait(500); tookMs += 500; for (let i = 0; i < 3; i++) step(0); after = look(); } while (diff(before, after) >= 3 && tookMs < 15000);
    return { flagged, tookMs, stillLost: R.lost, before: brief(before), after: brief(after), diff: diff(before, after) };
  });
  check('context loss and recovery', lost.flagged && !lost.stillLost && lost.diff < 3, lost);

  // Dropping a course frees what the renderer made for it
  const drop = await page.evaluate(() => {
    const mem = () => ({ ...R.webgl.info.memory, programs: R.webgl.info.programs.length, effects: R.fx.live.size });
    const course = R.course, log = [];
    for (let i = 0; i < 5; i++) {
      R.setCourse(null); const none = mem();
      const w = R.fx.createWater({ size: 300 }), f = R.fx.createWaterfall({ width: 5, height: 20 }), c = R.fx.createCloudBank({ center: [0, 0, 0], size: [40, 20, 40], density: 0.5 }), r = R.fx.createRing({ radius: 6, type: 'normal' });
      for (const e of [w, f, c, r]) R.scene.add(e.object3D);
      R.setCourse(course); step(1 / 60); log.push(none);
    }
    return log;
  });
  const [a, z] = [drop[1], drop[4]];
  check('no growth over course changes', z.geometries <= a.geometries && z.textures <= a.textures && z.programs <= a.programs + 1, { second: a, fifth: z });

  // Automatic resolution against a simulated GPU: cost = fixed + per-pixel part
  const auto = await page.evaluate(async () => {
    const { AutoResolution } = await import('/src/render/quality.js');
    const sim = (full, seconds = 90, wobble = 0.06) => { const A = new AutoResolution(); let changes = 0, last = 1, late = 0, worst = 0; const N = seconds * 60; for (let i = 0; i < N; i++) { const ms = full * (0.25 + 0.75 * A.scale ** 2) * (1 + wobble * Math.sin(i * 0.05)); worst = i > N / 2 ? Math.max(worst, ms) : 0; const s = A.update(1 / 60, ms, Math.max(16.7, ms * 1.08), true, 1); if (s !== last) { changes++; if (i > N / 2) late++; last = s; } } return { full, scale: last, changes, late, worst: +worst.toFixed(1) }; };
    return [8, 12, 13.5, 15, 18, 24, 40].map((x) => sim(x));
  });
  for (const r of auto) check(`auto resolution at ${r.full} ms`, r.late <= 2 && (r.full > 15 || r.scale === 1) && (r.worst < 16.7 || r.scale === 0.6), r);
  // A slow CPU must not cost resolution: fewer pixels would not help
  check('auto resolution ignores a slow CPU', await page.evaluate(async () => { const { AutoResolution } = await import('/src/render/quality.js'); const A = new AutoResolution(); for (let i = 0; i < 3000; i++) A.update(1 / 60, 14.5, 25, true, 1, 22); return A.scale === 1; }));
  // three.js frees leftovers of the lost context when a course is dropped later; the browser reports that, nothing else happens
  for (let i = page.problems.length - 1; i >= 0; i--) if (/delete.*does not belong to this context/.test(page.problems[i])) page.problems.splice(i, 1);
  const errs = [...new Set(page.problems)].filter((x) => !/CONTEXT_LOST|Context Lost|Context Restored/i.test(x));
  check('console clean', errs.length === 0, errs.slice(0, 5).map((x) => x.slice(0, 300)).join(' | '));
} catch (e) { failed++; console.log('FAIL', e.message); } finally { await browser.close(); }
console.log(failed ? `${failed} failed` : 'all passed'); process.exitCode = failed ? 1 : 0;
