/**
 * Slow time: tricks, near misses and rings fill a meter, a button spends it. The world then runs at `slow` speed while the
 * player's hands do not. Only the time fed to the simulation changes, never its steps, so runs and ghosts stay the same.
 */
export const FOCUS = {
  slow: 0.4,
  start: 0.35, // the meter at the start of a run
  need: 0.25, // to begin
  lasts: 4, // seconds of real time for a full meter
  ease: 0.2, // seconds of real time to slow down and to speed up again
  nearMiss: 0.12, ring: 0.03, boostRing: 0.05,
};

export class Focus {
  constructor({ bus }) {
    this.bus = bus;
    this.meter = FOCUS.start;
    this.on = false;
    this.reset();
  }

  /** For a new run. */
  reset() {
    this.stop();
    this.meter = FOCUS.start;
    this.phase = 0; // 0 = full speed, 1 = slow
    this.release();
  }

  /** A button that is down now has to be let go first. */
  release() { this.held = true; }

  add(share) { this.meter = Math.min(1, this.meter + share); }

  /** 0..1, eased: how far the world has slowed down. For picture and sound. */
  get amount() { const p = this.phase; return p * p * (3 - 2 * p); }
  /** What a second of real time is worth in the game. Exactly 1 when slow time is off. */
  get scale() { return 1 - (1 - FOCUS.slow) * this.amount; }

  stop() {
    if (!this.on) return;
    this.on = false;
    this.bus.emit('focus:off', {});
  }

  /** Once per frame with real time. `allowed` is false during the countdown, a crash and after the finish. */
  update(dt, input, allowed = true) {
    const down = !!input?.focus, pressed = down && !this.held;
    this.held = down;
    if (!allowed) this.stop();
    else if (pressed) {
      if (this.on) this.stop();
      else if (this.meter >= FOCUS.need) { this.on = true; this.bus.emit('focus:on', {}); } else this.bus.emit('focus:empty', {});
    }
    if (this.on) {
      this.meter = Math.max(0, this.meter - dt / FOCUS.lasts);
      if (this.meter <= 0) this.stop();
    }
    const step = dt / FOCUS.ease;
    this.phase = this.on ? Math.min(1, this.phase + step) : Math.max(0, this.phase - step);
    return this.scale;
  }
}
