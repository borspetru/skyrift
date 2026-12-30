// Shows any screen with made-up data: tests/ui.html?screen=results&bg=ice&device=xbox&medals=1
import { PerspectiveCamera, Vector3 } from 'three';
import { EventBus } from '../src/core/events.js';
import { COURSE_IDS } from '../src/core/constants.js';
import { SaveStore } from '../src/save/SaveStore.js';
import { UI } from '../src/ui/UI.js';
import { courseInfo, loadCourseDefs } from '../src/ui/courseInfo.js';
import { Tutorial } from '../src/ui/Tutorial.js';
import { AudioEngine } from '../src/audio/AudioEngine.js';
import { InputManager } from '../src/flight/InputManager.js';

class MemoryStorage {
  map = new Map();
  getItem(k) { return this.map.get(k) ?? null; }
  setItem(k, v) { this.map.set(k, v); }
  removeItem(k) { this.map.delete(k); }
}

const params = new URLSearchParams(location.search);
const bus = new EventBus();
const storage = new MemoryStorage();
const save = new SaveStore(storage);
const events = [];
const emit = bus.emit.bind(bus);
bus.emit = (name, data) => { events.push({ name, data }); emit(name, data); };

const splits = Array.from({ length: 22 }, (_, i) => 2 + i * 2.6);
if (params.get('medals') !== '0') {
  const run = (courseId, mode, time, score, medal) => save.submit({ courseId, mode, time, score, medal, splits });
  run('cloud-gardens', 'time', 57.42, 0, 'gold');
  run('cloud-gardens', 'score', 90, 16250, 'silver');
  run('red-canyon', 'time', 101.08, 0, 'bronze');
  save.tutorialDone = true;
}

const ui = new UI({ root: document.getElementById('ui'), bus, save });
await loadCourseDefs(); // the real courses, so that a broken one is noticed

const result = {
  courseId: 'red-canyon', mode: 'time', time: 76.27, score: 0, medal: 'silver', best: true, previousBest: 78.9,
  splits: splits.map((s, i) => s - Math.sin(i / 3) * 0.9 - i * 0.05), crashes: 1, unlocked: ['neon-city', 'suit-ember', 'trail-fern'],
};
Object.assign(result, { nearMisses: 14, maxCombo: 6, topSpeed: 74.2, ringsMissed: 0 });
if (params.get('screen') === 'results') {
  save.submit({ ...result, time: 78.9, medal: 'silver', splits });
  save.submit(result);
}
// An online room without a network: 6 players, the longest names, one of them still flying.
function pretend(host) {
  const names = ['WWWWWWWWWWWW', 'Ștefan', 'Mia', 'Leo', 'Noor', 'Kai'], id = host ? 0 : 2;
  const players = names.map((name, i) => ({ id: i, name, suit: ['suit-ember', 'suit-glacier', 'suit-canopy'][i % 3], trail: 'trail-sun', phase: screenName === 'roundup' ? (i === 4 ? 'flying' : 'done') : 'lobby',
    result: screenName === 'roundup' && i !== 4 ? { time: 70 + i * 3.21, score: 21000 - i * 900, medal: [null, 'gold', 'silver'][i % 3], crashes: i, tricks: i * 2 } : null }));
  return { code: 'KM7PX', host, id, players, courseId: 'cloud-gardens', mode: 'time', stage: 'lobby', self: players[id], others: players.filter((p) => p.id !== id),
    choose(o) { Object.assign(this, o); bus.emit('net:room', {}); }, launch() { bus.emit('test:launch'); }, toLobby() { bus.emit('test:lobby'); } };
}
const screenName = params.get('screen');
if (params.get('room')) ui.room = pretend(params.get('room') === 'host');
const DATA = {
  code: { kind: 'code', value: 'KM7' }, name: { kind: 'name' }, connecting: { join: 'KM7PX' }, blocked: { why: 'blocked', join: 'KM7PX', code: 'KM7PX' }, missing: { why: 'missing', join: 'KM7PX', code: 'KM7PX' }, version: { why: 'version' },
  roundup: { result: { ...result, time: 76.42 } },
  loading: { courseId: 'red-canyon', mode: 'time' }, boot: {},
  pause: { courseId: 'red-canyon', mode: 'time' },
  results: { result },
  score: { result: { ...result, mode: 'score', courseId: 'cloud-gardens', score: 15920, medal: 'silver', best: false, previousBest: 16250, unlocked: [] } },
  fail: { result: { ...result, courseId: 'neon-city', time: 181.3, medal: null, best: false, previousBest: null, crashes: 4, unlocked: [] } },
  last: { result: { ...result, courseId: 'storm-spire', time: 96.27, previousBest: 98.9, medal: 'gold', unlocked: [], crashes: 0 } },
  practice: { result: { ...result, mode: 'practice', courseId: 'cloud-gardens', medal: null, unlocked: [] } },
  error: { message: "WebGL context could not be created (test message)" },
};
const ALIAS = { boot: 'loading', score: 'results', fail: 'results', last: 'results', practice: 'results', code: 'keypad', name: 'keypad', blocked: 'connecting', missing: 'connecting', version: 'connecting' };

const camera = new PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 5000);
const hud = {
  mode: 'score', state: 'running', countdown: 0, time: 83.456, ringIndex: 7, ringTotal: 24, speed: 52, altitude: 412,
  split: -0.42, score: 12480, combo: 4, comboTimer: 0.6, nextRing: new Vector3(20, 8, -160), stalled: false,
};
const RING_AT = { ahead: [20, 8, -160], right: [200, 10, -60], behind: [30, -20, 120], above: [0, 200, -40], left: [-300, 0, -10], below: [4, -160, -30] };
let live = false;
function start(kind) {
  ui.show(ALIAS[kind] ?? kind, DATA[kind] ?? {});
  if (DATA[kind] && (kind === 'loading' || kind === 'boot')) ui.setProgress(0.62, 'Shaping the sky');
}
// With ?input=1 the real InputManager drives the menus, from a real keyboard or a simulated gamepad.
const input = params.get('input') ? new InputManager({ bus, element: document.getElementById('bg'), getSettings: () => save.settings }) : null;
input?.setContext('menu');
function frame() {
  requestAnimationFrame(frame);
  input?.update(1 / 60);
  if (live) ui.update(hud, camera, 1 / 60);
}
requestAnimationFrame(frame);

const device = params.get('device') ?? 'xbox';
if (!input) bus.emit('input:device', { device, connected: device === 'xbox' });
document.getElementById('bg').className = params.get('bg') ?? 'sky';
const screen = params.get('screen') ?? 'title';
if (screen === 'hud') {
  hud.mode = params.get('mode') ?? 'score';
  hud.nextRing.set(...RING_AT[params.get('ring') ?? 'ahead']);
  if (params.get('stall')) hud.stalled = true;
  if (params.get('behind')) hud.split = 1.08;
  ui.hide();
  live = true;
} else start(screen);

window.test = {
  ui, bus, save, storage, SaveStore, input, courseInfo, COURSE_IDS, hud, events, camera, start, Tutorial, AudioEngine, RING_AT,
  setLive(on) { live = on; },
};
window.testReady = true;
