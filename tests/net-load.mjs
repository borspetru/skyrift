// A full room on one PC: five made-up friends fly beside a simulated player. Frame times against flying alone, at 1080p.
// node tests/net-load.mjs [course]      under a minute, runs alone, needs no internet
import { launch, openPage } from '../tools/browser.mjs';
const course = process.argv[2] ?? 'neon-city';
const b = await launch({ width: 1920, height: 1080, exclusive: true });
try {
  const p = await openPage(b, 'http://localhost:5173/');
  await p.waitForFunction(() => window.__skyrift?.state === 'title', { timeout: 90000 });
  await p.evaluate(async (course) => {
    const { SimulatedPlayer, PROFILES } = await import('/tests/autopilot-pilot.mjs'), { Room } = await import('/src/net/Room.js'), { encodePose, makePose, PROTOCOL } = await import('/src/net/protocol.js');
    const g = __skyrift; g.save.tutorialDone = true; g.save.isUnlocked = () => true;
    let pilot = null, tick = null, want = null; const real = g.input.update.bind(g.input);
    g.input.update = (...a) => { const r = real(...a); if (g.state !== 'playing' || !g.session) { pilot = null; return r; }
      if (!pilot) { pilot = new SimulatedPlayer(g.course.path, g.course, PROFILES.clean); tick = null; }
      const now = Math.round(g.session.t * 120), n = tick === null ? 1 : Math.max(0, Math.min(30, now - tick)); tick = now;
      for (let k = 0; k < n; k++) want = pilot.update(g.flight); if (want) Object.assign(g.input.state, { steerX: want.steerX, steerY: want.steerY, tuck: want.tuck }); return r; };
    window.__fr = []; window.__cost = []; let prev = 0; const loop = (t) => { if (g.state === 'playing' && g.session?.t > 1) __fr.push(t - prev); prev = t; requestAnimationFrame(loop); }; requestAnimationFrame(loop);
    const up = g.online.update.bind(g.online); g.online.update = (dt) => { const t = performance.now(); up(dt); if (g.online.racing) __cost.push(performance.now() - t); };
    window.__fill = async () => {
      const link = { onpeer: null, close() {} }, room = new Room({ bus: g.bus, link, code: 'TESTS', host: true, me: { name: 'Me' }, course: { courseId: course, mode: 'time' } });
      const { Remotes } = await import('/src/net/Remotes.js'), { Pilot } = await import('/src/flight/Pilot.js');
      g.online.remotes ??= new Remotes({ scene: g.renderer.scene, create: () => { const x = new Pilot({ assets: g.assets, materials: g.renderer.materials }); g.renderer.materials.adopt(x.object3D); return x; } });
      g.online.room = g.ui.room = room; room.onpose = (q) => g.online.remotes.receive(q); setInterval(() => room.update(), 400);
      const suits = ['suit-glacier', 'suit-canopy', 'suit-aurora', 'suit-gilded', 'suit-nocturne'];
      suits.forEach((suit, i) => {
        const pose = makePose(), peer = { send(m) { if (m.k === 'ping') peer.onmessage({ k: 'pong', n: m.n }); if (m.k === 'launch') setTimeout(() => peer.onmessage({ k: 'ready', round: m.round }), 500); }, sendPose() {}, close() {} };
        link.onpeer(peer); peer.onmessage({ k: 'hello', v: PROTOCOL, name: ['Mia', 'Leo', 'Ștefan', 'Noor', 'Kai'][i], suit });
        const side = [-6, 6, -11, 11, 0][i], ahead = [8, 11, 20, 26, 34][i];
        setInterval(() => { const v = g.view; if (g.state !== 'playing') return; const s = Math.sin(v.yaw), c = Math.cos(v.yaw); pose.t = performance.now() / 1000; pose.round = room.round;
          pose.pos = [v.pos.x + c * side - s * ahead, v.pos.y + Math.sin(pose.t + i) * 2, v.pos.z - s * side - c * ahead]; v.vel.toArray(pose.vel); v.quat.toArray(pose.quat); pose.steerX = v.steerX; pose.tuck = v.tuck; pose.ring = g.session.ringIndex; pose.gap = 100 + i;
          const at = pose.t % 5; pose.trick = at < 1.1 ? (i % 2 ? 'twist' : 'backflip') : null; pose.trickTime = at; peer.onpose(encodePose(pose)); }, 33);
      });
      room.launch();
    };
  }, course);
  const at = (t) => p.waitForFunction((x) => __skyrift.state === 'playing' && __skyrift.session.t >= x, { timeout: 60000, polling: 50 }, t);
  const say = async (n) => console.log(n, await p.evaluate(() => { const q = (a, k) => a[Math.min(a.length - 1, Math.floor(a.length * k))]?.toFixed(1), f = __fr.splice(0).slice(3).sort((a, b) => a - b), c = __cost.splice(0).sort((a, b) => a - b), s = __skyrift.renderer.stats; return `frames ${f.length} p50 ${q(f, 0.5)} p95 ${q(f, 0.95)} p99 ${q(f, 0.99)} worst ${q(f, 1)} | gpu ${s.gpuMs.toFixed(1)} ms scale ${s.renderScale} | friends cost p50 ${q(c, 0.5)} p95 ${q(c, 0.95)} ms`; }));
  await p.evaluate((c) => __skyrift.bus.emit('cmd:play', { courseId: c, mode: 'time' }), course); await at(11); await say('alone:    ');
  await p.evaluate(() => { __skyrift.toMenu('title'); }); await p.evaluate(() => __fill()); await at(11); await say('5 friends:');
  // What a part of the friends costs: node tests/net-load.mjs neon-city --parts
  const each = (f) => `__skyrift.online.remotes.bodies.forEach(${f})`;
  const parts = [
    ['no shadows:', each('(b) => b.pilot.object3D.traverse((o) => { o.castShadow = false; })')],
    ['no trails: ', each('(b) => { b.pilot.trails.left.mesh.visible = b.pilot.trails.right.mesh.visible = false; }')],
    ['not drawn: ', '(() => { const r = __skyrift.online.remotes, u = r.update.bind(r); r.update = (...a) => { u(...a); r.hide(); }; })()'],
  ];
  if (process.argv.includes('--parts')) for (const [name, code] of parts) {
    await p.evaluate(code); await p.evaluate(() => new Promise((r) => setTimeout(() => { __fr.length = __cost.length = 0; setTimeout(r, 4000); }, 400))); await say(name);
  }
  await p.waitForFunction(() => performance.now() / 1000 % 5 > 0.45 && performance.now() / 1000 % 5 < 0.6, { polling: 20 }); await p.screenshot({ path: `shots/net-load-${course}.jpg`, type: 'jpeg', quality: 88 });
  console.log('problems:', p.problems.length ? [...new Set(p.problems)].slice(0, 6) : 'none');
} finally { await b.close(); }
