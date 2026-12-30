// Course building in pieces: generator and plain build functions, and a load that is given up half way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Mesh, MeshBasicMaterial } from 'three';
import { createCourse } from '../src/courses/CourseRuntime.js';
import { buildRoute } from '../src/courses/route.js';

const def = (build) => ({ id: 'test', name: 'Test', order: 0, assets: [], env: {}, start: { pos: [0, 300, 0], yaw: 0, speed: 30 }, build,
  ...buildRoute([[0, 300, 0], { at: [0, 290, -200], ring: { type: 'finish' } }, [0, 280, -400]]), medals: { time: {}, score: {} } });
const box = (ctx, z, freed = []) => { const g = new BoxGeometry(4, 4, 4); g.addEventListener('dispose', () => freed.push(z)); const m = new Mesh(g, new MeshBasicMaterial()); m.position.set(0, 290, z); ctx.addMesh(m); };
const busy = (ms) => { const end = performance.now() + ms; while (performance.now() < end); };

test('generator and plain build functions give the same course', async () => {
  const a = await createCourse(def((ctx) => { box(ctx, -50); box(ctx, -90); }));
  const b = await createCourse(def(function* (ctx) { box(ctx, -50); yield; box(ctx, -90); }));
  for (const c of [a, b]) assert.equal(c.group.children.filter((o) => o.isMesh && o.geometry.type === 'BoxGeometry').length, 2);
  for (const z of [-50, -70, -90]) assert.equal(a.collision.distance({ x: 0, y: 296, z }, 9, 0), b.collision.distance({ x: 0, y: 296, z }, 9, 0));
});

test('in a page: pauses while building; a cancelled load or a failing build frees what was made', async () => {
  globalThis.document = {}; // enough to look like a browser
  try {
    const freed = []; let pauses = 0, stop = false;
    const steps = function* (ctx) { for (let z = -50; z > -110; z -= 10) { box(ctx, z, freed); busy(10); yield; } };
    assert.ok(await createCourse(def(steps), { onProgress: (p) => { if (p > 0.72 && p < 1) pauses++; } })); // told at every pause
    assert.ok(pauses >= 3, `${pauses} pauses`); assert.equal(freed.length, 0);
    const given = createCourse(def(function* (ctx) { box(ctx, -50, freed); busy(10); stop = true; yield; box(ctx, -60, freed); yield; }), { cancelled: () => stop });
    assert.equal(await given, null); assert.deepEqual(freed, [-50]);
    await assert.rejects(createCourse(def(function* (ctx) { box(ctx, -70, freed); yield; throw new Error('broken'); })), /broken/); assert.deepEqual(freed, [-50, -70]);
  } finally { delete globalThis.document; }
});
