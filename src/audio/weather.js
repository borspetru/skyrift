import { clamp01, filterNode, gainNode, random } from './synth.js';

/** Raindrops on a helmet: thousands of tiny pings, each a different size. Loops without a seam. */
function drops(ctx, seconds, perSecond, seed) {
  const rate = ctx.sampleRate, n = Math.floor(seconds * rate), buf = ctx.createBuffer(2, n, rate);
  for (let ch = 0; ch < 2; ch++) {
    const r = random(seed + ch * 61), out = buf.getChannelData(ch);
    for (let d = 0; d < seconds * perSecond; d++) {
      const at = Math.floor(r() * n), size = r() ** 3, f = 4200 - 3000 * size, fall = (0.0012 + 0.004 * size) * rate, gain = 0.12 + 0.88 * size;
      const w = (2 * Math.PI * f * (0.85 + 0.3 * r())) / rate, length = Math.floor(fall * 6);
      for (let i = 0; i < length; i++) out[(at + i) % n] += gain * Math.sin(w * i) * Math.exp(-i / fall);
    }
  }
  return buf;
}

/** The sound of what falls from the sky, under the wind. Faster flight drives more of it into the visor. */
export class Weather {
  constructor(ctx, out, { white, pink, brown }) {
    this.ctx = ctx;
    this.amount = 1;
    this.kind = null;
    this.rain = gainNode(ctx, 0, out);
    this.snow = gainNode(ctx, 0, out);
    const loop = (buffer, rate, offset, to) => {
      const s = ctx.createBufferSource();
      s.buffer = buffer; s.loop = true; s.playbackRate.value = rate;
      s.connect(to); s.start(0, offset);
      return s;
    };
    loop(white, 0.9, 2.2, filterNode(ctx, 'highpass', 1100, 0.3, filterNode(ctx, 'lowpass', 5200, 0.3, gainNode(ctx, 0.1, this.rain))));
    loop(pink, 0.8, 3.1, filterNode(ctx, 'bandpass', 480, 0.4, gainNode(ctx, 0.22, this.rain)));
    this.patter = gainNode(ctx, 0.3, this.rain);
    this.drops = loop(drops(ctx, 3.7, 130, 7), 1, 0, this.patter);

    // Snow makes almost no sound of its own: a soft, hollow wind that comes and goes.
    const drift = gainNode(ctx, 0.7, this.snow);
    loop(pink, 0.7, 0.9, filterNode(ctx, 'bandpass', 560, 1.6, gainNode(ctx, 0.5, drift)));
    loop(white, 0.8, 4.1, filterNode(ctx, 'bandpass', 4600, 0.9, gainNode(ctx, 0.02, drift)));
    loop(brown, 0.02, 2, filterNode(ctx, 'lowpass', 0.8, 0.5, gainNode(ctx, 1.1, drift.gain)));
  }

  set(kind, amount = 1) {
    this.kind = kind;
    this.amount = clamp01(amount);
  }

  update(view, level) {
    const now = this.ctx.currentTime, v = clamp01((view?.speed ?? 0) / 80);
    const rain = this.kind === 'rain' ? level * 0.8 * (0.3 + 0.7 * this.amount) : 0;
    this.rain.gain.setTargetAtTime(rain, now, 0.4);
    this.patter.gain.setTargetAtTime(0.2 + 0.25 * v, now, 0.2);
    this.drops.playbackRate.setTargetAtTime(0.9 + 0.25 * v, now, 0.2);
    this.snow.gain.setTargetAtTime(this.kind === 'snow' ? level * (0.5 + 0.5 * this.amount) : 0, now, 0.6);
  }
}
