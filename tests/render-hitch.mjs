// Finds what causes slow frames in the real game: a full autopilot run, listing the worst frames with what happened in them.
// node tests/render-hitch.mjs [courseId]
import { launch, openPage } from '../tools/browser.mjs';
const [course = 'cloud-gardens'] = process.argv.slice(2);
const browser = await launch({ width: 1920, height: 1080, exclusive: true });
try {
  const page = await openPage(browser);
  await page.evaluateOnNewDocument(() => {
    const n = window.__n = { link: 0, tex: 0, texMB: 0, buf: 0, bufMB: 0, draw: 0, read: 0 }, P = WebGL2RenderingContext.prototype;
    const wrap = (name, fn) => { const o = P[name]; P[name] = function (...a) { fn(a); return o.apply(this, a); }; };
    wrap('linkProgram', () => n.link++); wrap('readPixels', () => n.read++);
    for (const k of ['texImage2D', 'texSubImage2D', 'compressedTexSubImage2D', 'compressedTexImage2D', 'texStorage2D']) wrap(k, (a) => { n.tex++; const d = a.at(-1); n.texMB += (d?.byteLength ?? (d?.width ? d.width * d.height * 4 : 0)) / 1e6; });
    for (const k of ['bufferData', 'bufferSubData']) wrap(k, (a) => { n.buf++; const d = a[k === 'bufferData' ? 1 : 2]; n.bufMB += (d?.byteLength ?? 0) / 1e6; });
  });
  await page.goto('http://localhost:5173/', { waitUntil: 'load' });
  await page.waitForFunction(() => ['title', 'error'].includes(window.__skyrift?.state), { timeout: 90000 });
  await page.evaluate((c) => { const g = __skyrift; g.save.tutorialDone = true; g.bus.emit('cmd:play', { courseId: c, mode: 'time' }); }, course);
  await page.waitForFunction(() => ['playing', 'error'].includes(__skyrift.state), { timeout: 90000 });
  await page.evaluate(async () => {
    const { SimulatedPlayer, PROFILES } = await import('/tests/autopilot-pilot.mjs');
    const g = __skyrift, pilot = new SimulatedPlayer(g.course.path, g.course, PROFILES.clean); let tick = null, ev = [];
    const real = g.input.update.bind(g.input);
    g.input.update = (...a) => { const r = real(...a); if (g.state === 'playing' && g.session) { const now = Math.round(g.session.t * 120), n = tick === null ? 1 : Math.max(0, Math.min(30, now - tick)); tick = now; let i; for (let k = 0; k < n; k++) i = pilot.update(g.flight); if (i) window.__in = i; if (window.__in) Object.assign(g.input.state, { steerX: __in.steerX, steerY: __in.steerY, boost: __in.boost, tuck: __in.tuck }); } return r; };
    for (const e of ['run:start', 'run:ring', 'run:nearmiss', 'run:crash', 'run:finish', 'flight:boost', 'flight:stall']) g.bus.on(e, () => ev.push(e));
    let render = 0; const R = g.renderer, rr = R.render.bind(R); R.render = (...a) => { const t = performance.now(); rr(...a); render += performance.now() - t; };
    let long = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push([e.startTime, e.duration]); }).observe({ entryTypes: ['longtask'] });
    window.__long = long; window.__f = []; let prev = 0, n0 = { ...__n }, heap = performance.memory?.usedJSHeapSize ?? 0;
    const loop = (t) => {
      const n = { ...__n }, h = performance.memory?.usedJSHeapSize ?? 0;
      if (prev && g.state === 'playing') __f.push({ ms: +(t - prev).toFixed(1), at: +t.toFixed(0), t: +g.session.t.toFixed(2), render: +render.toFixed(1), link: n.link - n0.link, tex: n.tex - n0.tex, texMB: +(n.texMB - n0.texMB).toFixed(2), buf: n.buf - n0.buf, bufMB: +(n.bufMB - n0.bufMB).toFixed(2), heapMB: +((h - heap) / 1e6).toFixed(1), scale: R.stats.renderScale, ev: ev.join() });
      prev = t; n0 = n; heap = h; render = 0; ev = []; requestAnimationFrame(loop);
    }; requestAnimationFrame(loop);
  });
  await page.waitForFunction(() => __skyrift.state !== 'playing', { timeout: 110000 }).catch(() => {});
  const f = await page.evaluate(() => __f), long = await page.evaluate(() => __long), s = f.map((x) => x.ms).sort((a, b) => a - b);
  console.log(`frames ${f.length}  p50 ${s[s.length >> 1]}  p95 ${s[Math.floor(s.length * 0.95)]}  p99 ${s[Math.floor(s.length * 0.99)]}  worst ${s.at(-1)}  over 25 ms: ${s.filter((x) => x > 25).length}`);
  for (const x of [...f].sort((a, b) => b.ms - a.ms).slice(0, 10)) console.log(JSON.stringify(x));
  const sum = (k) => f.reduce((a, x) => a + x[k], 0);
  console.log(`during the run: ${sum('link')} shaders linked, ${sum('tex')} texture uploads (${sum('texMB').toFixed(1)} MB); frames with either: ${f.filter((x) => x.link || x.tex).slice(0, 12).map((x) => `t=${x.t} link ${x.link} tex ${x.tex} ${x.ms} ms`).join(' | ')}`);
  console.log('long tasks', JSON.stringify(long.filter((x) => x[1] > 25).map((x) => x.map(Math.round))));
} finally { await browser.close(); }
