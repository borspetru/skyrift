import { clamp01, filterNode, gainNode, smooth } from './synth.js';

const UPDATE_EVERY = 1 / 40;

/**
 * The sound of falling. Five layers share three looping noise buffers:
 *   body   deep push of air, always there                 -> how much air is moving
 *   rush   broad wash whose pitch climbs with speed       -> the main cue for speed
 *   hiss   bright air past the helmet, grows late         -> the top third of the speed range
 *   edge   narrow, almost whistling band                  -> steep dives and tucks
 *   flap   fabric beating                                 -> near a stall, in hard turns, with wings open
 * Slow random gusts keep any steady speed from sounding like a machine.
 */
export class Wind {
  constructor(ctx, out, { white, pink, brown }) {
    this.ctx = ctx;
    this.timer = 0;
    this.pan = ctx.createStereoPanner();
    this.level = gainNode(ctx, 0, this.pan);
    this.pan.connect(out);
    const loop = (buffer, rate, offset, to) => {
      const s = ctx.createBufferSource();
      s.buffer = buffer; s.loop = true; s.playbackRate.value = rate;
      s.connect(to); s.start(0, offset);
    };

    this.gusts = gainNode(ctx, 1, this.level);
    // Very slow brown noise acts as the gust signal. Lengths and rates differ, so the pattern does not repeat audibly.
    this.gustDepth = gainNode(ctx, 0.9, this.gusts.gain);
    loop(brown, 0.013, 1, filterNode(ctx, 'lowpass', 1.2, 0.5, this.gustDepth));

    const layer = (buffer, rate, offset, type, freq, q) => {
      const g = gainNode(ctx, 0, this.gusts), f = filterNode(ctx, type, freq, q, g);
      loop(buffer, rate, offset, f);
      return { gain: g.gain, freq: f.frequency, q: f.Q };
    };
    this.body = layer(brown, 0.8, 0.5, 'lowpass', 180, 0.4);
    this.rush = layer(pink, 1, 1.7, 'bandpass', 420, 0.55);
    this.hiss = layer(white, 1, 0.3, 'bandpass', 3200, 0.5);
    this.edge = layer(pink, 1.13, 2.9, 'bandpass', 900, 9);

    // The beat of the fabric: a fast wobble on the flap layer's own volume.
    this.beat = ctx.createOscillator();
    this.beat.type = 'triangle';
    this.beat.frequency.value = 15;
    const chop = gainNode(ctx, 0.8);
    this.flapGate = gainNode(ctx, 0.5, this.gusts);
    this.flapIn = gainNode(ctx, 0, this.flapGate);
    loop(pink, 0.6, 4.4, filterNode(ctx, 'bandpass', 260, 0.8, this.flapIn));
    this.beat.connect(chop).connect(this.flapGate.gain);
    this.beat.start();
  }

  /** @param amount overall level: 1 in flight, lower behind the menus */
  update(dt, view, amount) {
    this.timer += dt;
    if (this.timer < UPDATE_EVERY) return;
    this.timer = 0;
    const now = this.ctx.currentTime;
    const v = clamp01(view.speed / 80), fast = clamp01((view.speed - 80) / 25);
    const dive = clamp01(-view.pitch / 1.1), tuck = clamp01(view.tuck);
    const turn = Math.min(1, Math.abs(view.steerX) + Math.abs(view.roll) * 0.4);
    const set = (param, value, time = 0.09) => param.setTargetAtTime(value, now, time);

    set(this.level.gain, amount, 0.15);
    set(this.gustDepth.gain, 0.9 - 0.55 * v, 0.3);
    set(this.pan.pan, Math.max(-0.35, Math.min(0.35, view.steerX * 0.3)), 0.2);

    set(this.body.gain, 0.1 + 0.5 * v ** 1.2);
    set(this.body.freq, 110 + 260 * v + 60 * fast);

    set(this.rush.gain, 0.03 + 0.62 * v ** 1.7 + 0.12 * fast);
    set(this.rush.freq, 260 + 1150 * v ** 1.35 + 260 * dive * v + 330 * tuck * v);
    set(this.rush.q, 0.5 + 0.35 * tuck);

    set(this.hiss.gain, 0.17 * smooth(0.35, 1, v) + 0.09 * tuck * v + 0.04 * fast);
    set(this.hiss.freq, 2300 + 1900 * v + 500 * tuck);

    set(this.edge.gain, (0.1 + 0.32 * dive + 0.55 * tuck) * smooth(0.4, 0.95, v));
    set(this.edge.freq, 520 + 760 * v + 260 * tuck);

    const stall = view.stalled ? 1 : smooth(19, 11, view.speed);
    const open = 1 - tuck;
    set(this.flapIn.gain, open * (0.1 * v + 0.38 * turn * v + 0.75 * stall));
    set(this.beat.frequency, view.stalled ? 9 : 12 + 13 * v, 0.2);
  }
}
