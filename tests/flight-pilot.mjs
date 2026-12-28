// Browser checks of the pilot with the real model and with the fallback body. Run: node tests/flight-pilot.mjs
import assert from 'node:assert/strict';
import { launch, openPage } from '../tools/browser.mjs';
const browser = await launch({ width: 960, height: 540 });
let failed = 0;
try {
  for (const [query, source] of [['&assets', 'gltf'], ['', 'stand-in']]) {
    const page = await openPage(browser, `http://localhost:5173/tests/flight.html?manual${query}`);
    await page.waitForFunction('window.simReady', { timeout: 60000 });
    const r = await page.evaluate(async () => {
      const { pilot, view, THREE } = sim, out = { source: pilot.source };
      const j = (n) => pilot.rig.joint(n).toArray();
      const pose = (control, seconds = 1, start = {}) => { sim.reset({ speed: 45, ...start }); sim.run(seconds, control); return { hr: j('handR'), hl: j('handL'), fr: j('footR'), fl: j('footL'), head: j('head') }; };
      out.cruise = pose({}); out.tuck = pose({ tuck: 1 }); out.right = pose({ steerX: 1 }); out.left = pose({ steerX: -1 });
      // Where the bones really are on the GPU side, compared with the tracked joints.
      sim.scene.updateMatrixWorld(true);
      const real = new THREE.Vector3().setFromMatrixPosition(pilot.rig.bones.handR.matrixWorld);
      out.error = real.distanceTo(pilot.body.localToWorld(pilot.rig.joint('handR').clone()));
      const slot = (n) => { let c; pilot.model.traverse((o) => { for (const m of [o.material ?? []].flat()) if (m.name === n) c = m.color.getHexString(); }); return c; };
      pilot.setStyle({ suit: '#2060ff', trail: '#00ff88' }); out.blue = slot('suit_main');
      pilot.setStyle({ suit: 0xff2020 }); out.red = slot('suit_main'); out.canStyleTwice = out.blue !== out.red;
      const helmets = []; pilot.model.traverse((o) => { if (o.isMesh && /helmet|visor/i.test(o.name)) helmets.push(o); });
      pilot.setFirstPerson(true); out.hidden = helmets.length > 0 && helmets.every((o) => !o.visible);
      pilot.setFirstPerson(false); out.shown = helmets.every((o) => o.visible) && pilot.rig.bones.head.scale.x === 1;
      const finite = () => pilot.wingsuit.panels.every((p) => p.position.every(Number.isFinite) && p.normal.every(Number.isFinite));
      pilot.update(0, view); out.finite = finite();
      sim.reset({ speed: 14, pitch: 1.2 }); sim.run(4, { steerY: 1 }); out.finiteStall = finite();
      // Crash: limp and moving, bones at their proper length, fabric finite, and back to the flying pose afterwards.
      const len = () => ['L', 'R'].flatMap((s) => [['upperArm', 'foreArm'], ['foreArm', 'hand'], ['thigh', 'shin'], ['shin', 'foot']].map(([a, b]) => pilot.rig.joint(a + s).distanceTo(pilot.rig.joint(b + s))));
      const cruise = () => { sim.reset({ speed: 45 }); sim.run(1.5); return ['handL', 'handR', 'footL', 'footR'].map((n) => pilot.rig.joint(n).clone()); };
      const calm = cruise(), size = len(), off = [], moves = [];
      let before = null; out.stretch = 0; out.finiteCrash = true;
      for (let i = 0; i < 16; i++) {
        sim.crash(0.05);
        const at = ['handL', 'handR', 'footL', 'footR'].map((n) => pilot.rig.joint(n).clone());
        off.push(Math.max(...at.map((p, k) => p.distanceTo(calm[k]))));
        if (before) moves.push(Math.max(...at.map((p, k) => p.distanceTo(before[k]))));
        before = at;
        out.stretch = Math.max(out.stretch, ...len().map((l, k) => Math.abs(l - size[k])));
        out.finiteCrash &&= finite();
      }
      out.flail = { early: off[1], most: Math.max(...off), move: Math.max(...moves) };
      sim.respawn({ speed: 45 }); sim.run(0.8);
      out.recovered = Math.max(...['handL', 'handR', 'footL', 'footR'].map((n, k) => pilot.rig.joint(n).distanceTo(calm[k])));
      // A respawn must not draw a trail across the map.
      sim.reset({ speed: 70 }); sim.run(1); sim.flight.state.pos.x += 9; sim.flight.copyState(view); pilot.update(1 / 60, view);
      out.trail = Math.max(...pilot.trails.left.strength.slice(1));
      const g = sim.ghost.object3D; out.ghost = { solid: !g.material.transparent, shadows: g.castShadow, tris: g.geometry.index.count / 3, skinned: !!g.isSkinnedMesh };
      return out;
    });
    const check = (name, fn) => { try { fn(); console.log(`ok   ${source}: ${name}`); } catch (e) { failed++; console.log(`FAIL ${source}: ${name}: ${e.message}`); } };
    check('uses the expected body', () => assert.equal(r.source, source));
    check('prone, head first, right side on the right', () => {
      const c = r.cruise; assert.ok(c.head[2] < -0.3 && c.fr[2] > 0.7, 'head forward, feet back');
      assert.ok(c.hr[0] > 0.6 && c.hl[0] < -0.6 && c.fr[0] > 0.1 && c.fl[0] < -0.1);
      assert.ok(Math.abs(c.hr[0] + c.hl[0]) < 0.05, 'symmetric');
    });
    check('tucking draws the arms in', () => assert.ok(r.tuck.hr[0] < 0.45 && r.tuck.hr[2] > r.cruise.hr[2] + 0.2));
    check('the inside arm drops in a turn', () => assert.ok(r.right.hr[1] < r.right.hl[1] - 0.1 && r.left.hl[1] < r.left.hr[1] - 0.1));
    check('bones are where the fabric expects them', () => assert.ok(r.error < 0.002, `${r.error} m apart`));
    check('style, first person, zero-length frame, stall', () => assert.ok(r.canStyleTwice && r.hidden && r.shown && r.finite && r.finiteStall, JSON.stringify(r)));
    check('crash: goes limp at once, limbs swing, nothing stretches', () => assert.ok(r.flail.early > 0.15 && r.flail.most > 0.4 && r.flail.move > 0.08 && r.stretch < 0.005 && r.finiteCrash, JSON.stringify([r.flail, r.stretch, r.finiteCrash])));
    check('crash: back in the flying pose after the respawn', () => assert.ok(r.recovered < 0.05, `${r.recovered} m off`));
    check('trails restart after a respawn', () => assert.equal(r.trail, 0));
    check('ghost is translucent, unskinned and casts no shadow', () => assert.deepEqual([r.ghost.solid, r.ghost.shadows, r.ghost.skinned], [false, false, false]));
    console.log('     ghost triangles', r.ghost.tris);
    const problems = page.problems.filter((p) => !/404|favicon/.test(p));
    if (problems.length) { failed++; console.log(problems.join('\n')); }
    await page.close();
  }
} finally { await browser.close(); }
process.exitCode = failed ? 1 : 0;
