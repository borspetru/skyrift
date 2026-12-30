import { courseDef } from '../ui/courseDefs.js';
import { Cues } from './cues.js';
import { Music } from './music.js';
import { MOODS } from './moods.js';
import { Sfx } from './sfx.js';
import { Weather } from './weather.js';
import { Wind } from './wind.js';
import { clamp01, filterNode, gainNode, noise, random, room } from './synth.js';

const LOOKAHEAD = 0.8;           // seconds of music kept queued, so a loading hitch does not cut it off
const PUMP_MS = 60;
const BLOCKED_AFTER = 2.5;       // seconds without sound before the hint appears
const OPEN = 18000, MUFFLED = 650;
const MENU_WIND = 0.32;
const SLOW_MUSIC = 900, SLOW_WIND = 420; // how far slow time closes the filters, in Hz

// Ears judge loudness by ratio, so sliders follow a curve instead of a straight line.
const taper = (v) => clamp01(v ?? 1) ** 1.6;

/** Rounds off anything the limiter lets through, so the output can never clip harshly. */
function softClip() {
  const n = 2049, curve = new Float32Array(n), knee = 0.8;
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 2, a = Math.abs(x);
    const y = a <= knee ? a : knee + (0.97 - knee) * Math.tanh((a - knee) / (0.97 - knee));
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

/**
 * All game sound, synthesised. Nothing is created until the browser allows audio.
 * Pass `context` to render into an OfflineAudioContext for tests; then call update() from the test itself.
 */
export class AudioEngine {
  constructor({ bus, getSettings, context = null }) {
    this.bus = bus;
    this.getSettings = getSettings;
    this.ctx = null;
    this.offline = !!context;
    this.course = 'menu';
    this.paused = false;
    this.inRun = false;
    this.combo = 0;
    this.drive = 0.2;
    this.waiting = 0;
    this.retry = 0;
    this.blocked = false;
    this.applied = {};
    this.view = null;
    this.slow = 0;
    this.weatherNow = { kind: null, amount: 1 };
    this.#wire();
    if (context) this.#build(context);
    else this.#listenForGesture();
  }

  // ---- starting ----

  get running() { return this.ctx?.state === 'running'; }

  #listenForGesture() {
    const start = () => this.unlock();
    for (const e of ['pointerdown', 'keydown', 'touchend']) addEventListener(e, start, { capture: true, passive: true });
    // A controller press may or may not count as permission, so each one is also a chance to try.
    for (const e of ['ui:nav', 'ui:confirm', 'ui:back', 'input:device', 'input:respawn', 'input:camera']) {
      this.bus.on(e, () => this.unlock());
    }
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend().catch(() => {});
      else this.ctx.resume().catch(() => {});
    });
    this.#probe();
  }

  // Asks quietly whether sound may start. Creating an AudioContext to find out would fill the console with warnings.
  #probe() {
    if (this.probing) return;
    this.probing = true;
    try {
      const silent = new Audio('data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==');
      silent.play().then(() => this.unlock(true), () => {}).finally(() => { this.probing = false; });
    } catch { /* wait for a gesture */ }
  }

  /** Starts or resumes audio, if the browser allows it. `allowed` skips the check. Safe to call at any time. */
  unlock(allowed = false) {
    if (this.offline || this.running || document.hidden) return;
    if (!allowed && navigator.userActivation && !navigator.userActivation.hasBeenActive) { this.#probe(); return; }
    try {
      if (!this.ctx) {
        const Context = globalThis.AudioContext;
        if (!Context) return;
        this.#build(new Context({ latencyHint: 'interactive' }));
        setInterval(() => this.#pump(), PUMP_MS);
      }
      this.ctx.resume().catch(() => {});
    } catch (err) {
      console.warn('Sound is not available', err);
    }
  }

  // ---- signal path ----

  #build(ctx) {
    this.ctx = ctx;
    const clip = ctx.createWaveShaper();
    clip.curve = softClip();
    clip.connect(ctx.destination);
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10; limiter.knee.value = 6; limiter.ratio.value = 16;
    limiter.attack.value = 0.003; limiter.release.value = 0.2;
    // The compressor adds its own make-up gain of about 5 dB; this takes it back. The curve covers -2..2, hence the half.
    limiter.connect(gainNode(ctx, 0.56 * 0.5, clip));

    this.master = gainNode(ctx, 0, limiter);
    this.musicOut = gainNode(ctx, 0, this.master);
    this.musicDuck = gainNode(ctx, 1, this.musicOut);
    // Slow time has filters of its own, so it does not fight with a crash or a pause over the same knob.
    this.musicSlow = filterNode(ctx, 'lowpass', OPEN, 0.3, this.musicDuck);
    this.musicTone = filterNode(ctx, 'lowpass', OPEN, 0.3, this.musicSlow);
    this.sfxOut = gainNode(ctx, 0, this.master);
    this.world = gainNode(ctx, 1, this.sfxOut);
    this.uiOut = gainNode(ctx, 1, this.sfxOut);

    const noises = { white: noise(ctx, 5.3, 'white', 1), pink: noise(ctx, 6.7, 'pink', 2), brown: noise(ctx, 7.9, 'brown', 3) };
    const hall = (to, seconds, level, seed) => {
      const c = ctx.createConvolver();
      c.buffer = room(ctx, seconds, seed);
      c.connect(gainNode(ctx, level, to));
      return c;
    };
    this.windSlow = filterNode(ctx, 'lowpass', OPEN, 0.3, this.world);
    this.windDuck = gainNode(ctx, 1, this.windSlow);
    this.wind = new Wind(ctx, gainNode(ctx, 0.95, this.windDuck), noises);
    this.weather = new Weather(ctx, this.windDuck, noises);
    const echo = hall(this.sfxOut, 1.8, 0.5, 17);
    this.sfx = new Sfx(ctx, { world: this.world, ui: this.uiOut, reverb: echo, noises, rng: random(99) });
    this.cues = new Cues(ctx, { world: this.world, reverb: gainNode(ctx, 1, echo), noises, rng: random(41), onplay: (kind) => {
      if (kind === 'crack') this.#makeRoom(0.35, 0.3, 0.55);
      if (kind === 'thunder') this.#makeRoom(0.45, 0.65, 1.8);
    } });
    this.music = new Music(ctx, { out: this.musicTone, reverb: hall(this.musicTone, 3.4, 0.6, 23), noises });
    this.#applyVolumes(0.01);
    this.#applyCourse();
    this.#applyDuck(0.01);
    this.#applySlow();
  }

  #applyVolumes(time = 0.05) {
    const s = this.getSettings(), now = this.ctx.currentTime;
    for (const [key, node, level] of [['master', this.master, 1], ['music', this.musicOut, 0.62], ['sfx', this.sfxOut, 1]]) {
      if (this.applied[key] === s[key]) continue;
      this.applied[key] = s[key];
      node.gain.setTargetAtTime(taper(s[key]) * level, now, time);
    }
  }

  #applyDuck(time) {
    const now = this.ctx.currentTime;
    // Drops the recovery that a crash may have queued.
    this.musicDuck.gain.cancelScheduledValues(now);
    this.musicTone.frequency.cancelScheduledValues(now);
    this.musicDuck.gain.setTargetAtTime(this.paused ? 0.45 : 1, now, time);
    this.musicTone.frequency.setTargetAtTime(this.paused ? MUFFLED : OPEN, now, time);
    this.world.gain.setTargetAtTime(this.paused ? 0 : 1, now, Math.min(time, 0.08));
  }

  /** Slow time, 0..1: wind and music sound as if through water. Pitch falls by ear, so the filter moves by ratio. */
  setSlow(k) {
    if (Math.abs(k - this.slow) < 0.02 && (k === this.slow || (k > 0 && k < 1))) return;
    this.slow = k;
    if (this.ctx) this.#applySlow();
  }

  #applySlow() {
    const now = this.ctx.currentTime, k = this.slow;
    this.musicSlow.frequency.setTargetAtTime(OPEN * (SLOW_MUSIC / OPEN) ** k, now, 0.04);
    this.windSlow.frequency.setTargetAtTime(OPEN * (SLOW_WIND / OPEN) ** k, now, 0.04);
  }

  #applyCourse() {
    const mood = MOODS[this.course];
    this.music.setMood(this.course);
    this.sfx.setKey(mood.root + (mood.root >= 52 ? 12 : 24), mood.chime);
    this.weather.set(this.weatherNow.kind, this.weatherNow.amount);
  }

  /** Music and wind step back for a moment, so that a warning is heard. */
  #makeRoom(music, wind, hold) {
    if (this.paused) return;
    const now = this.ctx.currentTime;
    for (const [param, level] of [[this.musicDuck.gain, music], [this.windDuck.gain, wind]]) {
      param.cancelScheduledValues(now);
      param.setTargetAtTime(level, now, 0.015);
      param.setTargetAtTime(1, now + hold, 0.4);
    }
  }

  // ---- game events ----

  #wire() {
    const on = (name, fn) => this.bus.on(name, (data) => { if (this.ctx) fn(data ?? {}); });
    on('settings:change', () => this.#applyVolumes());
    on('ui:sound', ({ name, value }) => this.sfx.play(name, value));
    on('flight:boost', (e) => this.sfx.boost(!!e.on));
    on('flight:stall', (e) => { if (e.on) this.sfx.stall(); });
    on('run:ring', (e) => this.sfx.ring(e.index ?? 0, e.total ?? 1, e.type));
    on('run:nearmiss', (e) => this.sfx.nearMiss(e.distance));
    on('trick:start', (e) => this.sfx.trick(e.id, e.dir, e.duration));
    on('trick:land', (e) => this.sfx.trickLand(e.id));
    on('trick:cancel', () => this.sfx.trickStop());
    on('trick:denied', () => this.sfx.play('denied'));
    on('focus:on', () => this.sfx.slowTime(true));
    on('focus:off', () => this.sfx.slowTime(false));
    on('focus:empty', () => this.sfx.play('denied'));
    on('course:cue', (e) => this.cues.add(e, this.view));
    on('run:respawn', () => { this.cues.clear(); this.sfx.respawn(); this.#applyDuck(0.25); });
    on('run:crash', (e) => {
      this.sfx.boost(false);
      this.sfx.crash(e.speed);
      const now = this.ctx.currentTime;
      this.musicDuck.gain.setTargetAtTime(0.5, now, 0.02);
      this.musicTone.frequency.setTargetAtTime(500, now, 0.03);
      this.musicDuck.gain.setTargetAtTime(1, now + 0.8, 0.35);
      this.musicTone.frequency.setTargetAtTime(OPEN, now + 0.8, 0.5);
    });
    this.bus.on('run:combo', (e) => {
      const up = e.combo > this.combo;
      this.combo = e.combo;
      if (this.ctx && up) this.sfx.combo(e.combo);
    });
    this.bus.on('run:start', (e) => {
      this.inRun = true; this.combo = 0;
      if (this.ctx) { this.sfx.boost(false); this.cues.clear(); }
      // The game does not call setCourse when the course was already loaded behind the menus.
      if (e?.courseId && e.courseId !== this.course) this.setCourse(e.courseId);
    });
    this.bus.on('run:finish', () => { this.inRun = false; if (this.ctx) this.sfx.boost(false); });
    this.bus.on('cmd:menu', () => { this.inRun = false; if (this.ctx) { this.sfx.boost(false); this.cues.clear(); } });
  }

  /** A course id, or 'menu' (also used for anything unknown). The promise settles once the course's weather is known. */
  setCourse(id) {
    this.course = MOODS[id] ? id : 'menu';
    if (this.course === 'menu') this.inRun = false;
    this.weatherNow = { kind: null, amount: 1 };
    if (this.ctx) this.#applyCourse();
    return this.#loadWeather(this.course);
  }

  async #loadWeather(id) {
    const env = (await courseDef(id))?.env;
    if (!env?.precipitation || this.course !== id) return;
    this.weatherNow = { kind: env.precipitation, amount: env.precipitationAmount ?? 1 };
    if (this.ctx) this.weather.set(this.weatherNow.kind, this.weatherNow.amount);
  }

  setPaused(paused) {
    this.paused = !!paused;
    if (this.ctx) this.#applyDuck(0.12);
  }

  #pump() {
    if (this.running) this.music.schedule(this.ctx.currentTime + LOOKAHEAD);
  }

  /** Call every frame, in menus too. `worldDt` is less than `dt` in slow time: warnings must not come before what they warn of. */
  update(dt, view, worldDt = dt) {
    if (!this.offline) this.#watch(dt);
    if (!this.ctx) return;
    this.view = view ?? null;
    if (view) this.wind.update(dt, view, this.inRun ? 1 : MENU_WIND);
    this.weather.update(view, this.inRun ? 1 : 0.5);
    if (!this.paused) this.cues.update(worldDt, view);

    // Music leans in quickly and relaxes slowly.
    let target = 0.35;
    if (this.inRun && view) {
      target = 0.12 + 0.62 * clamp01((view.speed - 18) / 50) + 0.28 * clamp01((this.combo - 1) / 7) + (view.boosting ? 0.14 : 0);
    }
    this.drive += (target - this.drive) * (1 - Math.exp(-dt / (target > this.drive ? 1.1 : 3.5)));
    if (Math.abs(this.drive - this.music.intensity) > 0.01) this.music.setIntensity(this.drive);
    if (this.offline) this.music.schedule(this.ctx.currentTime + LOOKAHEAD);
  }

  // Keeps trying while there is no sound, and tells the menus to show a hint if that goes on.
  #watch(dt) {
    if (this.running || document.hidden) {
      this.waiting = 0;
      if (this.blocked && this.running) this.#setBlocked(false);
      return;
    }
    this.waiting += dt;
    this.retry += dt;
    if (this.retry > 0.5) { this.retry = 0; this.unlock(); }
    if (!this.blocked && this.waiting > BLOCKED_AFTER) this.#setBlocked(true);
  }

  #setBlocked(blocked) {
    this.blocked = blocked;
    this.bus.emit('audio:state', { blocked });
  }
}
