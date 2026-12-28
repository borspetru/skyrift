import { bell, burst, clamp01, gainNode, tone } from './synth.js';

const SOUND_SPEED = 343, LONGEST_WAIT = 5;
const MAX_ACTIVE = 10;

const point = (p) => {
  const [x, y, z] = Array.isArray(p) ? p : [p?.x, p?.y, p?.z];
  return [x, y, z].every(Number.isFinite) ? { x, y, z } : null;
};
const seconds = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

/** How each kind fades with distance: half as loud at `half` metres, never below `least`, for `lasts` seconds. */
const KINDS = {
  crack: { half: 190, least: 0.4, lasts: 2.6 },
  shatter: { half: 130, least: 0.12, lasts: 2.4 },
  thunder: { half: 900, least: 0.3, lasts: 9 },
};

/**
 * Sounds that come from a place in the course, sent as `course:cue`:
 *   { type:'crack', pos, delay, land?, landPos? }   ice about to fall; `land` = seconds after the cue until it hits the floor
 *   { type:'thunder', pos }                         waits for the sound to arrive, about 1 s for every 343 m
 * Waiting is counted in game time, so a pause does not make a warning come early. They pan and fade as the player moves.
 */
export class Cues {
  constructor(ctx, { world, reverb, noises, rng, onplay }) {
    Object.assign(this, { ctx, world, reverb, noises, rng, onplay });
    this.waiting = [];
    this.active = [];
  }

  add(cue, view) {
    const pos = point(cue?.pos), wait = seconds(cue?.delay);
    if (cue?.type === 'crack') {
      this.waiting.push({ kind: 'crack', pos, wait });
      if (seconds(cue.land)) this.waiting.push({ kind: 'shatter', pos: point(cue.landPos) ?? pos, wait: cue.land });
    } else if (cue?.type === 'thunder') {
      const d = pos && view?.pos ? Math.hypot(pos.x - view.pos.x, pos.y - view.pos.y, pos.z - view.pos.z) : 400;
      this.waiting.push({ kind: 'thunder', pos, wait: wait + Math.min(LONGEST_WAIT, d / SOUND_SPEED), far: d });
    }
  }

  /** Forgets what has not sounded yet and fades out the rest, for a new run. */
  clear() {
    this.waiting.length = 0;
    for (const a of this.active) a.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    this.active.length = 0;
  }

  update(dt, view) {
    const now = this.ctx.currentTime;
    if (this.waiting.length) {
      for (const w of this.waiting) w.wait -= dt;
      const due = this.waiting.filter((w) => w.wait <= 0);
      if (due.length) this.waiting = this.waiting.filter((w) => w.wait > 0);
      for (const w of due) this.#start(w, view);
    }
    for (let i = this.active.length - 1; i >= 0; i--) {
      const a = this.active[i];
      if (now > a.until) { a.out.disconnect(); a.pan.disconnect(); this.active.splice(i, 1); } else this.#place(a, view, 0.05);
    }
  }

  #start({ kind, pos, far }, view) {
    if (this.active.length >= MAX_ACTIVE) return;
    const { ctx } = this, k = KINDS[kind];
    const pan = ctx.createStereoPanner(), out = gainNode(ctx, 0, pan);
    pan.connect(this.world);
    pan.connect(gainNode(ctx, 0.45, this.reverb));
    const a = { kind, pos, out, pan, until: ctx.currentTime + k.lasts };
    this.#place(a, view, 0);
    this.active.push(a);
    this.onplay?.(kind); // the music and wind start to give way first
    this[kind](out, ctx.currentTime + (kind === 'crack' ? 0.05 : 0.005), far);
  }

  // Left and right follow the heading only; the camera does not roll as far as the glider does.
  #place({ kind, pos, out, pan }, view, time) {
    let level = 0.8, side = 0;
    if (pos && view?.pos) {
      const dx = pos.x - view.pos.x, dy = pos.y - view.pos.y, dz = pos.z - view.pos.z, d = Math.hypot(dx, dy, dz) || 1;
      const { half, least } = KINDS[kind];
      level = Math.max(least, 1 / (1 + (d / half) ** 2));
      const q = view.quat;
      if (q) {
        const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y)), f = Math.hypot(fx, fz);
        if (f > 0.05) side = 0.85 * ((dx * -fz + dz * fx) / f / d);
      }
    }
    const now = this.ctx.currentTime;
    if (time) { out.gain.setTargetAtTime(level, now, time); pan.pan.setTargetAtTime(side, now, time); } else { out.gain.setValueAtTime(level, now); pan.pan.setValueAtTime(side, now); }
  }

  /** A sharp split that runs through the ice, a few splinters, then a low creak while it hangs on. */
  crack(out, t) {
    const { ctx, rng, noises } = this, vary = 0.92 + rng() * 0.16;
    burst(ctx, out, noises.white, { type: 'highpass', freq: 2200, q: 0.5, t, gain: 3.2, attack: 0.001, fall: 0.2, offset: rng() * 4 });
    burst(ctx, out, noises.pink, { freq: 1500 * vary, q: 0.8, t, gain: 2.6, attack: 0.001, fall: 0.28, offset: rng() * 4 });
    // High notes travel faster through ice than low ones, which gives a long crack its falling chirp.
    tone(ctx, out, { freq: 4300 * vary, glide: 420, glideTime: 0.09, t, gain: 0.7, attack: 0.001, fall: 0.24 });
    tone(ctx, out, { type: 'triangle', freq: 210, glide: 75, glideTime: 0.12, t, gain: 0.45, attack: 0.002, fall: 0.2 });
    for (const [at, g] of [[0.07, 0.8], [0.13, 0.5], [0.24, 0.75], [0.41, 0.4]]) {
      const s = t + at + rng() * 0.03;
      burst(ctx, out, noises.white, { freq: 2600 + rng() * 2600, q: 1.6, t: s, gain: g * 3, attack: 0.001, fall: 0.1, offset: rng() * 4 });
      tone(ctx, out, { freq: 3100 * vary * (0.7 + rng() * 0.5), glide: 700, glideTime: 0.04, t: s, gain: g * 0.4, attack: 0.001, fall: 0.1 });
    }
    // The creak: ice slipping and sticking many times a second, heard through the hollow of the hall.
    const creak = gainNode(ctx, 1, out);
    const tight = ctx.createBiquadFilter(), low = ctx.createBiquadFilter();
    tight.type = 'bandpass'; tight.frequency.value = 520 * vary; tight.Q.value = 5; tight.connect(gainNode(ctx, 1.5, creak));
    low.type = 'bandpass'; low.frequency.value = 190 * vary; low.Q.value = 2.2; low.connect(gainNode(ctx, 1.3, creak));
    for (const [at, from, to, length] of [[0.2, 34, 52, 0.42], [0.62, 58, 41, 0.55]]) {
      tone(ctx, tight, { type: 'sawtooth', freq: from * vary, glide: to * vary, glideTime: length, t: t + at, gain: 0.75, attack: 0.09, hold: length - 0.2, fall: 0.25 });
      tone(ctx, low, { type: 'sawtooth', freq: from * vary, glide: to * vary, glideTime: length, t: t + at, gain: 0.75, attack: 0.09, hold: length - 0.2, fall: 0.25 });
      tight.frequency.setValueAtTime(430 * vary, t + at);
      tight.frequency.linearRampToValueAtTime(690 * vary, t + at + length);
    }
  }

  /** Tonnes of ice meeting the floor: a thud, a crunch and a spray of glassy pieces. */
  shatter(out, t) {
    const { ctx, rng, noises } = this;
    tone(ctx, out, { freq: 96, glide: 33, glideTime: 0.3, t, gain: 0.55, attack: 0.003, hold: 0.04, fall: 0.5 });
    burst(ctx, out, noises.brown, { type: 'lowpass', freq: 900, glide: 260, glideTime: 0.4, q: 0.4, t, gain: 1, attack: 0.003, fall: 0.6, offset: rng() * 4 });
    burst(ctx, out, noises.pink, { freq: 700, glide: 300, glideTime: 0.5, q: 0.6, t, gain: 1.3, attack: 0.003, fall: 0.8, offset: rng() * 4 });
    burst(ctx, out, noises.white, { freq: 3000, glide: 1300, glideTime: 0.4, q: 0.7, t, gain: 1.3, attack: 0.002, fall: 0.6, offset: rng() * 4 });
    for (let i = 0; i < 14; i++) {
      const s = t + 0.02 + 0.8 * rng() ** 1.7;
      bell(ctx, out, { freq: 1500 + rng() * 2700, t: s, gain: 0.2 * (1 - (s - t) * 0.8), fall: 0.25 + rng() * 0.35, ratio: 2.76, depth: 0.9, attack: 0.001 });
    }
  }

  /** Close: a tearing crack, then the roll. Far away: only the roll, duller. */
  thunder(out, t, far = 400) {
    const { ctx, rng, noises } = this, near = clamp01(1 - far / 1100);
    if (near > 0.1) {
      for (let i = 0; i < 6; i++) {
        burst(ctx, out, noises.pink, { freq: 900 + rng() * 1500, q: 0.6, t: t + i * 0.045 + rng() * 0.03, gain: 1.5 * near * (1 - i * 0.1), attack: 0.002, fall: 0.25, offset: rng() * 4 });
      }
      tone(ctx, out, { freq: 90, glide: 34, glideTime: 0.4, t, gain: 0.7 * near, attack: 0.004, fall: 0.8 });
    }
    let at = t;
    for (let i = 0; i < 7; i++) { // echoes from further and further away
      const fade = 1 - i * 0.115, top = (260 + 620 * near) * fade;
      burst(ctx, out, noises.brown, { type: 'lowpass', freq: top, glide: top * 0.45, q: 0.5, t: at, gain: (1 + 0.6 * rng()) * fade, attack: 0.08 + rng() * 0.22, hold: 0.1, fall: 0.9 + rng() * 0.9, offset: rng() * 5 });
      burst(ctx, out, noises.pink, { freq: 200 + 120 * rng(), q: 0.6, t: at, gain: 1.6 * fade, attack: 0.12, fall: 0.7, offset: rng() * 5 });
      at += 0.28 + rng() * 0.62;
    }
  }
}
