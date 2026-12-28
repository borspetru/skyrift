/**
 * Seeded random numbers and gradient noise. The same seed always gives the same course, in Node and in the browser.
 */

/** 32-bit hash of a string, used to turn course ids into seeds. */
export function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/**
 * Seeded generator. `rng()` is 0..1, plus helpers for the usual cases.
 * @param {number} seed
 */
export function createRng(seed) {
  let a = seed >>> 0;
  const rng = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rng.range = (lo, hi) => lo + (hi - lo) * rng();
  rng.int = (lo, hi) => Math.floor(rng.range(lo, hi + 1));
  rng.pick = (list) => list[Math.floor(rng() * list.length)];
  rng.sign = () => (rng() < 0.5 ? -1 : 1);
  /** Independent generator, so adding an object in one place does not reshuffle everything after it. */
  rng.fork = (key) => createRng((seed ^ hashString(String(key))) >>> 0);
  return rng;
}

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a, b, t) => a + (b - a) * t;

// The 16 gradient directions as tables: x, y and z weights.
const GX = new Float64Array(16), GY = new Float64Array(16), GZ = new Float64Array(16);
for (let k = 0; k < 16; k++) {
  const u = k & 1 ? -1 : 1, v = k & 2 ? -1 : 1;
  if (k < 8) GX[k] += u; else GY[k] += u;
  if (k < 4) GY[k] += v; else if (k === 12 || k === 14) GX[k] += v; else GZ[k] += v;
}

/**
 * Gradient noise, roughly -1..1.
 * @param {number} seed
 */
export function createNoise(seed) {
  const rng = createRng(seed);
  const p = new Uint8Array(514); // doubled, so lookups never need wrapping
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = p[i]; p[i] = p[j]; p[j] = t; }
  for (let i = 0; i < 258; i++) p[i + 256] = p[i];

  function noise3(x, y, z) {
    const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
    const X = fx & 255, Y = fy & 255, Z = fz & 255;
    x -= fx; y -= fy; z -= fz;
    const u = fade(x), v = fade(y), w = fade(z);
    const x1 = x - 1, y1 = y - 1, z1 = z - 1;
    const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z, B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
    let h = p[AA] & 15; const a0 = GX[h] * x + GY[h] * y + GZ[h] * z;
    h = p[BA] & 15; const b0 = GX[h] * x1 + GY[h] * y + GZ[h] * z;
    h = p[AB] & 15; const c0 = GX[h] * x + GY[h] * y1 + GZ[h] * z;
    h = p[BB] & 15; const d0 = GX[h] * x1 + GY[h] * y1 + GZ[h] * z;
    h = p[AA + 1] & 15; const a1 = GX[h] * x + GY[h] * y + GZ[h] * z1;
    h = p[BA + 1] & 15; const b1 = GX[h] * x1 + GY[h] * y + GZ[h] * z1;
    h = p[AB + 1] & 15; const c1 = GX[h] * x + GY[h] * y1 + GZ[h] * z1;
    h = p[BB + 1] & 15; const d1 = GX[h] * x1 + GY[h] * y1 + GZ[h] * z1;
    const i0 = a0 + (b0 - a0) * u, j0 = c0 + (d0 - c0) * u, i1 = a1 + (b1 - a1) * u, j1 = c1 + (d1 - c1) * u;
    const l0 = i0 + (j0 - i0) * v, l1 = i1 + (j1 - i1) * v;
    return l0 + (l1 - l0) * w;
  }

  const noise2 = (x, y) => noise3(x, y, 0.371);

  function fbm(x, y, z, octaves = 4, gain = 0.5, lacunarity = 2.03) {
    let amp = 1, sum = 0, norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * noise3(x, y, z);
      norm += amp;
      amp *= gain;
      x = x * lacunarity + 17.3; y = y * lacunarity + 5.1; z = z * lacunarity + 9.7;
    }
    return sum / norm;
  }

  /** Sharp ridges, 0..1. Good for eroded rock. */
  function ridged(x, y, z, octaves = 4) {
    let amp = 0.5, sum = 0, prev = 1;
    for (let i = 0; i < octaves; i++) {
      const n = 1 - Math.abs(noise3(x, y, z));
      const s = n * n * prev;
      sum += s * amp;
      prev = s;
      amp *= 0.5;
      x = x * 2.07 + 3.1; y = y * 2.07 + 11.9; z = z * 2.07 + 7.7;
    }
    return sum;
  }

  return { noise2, noise3, fbm, ridged };
}

export const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const mix = lerp;
