/**
 * Packs a ghost into a short string for localStorage: about 11 bytes a sample before base64,
 * so a two-minute run at 20 Hz takes roughly 35 KB.
 *
 * Decoded form: { hz, count, pos:Float32Array(3n), quat:Float32Array(4n), tuck:Float32Array(n) }
 */
const VERSION = 1;
const HEADER = 24;
const STRIDE = 11;
const POS_STEP = 1 / 64; // metres; the int16 delta reaches 512 m between samples
const QMAX = Math.SQRT1_2;
const MAX_SAMPLES = 20 * 60 * 15;

const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x2000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x2000));
  return btoa(s);
}

function fromBase64(text) {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// "Smallest three": drop the largest component and store the others in 10 bits each.
function packQuat(q, o) {
  let big = 0;
  for (let i = 1; i < 4; i++) if (Math.abs(q[o + i]) > Math.abs(q[o + big])) big = i;
  const sign = q[o + big] < 0 ? -1 : 1;
  let bits = big;
  for (let i = 0; i < 4; i++) {
    if (i !== big) bits = bits * 1024 + clampInt(((q[o + i] * sign) / QMAX) * 511 + 511, 0, 1022);
  }
  return bits;
}

function unpackQuat(bits, out, o) {
  const c = bits % 1024; bits = Math.floor(bits / 1024);
  const b = bits % 1024; bits = Math.floor(bits / 1024);
  const a = bits % 1024;
  const big = Math.floor(bits / 1024);
  const vals = [a, b, c];
  let sum = 0, k = 0;
  for (let i = 0; i < 4; i++) {
    if (i === big) continue;
    const v = ((vals[k++] - 511) / 511) * QMAX;
    out[o + i] = v;
    sum += v * v;
  }
  out[o + big] = Math.sqrt(Math.max(0, 1 - sum));
}

/** @returns {string|null} null when the ghost is empty or malformed */
export function encodeGhost(g) {
  const n = g?.count ?? (g?.pos ? Math.floor(g.pos.length / 3) : 0);
  if (!(n > 0) || n > MAX_SAMPLES || g.pos.length < n * 3 || !g.quat || g.quat.length < n * 4) return null;
  const buf = new ArrayBuffer(HEADER + n * STRIDE);
  const v = new DataView(buf);
  v.setUint8(0, VERSION);
  v.setUint8(1, clampInt(g.hz ?? 20, 1, 255));
  v.setUint32(4, n, true);
  const last = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    if (!Number.isFinite(g.pos[k])) return null;
    v.setFloat32(8 + k * 4, g.pos[k], true);
    last[k] = v.getFloat32(8 + k * 4, true);
  }
  for (let i = 0; i < n; i++) {
    const o = HEADER + i * STRIDE;
    for (let k = 0; k < 3; k++) {
      const p = g.pos[i * 3 + k];
      if (!Number.isFinite(p) || !Number.isFinite(g.quat[i * 4 + k]) || !Number.isFinite(g.quat[i * 4 + 3])) return null;
      const delta = clampInt((p - last[k]) / POS_STEP, -32768, 32767);
      v.setInt16(o + k * 2, delta, true);
      last[k] += delta * POS_STEP; // track the decoder so rounding never accumulates
    }
    v.setUint32(o + 6, packQuat(g.quat, i * 4), true);
    v.setUint8(o + 10, clampInt((g.tuck?.[i] ?? 0) * 255, 0, 255));
  }
  return toBase64(new Uint8Array(buf));
}

/** @returns the decoded ghost, or null if the text is damaged */
export function decodeGhost(text) {
  try {
    const bytes = fromBase64(text);
    const v = new DataView(bytes.buffer);
    if (v.getUint8(0) !== VERSION) return null;
    const hz = v.getUint8(1);
    const n = v.getUint32(4, true);
    if (!hz || !n || n > MAX_SAMPLES || bytes.length !== HEADER + n * STRIDE) return null;
    const pos = new Float32Array(n * 3), quat = new Float32Array(n * 4), tuck = new Float32Array(n);
    const last = [0, 1, 2].map((k) => v.getFloat32(8 + k * 4, true));
    if (!last.every(Number.isFinite)) return null;
    for (let i = 0; i < n; i++) {
      const o = HEADER + i * STRIDE;
      for (let k = 0; k < 3; k++) pos[i * 3 + k] = last[k] += v.getInt16(o + k * 2, true) * POS_STEP;
      unpackQuat(v.getUint32(o + 6, true), quat, i * 4);
      tuck[i] = v.getUint8(o + 10) / 255;
    }
    return { hz, count: n, pos, quat, tuck };
  } catch {
    return null;
  }
}
