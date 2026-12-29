// node tests/autopilot.mjs <courseId|all> [--mode time|score] [--shortcut] [--runs 12] [--tries 120] [--quick]
// Flies the real flight model, session and collision world without a renderer. Fails if a course cannot be finished cleanly.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vector3 } from 'three';
import { COURSE_IDS, FIXED_DT, PILOT_RADIUS } from '../src/core/constants.js';
import { EventBus } from '../src/core/events.js';
import { FlightModel } from '../src/flight/FlightModel.js';
import { loadCourse } from '../src/courses/CourseRuntime.js';
import { GuidePath } from '../src/courses/route.js';
import { createRng } from '../src/courses/noise.js';
import { Session } from '../src/modes/Session.js';
import { headlessAssets } from './autopilot-assets.mjs';
import { PROFILES, SimulatedPlayer } from './autopilot-pilot.mjs';

const MAX_TIME = 400;

const NEUTRAL = Object.freeze({ steerX: 0, steerY: 0, tuck: 0, lookX: 0, lookY: 0 });

/** One run. Returns { finished, time, score, crashes, respawns, rings, minClearance, topSpeed, crashSites, splits }. */
export function flyCourse(course, { mode = 'time', profile = 'clean', shortcut = false, seed = 1, line = null, outro = 0 } = {}) {
  const bus = new EventBus(), flight = new FlightModel();
  const guide = line ?? (shortcut && course.shortcuts.length ? GuidePath.withShortcut(course.def.path, course.def.shortcuts[0].path) : course.path);
  const session = new Session({ bus, course, flight, mode });
  const player = new SimulatedPlayer(guide, course, typeof profile === 'string' ? PROFILES[profile] : profile, seed);
  const crashSites = [], missedAt = [];
  let respawns = 0, minClearance = Infinity, minAt = null;
  bus.on('run:crash', (e) => crashSites.push({ pos: e.pos.toArray().map(Math.round), t: +session.t.toFixed(2), ring: session.ringIndex }));
  bus.on('run:respawn', () => { player.reset(); player.s = guide.project(flight.state.pos); });
  const p = new Vector3();
  let past = 0;
  while (session.state !== 'finished' && session.t < MAX_TIME) {
    session.step(FIXED_DT, player.update(flight));
    if (session.state !== 'running') continue;
    p.copy(flight.state.pos);
    const near = course.collision.nearest(p, 12, session.t);
    const c = near.distance - PILOT_RADIUS;
    if (c < minClearance) { minClearance = c; minAt = { pos: p.toArray().map(Math.round), t: +session.t.toFixed(1) }; }
    // A person who flies past a ring presses X.
    const ring = course.rings[session.ringIndex];
    if (ring) {
      const ahead = p.sub(ring.center).dot(ring.normal);
      const altAhead = ring.alt ? flight.state.pos.clone().sub(ring.alt.center).dot(ring.alt.normal) : Infinity;
      past = ahead > 12 && altAhead > 12 && guide.project(flight.state.pos, player.s) > guide.project(ring.center) + 10 ? past + FIXED_DT : 0;
      if (past > 0.8) { past = 0; missedAt.push(session.ringIndex); respawns++; session.respawn(); }
    }
  }
  // Hands off after the finish: this is what plays behind the results screen.
  let outroGap = Infinity, outroAt = null, slow = Infinity;
  if (session.state === 'finished') for (let i = 0; i < outro / FIXED_DT; i++) {
    session.step(FIXED_DT, NEUTRAL);
    const c = course.collision.nearest(p.copy(flight.state.pos), 40, session.t).distance - PILOT_RADIUS;
    if (c < outroGap) { outroGap = c; outroAt = { pos: p.toArray().map(Math.round), after: +(i * FIXED_DT).toFixed(1) }; }
    slow = Math.min(slow, flight.state.speed);
  }
  const r = session.result;
  return {
    outroGap, outroAt, outroSlowest: slow, endPos: flight.state.pos.toArray().map(Math.round),
    finished: !!r, time: r?.time ?? Infinity, score: r?.score ?? 0, crashes: session.crashes, respawns, rings: session.ringIndex, total: course.rings.length,
    minClearance, minAt, topSpeed: session.topSpeed, crashSites, missedAt, splits: Array.from(session.splits), nearMisses: r?.nearMisses ?? 0, maxCombo: r?.maxCombo ?? 0,
  };
}

/**
 * Practises score attack the way a player would: swerve a little closer to one obstacle at a time, and keep the change
 * only if the whole run is still clean and scores more. Returns the best clean run found.
 */
export function practiseScore(course, tries = 120, base = course.path) {
  const rng = createRng(77), n = Math.floor(base.length / 9) + 1;
  let points = Array.from({ length: n }, (_, i) => base.pointAt(i * 9, new Vector3()));
  const fly = (pts) => { const line = new GuidePath(pts.map((p) => p.toArray())); return flyCourse(course, { mode: 'score', profile: 'fast', line }); };
  let best = fly(points);
  for (let k = 0; k < tries; k++) {
    const i = rng.int(3, n - 4), near = course.collision.nearest(points[i], 34, 0);
    if (!Number.isFinite(near.distance) || near.distance < 1.5) continue;
    const gap = rng.range(1.6, 3.4), width = rng.range(4, 9);
    const push = near.point.clone().sub(points[i]).setLength(1).multiplyScalar(near.distance - gap);
    const trial = points.map((p, j) => { const w = Math.max(0, 1 - Math.abs(j - i) / width); return p.clone().addScaledVector(push, w * w * (3 - 2 * w)); });
    const r = fly(trial);
    if (r.finished && !r.crashes && !r.respawns && r.score > best.score) { best = r; points = trial; }
  }
  return best;
}

/** Static checks a course author wants to know about before flying. */
export function checkLayout(course) {
  const out = [], v = new Vector3(), d = new Vector3();
  const rings = course.rings;
  let prev = course.start.pos;
  for (const r of rings) {
    d.subVectors(r.center, prev); const len = d.length(); d.normalize();
    const hit = course.collision.raycast(prev, d, len);
    if (hit !== null) out.push(`ring ${r.index} is hidden from the ${r.index ? `ring ${r.index - 1}` : 'start'} (blocked after ${hit.toFixed(0)} m of ${len.toFixed(0)})`);
    prev = r.center;
  }
  for (const [name, line] of [['path', course.path], ...[...course.shortcuts, ...course.dares].map((s) => [s.name, s.line])]) {
    let tight = Infinity, at = null;
    for (let s = 0; s < line.length; s += 3) {
      const c = course.collision.distance(line.pointAt(s, v), 30, 0);
      if (c < tight) { tight = c; at = v.toArray().map(Math.round); }
    }
    out.push(`${name}: ${line.length.toFixed(0)} m, tightest static gap ${tight.toFixed(1)} m at ${at}`);
  }
  const cps = rings.filter((r) => r.checkpoint).map((r) => r.index);
  let last = -1; for (const c of [...cps, rings.length]) { if (c - last > 5) out.push(`${c - last} rings between checkpoints before ring ${c}`); last = c; }
  return out;
}

/** Every checkpoint must be a safe place to come back to. */
export function checkRespawns(course, shortcut = false) {
  const bad = [];
  for (const r of course.rings.filter((x) => x.checkpoint)) {
    const bus = new EventBus(), flight = new FlightModel(), session = new Session({ bus, course, flight, mode: 'time' });
    const player = new SimulatedPlayer(course.path, course, PROFILES.clean);
    while (session.state !== 'running') session.step(FIXED_DT, player.input);
    session.checkpoint = r.index; session.ringIndex = r.index + 1; session.respawn();
    player.s = course.path.project(flight.state.pos);
    const until = Math.min(r.index + 3, course.rings.length);
    for (let i = 0; i < 25 / FIXED_DT && session.state !== 'finished' && session.ringIndex < until; i++) session.step(FIXED_DT, player.update(flight));
    if (session.crashes || (session.ringIndex < until && session.state !== 'finished')) bad.push(r.index);
  }
  return bad;
}

const pct = (list, q) => list.slice().sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(q * list.length))];
const fmt = (r) => `${r.finished ? r.time.toFixed(2).padStart(6) + ' s' : '   DNF  '}  rings ${r.rings}/${r.total}  crashes ${r.crashes}  missed ${r.respawns}  min gap ${r.minClearance.toFixed(1)} m  top ${r.topSpeed.toFixed(0)} m/s  score ${r.score}`;

async function main() {
  const warn = console.warn;
  console.warn = (...a) => { if (!/texture set/.test(a[0])) warn(...a); }; // textures do not exist here

  const args = process.argv.slice(2);
  const flag = (n) => args.includes(`--${n}`), value = (n, d) => (flag(n) ? args[args.indexOf(`--${n}`) + 1] : d);
  const which = args.find((a) => !a.startsWith('--') && a !== value('mode') && a !== value('runs') && a !== value('tries')) ?? 'all';
  const defs = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/courses/defs');
  const ids = which === 'all' ? COURSE_IDS.filter((id) => fs.existsSync(path.join(defs, `${id}.js`))) : [which];
  const runs = Number(value('runs', flag('quick') ? 4 : 12)), mode = value('mode', 'time');
  let failed = false;
  for (const id of ids) {
    const assets = await headlessAssets();
    const t0 = performance.now();
    const course = await loadCourse(id, { assets });
    const st = course.collision.stats();
    console.log(`\n=== ${id} (${mode}) === ${st.statics} colliders, ${(st.triangles / 1000).toFixed(0)}k triangles (${(st.placed / 1000).toFixed(0)}k placed), ${st.movers} movers, built in ${(performance.now() - t0).toFixed(0)} ms${assets.missing.size ? `, stand-ins for ${[...assets.missing]}` : ''}`);
    for (const line of checkLayout(course)) console.log(`  ${line}`);
    const bad = checkRespawns(course);
    console.log(`  respawns: ${bad.length ? `UNSAFE at rings ${bad}` : 'all safe'}`);

    const must = [['clean', false], ['fast', false], ['swapped', false], ...(course.shortcuts.length ? [['clean', true], ['fast', true], ['swapped', true]] : [])].filter(([, s]) => !flag('shortcut') || s);
    const res = {};
    for (const [profile, shortcut] of must) {
      const r = flyCourse(course, { mode, profile, shortcut });
      res[`${profile}${shortcut ? '+shortcut' : ''}`] = r;
      const ok = r.finished && !r.crashes && !r.respawns && r.rings === r.total;
      if (!ok) failed = true;
      console.log(`  ${`${profile}${shortcut ? '+shortcut' : ''}`.padEnd(15)} ${fmt(r)}  ${ok ? 'ok' : 'FAIL'}`);
      if (!ok || flag('verbose')) console.log(`      closest at ${JSON.stringify(r.minAt)}; crashes ${JSON.stringify(r.crashSites)}; splits ${r.splits.map((x) => x.toFixed(1)).join(' ')}`);
    }
    if (bad.length) failed = true;
    for (const profile of ['clean', 'fast']) {
      const r = flyCourse(course, { mode, profile, outro: 90 }), ok = r.outroGap > 4 && r.outroSlowest > 15;
      if (!ok) failed = true;
      console.log(`  90 s hands off after the ${profile} finish: closest ${r.outroGap.toFixed(1)} m at ${JSON.stringify(r.outroAt)}, slowest ${r.outroSlowest.toFixed(0)} m/s, ends at ${r.endPos}  ${ok ? 'ok' : 'FAIL'}`);
    }
    // Dares: flown one at a time, each must be crash-free and earn its near miss. Together they only have to be crash-free.
    if (course.dares.length && !flag('shortcut')) {
      const base = res.clean, line = (list) => GuidePath.withDetours(course.def.path, list.map((d) => d.path));
      for (const [name, list] of [...course.dares.map((d) => [d.name, [d]]), ['all dares', course.dares]]) {
        const r = flyCourse(course, { mode, profile: 'clean', line: line(list) }), gain = r.nearMisses - base.nearMisses;
        const ok = r.finished && !r.crashes && !r.respawns && gain >= (list.length > 1 ? 1 : list.length);
        if (!ok) failed = true;
        console.log(`  dare: ${name.padEnd(20)} ${fmt(r)}  near misses ${r.nearMisses}  ${(r.time - base.time).toFixed(2)} s  ${ok ? 'ok' : 'FAIL'}${ok ? '' : ` ${JSON.stringify(r.crashSites.slice(0, 3))}`}`);
      }
      const f = flyCourse(course, { mode, profile: 'fast', line: line([...course.dares, ...course.shortcuts]) });
      console.log(`  fast, all dares + shortcut ${fmt(f)}  near misses ${f.nearMisses}`);
      res['fast+dares'] = f;
    }
    const sloppy = Array.from({ length: runs }, (_, i) => flyCourse(course, { mode, profile: 'sloppy', seed: 100 + i }));
    const times = sloppy.map((r) => r.time), scores = sloppy.map((r) => r.score);
    const done = sloppy.filter((r) => r.finished).length;
    if (done < runs) failed = true;
    console.log(`  sloppy x${runs}: finished ${done}, time best ${pct(times, 0).toFixed(1)} median ${pct(times, 0.5).toFixed(1)} p80 ${pct(times, 0.8).toFixed(1)} worst ${pct(times, 1).toFixed(1)}, crashes ${sloppy.map((r) => r.crashes)}, missed ${sloppy.map((r) => r.respawns)}, score median ${pct(scores, 0.5)}`);
    const sites = sloppy.flatMap((r) => r.crashSites.map((c) => c.ring)); if (sites.length) console.log(`      sloppy crashes before rings: ${sites.sort((a, b) => a - b)}`);
    const missed = {}; for (const r of sloppy) for (const i of r.missedAt) missed[i] = (missed[i] ?? 0) + 1;
    console.log(`      sloppy misses by ring: ${Object.entries(missed).map(([k, n]) => `${k}: ${n}`).join(', ') || 'none'}`);
    if (mode === 'score') {
      const short = GuidePath.withDetours(course.def.path, course.shortcuts.map((d) => d.path)); // practice finds its own near misses from here
      const best = practiseScore(course, Number(value('tries', 120)), short);
      console.log(`  practised       ${fmt(best)}  near misses ${best.nearMisses}, combo x${best.maxCombo}`);
      const round = (x) => Math.round(x / 500) * 500;
      console.log(`  suggested score medals: gold ${round(best.score * 0.85)}  silver ${round(res.clean.score * 0.9)}  bronze ${round(pct(scores, 0.25) * 0.9)}`);
    }
    if (res.clean && mode === 'time') {
      const bestFast = Math.min(res.fast?.time ?? Infinity, res['fast+shortcut']?.time ?? Infinity, res.swapped?.time ?? Infinity, res['swapped+shortcut']?.time ?? Infinity, res['fast+dares']?.crashes ? Infinity : res['fast+dares']?.time ?? Infinity);
      console.log(`  suggested time medals: gold ${Math.ceil(bestFast * 1.08)}  silver ${Math.ceil(Math.max(res.clean.time * 1.02, bestFast * 1.3))}  bronze ${Math.ceil(Math.max(pct(times, 0.8), res.clean.time * 1.25))}`);
    }
    course.dispose();
  }
  if (failed) { console.log('\nFAILED'); process.exitCode = 1; } else console.log('\nAll courses can be finished cleanly.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main();
