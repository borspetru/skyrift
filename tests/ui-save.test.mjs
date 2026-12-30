// Run with: node --test tests/ui-save.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { SaveStore } from '../src/save/SaveStore.js';
import { decodeGhost, encodeGhost } from '../src/save/ghostCodec.js';
import { defaultSettings, PRESETS } from '../src/save/settingsSchema.js';
import { ACTIONS, bind, canBindKey, canBindPad, cleanBindings, defaultBindings } from '../src/flight/bindings.js';
import { SUITS, TRAILS } from '../src/save/catalog.js';
import { COURSE_IDS } from '../src/core/constants.js';

class FakeStorage {
  constructor(limit = Infinity) { this.map = new Map(); this.limit = limit; }
  get used() { let n = 0; for (const [k, v] of this.map) n += k.length + v.length; return n; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) {
    const old = this.map.get(k);
    this.map.set(k, String(v));
    if (this.used <= this.limit) return;
    if (old === undefined) this.map.delete(k); else this.map.set(k, old);
    throw new Error('QuotaExceededError');
  }
  removeItem(k) { this.map.delete(k); }
}

const run = (over) => ({ courseId: 'cloud-gardens', mode: 'time', time: 60, score: 0, medal: null, splits: [1, 2, 3], ...over });

function makeGhost(n) {
  const g = { hz: 20, count: n, pos: new Float32Array(n * 3), quat: new Float32Array(n * 4), tuck: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    const a = i * 0.02;
    g.pos.set([Math.sin(a) * 900, 400 - i * 0.6, -i * 2.5], i * 3);
    const q = [Math.sin(a), Math.cos(a * 1.7), Math.sin(a * 0.3), Math.cos(a)];
    const len = Math.hypot(...q);
    g.quat.set(q.map((x) => x / len), i * 4);
    g.tuck[i] = (Math.sin(a) + 1) / 2;
  }
  return g;
}

test('starts with defaults, and works with no storage at all', () => {
  for (const s of [new SaveStore(new FakeStorage()), new SaveStore()]) {
    assert.deepEqual(s.settings, defaultSettings());
    assert.equal(s.tutorialDone, false);
    assert.equal(s.getBest('cloud-gardens', 'time'), null);
    assert.ok(s.isUnlocked(s.style.suitId) && s.isUnlocked(s.style.trailId));
  }
});

test('blocked storage falls back to memory', () => {
  const s = new SaveStore({ getItem() { throw new Error('denied'); } });
  s.setSetting('master', 0.2);
  assert.equal(s.settings.master, 0.2);
  assert.equal(s.persistent, false);
});

test('everything persists across a reload', () => {
  const store = new FakeStorage();
  const a = new SaveStore(store);
  a.setSetting('invertY', true);
  a.tutorialDone = true;
  a.submit(run({ medal: 'gold' }), makeGhost(50));
  a.setStyle({ suit: 'suit-canopy', trail: 'trail-flare' });
  a.setLast('red-canyon', 'score');
  const b = new SaveStore(store);
  assert.equal(b.settings.invertY, true);
  assert.equal(b.tutorialDone, true);
  assert.deepEqual(b.getBest('cloud-gardens', 'time'), { time: 60, score: 0, medal: 'gold', splits: [1, 2, 3] });
  assert.deepEqual(b.style, { suit: '#2f7d4f', trail: '#ff7a3c', suitId: 'suit-canopy', trailId: 'trail-flare' });
  assert.deepEqual(b.last, { courseId: 'red-canyon', mode: 'score' });
  assert.equal(b.getGhost('cloud-gardens', 'time').count, 50);
});

test('damaged saves never throw, and keep a backup', () => {
  for (const bad of ['{oops', '[]', '"x"', '7', 'null', '\u0000']) {
    const store = new FakeStorage();
    store.setItem('skyrift.save', bad);
    assert.deepEqual(new SaveStore(store).settings, defaultSettings());
    if (bad !== 'null') assert.equal(store.getItem('skyrift.save.damaged'), bad);
  }
});

test('one bad field does not lose the good ones', () => {
  const store = new FakeStorage();
  store.setItem('skyrift.save', JSON.stringify({
    v: 99,
    settings: { preset: 'cinema', shadows: 99, ao: 'yes', sensitivity: null, music: 0.25, rumble: -4, particles: 1.4, extra: 1 },
    runs: { 'cloud-gardens': { time: { time: 50, medal: 'platinum', splits: ['x'] }, score: { score: -1 } }, 'red-canyon': 'no', atlantis: {} },
    style: { suit: 'suit-gilded', trail: 7 }, tutorialDone: 'true', last: { courseId: 'storm-spire', mode: 'zen' },
  }));
  const s = new SaveStore(store);
  assert.equal(s.settings.preset, 'high');
  assert.equal(s.settings.shadows, 3);
  assert.equal(s.settings.ao, true);
  assert.equal(s.settings.sensitivity, 1);
  assert.equal(s.settings.music, 0.25);
  assert.equal(s.settings.rumble, 0);
  assert.equal(s.settings.particles, 1);
  assert.ok(!('extra' in s.settings));
  assert.deepEqual(s.getBest('cloud-gardens', 'time'), { time: 50, score: null, medal: null, splits: [] });
  assert.equal(s.getBest('cloud-gardens', 'score'), null);
  assert.deepEqual([s.style.suitId, s.style.trailId], ['suit-signal', 'trail-vapour']);
  assert.equal(s.tutorialDone, false);
  assert.deepEqual(s.last, { courseId: 'cloud-gardens', mode: 'time' });
});

test('presets set their group, single effects flip to custom', () => {
  const s = new SaveStore(new FakeStorage());
  s.setSetting('preset', 'low');
  for (const [k, v] of Object.entries(PRESETS.low)) assert.equal(s.settings[k], v, k);
  s.setSetting('sensitivity', 1.3);
  assert.equal(s.settings.preset, 'low');
  s.setSetting('ao', true);
  assert.equal(s.settings.preset, 'custom');
  assert.equal(s.setSetting('nonsense', 1), false);
  s.setSetting('sensitivity', NaN);
  assert.equal(s.settings.sensitivity, 1.3);
  s.resetSettings();
  assert.deepEqual(s.settings, defaultSettings());
});

test('best runs: lower time, higher score, medals never lost, practice ignored', () => {
  const s = new SaveStore(new FakeStorage());
  assert.equal(s.submit(run({ time: 60, medal: 'silver' })).best, true);
  assert.equal(s.submit(run({ time: 61, medal: null })).best, false);
  assert.equal(s.getBest('cloud-gardens', 'time').medal, 'silver');
  assert.equal(s.submit(run({ time: 59, medal: null })).best, true);
  assert.equal(s.getBest('cloud-gardens', 'time').medal, 'silver');
  assert.equal(s.getPreviousBest('cloud-gardens', 'time').time, 60);
  assert.equal(s.submit(run({ mode: 'score', score: 900 })).best, true);
  assert.equal(s.submit(run({ mode: 'score', score: 800 })).best, false);
  for (const bad of [run({ mode: 'practice' }), run({ time: NaN }), run({ time: -3 }), run({ courseId: 'x' }), null, undefined]) {
    assert.deepEqual(s.submit(bad), { best: false, unlocked: [] });
  }
});

test('courses open one after another with a bronze in either mode', () => {
  const s = new SaveStore(new FakeStorage());
  assert.deepEqual(COURSE_IDS.map((id) => s.isUnlocked(id)), [true, false, false, false, false]);
  assert.ok(!s.submit(run({ medal: null })).unlocked.includes('red-canyon'));
  for (let i = 0; i < 4; i++) {
    const { unlocked } = s.submit(run({ courseId: COURSE_IDS[i], mode: i % 2 ? 'score' : 'time', score: 100, medal: 'bronze' }));
    assert.ok(unlocked.includes(COURSE_IDS[i + 1]), COURSE_IDS[i + 1]);
  }
  assert.ok(!s.submit(run({ medal: 'bronze', time: 5 })).unlocked.includes('red-canyon'), 'only reported once');
});

test('every suit and trail can be earned, and locked ones cannot be worn', () => {
  const s = new SaveStore(new FakeStorage());
  s.setStyle({ suit: 'suit-gilded', trail: 'trail-aurum' });
  assert.deepEqual([s.style.suitId, s.style.trailId], ['suit-signal', 'trail-vapour']);
  for (const id of COURSE_IDS) s.submit(run({ courseId: id, medal: 'gold' }));
  for (const x of [...SUITS, ...TRAILS]) assert.ok(s.isUnlocked(x.id), x.id);
  assert.equal(s.isUnlocked('suit-unknown'), false);
});

test('ghost packing is small and accurate', () => {
  const g = makeGhost(2400);
  const text = encodeGhost(g);
  assert.ok(text.length < 36000, `${text.length} characters for two minutes`);
  const d = decodeGhost(text);
  let worst = 0, worstDot = 1;
  for (let i = 0; i < g.count; i++) {
    let dot = 0;
    for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(g.pos[i * 3 + k] - d.pos[i * 3 + k]));
    for (let k = 0; k < 4; k++) dot += g.quat[i * 4 + k] * d.quat[i * 4 + k];
    worstDot = Math.min(worstDot, Math.abs(dot));
  }
  assert.ok(worst < 0.02, `position error ${worst}`);
  assert.ok(worstDot > 0.99999, `rotation error ${worstDot}`);
  for (const bad of ['', 'zzz', '####', text.slice(0, 400)]) assert.equal(decodeGhost(bad), null);
  for (const bad of [null, {}, { pos: [] }, { pos: [NaN, 0, 0], quat: [0, 0, 0, 1] }]) assert.equal(encodeGhost(bad), null);
});

test('full storage keeps progress and gives up ghosts first', () => {
  const store = new FakeStorage(16000);
  const s = new SaveStore(store);
  s.submit(run({ medal: 'bronze' }), makeGhost(700));
  assert.ok(s.getGhost('cloud-gardens', 'time'));
  s.submit(run({ courseId: 'red-canyon', medal: 'bronze' }), makeGhost(700));
  assert.ok(s.getGhost('red-canyon', 'time'), 'newest ghost wins');
  s.submit(run({ courseId: 'neon-city', medal: 'bronze' }), makeGhost(5000));
  const again = new SaveStore(store);
  assert.equal(again.getBest('neon-city', 'time').time, 60);
  assert.equal(again.getGhost('neon-city', 'time'), null);

  const tiny = new SaveStore(new FakeStorage(10));
  tiny.submit(run({ medal: 'bronze' }), makeGhost(10));
  assert.equal(tiny.getBest('cloud-gardens', 'time').time, 60);
  assert.equal(tiny.persistent, false);
});

test('settings are tried out first and only kept when confirmed', () => {
  const store = new FakeStorage(), s = new SaveStore(store), saved = () => new SaveStore(store).settings;
  assert.deepEqual(s.unsaved, []);
  s.previewSetting('music', 0.2); s.previewSetting('preset', 'low');
  assert.equal(s.settings.music, 0.2); assert.equal(s.settings.ao, false);
  assert.ok(s.unsaved.includes('music') && s.unsaved.includes('ao') && s.unsaved.includes('preset'));
  // Saving something else in the meantime must not smuggle them in.
  s.setLast('cloud-gardens', 'score'); s.submit(run({ medal: 'bronze' })); s.tutorialDone = true;
  assert.deepEqual(saved(), defaultSettings()); assert.equal(new SaveStore(store).tutorialDone, true);
  assert.ok(s.undoSettings().includes('ao')); assert.deepEqual(s.settings, defaultSettings()); assert.deepEqual(s.unsaved, []);
  s.previewSetting('music', 0.2); s.previewSetting('music', defaultSettings().music); assert.deepEqual(s.unsaved, [], 'changed and put back');
  s.previewSetting('music', 0.2); s.keepSettings(); assert.deepEqual(s.unsaved, []); assert.equal(saved().music, 0.2);
  s.previewDefaults(); assert.equal(saved().music, 0.2); s.undoSettings(); assert.equal(s.settings.music, 0.2);
});

test('buttons: kept over a reload, old saves get the defaults, reset puts them back', () => {
  const store = new FakeStorage(), s = new SaveStore(store);
  const { bindings, swapped } = bind(s.settings.bindings, 'pad', 'backflip', 1);
  assert.equal(swapped, 'twist'); assert.deepEqual([bindings.pad.backflip, bindings.pad.twist], [1, 0]);
  assert.equal(s.setSetting('bindings', bindings), true); assert.equal(s.setSetting('bindings', structuredClone(bindings)), false, 'the same again');
  assert.deepEqual(new SaveStore(store).settings.bindings, bindings);
  s.resetSettings(); assert.deepEqual(new SaveStore(store).settings.bindings, defaultBindings());
  const old = JSON.parse(store.getItem('skyrift.save')); delete old.settings.bindings; old.settings.music = 0.3;
  store.setItem('skyrift.save', JSON.stringify(old));
  const again = new SaveStore(store).settings; assert.deepEqual(again.bindings, defaultBindings()); assert.equal(again.music, 0.3);
});

test('buttons: damaged values are repaired one by one, and every action always has its own button', () => {
  const legal = (b) => {
    for (const [device, ok] of [['pad', canBindPad], ['keys', canBindKey]]) {
      const ids = ACTIONS.filter((a) => device === 'keys' || a.pad !== null).map((a) => a.id), values = ids.map((id) => b[device][id]);
      assert.deepEqual(Object.keys(b[device]), ids); assert.ok(values.every(ok), JSON.stringify(values)); assert.equal(new Set(values).size, ids.length);
    }
  };
  for (const bad of [null, 7, [], { pad: 'x' }, { pad: { backflip: 9, twist: 99, focus: '5' }, keys: { left: 'Escape', right: 'ControlLeft', tuck: null } }]) assert.deepEqual(cleanBindings(bad), defaultBindings());
  // Moved to a default of something else, whose own entry is missing or doubled.
  const odd = cleanBindings({ pad: { backflip: 1, focus: 10, tuck: 10 }, keys: { left: 'KeyW', noseDown: 'KeyW', extra: 'KeyP' } });
  legal(odd); assert.equal(odd.pad.backflip, 1); assert.equal(odd.pad.focus, 10); assert.deepEqual([odd.keys.noseDown, odd.keys.left], ['KeyW', 'KeyA'], 'the first one keeps a doubled key');
  let b = defaultBindings(), seed = 7;
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n, keys = ['KeyA', 'KeyW', 'Space', 'KeyP', 'ShiftRight', 'ArrowUp', 'Digit4', 'Tab'];
  for (let i = 0; i < 500; i++) {
    const pad = i % 2, before = b;
    b = bind(b, pad ? 'pad' : 'keys', ACTIONS[next(ACTIONS.length)].id, pad ? next(17) : keys[next(keys.length)]).bindings;
    legal(b); assert.notEqual(b, before); assert.deepEqual(cleanBindings(b), b);
  }
});
