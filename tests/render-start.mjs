// How smoothly does a course start? Presses Play in the real game and records every frame from the loading screen, through the
// countdown, to the first ten seconds of flight, then the same for a restart. Slow frames are listed with what happened in them.
// node tests/render-start.mjs [courseId] [--cpu] [--shots prefix] [--seconds 10] [--url U]    (one course takes well under a minute)
//   --cpu    also takes a CPU profile and names the functions that filled the slow frames (the profiler itself costs a little)
//   --shots  writes shots/<prefix>-<course>-{first,go,2s}.jpg; do not combine with measuring, a screenshot causes hitches
import path from 'node:path';
import { launch, openPage, ROOT } from '../tools/browser.mjs';

const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args[i + 1]; };
const course = args[0] && !args[0].startsWith('--') ? args[0] : 'cloud-gardens';
const seconds = Number(opt('seconds', 10)), cpu = args.includes('--cpu'), shots = opt('shots', null), base = opt('url', 'http://localhost:5173/');

const browser = await launch({ width: 1920, height: 1080, exclusive: true });
try {
  const page = await openPage(browser);
  await page.evaluateOnNewDocument(() => {
    // Counts what is handed to the graphics card, frame by frame
    const n = window.__n = { link: 0, tex: 0, texMB: 0, buf: 0, bufMB: 0, rt: 0, read: 0 }, P = WebGL2RenderingContext.prototype;
    const wrap = (name, fn) => { const o = P[name]; P[name] = function (...a) { fn(a); return o.apply(this, a); }; };
    wrap('linkProgram', () => n.link++); wrap('readPixels', () => n.read++);
    for (const k of ['texImage2D', 'texSubImage2D', 'texStorage2D', 'texImage3D']) wrap(k, (a) => {
      const d = a.at(-1), mb = (d?.byteLength ?? (d?.width ? d.width * d.height * 4 : 0)) / 1e6;
      if (mb) { n.tex++; n.texMB += mb; } else n.rt++;
    });
    for (const k of ['bufferData', 'bufferSubData']) wrap(k, (a) => { n.buf++; const d = a[k === 'bufferData' ? 1 : 2]; n.bufMB += (d?.byteLength ?? 0) / 1e6; });
  });
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForFunction(() => ['title', 'error'].includes(window.__skyrift?.state), { timeout: 90000 });
  await new Promise((r) => setTimeout(r, 1500));
  await page.evaluate(async () => {
    const { SimulatedPlayer, PROFILES } = await import('/tests/autopilot-pilot.mjs');
    const g = __skyrift, R = g.renderer, W = window, spent = { update: 0, render: 0, fly: 0 };
    let pilot = null, tick = null, wanted = null, events = [];
    g.save.tutorialDone = true;
    const timed = (o, name, key) => { const f = o[name].bind(o); o[name] = (...a) => { const t = performance.now(); try { return f(...a); } finally { spent[key] += performance.now() - t; } }; };
    timed(R, 'render', 'render'); timed(g.ui, 'update', 'update');
    const real = g.input.update.bind(g.input);
    g.input.update = (...a) => {
      const r = real(...a), t = performance.now();
      if (g.state !== 'playing' || !g.session) { pilot = null; return r; }
      if (!pilot) { pilot = new SimulatedPlayer(g.course.path, g.course, PROFILES.clean); tick = null; }
      const now = Math.round(g.session.t * 120), n = tick === null ? 1 : Math.max(0, Math.min(30, now - tick)); tick = now;
      for (let k = 0; k < n; k++) wanted = pilot.update(g.flight);
      if (wanted) Object.assign(g.input.state, { steerX: wanted.steerX, steerY: wanted.steerY, tuck: wanted.tuck });
      spent.fly += performance.now() - t;
      return r;
    };
    for (const e of ['run:start', 'run:ring', 'run:crash']) g.bus.on(e, () => events.push(e));
    const warm = R.warmUp.bind(R); R.warmUp = async (...a) => { events.push('warm'); W.__steps.push(['warm-up', performance.now()]); const r = await warm(...a); W.__steps.push(['warmed', performance.now()]); return r; };
    const progress = g.ui.setProgress.bind(g.ui); W.__steps = []; g.ui.setProgress = (p, l) => { if (l && l !== W.__label) W.__steps.push([W.__label = l, performance.now()]); progress(p, l); };
    W.__loaf = [];
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) W.__loaf.push({ t: e.startTime, ms: e.duration, layout: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0 }); }).observe({ type: 'long-animation-frame' }); } catch {}
    W.__f = []; let prev = 0, n0 = { ...__n }, heap = performance.memory.usedJSHeapSize;
    const loop = (t) => {
      const n = { ...__n }, hp = performance.memory.usedJSHeapSize, d = (k) => +(n[k] - n0[k]).toFixed(2);
      // `shown`: the course itself is on screen, no loading screen over it
      if (prev) W.__f.push({ run: W.__run ?? 0, at: t, ms: +(t - prev).toFixed(1), state: g.state, shown: g.state === 'playing' && g.ui.current !== 'loading', t: g.session ? +g.session.t.toFixed(2) : null, render: +spent.render.toFixed(1), hud: +spent.update.toFixed(1), fly: +spent.fly.toFixed(1), link: d('link'), tex: d('tex'), texMB: d('texMB'), bufMB: d('bufMB'), rt: d('rt'), read: d('read'), heapMB: +((hp - heap) / 1e6).toFixed(1), scale: R.stats.renderScale, gpu: +R.stats.gpuMs.toFixed(1), ev: events.join() });
      prev = t; n0 = n; heap = hp; spent.render = spent.update = spent.fly = 0; events = []; requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });

  const cdp = cpu ? await page.createCDPSession() : null;
  if (cpu) {
    await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start');
    // A function that is easy to find in the profile ties its clock to the page's
    await page.evaluate(() => { window.__sync = performance.now(); (function skyriftSync() { const t = performance.now(); while (performance.now() - t < 12); })(); });
  }
  await page.tracing.start({ categories: ['disabled-by-default-devtools.timeline.frame', 'blink.user_timing'] }); // frames that really reached the screen
  const pic = (name) => (shots ? page.screenshot({ path: path.join(ROOT, 'shots', `${shots}-${course}-${name}.jpg`), type: 'jpeg', quality: 88 }) : null);
  const reached = (t) => page.waitForFunction((x) => ['error', 'results'].includes(__skyrift.state) || (__skyrift.state === 'playing' && __skyrift.session.t >= x), { timeout: 60000, polling: 100 }, t);
  await page.evaluate((c) => { __f.length = 0; __steps.length = 0; __loaf.length = 0; window.__run = 1; window.__play = performance.now(); performance.mark('sk-play'); __skyrift.bus.emit('cmd:play', { courseId: c, mode: 'time' }); }, course);
  await page.waitForFunction(() => ['playing', 'error'].includes(__skyrift.state), { timeout: 90000 });
  if (shots) { await reached(-2.8); await pic('first'); await reached(0); await pic('go'); await reached(2); await pic('2s'); }
  await reached(seconds);
  await page.evaluate(() => { window.__run = 2; __skyrift.restart(); });
  await reached(3);
  const trace = JSON.parse(new TextDecoder().decode(await page.tracing.stop())).traceEvents;
  const profile = cpu ? (await cdp.send('Profiler.stop')).profile : null;
  const r = await page.evaluate(() => ({ f: __f, steps: __steps, loaf: __loaf, play: __play, sync: window.__sync, state: __skyrift.state, warm: __skyrift.renderer.warmth?.timing, missed: __skyrift.renderer.warmth?.missed, programs: __skyrift.renderer.webgl.info.programs.length, mem: { ...__skyrift.renderer.webgl.info.memory }, timing: __skyrift.course?.timing }));

  // The loading screen moves on the browser's own compositor thread, so it can run on while the page is busy: count its frames
  const mark = trace.find((e) => e.name === 'sk-play')?.ts, swaps = trace.filter((e) => e.name === 'Swap' && e.ph === 'e').map((e) => (e.ts - mark) / 1000 + r.play).sort((a, b) => a - b);
  const screen = (from, to) => { const at = swaps.filter((t) => t >= from && t <= to), gaps = [from, ...at].map((t, i, l) => (l[i + 1] ?? to) - t); return `${at.length} frames in ${((to - from) / 1000).toFixed(1)} s, longest standstill ${Math.round(Math.max(...gaps))} ms, over 50/100/250 ms: ${[50, 100, 250].map((ms) => gaps.filter((g) => g > ms).length).join('/')}`; };
  const sum = (f) => { const s = f.map((x) => x.ms).sort((a, b) => a - b), over = (ms) => s.filter((x) => x > ms).length; return s.length ? `frames ${s.length}, p50 ${s[s.length >> 1]}, p95 ${s[Math.floor(s.length * 0.95)]}, worst ${s.at(-1)} ms, over 25/33/50 ms: ${over(25)}/${over(33.4)}/${over(50)}` : 'none'; };
  const first = r.f.filter((x) => x.run === 1), start = first.findIndex((x) => x.shown);
  const loading = first.slice(0, start), shown = first.slice(start);
  console.log(`== ${course} (${r.state}) ==`);
  console.log(`loading: ${((shown[0].at - r.play) / 1000).toFixed(2)} s; main thread blocked over 50 ms ${loading.filter((x) => x.ms > 50).length} times, ${Math.round(loading.filter((x) => x.ms > 50).reduce((a, x) => a + x.ms, 0))} ms in all, longest ${Math.max(0, ...loading.map((x) => x.ms))} ms; build ${JSON.stringify(r.timing)}, warm-up ${JSON.stringify(r.warm)}`);
  console.log('steps: ' + r.steps.map(([l, t]) => `${l} ${((t - r.play) / 1000).toFixed(2)}`).join(', '));
  if (shown[0].at > r.play) console.log(`loading on screen: ${screen(r.play, shown[0].at)}`);
  console.log(`run on screen:     ${screen(shown[0].at, shown.at(-1).at)}`);
  console.log('countdown:  ' + sum(shown.filter((x) => x.t < 0)));
  console.log(`first ${seconds} s: ` + sum(shown.filter((x) => x.t >= 0)));
  console.log('restart:    ' + sum(r.f.filter((x) => x.run === 2)));
  console.log(`render scale at the end ${shown.at(-1).scale}, gpu ${shown.at(-1).gpu} ms, memory ${JSON.stringify(r.mem)}, shaders ${r.programs}, not foreseen by the warm-up: ${JSON.stringify(r.missed)}`);

  const spans = [...loading.map((x) => ({ ...x, part: 'loading' })), ...shown.map((x) => ({ ...x, part: 'run' })), ...r.f.filter((x) => x.run === 2).map((x) => ({ ...x, part: 'restart' }))];
  const slow = [...spans.filter((x) => x.part === 'loading').sort((a, b) => b.ms - a.ms).slice(0, 8), ...spans.filter((x) => x.part !== 'loading' && x.ms > 25).sort((a, b) => b.ms - a.ms).slice(0, 12)].sort((a, b) => a.at - b.at);
  let named = () => '';
  if (profile) {
    const nodes = new Map(profile.nodes.map((n) => [n.id, n])), parent = new Map();
    for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
    let t = profile.startTime; const samples = profile.samples.map((id, i) => ({ id, t: (t += profile.timeDeltas[i]) / 1000, dt: profile.timeDeltas[i] / 1000 }));
    const label = (n) => `${n.callFrame.functionName || 'anonymous'}@${n.callFrame.url.split('/').at(-1).split('?')[0]}:${n.callFrame.lineNumber + 1}`;
    const mark = samples.find((s) => nodes.get(s.id).callFrame.functionName === 'skyriftSync'), shift = mark ? mark.t - r.sync : 0;
    named = (x) => {
      const self = new Map(), total = new Map();
      for (const s of samples) {
        const at = s.t - shift; if (at < x.at - x.ms || at > x.at) continue;
        const seen = new Set(); self.set(label(nodes.get(s.id)), (self.get(label(nodes.get(s.id))) ?? 0) + s.dt);
        for (let id = s.id; id; id = parent.get(id)) { const l = label(nodes.get(id)); if (!seen.has(l)) { seen.add(l); total.set(l, (total.get(l) ?? 0) + s.dt); } }
      }
      const top = (m, k) => [...m].filter(([l]) => !/^\(root|^\(program/.test(l) || m === self).sort((a, b) => b[1] - a[1]).slice(0, k).map(([l, v]) => `${l} ${v.toFixed(0)}`).join(', ');
      return `\n     self:  ${top(self, 7)}\n     total: ${top(total, 14)}`;
    };
  }
  console.log('slow frames (time since Play; the work listed was done just before the frame):');
  for (const { at, run, state, shown: s, ...x } of slow) {
    const lf = r.loaf.find((l) => Math.abs(l.t + l.ms - at) < 40 || (l.t < at && l.t + l.ms > at - x.ms / 2));
    console.log(`  ${((at - r.play) / 1000).toFixed(2)} ${Object.entries(x).filter(([, v]) => v !== 0 && v !== '').map(([k, v]) => `${k} ${v}`).join(', ')}${lf ? `, layout ${lf.layout.toFixed(0)}` : ''}${named({ at, ms: x.ms })}`);
  }
  console.log('problems:', page.problems.length ? [...new Set(page.problems)].slice(0, 8).join('\n') : 'none');
} finally { await browser.close(); }
