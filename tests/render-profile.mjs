// CPU profile of the real game while the autopilot flies, alone on the machine.
// node tests/render-profile.mjs [courseId] [seconds] [preset]
import { launch, openPage } from '../tools/browser.mjs';
const [course = 'cloud-gardens', seconds = '20', preset] = process.argv.slice(2);
const browser = await launch({ width: 1920, height: 1080, exclusive: true });
try {
  const page = await openPage(browser);
  await page.goto('http://localhost:5173/', { waitUntil: 'load' });
  await page.waitForFunction(() => ['title', 'error'].includes(window.__skyrift?.state), { timeout: 90000 });
  await page.evaluate((c, p) => { const g = __skyrift; g.save.tutorialDone = true; if (p) g.save.setSetting?.('preset', p); g.bus.emit('cmd:play', { courseId: c, mode: 'time' }); }, course, preset);
  await page.waitForFunction(() => ['playing', 'error'].includes(__skyrift.state), { timeout: 90000 });
  await page.evaluate(async () => {
    const { SimulatedPlayer, PROFILES } = await import('/tests/autopilot-pilot.mjs');
    const g = __skyrift, pilot = new SimulatedPlayer(g.course.path, g.course, PROFILES.clean); let tick = null;
    const real = g.input.update?.bind(g.input);
    // Drives the input state directly: this measures cost, not the controller code
    if (real) g.input.update = (...a) => { const r = real(...a); if (g.state === 'playing' && g.session) { const now = Math.round(g.session.t * 120), n = tick === null ? 1 : Math.max(0, Math.min(30, now - tick)); tick = now; let i; for (let k = 0; k < n; k++) i = pilot.update(g.flight); if (i) window.__in = i; if (window.__in) Object.assign(g.input.state, { steerX: __in.steerX, steerY: __in.steerY, boost: __in.boost, tuck: __in.tuck }); } return r; };
    window.__f = []; let prev = 0; const loop = (t) => { if (prev && g.state === 'playing') __f.push([t - prev, g.renderer.stats.cpuMs, g.renderer.stats.gpuMs, g.renderer.stats.renderScale]); prev = t; requestAnimationFrame(loop); }; requestAnimationFrame(loop);
  });
  await new Promise((r) => setTimeout(r, 4000)); // past the start
  const cdp = await page.createCDPSession();
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
  await page.evaluate(() => { __f.length = 0; }); await cdp.send('Profiler.start');
  await new Promise((r) => setTimeout(r, Number(seconds) * 1000));
  const { profile } = await cdp.send('Profiler.stop');
  const f = await page.evaluate(() => __f), ms = f.map((x) => x[0]).sort((a, b) => a - b), mean = (i) => (f.reduce((a, x) => a + x[i], 0) / f.length).toFixed(1);
  console.log(`frames ${f.length}  p50 ${ms[ms.length >> 1].toFixed(1)}  p95 ${ms[Math.floor(ms.length * 0.95)].toFixed(1)}  cpuMs ${mean(1)}  gpuMs ${mean(2)}  scale ${mean(3)}  state ${await page.evaluate(() => __skyrift.state)} t=${await page.evaluate(() => __skyrift.session?.t.toFixed(1))}`);
  const self = new Map(), total = new Map(), byId = new Map(profile.nodes.map((n) => [n.id, n])), parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const name = (n) => `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop().split('?')[0]}:${n.callFrame.lineNumber + 1}`;
  profile.samples.forEach((id, i) => {
    const dt = (profile.timeDeltas[i] ?? 0) / 1000; let n = byId.get(id); self.set(name(n), (self.get(name(n)) ?? 0) + dt);
    const seen = new Set(); while (n) { const k = name(n); if (!seen.has(k)) { seen.add(k); total.set(k, (total.get(k) ?? 0) + dt); } n = byId.get(parent.get(n.id)); }
  });
  const top = (m, k) => [...m].sort((a, b) => b[1] - a[1]).slice(0, k).map(([n, t]) => `  ${(t / f.length).toFixed(2)} ms/frame  ${n}`).join('\n');
  console.log('SELF\n' + top(self, 28)); console.log('TOTAL\n' + top(total, 45));
} finally { await browser.close(); }
