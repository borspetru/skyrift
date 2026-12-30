/**
 * What players in a room send each other. Everything that arrives comes from another PC, so it is checked before use:
 * `clean*` functions return a safe copy or null.
 *
 * Messages (JSON, always delivered, in order), `k` = kind:
 *   guest to host  hello {v, name, suit, trail} | pong {n} | ready {round} | finish {round, result} | bye {}
 *   host to guest  welcome {id} | refuse {why} | ping {n} | room {...} | launch {round, courseId, mode} | go {round, wait} | lobby {}
 * Poses (binary, may get lost) travel separately: see encodePose.
 */
import { COURSE_IDS, MODES } from '../core/constants.js';
import { DEFAULT_STYLE, SUITS, TRAILS, TIERS } from '../save/catalog.js';

/** Raise it when old and new versions of the game can no longer play together. */
export const PROTOCOL = 1;
export const MAX_PLAYERS = 6;
export const NAME_LENGTH = 12;
export const CODE_LENGTH = 5;
/** No letters and digits that look alike (I, L, O, 0, 1). */
export const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const PHASES = ['lobby', 'loading', 'ready', 'flying', 'finished'];

export function makeCode() {
  const bytes = crypto.getRandomValues(new Uint32Array(CODE_LENGTH));
  return Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
}

/** Whatever was typed or pasted, as far as it can be part of a code. */
export const cleanCode = (text) => [...String(text ?? '').toUpperCase()].filter((c) => CODE_CHARS.includes(c)).slice(0, CODE_LENGTH).join('');

/** Letters of any language, digits, spaces and a few signs; never empty. */
export function cleanName(text, fallback = 'Pilot') {
  const s = [...String(text ?? '').normalize('NFC').replace(/[^\p{L}\p{N} ._'-]/gu, '').replace(/\s+/g, ' ').trim()].slice(0, NAME_LENGTH).join('').trim();
  return s || fallback;
}

const oneOf = (list, value, fallback) => (list.includes(value) ? value : fallback);
const number = (v, min, max, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);
const whole = (v, min, max, fallback = 0) => Math.round(number(v, min, max, fallback));

export const cleanLook = (m) => ({
  name: cleanName(m?.name),
  suit: oneOf(SUITS.map((s) => s.id), m?.suit, DEFAULT_STYLE.suit),
  trail: oneOf(TRAILS.map((t) => t.id), m?.trail, DEFAULT_STYLE.trail),
});

export function cleanLaunch(m) {
  if (!COURSE_IDS.includes(m?.courseId) || !MODES.includes(m.mode)) return null;
  return { round: whole(m.round, 0, 255), courseId: m.courseId, mode: m.mode };
}

export function cleanResult(r) {
  if (!r || typeof r !== 'object') return null;
  return {
    time: number(r.time, 0, 36000), score: whole(r.score, 0, 1e8), crashes: whole(r.crashes, 0, 9999),
    tricks: whole(r.tricks, 0, 9999), medal: oneOf(TIERS, r.medal, null),
  };
}

/** The whole room as the host sees it. */
export function cleanRoom(m) {
  if (!m || !Array.isArray(m.players)) return null;
  const launch = cleanLaunch(m), seen = new Set(), players = [];
  if (!launch) return null;
  for (const p of m.players.slice(0, MAX_PLAYERS)) {
    const id = whole(p?.id, 0, 255, -1);
    if (id < 0 || seen.has(id)) continue;
    seen.add(id);
    players.push({ id, ...cleanLook(p), phase: oneOf(PHASES, p.phase, 'lobby'), result: cleanResult(p.result) });
  }
  return { ...launch, stage: oneOf(['lobby', 'loading', 'racing'], m.stage, 'lobby'), players };
}

// ---- poses ----

export const POSE_HZ = 30;
export const POSE_BYTES = 46;
const TRICK_IDS = [null, 'backflip', 'twist'];
const FLAG = { crashed: 1, boosting: 2, stalled: 4, finished: 8, left: 16 };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const i16 = (v) => clamp(Math.round(v), -32767, 32767);

export const makePose = () => ({
  id: 0, round: 0, t: 0, pos: [0, 0, 0], vel: [0, 0, 0], quat: [0, 0, 0, 1], steerX: 0, steerY: 0, tuck: 0,
  crashed: false, boosting: false, stalled: false, finished: false, trick: null, trickTime: 0, trickDir: 1, ring: 0, gap: 0, score: 0,
});

/** One moment of a flight in 46 bytes. `t` is the sender's own clock in seconds; only differences between them matter. */
export function encodePose(p, buffer = new ArrayBuffer(POSE_BYTES)) {
  const d = new DataView(buffer);
  let flags = 0;
  for (const k in FLAG) if (p[k]) flags |= FLAG[k];
  if (p.trickDir < 0) flags |= FLAG.left;
  d.setUint8(0, PROTOCOL); d.setUint8(1, p.id); d.setUint8(2, p.round & 255); d.setUint8(3, flags);
  d.setFloat32(4, p.t, true);
  for (let i = 0; i < 3; i++) { d.setFloat32(8 + i * 4, p.pos[i], true); d.setInt16(20 + i * 2, i16(p.vel[i] * 100), true); }
  for (let i = 0; i < 4; i++) d.setInt16(26 + i * 2, i16(p.quat[i] * 32767), true);
  d.setInt8(34, clamp(Math.round(p.steerX * 127), -127, 127)); d.setInt8(35, clamp(Math.round(p.steerY * 127), -127, 127));
  d.setUint8(36, clamp(Math.round(p.tuck * 255), 0, 255));
  d.setUint8(37, Math.max(0, TRICK_IDS.indexOf(p.trick))); d.setUint8(38, clamp(Math.round(p.trickTime * 200), 0, 255));
  d.setUint8(39, clamp(p.ring, 0, 255)); d.setUint16(40, clamp(Math.round(p.gap * 10), 0, 65535), true);
  d.setUint32(42, clamp(Math.round(p.score), 0, 4294967295), true);
  return buffer;
}

/** @returns a pose, or null when the bytes make no sense */
export function decodePose(buffer, out = makePose()) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== POSE_BYTES) return null;
  const d = new DataView(buffer);
  if (d.getUint8(0) !== PROTOCOL) return null;
  const flags = d.getUint8(3);
  out.id = d.getUint8(1); out.round = d.getUint8(2); out.t = d.getFloat32(4, true);
  let ok = Number.isFinite(out.t), length = 0;
  for (let i = 0; i < 3; i++) {
    out.pos[i] = d.getFloat32(8 + i * 4, true); out.vel[i] = d.getInt16(20 + i * 2, true) / 100;
    if (!(Math.abs(out.pos[i]) < 1e5)) ok = false;
  }
  for (let i = 0; i < 4; i++) { out.quat[i] = d.getInt16(26 + i * 2, true) / 32767; length += out.quat[i] ** 2; }
  if (!ok || length < 0.5) return null;
  for (let i = 0; i < 4; i++) out.quat[i] /= Math.sqrt(length);
  out.steerX = d.getInt8(34) / 127; out.steerY = d.getInt8(35) / 127; out.tuck = d.getUint8(36) / 255;
  out.trick = TRICK_IDS[d.getUint8(37)] ?? null; out.trickTime = d.getUint8(38) / 200;
  out.ring = d.getUint8(39); out.gap = d.getUint16(40, true) / 10; out.score = d.getUint32(42, true);
  out.crashed = !!(flags & FLAG.crashed); out.boosting = !!(flags & FLAG.boosting); out.stalled = !!(flags & FLAG.stalled);
  out.finished = !!(flags & FLAG.finished); out.trickDir = flags & FLAG.left ? -1 : 1;
  return out;
}

/** The host passes a pose on under the sender's real number, whatever the sender claimed. */
export function stampPose(buffer, id) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== POSE_BYTES) return false;
  new DataView(buffer).setUint8(1, id);
  return true;
}

/**
 * Who is in front. Finished players come first, then whoever got further. In Score Attack only points count.
 * `list`: { result?, finished, ring, gap, score }. Returns a new, sorted list.
 */
export function ranking(list, mode) {
  const by = mode === 'score'
    ? (a, b) => (b.result?.score ?? b.score) - (a.result?.score ?? a.score)
    : (a, b) => {
      if (a.result && b.result) return a.result.time - b.result.time;
      if (a.result || b.result) return a.result ? -1 : 1;
      return b.ring - a.ring || a.gap - b.gap;
    };
  return [...list].sort(by);
}
