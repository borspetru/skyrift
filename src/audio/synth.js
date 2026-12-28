/** Building blocks shared by the wind, effects and music. Every sound in the game is made from these. */

export const midi = (note) => 440 * 2 ** ((note - 69) / 12);
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stereo noise that loops without a click: the end is cross-faded into the start. */
export function noise(ctx, seconds, kind, seed) {
  const rate = ctx.sampleRate, n = Math.floor(seconds * rate), fade = Math.floor(0.25 * rate);
  const buf = ctx.createBuffer(2, n, rate);
  for (let ch = 0; ch < 2; ch++) {
    const r = random(seed + ch * 977), raw = new Float32Array(n + fade);
    let b0 = 0, b1 = 0, b2 = 0, last = 0;
    for (let i = 0; i < raw.length; i++) {
      const w = r() * 2 - 1;
      if (kind === 'pink') {
        b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
        raw[i] = (b0 + b1 + b2 + w * 0.1848) * 0.22;
      } else if (kind === 'brown') {
        last = (last + 0.02 * w) / 1.02;
        raw[i] = last * 3.2;
      } else raw[i] = w * 0.6;
    }
    const out = buf.getChannelData(ch);
    out.set(raw.subarray(0, n));
    for (let i = 0; i < fade; i++) {
      const k = i / fade;
      out[i] = raw[i] * Math.sqrt(k) + raw[n + i] * Math.sqrt(1 - k);
    }
  }
  return buf;
}

/** Room response: decaying noise that gets duller as it fades. */
export function room(ctx, seconds, seed) {
  const n = Math.floor(seconds * ctx.sampleRate), buf = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const r = random(seed + ch * 31), out = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n, k = 0.55 * (1 - t) ** 2 + 0.06;
      lp += ((r() * 2 - 1) - lp) * k;
      out[i] = lp * Math.exp(-6.2 * t) * Math.min(1, i / (0.012 * ctx.sampleRate));
    }
  }
  return buf;
}

/** Plucked string (Karplus-Strong) at a fixed pitch; played at other pitches by changing speed. */
export function string(ctx, freq, seconds, seed) {
  const rate = ctx.sampleRate, n = Math.floor(seconds * rate), buf = ctx.createBuffer(1, n, rate), out = buf.getChannelData(0);
  const period = Math.round(rate / freq), ring = new Float32Array(period), r = random(seed);
  let soft = 0;
  for (let i = 0; i < period; i++) { soft += ((r() * 2 - 1) - soft) * 0.2; ring[i] = soft; }
  const mean = ring.reduce((a, b) => a + b, 0) / period;
  for (let i = 0; i < period; i++) ring[i] -= mean;
  for (let i = 0; i < n; i++) {
    const k = i % period, v = ring[k];
    ring[k] = 0.4985 * (v + ring[(k + 1) % period]);
    out[i] = v * Math.min(1, (n - i) / (0.05 * rate));
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
  for (let i = 0; i < n; i++) out[i] /= peak;
  buf.pitch = rate / period;
  return buf;
}

export function gainNode(ctx, value, ...to) {
  const g = ctx.createGain();
  g.gain.value = value;
  for (const t of to) if (t) g.connect(t);
  return g;
}

export function filterNode(ctx, type, freq, q, to) {
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  if (to) f.connect(to);
  return f;
}

/** Click-free envelope: linear attack, optional hold, exponential fall. Returns the time it is silent. */
export function envelope(param, t, peak, attack, hold, fall) {
  param.setValueAtTime(0, t);
  param.linearRampToValueAtTime(peak, t + attack);
  param.setValueAtTime(peak, t + attack + hold);
  param.setTargetAtTime(0, t + attack + hold, fall / 5);
  return t + attack + hold + fall * 1.6;
}

/** One oscillator note. `to` may be any node; `glide` is a frequency reached by the end of the note. */
export function tone(ctx, to, { type = 'sine', freq, t, gain, attack = 0.004, hold = 0, fall = 0.3, detune = 0, glide = 0, glideTime = 0 }) {
  const osc = ctx.createOscillator(), g = ctx.createGain();
  osc.type = type; osc.detune.value = detune;
  osc.frequency.setValueAtTime(freq, t);
  if (glide) osc.frequency.exponentialRampToValueAtTime(glide, t + (glideTime || attack + hold + fall));
  const end = envelope(g.gain, t, gain, attack, hold, fall);
  osc.connect(g).connect(to);
  osc.start(t); osc.stop(end);
  return osc;
}

/** A shaped burst of noise through one filter whose frequency can move. */
export function burst(ctx, to, buffer, { type = 'bandpass', freq, glide = 0, glideTime = 0, q = 1, t, gain, attack = 0.004, hold = 0, fall = 0.2, offset = 0 }) {
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = buffer; src.loop = true;
  f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(freq, t);
  if (glide) f.frequency.exponentialRampToValueAtTime(glide, t + (glideTime || attack + hold + fall));
  const end = envelope(g.gain, t, gain, attack, hold, fall);
  src.connect(f).connect(g).connect(to);
  src.start(t, offset % buffer.duration); src.stop(end);
}

/** Soft FM bell. */
export function bell(ctx, to, { freq, t, gain, fall = 1.4, ratio = 3.01, depth = 1.6, attack = 0.004 }) {
  const mod = ctx.createOscillator(), amount = ctx.createGain(), car = ctx.createOscillator(), g = ctx.createGain();
  car.frequency.value = freq; mod.frequency.value = freq * ratio;
  amount.gain.setValueAtTime(freq * depth, t);
  amount.gain.setTargetAtTime(freq * depth * 0.05, t, fall * 0.12);
  const end = envelope(g.gain, t, gain, attack, 0, fall);
  mod.connect(amount).connect(car.frequency);
  car.connect(g).connect(to);
  mod.start(t); car.start(t); mod.stop(end); car.stop(end);
}
