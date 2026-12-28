// node tests/course-browser.mjs <courseId>
// Checks what only a browser can show: the same run gives the same time as in Node, and loading/disposing does not leak.
import { launch, openPage } from '../tools/browser.mjs';
import { loadCourse } from '../src/courses/CourseRuntime.js';
import { headlessAssets } from './autopilot-assets.mjs';
import { flyCourse } from './autopilot.mjs';

const id = process.argv[2] ?? 'cloud-gardens';
console.warn = () => {};
const node = flyCourse(await loadCourse(id, { assets: await headlessAssets() }), { profile: 'fast' });
const browser = await launch({ width: 960, height: 540 });
try {
  const page = await openPage(browser, `http://localhost:5173/tests/course.html?course=${id}&still`);
  await page.waitForFunction('window.__ready || window.__failed', { timeout: 100000 });
  const r = await page.evaluate(async (cid) => {
    const [{ Session }, { FlightModel }, { EventBus }, { PROFILES, SimulatedPlayer }, { loadCourse: load }] = await Promise.all(
      ['/src/modes/Session.js', '/src/flight/FlightModel.js', '/src/core/events.js', '/tests/autopilot-pilot.mjs', '/src/courses/CourseRuntime.js'].map((u) => import(u)));
    await window.__view.shoot({ s: 0 }); // stops the page's own drawing
    const { course, renderer } = window.__view, flight = new FlightModel();
    const session = new Session({ bus: new EventBus(), course, flight, mode: 'time' }), player = new SimulatedPlayer(course.path, course, PROFILES.fast);
    let steps = 0; const t0 = performance.now();
    while (session.state !== 'finished' && session.t < 300) { session.step(1 / 120, player.update(flight)); steps++; }
    const stepMs = (performance.now() - t0) / steps;
    const gl = renderer.webgl ?? renderer.renderer, mem = [];
    const count = () => ({ geometries: gl.info.memory.geometries, textures: gl.info.memory.textures });
    let current = course;
    for (let i = 0; i < 3; i++) {
      renderer.setCourse(null); current.dispose();
      current = await load(cid, { assets: current.assets, materials: renderer.materials, fx: renderer.fx, quality: { preset: 'high' } });
      renderer.setCourse(current); window.__view.course = current;
      renderer.camera.position.set(0, 604, 8); renderer.camera.lookAt(0, 580, -140); renderer.camera.updateMatrixWorld();
      for (let k = 0; k < 4; k++) { current.update(1 / 60, k / 60, renderer.camera); renderer.render(1 / 60, { ...flight.state }); await new Promise((f) => requestAnimationFrame(f)); }
      mem.push(count());
    }
    return { time: session.result?.time, crashes: session.crashes, stepMs, mem, live: renderer.materials?.live?.size };
  }, id);
  console.log(`node ${node.time}  browser ${r.time}  ${node.time === r.time ? 'identical' : Math.abs(node.time - r.time) < 1e-6 ? `same to a microsecond (engines round differently: ${Math.abs(node.time - r.time).toExponential(1)} s)` : 'DIFFERENT'}; ${r.stepMs.toFixed(4)} ms per full simulation step`);
  console.log('after each reload:', JSON.stringify(r.mem), 'live materials', r.live);
  const real = page.problems.filter((p) => !/favicon|404|X3595|X4000|gradient/.test(p));
  if (real.length) console.log('problems:', [...new Set(real)].slice(0, 8).join('\n'));
  if (node.time !== r.time || r.mem[2].geometries > r.mem[1].geometries) process.exitCode = 1;
} finally { await browser.close(); }
