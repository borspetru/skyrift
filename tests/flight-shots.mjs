// Screenshots of the pilot and cameras. Usage: node tests/flight-shots.mjs [assets | raw=<model url>] [name-filter]
import { launch, openPage, ROOT } from '../tools/browser.mjs';
const useAssets = process.argv.includes('assets');
const filter = process.argv.slice(2).find((a) => a !== 'assets' && !a.startsWith('raw='));
const raw = process.argv.find((a) => a.startsWith('raw='));
const shots = {
  cruise: { seconds: 2, control: { steerX: 0 } },
  'bank-right': { speed: 45, seconds: 0.9, control: { steerX: 1 } },
  dive: { seconds: 2.4, control: { steerY: -0.7 } },
  tuck: { speed: 55, seconds: 1.2, control: { tuck: 1 }, pitch: -0.4 },
  climb: { speed: 60, seconds: 0.8, control: { steerY: 1 } },
  boost: { speed: 60, seconds: 1.2, control: { boost: true } },
  first: { speed: 45, seconds: 1, first: true },
  'first-bank': { speed: 45, seconds: 0.8, first: true, control: { steerX: -1 } },
  'look-left': { seconds: 1, control: { lookX: -0.6 } },
  'pose-behind': { seconds: 1, orbit: { from: [0, 1.1, 3.4] } },
  'pose-side': { seconds: 1, orbit: { from: [3.6, 0.35, 0.1] } },
  'pose-top': { seconds: 1, orbit: { from: [0.01, 3.8, 0.4] } },
  'pose-front': { seconds: 1, orbit: { from: [1.4, 0.5, -3.2] } },
  'pose-below': { seconds: 1, orbit: { from: [0.8, -2.6, -2.2] } },
  'pose-tuck': { speed: 50, seconds: 1, control: { tuck: 1 }, orbit: { from: [1.9, 1.5, 2.4] } },
  'pose-turn': { speed: 50, seconds: 0.8, control: { steerX: 1 }, orbit: { from: [0, 1.6, 3.2] } },
  'pose-climb': { speed: 60, seconds: 0.6, control: { steerY: 1 }, orbit: { from: [3.2, 0.8, 1.4] } },
  'crash-1': { speed: 60, seconds: 0.5, crash: 0.12, orbit: { from: [1.6, 1.4, 3] } },
  'crash-2': { speed: 60, seconds: 0.5, crash: 0.35, orbit: { from: [1.6, 1.4, 3] } },
  'crash-3': { speed: 60, seconds: 0.5, crash: 0.7, orbit: { from: [1.6, 1.4, 3] } },
  'crash-chase': { speed: 60, seconds: 0.5, crash: 0.5 },
  'crash-back': { speed: 60, seconds: 0.5, crash: 0.8, after: 0.15, orbit: { from: [1.6, 1.4, 3] } },
  'crash-over': { speed: 60, seconds: 0.5, crash: 0.8, after: 0.7, orbit: { from: [1.6, 1.4, 3] } },
  'flip-set': { speed: 55, pitch: 0.45, seconds: 0.5, trick: 'backflip', at: 0.2, control: { steerY: 0.6 }, orbit: { from: [3.6, 0.3, 0] } },
  'flip-tuck': { speed: 55, pitch: 0.45, seconds: 0.5, trick: 'backflip', at: 0.55, control: { steerY: 0.6 }, orbit: { from: [3, 0.3, 0] } },
  'flip-open': { speed: 55, pitch: 0.45, seconds: 0.5, trick: 'backflip', at: 0.85, control: { steerY: 0.6 }, orbit: { from: [3.6, 0.3, 0] } },
  'twist-thin': { speed: 50, seconds: 0.6, trick: 'twist', at: 0.36, control: { steerX: 1 }, orbit: { from: [-2.6, 0.8, -1.4] } },
  'flip-chase': { speed: 55, pitch: 0.45, seconds: 0.5, trick: 'backflip', at: 0.6, control: { steerY: 0.6 } },
  'flip-first': { speed: 55, pitch: 0.45, seconds: 0.5, trick: 'backflip', at: 0.5, control: { steerY: 0.6 }, first: true },
  ghost: { seconds: 1, ghost: true },
};
const browser = await launch({ width: 1280, height: 720 });
try {
  const page = await openPage(browser, `http://localhost:5173/tests/flight.html?manual${useAssets ? '&assets' : ''}${raw ? `&raw=${encodeURIComponent(raw.slice(4))}` : ''}`);
  await page.waitForFunction('window.simReady', { timeout: 20000 }).catch((e) => { throw new Error([e.message, ...page.problems].join('\n')); });
  console.log('pilot source:', await page.evaluate(() => sim.pilot.source));
  for (const [name, o] of Object.entries(shots)) {
    if (filter && !name.includes(filter)) continue;
    await page.evaluate((o) => {
      if ((sim.rig.mode === 'first') !== !!o.first) { sim.rig.toggle(); sim.pilot.setFirstPerson(!!o.first); }
      sim.reset({ speed: o.speed ?? 32, pitch: o.pitch ?? 0 });
      sim.orbit = o.orbit ?? null;
      sim.ghost.setVisible(!!o.ghost);
      sim.pilot.setCrashed(false);
      sim.cancelTrick();
      sim.run(o.seconds, o.control ?? null);
      if (o.trick) { sim.trick(o.trick); sim.run(o.at, o.control ?? null, 120); }
      if (o.crash) sim.crash(o.crash);
      if (o.after) { sim.respawn({ speed: 45 }); sim.run(o.after); }
      if (o.ghost) {
        sim.ghost.setPose(sim.view.pos.clone().add(new sim.THREE.Vector3(-3, 0.5, -8)), sim.view.quat, 0);
        sim.draw();
      }
    }, o);
    await page.screenshot({ path: `${ROOT}/shots/flight-${name}.jpg`, type: 'jpeg', quality: 88 });
  }
  if (page.problems.length) console.log('PROBLEMS\n' + [...new Set(page.problems)].join('\n'));
} finally { await browser.close(); }
