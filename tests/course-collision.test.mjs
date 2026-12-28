// node --test tests/course-collision.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, IcosahedronGeometry, Matrix4, PlaneGeometry, Quaternion, Vector3 } from 'three';
import { CollisionWorld } from '../src/courses/CollisionWorld.js';
import { closestOnTriangle } from '../src/courses/sweep.js';
import { createNoise, createRng } from '../src/courses/noise.js';
import { archGeometry, boulderGeometry, heightfieldGeometry, ISLAND_FORMS, islandGeometry, rockTubeGeometry, tunnelGeometry } from '../src/courses/terrain.js';

const V = (x, y, z) => new Vector3(x, y, z);
const DT = 1 / 120;
const noise = createNoise(7);

/** World-space triangles of a placement, for brute-force comparison. */
function triangles(geometry, matrix = new Matrix4()) {
  const p = geometry.attributes.position, ix = geometry.index, out = [];
  const n = ix ? ix.count : p.count;
  for (let i = 0; i < n; i++) out.push(new Vector3().fromBufferAttribute(p, ix ? ix.getX(i) : i).applyMatrix4(matrix));
  return out;
}
function bruteDistance(tris, p) {
  let d = Infinity;
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]];
    d = Math.min(d, closestOnTriangle(p.x, p.y, p.z, a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z));
  }
  return Math.sqrt(d);
}

test('a thin wall is never tunnelled at 100 m/s, from any angle or phase', () => {
  const w = new CollisionWorld();
  w.addStatic(new PlaneGeometry(80, 80, 6, 6));
  w.build();
  const rng = createRng(1);
  for (let i = 0; i < 4000; i++) {
    const dir = V(rng.range(-1, 1), rng.range(-1, 1), rng.range(0.15, 1) * rng.sign()).normalize();
    const hitAt = V(rng.range(-20, 20), rng.range(-20, 20), 0);
    let p = hitAt.clone().addScaledVector(dir, -rng.range(1, 6) / Math.abs(dir.z));
    let hit = null;
    for (let k = 0; k < 90 && !hit; k++) {
      const q = p.clone().addScaledVector(dir, 100 * DT);
      hit = w.sweep(p, q, 0.45, 0);
      if (hit) {
        const c = p.clone().lerp(q, hit.fraction);
        assert.ok(Math.abs(Math.abs(c.z) - 0.45) < 1e-3, `contact at ${c.z}`);
        assert.ok(hit.normal.z * dir.z < 0, 'normal faces the player');
      }
      p = q;
    }
    assert.ok(hit, `missed wall, dir ${dir.toArray()}`);
  }
});

test('grazing: clears by a millimetre, or touches', () => {
  const w = new CollisionWorld();
  w.addStatic(new BoxGeometry(10, 10, 10), new Matrix4().makeTranslation(0, -5, 0));
  w.build();
  assert.equal(w.sweep(V(-20, 0.751, 0), V(20, 0.751, 0), 0.75), null);
  assert.ok(w.sweep(V(-20, 0.749, 0), V(20, 0.749, 0), 0.75));
  // Past an edge diagonally: the corner of the box is at (5, 0).
  const d = 0.75 / Math.SQRT2;
  assert.equal(w.sweep(V(0, 5 + 2 * d + 0.002, 0), V(10, -5 + 2 * d + 0.002, 0), 0.75), null);
  assert.ok(w.sweep(V(0, 5 + 2 * d - 0.002, 0), V(10, -5 + 2 * d - 0.002, 0), 0.75));
  // Overlapping but moving away must not count as a hit; moving in must.
  assert.equal(w.sweep(V(0, 0.6, 0), V(0, 0.7, 0), 0.75), null);
  assert.equal(w.sweep(V(0, 0.6, 0), V(0, 0.5, 0), 0.75).fraction, 0);
});

test('sweep agrees with dense sampling on terrain under scaled, rotated placements', () => {
  const rng = createRng(3);
  const g = boulderGeometry({ noise, radius: 5, detail: 0.35 });
  const w = new CollisionWorld(), all = [];
  for (let i = 0; i < 12; i++) {
    const m = new Matrix4().compose(V(rng.range(-25, 25), rng.range(-25, 25), rng.range(-25, 25)),
      new Quaternion().setFromAxisAngle(V(rng(), rng(), rng()).normalize(), rng() * 6), V(rng.range(0.5, 2), rng.range(0.5, 2), rng.range(0.5, 2)));
    w.addStatic(g, m); all.push(...triangles(g, m));
  }
  w.build();
  let hits = 0;
  for (let i = 0; i < 150; i++) {
    const a = V(rng.range(-30, 30), rng.range(-30, 30), rng.range(-30, 30));
    if (bruteDistance(all, a) < 0.8) continue;
    const b = a.clone().lerp(V(rng.range(-12, 12), rng.range(-12, 12), rng.range(-12, 12)), 0.7);
    const hit = w.sweep(a, b, 0.75);
    let first = null;
    const steps = 200;
    for (let k = 0; k <= steps && first === null; k++) if (bruteDistance(all, a.clone().lerp(b, k / steps)) < 0.75 - 0.002) first = k / steps;
    if (first !== null) { assert.ok(hit && hit.fraction <= first + 1e-6 && hit.fraction > first - 0.02, `${hit?.fraction} vs ${first}`); hits++; }
    else if (hit) assert.ok(bruteDistance(all, a.clone().lerp(b, hit.fraction)) < 0.7502);
  }
  assert.ok(hits > 25, `only ${hits} hits, test too weak`);
});

test('distance matches brute force', () => {
  const rng = createRng(4);
  const isl = islandGeometry({ noise, radius: 30 });
  const m = new Matrix4().compose(V(4, 2, -3), new Quaternion().setFromAxisAngle(V(0, 1, 0), 1), V(1, 1, 1));
  const w = new CollisionWorld();
  w.addStatic(isl.top, m); w.addStatic(isl.rock, m); w.build();
  const all = [...triangles(isl.top, m), ...triangles(isl.rock, m)];
  let near = 0;
  for (let i = 0; i < 400; i++) {
    const p = V(rng.range(-45, 45), rng.range(-40, 15), rng.range(-45, 45));
    const want = bruteDistance(all, p), got = w.distance(p, 6);
    if (want < 6) { near++; assert.ok(Math.abs(want - got) < 1e-3, `${got} vs ${want}`); } else assert.equal(got, 6);
  }
  assert.ok(near > 60);
});

test('movers: fast sphere, box and capsule cannot jump over the player, or the player over them', () => {
  const shapes = [{ type: 'sphere', radius: 0.5 }, { type: 'box', half: [0.05, 3, 3] }, { type: 'capsule', radius: 0.3, halfHeight: 2 },
    { type: 'compound', parts: [{ shape: { type: 'box', half: [0.05, 3, 3] } }] }];
  for (const shape of shapes) for (let phase = 0; phase < 40; phase++) {
    const w = new CollisionWorld();
    // Mover crosses from +x to -x at 100 m/s while the player flies +x at 100 m/s.
    w.addMover({ shape, pose: (t, p, q) => { p.set(6 - 100 * t + phase * 0.041, 0, 0); q.identity(); } });
    w.build();
    let hit = null;
    for (let k = 1; k < 20 && !hit; k++) {
      hit = w.sweep(V(-6 + 100 * (k - 1) * DT, 0, 0), V(-6 + 100 * k * DT, 0, 0), 0.45, k * DT, DT);
    }
    assert.ok(hit, `${shape.type} phase ${phase}`);
    assert.ok(hit.normal.x < -0.9 && hit.speed > 99 && hit.kind === 'mover');
  }
});

test('rotating mover hits a hovering player, and misses one out of reach', () => {
  const pose = (t, p, q) => { p.set(0, 0, 0); q.setFromAxisAngle(V(0, 0, 1), t * 3); };
  const shape = { type: 'compound', parts: [{ shape: { type: 'box', half: [8, 0.4, 0.4] } }, { shape: { type: 'box', half: [0.4, 8, 0.4] } }] };
  for (const [r, expected] of [[6, true], [9.5, false]]) {
    const w = new CollisionWorld(); w.addMover({ shape, pose }); w.build();
    const p = V(r * Math.cos(0.7), r * Math.sin(0.7), 0);
    let hit = null;
    for (let k = 1; k < 200 && !hit; k++) hit = w.sweep(p, p, 0.75, k * DT, DT) && true;
    assert.equal(!!hit, expected);
  }
});

test('analytic mover distances are exact', () => {
  const w = new CollisionWorld();
  w.addMover({ shape: { type: 'box', half: [1, 2, 3] }, pose: (t, p, q) => { p.set(10 * t, 0, 0); q.setFromAxisAngle(V(0, 1, 0), Math.PI / 2); } });
  w.build();
  assert.ok(Math.abs(w.distance(V(10, 5, 0), 50, 1) - 3) < 1e-6);
  assert.ok(Math.abs(w.distance(V(16, 0, 0), 50, 1) - 3) < 1e-6); // half depth 3 now lies along x
  assert.equal(w.distance(V(100, 0, 0), 5, 1), 5);
});

test('raycast matches known distances, including scaled placements', () => {
  const w = new CollisionWorld();
  w.addStatic(new BoxGeometry(2, 2, 2), new Matrix4().compose(V(0, 0, -20), new Quaternion(), V(3, 3, 5)));
  w.build();
  assert.ok(Math.abs(w.raycast(V(0, 0, 0), V(0, 0, -1), 50) - 15) < 1e-5);
  assert.equal(w.raycast(V(0, 0, 0), V(0, 0, -1), 14), null);
  assert.equal(w.raycast(V(0, 0, 0), V(0, 1, 0), 50), null);
});

test('raycast sees movers only when given a time', () => {
  const w = new CollisionWorld(), at = (x, z) => (t, pos, quat) => { pos.set(x + t, 0, z); quat.setFromAxisAngle(V(0, 1, 0), t * Math.PI / 2); };
  const box = { type: 'box', half: [1, 2, 3] }, down = V(0, 0, -1), near = (a, b) => assert.ok(Math.abs(a - b) < 1e-3, `${a} instead of ${b}`);
  w.addStatic(new BoxGeometry(2, 2, 2), new Matrix4().makeTranslation(0, 0, -40));
  w.addMover({ shape: box, pose: at(0, -20), bounds: { center: [0, 0, -20], radius: 30 } });
  w.build();
  near(w.raycast(V(), down, 60), 39); // as before: the mover does not exist
  near(w.raycast(V(), down, 60, 0), 17);
  near(w.raycast(V(1, 0, 0), down, 60, 1), 19); // moved by 1 m and turned by 90 degrees
  near(w.raycast(V(0, 0, 0), down, 60, 20), 39); // gone
  assert.equal(w.raycast(V(), down, 16.9, 0), null);
  near(w.raycast(V(0, 0, -20), down, 60, 0), 3); // from inside: the way out
  const shapes = [[{ type: 'sphere', radius: 2 }, 18], [{ type: 'capsule', radius: 1, halfHeight: 4 }, 19], [{ type: 'mesh', geometry: new BoxGeometry(2, 4, 6) }, 17],
    [{ type: 'compound', parts: [{ shape: box, pos: [0, 0, 5] }, { shape: { type: 'sphere', radius: 1 }, pos: [0, 0, 0] }] }, 12]];
  for (const [shape, d] of shapes) { const c = new CollisionWorld(); c.addMover({ shape, pose: at(0, -20) }); near(c.raycast(V(), down, 60, 0), d); assert.equal(c.raycast(V(), down, 60), null); assert.equal(c.raycast(V(9, 0, 0), down, 60, 0), null); }
});

test('terrain builders are closed and face outwards', () => {
  const volume = (gs) => { let v = 0; for (const g of gs) { const t = triangles(g); for (let i = 0; i < t.length; i += 3) v += t[i].dot(new Vector3().crossVectors(t[i + 1], t[i + 2])) / 6; } return v; };
  const isl = islandGeometry({ noise, radius: 40 });
  assert.ok(volume([isl.top, isl.rock]) > 40000, `island ${volume([isl.top, isl.rock])}`);
  const y = isl.top.attributes.normal;
  let up = 0; for (let i = 0; i < y.count; i++) if (y.getY(i) > 0) up++;
  assert.ok(up / y.count > 0.97);
  // Coarser levels stay closed, face the same way and cost much less.
  const levels = (g) => [g, ...g.userData.lods];
  for (const [name, gs, min] of [['island', [isl.top, isl.rock], 40000], ['boulder', [boulderGeometry({ noise, radius: 5 })], 200],
    ['tube', [rockTubeGeometry({ noise, path: [[0, 0, 0], [0, 40, 0]], radius: 5 })], 1500],
    ['arch', [archGeometry({ noise, span: 30, height: 30, thickness: 5 })], 3000],
    ['tunnel', [tunnelGeometry({ noise, path: [[0, 0, 0], [0, 0, -50]], inner: 8, outer: 20 })], 20000]]) {
    const v = [0, 1, 2].map((l) => volume(gs.map((g) => levels(g)[l]))), n = [0, 1, 2].map((l) => gs.reduce((s, g) => s + levels(g)[l].index.count / 3, 0));
    assert.ok(v[0] > min && v[1] > v[0] * 0.8 && v[2] > v[0] * 0.4, `${name} volumes ${v.map(Math.round)}`);
    assert.ok(n[1] < n[0] * 0.4, `${name} triangles ${n}`);
  }
  for (const form of ISLAND_FORMS) { const f = islandGeometry({ noise, radius: 40, form }); assert.ok(volume([f.top, f.rock]) > 30000, form); }
  assert.ok(heightfieldGeometry({ width: 20, depth: 20, height: () => 0 }).attributes.normal.getY(0) > 0.99);
});

test('a tunnel keeps its promised clear radius', () => {
  const w = new CollisionWorld();
  w.addStatic(tunnelGeometry({ noise, path: [[0, 0, 0], [15, 5, -60], [0, 0, -120]], inner: 7, outer: 18 })); w.build();
  assert.equal(w.raycast(V(0, 0, 40), V(0, 0, -1), 60), null);
  assert.ok(w.distance(V(0, 0, -1), 20) > 5.5);
});

test('speed: a step of queries among 3000 placements', () => {
  const rng = createRng(9), g = new IcosahedronGeometry(3, 3), w = new CollisionWorld();
  for (let i = 0; i < 3000; i++) w.addStatic(g, new Matrix4().makeTranslation(rng.range(-300, 300), rng.range(-40, 40), rng.range(-300, 300)));
  const isl = islandGeometry({ noise, radius: 90 }); w.addStatic(isl.top); w.addStatic(isl.rock);
  for (let i = 0; i < 40; i++) w.addMover({ shape: { type: 'sphere', radius: 2 }, pose: (t, p, q) => { p.set(Math.sin(t + i) * 100, i, 0); q.identity(); } });
  w.build();
  const a = V(0, 0, 0), b = V(0, 0, 0);
  const run = (n) => {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      a.set(Math.sin(i * 0.01) * 250, Math.sin(i * 0.03) * 30, Math.cos(i * 0.01) * 250);
      b.copy(a); b.x += 0.8;
      w.sweep(a, b, 0.75, i * DT); w.nearest(b, 5.75, i * DT);
    }
    return (performance.now() - t0) / n;
  };
  run(5000);
  const ms = run(20000);
  console.log(`    step queries: ${ms.toFixed(4)} ms`);
  assert.ok(ms < 0.2);
});
