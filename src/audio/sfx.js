import { bell, burst, clamp01, filterNode, gainNode, midi, tone } from './synth.js';

/** One-shot effects, plus the sustained boost. `world` stops when paused, `ui` does not. */
export class Sfx {
  constructor(ctx, { world, ui, reverb, noises, rng }) {
    Object.assign(this, { ctx, world, ui, reverb, noises, rng });
    this.scale = [0, 2, 4, 7, 9];
    this.root = 74;
    this.side = 1;
    this.lastMove = 0;

    // Chimes and medals share one tone control so nothing is ever piercing.
    this.shine = filterNode(ctx, 'lowpass', 5200, 0.3);
    this.shine.connect(world);
    this.shine.connect(gainNode(ctx, 0.5, reverb));
    this.uiShine = filterNode(ctx, 'lowpass', 4800, 0.3);
    this.uiShine.connect(ui);
    this.uiShine.connect(gainNode(ctx, 0.35, reverb));

    // Boost: a low engine-like roar and a bright jet of air, both always running and usually silent.
    this.roar = gainNode(ctx, 0, world);
    this.roarTone = filterNode(ctx, 'lowpass', 240, 0.8, this.roar);
    for (const [f, type] of [[55, 'sawtooth'], [55.6, 'sawtooth'], [82.6, 'triangle']]) {
      const o = ctx.createOscillator();
      o.type = type; o.frequency.value = f;
      o.connect(gainNode(ctx, 0.3, this.roarTone));
      o.start();
    }
    this.jet = gainNode(ctx, 0, world);
    this.jetTone = filterNode(ctx, 'bandpass', 700, 0.6, this.jet);
    const air = ctx.createBufferSource();
    air.buffer = noises.pink; air.loop = true;
    air.connect(this.jetTone); air.start(0, 1.1);
  }

  get now() { return this.ctx.currentTime + 0.005; }

  /** Tunes the chimes to the music. */
  setKey(root, scale) { this.root = root; this.scale = scale; }

  note(degree) {
    const n = this.scale.length, octave = Math.floor(degree / n);
    return midi(this.root + this.scale[degree - octave * n] + 12 * octave);
  }

  boost(on) {
    const t = this.now;
    const go = (param, value, time) => param.setTargetAtTime(value, t, time);
    go(this.roar.gain, on ? 0.34 : 0, on ? 0.07 : 0.16);
    go(this.roarTone.frequency, on ? 520 : 200, on ? 0.25 : 0.2);
    go(this.jet.gain, on ? 0.34 : 0, on ? 0.06 : 0.22);
    go(this.jetTone.frequency, on ? 1500 : 500, on ? 0.3 : 0.25);
    if (!on) return;
    burst(this.ctx, this.world, this.noises.pink, { freq: 300, glide: 2200, glideTime: 0.28, q: 0.8, t, gain: 0.75, attack: 0.03, fall: 0.5, offset: this.rng() * 3 });
    tone(this.ctx, this.world, { freq: 130, glide: 48, glideTime: 0.3, t, gain: 0.5, attack: 0.008, fall: 0.4 });
  }

  /** Climbs two octaves of the course's scale from the first ring to the last. */
  ring(index, total, type) {
    const t = this.now, degree = Math.round((index / Math.max(1, total - 1)) * 10);
    if (type === 'finish') {
      [0, 2, 4, 5, 7].forEach((d, i) => bell(this.ctx, this.shine, { freq: this.note(5 + d), t: t + i * 0.085, gain: 0.2, fall: 2.4 }));
      tone(this.ctx, this.shine, { type: 'triangle', freq: this.note(0) / 2, t, gain: 0.22, attack: 0.02, hold: 0.3, fall: 1.6 });
      return;
    }
    bell(this.ctx, this.shine, { freq: this.note(degree), t, gain: 0.27, fall: 1.3 });
    // Neighbouring rings can share a note; the second one adds a harmony above.
    if (index % 2) bell(this.ctx, this.shine, { freq: this.note(degree + 2), t: t + 0.06, gain: 0.13, fall: 1.1 });
    tone(this.ctx, this.shine, { freq: this.note(degree) / 2, t, gain: 0.12, attack: 0.006, fall: 0.6 });
    if (type === 'boost') for (let i = 1; i <= 4; i++) bell(this.ctx, this.shine, { freq: this.note(degree + i), t: t + i * 0.05, gain: 0.1, fall: 0.7 });
  }

  nearMiss(distance) {
    const t = this.now, close = clamp01(1 - (distance ?? 2) / 5);
    const pan = this.ctx.createStereoPanner();
    this.side = -this.side;
    pan.pan.setValueAtTime(-0.7 * this.side, t);
    pan.pan.linearRampToValueAtTime(0.7 * this.side, t + 0.34);
    pan.connect(this.world);
    // Rising then falling pitch, like something going past.
    burst(this.ctx, pan, this.noises.pink, { freq: 600, glide: 2300, glideTime: 0.13, q: 1.4, t, gain: 0.65 + 0.5 * close, attack: 0.09, fall: 0.12, offset: this.rng() * 3 });
    burst(this.ctx, pan, this.noises.pink, { freq: 2100, glide: 380, glideTime: 0.3, q: 1.2, t: t + 0.1, gain: 0.6 + 0.5 * close, attack: 0.03, fall: 0.32, offset: this.rng() * 3 });
  }

  /** The body cuts through the air: one long swoop over the head for a flip, two quick ones from side to side for a twist. */
  trick(id, dir = 1, duration = 1) {
    this.trickStop();
    const { ctx } = this, t = this.now, pan = ctx.createStereoPanner(), out = gainNode(ctx, 1, pan);
    pan.connect(this.world);
    const twist = id === 'twist', turns = twist ? 2 : 1, length = duration / turns;
    if (twist) for (let i = 0; i <= 4; i++) pan.pan[i ? 'linearRampToValueAtTime' : 'setValueAtTime'](dir * (i % 2 ? 0.6 : -0.6), t + (i / 4) * duration);
    for (let i = 0; i < turns; i++) {
      const at = t + i * length, up = length * 0.45, low = twist ? 520 : 320, high = twist ? 2600 : 1900;
      burst(ctx, out, this.noises.pink, { freq: low, glide: high, glideTime: up, q: 1.1, t: at, gain: 0.8 - i * 0.2, attack: up, fall: 0.12, offset: this.rng() * 3 });
      burst(ctx, out, this.noises.pink, { freq: high, glide: low * 0.8, glideTime: length * 0.55, q: 0.9, t: at + up, gain: 0.8 - i * 0.2, attack: 0.05, fall: length * 0.6, offset: this.rng() * 3 });
    }
    this.trickOut = out;
  }

  trickStop() {
    this.trickOut?.gain.setTargetAtTime(0, this.now, 0.04);
    this.trickOut = null;
  }

  /** Wings snap open again: a slap of fabric, a push of air and two notes of the course's chime. */
  trickLand(id) {
    const { ctx } = this, t = this.now, top = id === 'backflip' ? 6 : 4;
    this.trickOut = null; // it has nearly faded by itself
    burst(ctx, this.world, this.noises.pink, { freq: 900, glide: 420, glideTime: 0.08, q: 0.7, t, gain: 0.8, attack: 0.002, fall: 0.1, offset: this.rng() * 3 });
    tone(ctx, this.world, { freq: 150, glide: 62, glideTime: 0.16, t, gain: 0.42, attack: 0.004, fall: 0.24 });
    bell(ctx, this.shine, { freq: this.note(top), t: t + 0.03, gain: 0.17, fall: 0.8 });
    bell(ctx, this.shine, { freq: this.note(top + 2), t: t + 0.11, gain: 0.17, fall: 1.1 });
  }

  /** Time sinks and rises again, like a record being held and let go. */
  slowTime(on) {
    const { ctx } = this, t = this.now, [from, to] = on ? [330, 82] : [98, 294];
    tone(ctx, this.shine, { type: 'triangle', freq: from, glide: to, glideTime: on ? 0.5 : 0.3, t, gain: 0.3, attack: 0.02, hold: 0.1, fall: on ? 0.8 : 0.35 });
    tone(ctx, this.shine, { freq: from * 1.5, glide: to * 1.5, glideTime: on ? 0.5 : 0.3, t, gain: 0.14, attack: 0.02, hold: 0.1, fall: on ? 0.8 : 0.35 });
    burst(ctx, this.world, this.noises.pink, { freq: on ? 1800 : 260, glide: on ? 180 : 2000, glideTime: 0.4, q: 0.9, t, gain: 0.5, attack: on ? 0.02 : 0.2, fall: 0.35, offset: this.rng() * 3 });
    if (on) tone(ctx, this.world, { freq: 62, glide: 44, glideTime: 0.6, t, gain: 0.45, attack: 0.02, fall: 0.8 });
  }

  combo(n) {
    if (n < 2) return;
    bell(this.ctx, this.shine, { freq: this.note(Math.min(12, n + 3)), t: this.now + 0.05, gain: 0.1, fall: 0.35, ratio: 2, depth: 0.7 });
  }

  crash(speed = 40) {
    const t = this.now, hard = 0.55 + 0.45 * clamp01(speed / 70);
    tone(this.ctx, this.world, { freq: 125, glide: 36, glideTime: 0.28, t, gain: 0.95 * hard, attack: 0.003, hold: 0.03, fall: 0.5 });
    burst(this.ctx, this.world, this.noises.brown, { type: 'lowpass', freq: 1400, glide: 160, glideTime: 0.35, q: 0.4, t, gain: 1.1 * hard, attack: 0.003, fall: 0.45, offset: this.rng() * 3 });
    burst(this.ctx, this.world, this.noises.pink, { freq: 900, q: 0.6, t, gain: 0.5 * hard, attack: 0.002, fall: 0.12, offset: this.rng() * 3 });
    for (let i = 0; i < 6; i++) { // loose stones
      burst(this.ctx, this.world, this.noises.pink, { freq: 700 + this.rng() * 1700, q: 3, t: t + 0.12 + i * 0.07 + this.rng() * 0.05, gain: 0.3 * hard * (1 - i / 8), attack: 0.002, fall: 0.06, offset: this.rng() * 3 });
    }
  }

  respawn() {
    const t = this.now;
    burst(this.ctx, this.world, this.noises.pink, { freq: 350, glide: 1900, glideTime: 0.35, q: 1, t, gain: 0.4, attack: 0.28, fall: 0.15, offset: this.rng() * 3 });
    bell(this.ctx, this.shine, { freq: this.note(2), t: t + 0.12, gain: 0.12, fall: 0.6 });
    bell(this.ctx, this.shine, { freq: this.note(5), t: t + 0.24, gain: 0.15, fall: 0.9 });
  }

  stall() {
    const t = this.now;
    for (let i = 0; i < 2; i++) tone(this.ctx, this.shine, { type: 'triangle', freq: 233, glide: 185, t: t + i * 0.2, gain: 0.24, attack: 0.012, hold: 0.06, fall: 0.14 });
  }

  /** Menu, countdown and results sounds. */
  play(name, value = 0) {
    const { ctx, uiShine: out } = this, t = this.now;
    switch (name) {
      case 'move':
        if (t - this.lastMove < 0.04) return;
        this.lastMove = t;
        tone(ctx, out, { type: 'triangle', freq: 520, glide: 610, t, gain: 0.1, attack: 0.003, fall: 0.07 });
        break;
      case 'adjust': tone(ctx, out, { type: 'triangle', freq: 380 + 420 * clamp01(value), t, gain: 0.12, attack: 0.003, fall: 0.09 }); break;
      case 'confirm':
        tone(ctx, out, { type: 'triangle', freq: 523, t, gain: 0.15, fall: 0.14 });
        tone(ctx, out, { type: 'triangle', freq: 784, t: t + 0.055, gain: 0.15, fall: 0.24 });
        break;
      case 'back':
        tone(ctx, out, { type: 'triangle', freq: 587, t, gain: 0.12, fall: 0.12 });
        tone(ctx, out, { type: 'triangle', freq: 392, t: t + 0.055, gain: 0.12, fall: 0.2 });
        break;
      case 'denied': for (let i = 0; i < 2; i++) tone(ctx, out, { type: 'triangle', freq: 196, glide: 174, t: t + i * 0.1, gain: 0.2, attack: 0.006, fall: 0.1 }); break;
      case 'tick':
        tone(ctx, out, { freq: 440, t, gain: 0.3, fall: 0.22 });
        tone(ctx, out, { type: 'triangle', freq: 880, t, gain: 0.08, fall: 0.12 });
        break;
      case 'go':
        for (const [f, g] of [[440, 0.18], [659, 0.16], [880, 0.2]]) tone(ctx, out, { type: 'triangle', freq: f, t, gain: g, hold: 0.12, fall: 0.6 });
        burst(ctx, this.ui, this.noises.pink, { freq: 500, glide: 2400, glideTime: 0.3, t, gain: 0.35, attack: 0.05, fall: 0.35 });
        break;
      case 'step': bell(ctx, out, { freq: this.note(Math.round(value * 7) + 2), t, gain: 0.2, fall: 0.8 }); bell(ctx, out, { freq: this.note(Math.round(value * 7) + 4), t: t + 0.09, gain: 0.2, fall: 1.1 }); break;
      case 'medal': {
        const count = 3 + Math.round(value * 2);
        for (let i = 0; i < count; i++) bell(ctx, out, { freq: this.note(i * 2), t: t + i * 0.1, gain: 0.2, fall: 1.6 });
        tone(ctx, this.ui, { freq: 110, glide: 70, t, gain: 0.35, attack: 0.004, fall: 0.35 });
        break;
      }
      case 'unlock': [4, 6, 7, 9].forEach((d, i) => bell(ctx, out, { freq: this.note(d), t: t + i * 0.07, gain: 0.13, fall: 1 })); break;
      default:
    }
  }
}
