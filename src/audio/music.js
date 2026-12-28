import { bell, burst, clamp01, envelope, filterNode, gainNode, midi, random, smooth, string, tone } from './synth.js';
import { MOODS } from './moods.js';

const STEPS = 16;
const FADE = 1.4;
/** Intensity (0..1) at which each layer has fully arrived. */
const ENTRY = { pad: -1, arp: 0.12, bass: 0.22, drums: 0.42, lead: 0.68 };

/**
 * Generative score. Notes are chosen by a seeded generator and queued a little ahead of time, while the
 * mix follows `intensity`: calm gliding is pads and a few plucks; speed and combos bring in bass, drums and melody.
 */
export class Music {
  constructor(ctx, { out, reverb, noises }) {
    Object.assign(this, { ctx, out, reverb, noises });
    this.deck = null;
    this.intensity = 0.2;
    // Two base pitches cover the range without obvious stretching.
    this.strings = [string(ctx, 110, 2.6, 5), string(ctx, 330, 1.8, 9)];
  }

  setMood(id) {
    const mood = MOODS[id] ?? MOODS.menu;
    if (this.deck?.mood === mood) return;
    const { ctx } = this, now = ctx.currentTime;
    if (this.deck) {
      const old = this.deck;
      old.gain.gain.cancelScheduledValues(now);
      old.gain.gain.setTargetAtTime(0, now, FADE / 4);
      old.wet.gain.setTargetAtTime(0, now, FADE / 4);
      // Unplugged once everything already queued has faded out.
      setTimeout(() => { old.gain.disconnect(); old.wet.disconnect(); }, 8000);
    }
    const gain = gainNode(ctx, 0, this.out);
    gain.gain.setTargetAtTime(1, now, FADE / 3);
    const send = gainNode(ctx, mood.space, this.reverb);
    // The reverb send follows the deck's own fade, so an old mood does not ring on.
    const bus = gainNode(ctx, 1, gain);
    const wet = gainNode(ctx, 0, send);
    wet.gain.setTargetAtTime(1, now, FADE / 3);
    const layer = (amount, dry = bus) => { const g = gainNode(ctx, 0, dry); if (amount) g.connect(gainNode(ctx, amount, wet)); return g; };
    const layers = { pad: layer(0.7), arp: layer(0.8), bass: layer(0), drums: layer(0.12), lead: layer(1) };
    this.deck = {
      mood, gain, wet, layers, step: 0, next: now + 0.12, bar: 0, started: -1, rng: random(id.length * 7919 + mood.bpm),
      padTone: filterNode(ctx, 'lowpass', mood.pad.bright, 0.4, layers.pad), arpPattern: '', lead: 2, leadRest: 0,
    };
    this.setIntensity(this.intensity, 0.05);
  }

  setIntensity(x, time = 0.5) {
    this.intensity = clamp01(x);
    const d = this.deck;
    if (!d) return;
    const now = this.ctx.currentTime;
    for (const [name, node] of Object.entries(d.layers)) {
      // Every layer but the pad also leans in as things speed up.
      const lean = name === 'pad' ? 1 - 0.25 * this.intensity : 0.7 + 0.65 * this.intensity;
      node.gain.setTargetAtTime(smooth(ENTRY[name] - 0.12, ENTRY[name], this.intensity) * lean, now, time);
    }
    d.padTone.frequency.setTargetAtTime(d.mood.pad.bright * (0.55 + 1.1 * this.intensity), now, time);
  }

  /** Queues every step that starts before `until`. */
  schedule(until) {
    const d = this.deck;
    if (!d) return;
    const length = 60 / d.mood.bpm / 4;
    const now = this.ctx.currentTime;
    // After a long hitch, rejoin the beat instead of playing the missed notes all at once.
    while (d.next < now) { d.next += length; this.#advance(d); }
    while (d.next < until) {
      this.#step(d, d.next, length);
      d.next += length;
      this.#advance(d);
    }
  }

  #advance(d) { if (++d.step === STEPS) { d.step = 0; d.bar++; } }

  /** Note `i` of a chord: 0 1 2 are the triad, 3 4 5 the same an octave up, 5 is swapped for a ninth. */
  #chordNote(d, chord, i, octave) {
    const { scale, root } = d.mood;
    const degree = chord + [0, 2, 4, 7, 9, 8][i % 6];
    const o = Math.floor(degree / 7);
    return root + scale[degree - o * 7] + 12 * (o + octave);
  }

  #step(d, t, length) {
    const { mood, layers, rng, step } = d;
    const chord = mood.chords[d.bar % mood.chords.length];
    // Usually on step 0, but after a hitch a bar can start part-way through.
    if (d.started !== d.bar) {
      d.started = d.bar;
      this.#pad(d, chord, t, length * (STEPS - step));
      const p = mood.arp.patterns;
      d.arpPattern = p[Math.floor(rng() * p.length)];
    }
    const human = rng() * 0.006, accent = step % 4 === 0 ? 1 : 0.78 + rng() * 0.14;

    const a = d.arpPattern[step];
    if (a !== '.') this.#play(mood.arp.sound, layers.arp, midi(this.#chordNote(d, chord, +a, mood.arp.octave - 1)), t + human, mood.arp.gain * accent, length * 2);

    const b = mood.bass.pattern[step];
    if (b !== '.') {
      const hold = mood.bass.sound === 'sub' ? length * 13 : length * 1.5;
      this.#play(mood.bass.sound, layers.bass, midi(this.#chordNote(d, chord, +b, -1) - (mood.root >= 52 ? 12 : 0)), t, mood.bass.gain * accent, hold);
    }

    if (mood.lead) this.#lead(d, chord, t, length);

    for (const [name, pattern] of Object.entries(mood.drums)) {
      const c = pattern[step];
      if (c !== '.') this.#drum(name, layers.drums, t + (name === 'kick' ? 0 : human), c === 'X' ? 1 : c === 'x' ? 0.72 : 0.38, rng);
    }
  }

  #pad(d, chord, t, length) {
    const { ctx } = this, { mood, padTone } = d;
    for (const i of [0, 1, 2, 5]) {
      const freq = midi(this.#chordNote(d, chord, i, 0));
      for (const cents of [-7, 6]) {
        const osc = ctx.createOscillator(), g = ctx.createGain();
        osc.type = mood.pad.type; osc.frequency.value = freq; osc.detune.value = cents;
        const end = envelope(g.gain, t, mood.pad.gain * (i === 5 ? 0.6 : 1), length * 0.3, length * 0.55, length * 0.5);
        osc.connect(g).connect(padTone);
        osc.start(t); osc.stop(end);
      }
    }
  }

  // A wandering tune: mostly small steps, landing on chord notes at the start of phrases, with rests to breathe.
  #lead(d, chord, t, length) {
    if (d.step % 2 || d.leadRest-- > 0) return;
    const { rng, mood } = d;
    if (d.bar % 4 === 3 && d.step > 7) return;
    if (d.step === 0) d.lead = [0, 2, 4][Math.floor(rng() * 3)] + chord % 7;
    else d.lead += Math.floor(rng() * 5) - 2;
    d.lead = Math.max(0, Math.min(9, d.lead));
    const beats = [2, 3, 4, 6][Math.floor(rng() * 4)];
    d.leadRest = beats / 2 - 1 + (rng() > 0.7 ? 2 : 0);
    const o = Math.floor(d.lead / 7);
    const note = mood.root + mood.scale[d.lead - o * 7] + 12 * (o + mood.lead.octave - (mood.root >= 54 ? 1 : 0));
    this.#play(mood.lead.sound, d.layers.lead, midi(note), t, mood.lead.gain, length * beats * 0.8);
  }

  #play(sound, to, freq, t, gain, length) {
    const { ctx } = this;
    switch (sound) {
      case 'bell': bell(ctx, to, { freq, t, gain, fall: 2.2, depth: 1 }); break;
      case 'glass':
        bell(ctx, to, { freq, t, gain, fall: 2.8, ratio: 2.76, depth: 0.6 });
        tone(ctx, to, { freq: freq * 2.004, t, gain: gain * 0.25, fall: 1.2 });
        break;
      case 'marimba':
        tone(ctx, to, { freq, t, gain, attack: 0.003, fall: 0.42 });
        tone(ctx, to, { freq: freq * 4, t, gain: gain * 0.22, attack: 0.002, fall: 0.09 });
        break;
      case 'string': {
        const src = ctx.createBufferSource(), g = ctx.createGain();
        src.buffer = this.strings[freq < 200 ? 0 : 1];
        src.playbackRate.value = freq / src.buffer.pitch;
        const end = envelope(g.gain, t, gain, 0.004, length * 0.5, 0.9);
        src.connect(g).connect(to);
        src.start(t); src.stop(end);
        break;
      }
      case 'pulse': case 'synth': case 'bow': {
        const f = filterNode(ctx, 'lowpass', 400, sound === 'pulse' ? 3 : 1.5, to);
        const top = sound === 'pulse' ? 2600 : sound === 'synth' ? 900 : 1300;
        f.frequency.setValueAtTime(top * (0.7 + 0.6 * this.intensity), t);
        f.frequency.setTargetAtTime(top * 0.22, t + 0.01, 0.07);
        tone(ctx, f, { type: 'sawtooth', freq, t, gain, attack: sound === 'bow' ? 0.014 : 0.005, hold: length * 0.3, fall: 0.16 });
        if (sound !== 'pulse') tone(ctx, to, { freq, t, gain: gain * 0.7, attack: 0.008, hold: length * 0.3, fall: 0.16 });
        break;
      }
      case 'round':
        tone(ctx, to, { freq, t, gain, attack: 0.008, hold: length * 0.4, fall: 0.4 });
        tone(ctx, to, { type: 'triangle', freq, t, gain: gain * 0.35, attack: 0.006, fall: 0.25 });
        break;
      case 'sub':
        tone(ctx, to, { freq, t, gain, attack: 0.12, hold: length, fall: 0.8 });
        tone(ctx, to, { type: 'triangle', freq, t, gain: gain * 0.25, attack: 0.2, hold: length, fall: 0.6 });
        break;
      case 'flute': case 'horn': case 'glide': {
        const horn = sound === 'horn', f = filterNode(ctx, 'lowpass', horn ? 700 : 2200, 0.7, to);
        if (horn) f.frequency.setTargetAtTime(1700, t, 0.12);
        const attack = sound === 'flute' ? 0.07 : 0.04;
        const osc = tone(ctx, f, { type: sound === 'flute' ? 'triangle' : 'sawtooth', freq, t, gain, attack, hold: length * 0.7, fall: 0.4 });
        const second = tone(ctx, f, { type: 'sawtooth', freq, t, gain: gain * (sound === 'flute' ? 0.08 : 0.7), attack, hold: length * 0.7, fall: 0.35, detune: 8 });
        const lfo = ctx.createOscillator(), depth = ctx.createGain();
        lfo.frequency.value = 5.2;
        depth.gain.setValueAtTime(0, t);
        depth.gain.linearRampToValueAtTime(freq * 0.007, t + 0.4);
        lfo.connect(depth);
        depth.connect(osc.frequency); depth.connect(second.frequency);
        lfo.start(t); lfo.stop(t + length + 1.5);
        break;
      }
      default:
    }
  }

  #drum(name, to, t, level, rng) {
    const { ctx, noises } = this, offset = rng() * 3;
    switch (name) {
      case 'kick': tone(ctx, to, { freq: 118, glide: 44, glideTime: 0.1, t, gain: 0.36 * level, attack: 0.002, hold: 0.02, fall: 0.22 }); break;
      case 'tom': {
        const f = 78 + rng() * 34;
        tone(ctx, to, { freq: f * 1.7, glide: f, glideTime: 0.07, t, gain: 0.36 * level, attack: 0.002, fall: 0.3 });
        burst(ctx, to, noises.pink, { freq: 420, q: 0.8, t, gain: 0.2 * level, attack: 0.001, fall: 0.05, offset });
        break;
      }
      case 'clap':
        for (const d of [0, 0.011, 0.023]) burst(ctx, to, noises.pink, { freq: 1500, q: 0.9, t: t + d, gain: 0.3 * level, attack: 0.001, fall: d ? 0.15 : 0.02, offset: offset + d });
        break;
      case 'hat': burst(ctx, to, noises.white, { type: 'highpass', freq: 7000, q: 0.5, t, gain: 0.09 * level, attack: 0.001, fall: 0.06, offset }); break;
      case 'shaker': burst(ctx, to, noises.white, { freq: 5200, q: 0.9, t, gain: 0.13 * level, attack: 0.018, fall: 0.06, offset }); break;
      case 'rim': tone(ctx, to, { type: 'triangle', freq: 1150, glide: 820, t, gain: 0.17 * level, attack: 0.001, fall: 0.05 }); break;
      default:
    }
  }
}
