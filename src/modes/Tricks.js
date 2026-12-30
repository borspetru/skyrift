/** Backflips and twists: when they are possible, how long they last and what they pay. Deterministic, fixed steps only. */

const DEG = Math.PI / 180;

/**
 * duration  seconds of simulation time
 * points    before the combo
 * boost     seconds of boost on landing
 * charge    share of the slow time meter
 * The last three shrink when the same trick is repeated (see Scoring.trick).
 */
export const TRICKS = {
  backflip: { duration: 1.15, points: 300, boost: 0.5, charge: 0.4 },
  twist: { duration: 0.8, points: 150, boost: 0.3, charge: 0.2 },
};

export const TRICK_RULES = {
  // A trick opens at the first value and stays open down to the second, so the prompt never flickers. `hold` = seconds the
  // moment has to last first: a quick correction of the course is not a hard turn. `grace` = seconds it stays open afterwards.
  backflip: { pitch: [22 * DEG, 16 * DEG], climb: [7, 4], speed: [20, 17], hold: 0, grace: 0.25 },
  twist: { roll: [38 * DEG, 32 * DEG], steer: [0.6, 0.45], speed: [19, 16], hold: 0.1, grace: 0.35 },
  early: 0.2, // seconds a press may come too soon
  cooldown: 1, // seconds between landing and the next trick
  steering: 0.7, // share of the stick that is left during a trick
};

const IDS = Object.keys(TRICKS);

export class Tricks {
  constructor({ bus }) {
    this.bus = bus;
    /** What the pilot is doing. `dir` +1 = right, -1 = left. */
    this.state = { id: null, time: 0, duration: 0, dir: 1 };
    this.held = { backflip: true, twist: true };
    this.open = { backflip: 0, twist: 0 }; // seconds each trick can still be started
    this.moment = { backflip: 0, twist: 0 }; // seconds its moment has lasted
    this.wish = { id: null, left: 0 };
    this.dir = 1;
    this.input = { steerX: 0, steerY: 0, tuck: 0, lookX: 0, lookY: 0 };
    this.reset();
  }

  /** For a new run or a respawn. Buttons that are down now have to be let go first. */
  reset() {
    this.cancel();
    this.cooldown = 0;
    this.release();
  }

  release() { this.held.backflip = this.held.twist = true; }

  /** Keeps track of the buttons while no trick is possible, so a button held since then does nothing. */
  watch(input) { for (const id of IDS) this.held[id] = !!input?.[id]; }

  /** Ends the trick without a reward: a crash, a respawn or a restart. */
  cancel() {
    const { id } = this.state, paying = !this.quiet;
    this.#clear();
    if (id && paying) this.bus.emit('trick:cancel', { id });
  }

  #clear() {
    this.state.id = null; this.state.time = this.state.duration = 0;
    this.landed = null; // the trick that ended in this very step
    this.quiet = false;
    this.ready = null;
    this.open.backflip = this.open.twist = this.moment.backflip = this.moment.twist = 0;
    this.wish.id = null;
  }

  /** The run is over: the body finishes its turn, but it no longer counts. */
  finish() {
    const { id } = this.state;
    this.ready = this.landed = this.wish.id = null;
    if (!id || this.quiet) return;
    this.quiet = true;
    this.bus.emit('trick:cancel', { id });
  }

  /** After the finish. */
  coast(dt) {
    const s = this.state;
    if (s.id && (s.time += dt) >= s.duration) this.#clear();
  }

  /**
   * One step, before the flight model moves. `flight` is the FlightState the player last saw.
   * @returns the input to fly with: the player's own, or a softened copy during a trick
   */
  step(dt, input, flight) {
    const { state, wish, open } = this;
    this.landed = null;
    this.cooldown = Math.max(0, this.cooldown - dt);

    for (const id of IDS) {
      const down = !!input[id];
      if (down && !this.held[id]) { wish.id = id; wish.left = TRICK_RULES.early; }
      this.held[id] = down;
    }

    if (state.id) {
      state.time += dt;
      if (state.time < state.duration) return this.#soften(input);
      this.landed = state.id;
      state.id = null; state.time = state.duration = 0;
      this.cooldown = TRICK_RULES.cooldown;
    }

    for (const id of IDS) {
      const { hold, grace } = TRICK_RULES[id];
      this.moment[id] = this.#possible(id, flight, open[id] > 0) ? this.moment[id] + dt : 0;
      open[id] = this.moment[id] > hold ? grace : Math.max(0, open[id] - dt);
    }
    const rested = this.cooldown <= 0 && !flight.stalled;
    this.ready = !rested ? null : open.backflip > 0 ? 'backflip' : open.twist > 0 ? 'twist' : null;

    if (!wish.id) return input;
    if (rested && open[wish.id] > 0) { this.#start(wish.id); return this.#soften(input); }
    // A press while resting waits its turn, as far as `early` reaches, but is not worth a complaint.
    wish.left -= dt;
    if (wish.left <= 0) {
      const { id } = wish;
      wish.id = null;
      if (rested || flight.stalled) this.bus.emit('trick:denied', { id });
    }
    return input;
  }

  #start(id) {
    const { state } = this;
    state.id = id; state.time = 0; state.duration = TRICKS[id].duration;
    state.dir = id === 'twist' ? this.dir : 1;
    this.wish.id = null; this.ready = null;
    this.open.backflip = this.open.twist = this.moment.backflip = this.moment.twist = 0;
    this.bus.emit('trick:start', { id, dir: state.dir, duration: state.duration });
  }

  #possible(id, s, already) {
    const rule = TRICK_RULES[id], i = already ? 1 : 0;
    if (s.stalled || s.speed < rule.speed[i]) return false;
    if (id === 'backflip') return s.pitch > rule.pitch[i] && s.vel.y > rule.climb[i];
    // Leaning and steering the same way: a stick thrown across is not a hard turn yet.
    if (Math.abs(s.roll) < rule.roll[i] || Math.abs(s.steerX) < rule.steer[i] || s.roll * s.steerX > 0) return false;
    this.dir = s.steerX > 0 ? 1 : -1;
    return true;
  }

  #soften(input) {
    const out = this.input, k = TRICK_RULES.steering;
    out.steerX = input.steerX * k; out.steerY = input.steerY * k;
    out.tuck = input.tuck; out.lookX = input.lookX; out.lookY = input.lookY;
    return out;
  }

  /** The trick as drawn between two steps: null, or `out` filled in. `behind` is how far the picture lags, in seconds. */
  sample(behind, out) {
    const s = this.state;
    if (!s.id) return null;
    out.id = s.id; out.dir = s.dir; out.duration = s.duration;
    out.time = Math.max(0, s.time - behind);
    return out;
  }
}
