// The worked example in src/courses/README.md must build and be finishable.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createCourse } from '../src/courses/CourseRuntime.js';
import { headlessAssets } from './autopilot-assets.mjs';
import { flyCourse } from './autopilot.mjs';

test('README example', async () => {
  const code = fs.readFileSync(new URL('../src/courses/README.md', import.meta.url), 'utf8').match(/```js\n([\s\S]*?)```/)[1];
  const file = new URL('../src/courses/defs/readme-example.tmp.js', import.meta.url);
  fs.writeFileSync(file, code);
  let def;
  try { def = (await import(file.href)).default; } finally { fs.rmSync(file); }
  const course = await createCourse(def, { assets: await headlessAssets() });
  assert.equal(course.collision.stats().movers, 2);
  for (const shortcut of [false, true]) {
    const r = flyCourse(course, { shortcut });
    assert.ok(r.finished && r.crashes === 0 && r.rings === 4, JSON.stringify(r));
  }
});
