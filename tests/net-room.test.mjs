// node --test tests/net-room.test.mjs     Online rooms without the internet: messages, poses, the start, results, leaving, bad data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { Room } from '../src/net/Room.js';
import { CODE_CHARS, MAX_PLAYERS, POSE_BYTES, cleanCode, cleanName, cleanRoom, decodePose, encodePose, makeCode, makePose, ranking } from '../src/net/protocol.js';

const NAMES = ['net:room', 'net:launch', 'net:go', 'net:lobby', 'net:closed', 'net:joined', 'net:left'];

/** A made-up internet: messages arrive when `flush` is called, in order, as JSON. */
function world() {
  let time = 0; const queue = [], hostLink = { onpeer: null, close() {} };
  const now = () => time;
  const flush = () => { while (queue.length) queue.shift()(); };
  const end = () => ({ open: true, onmessage: null, onpose: null, onclose: null });
  const pair = () => {
    const a = end(), b = end();
    const wire = (from, to) => {
      from.send = (m) => { const s = JSON.stringify(m); if (from.open) queue.push(() => { if (to.open) to.onmessage?.(JSON.parse(s)); }); };
      from.sendPose = (bytes) => { const copy = bytes.slice(0); queue.push(() => { if (to.open) to.onpose?.(copy); }); };
      from.close = () => { if (!from.open) return; from.open = false; queue.push(() => { if (to.open) { to.open = false; to.onclose?.(); } }); };
    };
    wire(a, b); wire(b, a);
    return [a, b];
  };
  const seat = (o) => {
    const bus = new EventBus(), events = [], poses = [];
    for (const n of NAMES) bus.on(n, (d) => events.push([n, d]));
    const room = new Room({ bus, now, code: 'ABCDE', ...o });
    room.onpose = (p) => poses.push({ ...p, pos: [...p.pos] });
    return { room, bus, events, poses, last: (n) => events.filter((e) => e[0] === n).at(-1)?.[1], count: (n) => events.filter((e) => e[0] === n).length };
  };
  const host = seat({ host: true, link: hostLink, me: { name: 'Ana', suit: 'suit-glacier', trail: 'trail-tide' } });
  const join = (name) => { const [a, b] = pair(); hostLink.onpeer(a); const g = seat({ host: false, link: { peer: b, close() { b.close(); } }, me: { name } }); g.wire = b; flush(); return g; };
  const wait = (s, rooms) => { for (let t = 0; t < s; t += 0.25) { time += 0.25; for (const r of rooms) r.room.update(); flush(); } };
  return { host, join, flush, wait };
}

test('codes and names are made safe', () => {
  for (let i = 0; i < 50; i++) assert.match(makeCode(), new RegExp(`^[${CODE_CHARS}]{5}$`));
  assert.equal(cleanCode(' ab-c d9xyz'), 'ABCD9');
  assert.equal(cleanName('  <b>Ștefan</b>  '), 'bȘtefanb');
  assert.equal(cleanName('\u202e\n\t'), 'Pilot');
  assert.equal([...cleanName('x'.repeat(99))].length, 12);
});

test('a pose survives the trip, and nonsense is refused', () => {
  const p = { ...makePose(), id: 3, round: 9, t: 12.5, pos: [100.25, -40.5, 3000], vel: [30, -80.55, 2], quat: [0.5, -0.5, 0.5, 0.5], steerX: -1, steerY: 0.5, tuck: 0.4, crashed: true, trick: 'twist', trickTime: 0.6, trickDir: -1, ring: 17, gap: 123.4, score: 27500 };
  const bytes = encodePose(p), q = decodePose(bytes);
  assert.equal(bytes.byteLength, POSE_BYTES);
  for (const k of ['id', 'round', 'crashed', 'finished', 'trick', 'trickDir', 'ring', 'score']) assert.equal(q[k], p[k], k);
  for (const k of ['pos', 'vel', 'quat']) p[k].forEach((v, i) => assert.ok(Math.abs(q[k][i] - v) < 0.01, k));
  for (const k of ['t', 'steerX', 'steerY', 'tuck', 'trickTime', 'gap']) assert.ok(Math.abs(q[k] - p[k]) < 0.06, k);
  assert.equal(decodePose(new ArrayBuffer(10)), null);
  assert.equal(decodePose('hello'), null);
  assert.equal(decodePose(encodePose({ ...p, pos: [NaN, 0, 0] })), null);
  assert.equal(decodePose(new ArrayBuffer(POSE_BYTES)), null);
});

test('three friends: join, load, start together, results, next round', () => {
  const w = world(), { host } = w, b = w.join('Bo'), c = w.join('Cy');
  assert.deepEqual(host.room.players.map((p) => p.name), ['Ana', 'Bo', 'Cy']);
  assert.deepEqual(c.room.players, host.room.players);
  assert.equal(c.room.players[0].suit, 'suit-glacier');
  host.room.choose({ courseId: 'neon-city', mode: 'score' }); w.flush();
  assert.equal(b.room.courseId, 'neon-city');
  host.room.launch(); w.flush();
  for (const s of [host, b, c]) assert.deepEqual(s.last('net:launch'), { round: 1, courseId: 'neon-city', mode: 'score' });
  host.room.ready(1); b.room.ready(1); w.flush();
  assert.equal(host.count('net:go'), 0, 'waits for the last one');
  c.room.ready(1); w.flush();
  for (const s of [host, b, c]) assert.equal(s.count('net:go'), 1);
  const pose = { ...makePose(), pos: [1, 2, 3] };
  b.room.sendPose(pose); w.flush();
  assert.equal(host.poses.length, 1); assert.equal(c.poses.length, 1); assert.equal(b.poses.length, 0);
  assert.equal(c.poses[0].id, b.room.id);
  b.room.finish({ time: 90, score: 500, medal: 'gold' }); w.flush(); host.room.finish({ time: 80, score: 900 }); w.flush();
  assert.equal(c.room.player(b.room.id).result.medal, 'gold');
  assert.equal(c.room.player(c.room.id).phase, 'flying');
  assert.deepEqual(ranking(c.room.players.map((p) => ({ ...p, score: 700, ring: 0, gap: 0 })), 'score').map((p) => p.name), ['Ana', 'Cy', 'Bo']);
  host.room.toLobby(); w.flush();
  assert.equal(b.count('net:lobby'), 1); assert.equal(b.room.stage, 'lobby');
  host.room.launch(); w.flush();
  assert.equal(b.last('net:launch').round, 2);
  assert.equal(b.room.players.every((p) => p.result === null), true);
});

test('the start waits less for those who hear it later', () => {
  const w = world(), b = w.join('Bo'), { host } = w;
  [...host.room.peers.values()][0].lag = 0.2;
  host.room.launch(); w.flush(); host.room.ready(1); b.room.ready(1); w.flush();
  assert.ok(Math.abs(host.last('net:go').wait - 0.2) < 1e-9); assert.equal(b.last('net:go').wait, 0);
});

test('a slow PC does not hold the others up for ever, and may still fly', () => {
  const w = world(), b = w.join('Bo'), all = [w.host, b];
  w.host.room.launch(); w.flush(); w.host.room.ready(1);
  w.wait(40, all); assert.equal(w.host.count('net:go'), 0);
  w.wait(6, all); assert.equal(w.host.count('net:go'), 1); assert.equal(b.count('net:go'), 0);
  b.room.ready(1); w.flush(); assert.equal(b.count('net:go'), 1);
});

test('leaving: a guest, a guest while loading, a silent guest, the host', () => {
  const w = world(), b = w.join('Bo'), c = w.join('Cy'), d = w.join('Di'), { host } = w;
  b.room.leave(); w.flush();
  assert.equal(host.last('net:left').name, 'Bo'); assert.equal(c.last('net:left').name, 'Bo');
  assert.equal(b.last('net:closed').why, null);
  host.room.launch(); w.flush(); host.room.ready(1); d.room.ready(1); w.flush(); assert.equal(host.count('net:go'), 0);
  c.room.leave(); w.flush(); assert.equal(host.count('net:go'), 1, 'nobody waits for somebody who left');
  w.wait(5, [host, d]); assert.equal(host.room.players.length, 2, 'answering pings keeps a guest in');
  d.wire.onmessage = null; w.wait(14, [host]); assert.equal(host.room.players.length, 1);
  const e = w.join('Ed'); assert.equal(e.room.id, 1, 'numbers are used again');
  host.room.leave(); w.flush(); assert.equal(e.last('net:closed').why, 'lost');
});

test('a full room, another version and bad messages', () => {
  const w = world(), { host } = w;
  for (let i = 1; i < MAX_PLAYERS; i++) w.join(`P${i}`);
  assert.equal(w.join('Late').last('net:closed').why, 'full');
  const v = world(), b = v.join('Bo'), before = JSON.stringify(v.host.room.players);
  for (const m of [null, 5, 'x', [], { k: 'room', players: [] }, { k: 'finish', round: 0, result: { time: -1 } }, { k: 'ready', round: 77 }, { k: 'launch', courseId: '../x' }, { k: 'hello', v: 1, name: 'Again' }]) b.wire.send(m);
  v.flush(); assert.equal(JSON.stringify(v.host.room.players), before);
  assert.equal(cleanRoom({ courseId: 'nowhere', mode: 'time', players: [] }), null);
  const r = cleanRoom({ courseId: 'red-canyon', mode: 'time', stage: 'zzz', players: [{ id: 1, name: '<img src=x>', suit: 'none', result: { time: 'a' } }, { id: 1, name: 'twin' }, { id: 'q' }] });
  assert.equal(r.players.length, 1); assert.equal(r.players[0].name, 'img srcx'); assert.equal(r.stage, 'lobby'); assert.equal(r.players[0].result.time, 0);
});

test('places: finished first, then who got further', () => {
  const a = { n: 'a', ring: 5, gap: 10 }, b = { n: 'b', ring: 5, gap: 4 }, c = { n: 'c', ring: 1, gap: 0, result: { time: 70 } }, d = { n: 'd', ring: 9, gap: 0, result: { time: 60 } };
  assert.deepEqual(ranking([a, b, c, d], 'time').map((p) => p.n), ['d', 'c', 'b', 'a']);
});

test('a friend is drawn smoothly although poses come unevenly, get lost and overtake each other', async () => {
  const { Track } = await import('../src/net/Remotes.js');
  const { Vector3, Quaternion } = await import('three');
  const track = new Track(), out = { pos: new Vector3(), vel: new Vector3(), quat: new Quaternion() }, wire = [];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const where = (t) => 40 * t + 8 * Math.sin(t * 2), speed = (t) => 40 + 16 * Math.cos(t * 2);
  for (let i = 0; i < 300; i++) { const t = i / 30; if (rnd() > 0.05) wire.push([500 + t + 0.05 + rnd() * 0.04, { ...makePose(), t, pos: [where(t), 0, 0], vel: [speed(t), 0, 0] }]); }
  wire.sort((a, b) => a[0] - b[0]);
  let last = null, worst = 0, off = 0;
  for (let now = 500.3; now < 509.9; now += 1 / 60) {
    while (wire.length && wire[0][0] <= now) { const [at, p] = wire.shift(); track.push(p, at); }
    assert.ok(track.sample(now, out));
    if (last !== null && now > 501) { const v = (out.pos.x - last) * 60, real = speed(now - 500.17); worst = Math.max(worst, Math.abs(v - real)); off = Math.max(off, Math.abs(out.pos.x - where(now - 500.17))); }
    last = out.pos.x;
  }
  assert.ok(worst < 12, `speed off by ${worst.toFixed(1)} m/s`); assert.ok(off < 1.5, `place off by ${off.toFixed(2)} m`);
  assert.equal(track.sample(520, out), false, 'gone after a while');
});
