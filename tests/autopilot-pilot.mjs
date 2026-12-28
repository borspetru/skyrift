// A simulated player. It sees the game late (reaction time), steers only through InputState, and knows nothing the
// player does not see: the guide line, the next ring and its own flight state.
import { Vector3 } from 'three';
import { FIXED_DT } from '../src/core/constants.js';
import { createFlightState, copyFlightState } from '../src/flight/FlightModel.js';
import { yawOf, pitchOf } from '../src/courses/route.js';
import { createRng } from '../src/courses/noise.js';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * reaction   seconds between something happening and the stick moving
 * gain       how firmly it corrects
 * jitter     random stick error (0..1)
 * wander     metres the aim drifts off the line
 * boost/tuck how it uses them: 0 never, 1 eagerly on straights
 */
export const PROFILES = {
  clean: { reaction: 0.16, gain: 3, jitter: 0, wander: 0, boost: 0, tuck: 0 },
  fast: { reaction: 0.16, gain: 3.4, jitter: 0, wander: 0, boost: 1, tuck: 0.8 },
  sloppy: { reaction: 0.28, gain: 1.5, jitter: 0.25, wander: 5, boost: 0.15, tuck: 0 },
};

export class SimulatedPlayer {
  /** @param {import('../src/courses/route.js').GuidePath} path */
  constructor(path, course, profile, seed = 1) {
    this.path = path; this.course = course; this.p = profile;
    this.rng = createRng(seed);
    this.delay = Math.max(1, Math.round(profile.reaction / FIXED_DT));
    this.history = Array.from({ length: this.delay }, () => createFlightState());
    this.input = { steerX: 0, steerY: 0, boost: false, tuck: 0, lookX: 0, lookY: 0 };
    this.noise = { x: 0, y: 0, ax: 0, ay: 0 };
    this.reset();
  }

  reset() { this.n = 0; this.s = 0; }

  update(flight) {
    const { p, path, input } = this, i = this.n % this.delay;
    const seen = this.history[i];
    const ready = this.n >= this.delay;
    if (ready) this.#steer(seen, flight); else { input.steerX = input.steerY = 0; input.boost = false; }
    copyFlightState(flight.state, seen);
    this.n++;
    void p; void path;
    return input;
  }

  #steer(st, flight) {
    const { p, path, input, noise } = this;
    // People extrapolate: aim from where the glider will be, given what was last seen.
    pos.copy(st.pos).addScaledVector(st.vel, p.reaction);
    this.s = path.project(pos, this.s, 90);
    const off = path.lastDistance;
    path.pointAt(this.s + clamp(st.speed * 0.5, 13, 40), aim);
    // Slowly drifting error in hand and eye.
    const k = Math.exp(-FIXED_DT / 0.5), q = Math.sqrt(1 - k * k), g = () => this.rng() + this.rng() + this.rng() - 1.5;
    noise.x = noise.x * k + g() * 2 * q; noise.y = noise.y * k + g() * 2 * q;
    noise.ax = noise.ax * 0.997 + g() * 0.15; noise.ay = noise.ay * 0.997 + g() * 0.15;
    dir.subVectors(aim, pos);
    side.set(-dir.z, 0, dir.x).normalize();
    dir.addScaledVector(side, noise.ax * p.wander * 0.5); dir.y += noise.ay * p.wander * 0.35;
    const speed = Math.max(st.speed, 12);
    const yawErr = wrap(yawOf(dir) - st.yaw);
    const pitchErr = clamp(pitchOf(dir) + 3 / speed, -1.1, 0.7) - st.pitch;
    input.steerX = clamp(-yawErr * p.gain / flight.maxTurnRate(speed) + noise.x * p.jitter, -1, 1);
    input.steerY = clamp(pitchErr * (p.gain * 1.25) / flight.maxPitchRate(speed) + noise.y * p.jitter * 0.7, -1, 1);

    // Boost and tuck only when lined up and the line ahead is straight enough for the speed.
    path.tangentAt(this.s + 5, t0);
    let bend = 0;
    for (let d = 20; d <= speed * 1.9; d += 15) bend = Math.max(bend, t0.angleTo(path.tangentAt(this.s + d, t1)));
    const lined = off < 6 && Math.abs(yawErr) < 0.15;
    const want = p.boost > 0 && lined && bend < 0.42 && st.speed < 78 && st.boost > (input.boost ? 0.02 : 1.1 - p.boost);
    input.boost = want;
    input.tuck = p.tuck > 0 && lined && bend < 0.25 ? p.tuck : 0;
  }
}

const pos = new Vector3(), aim = new Vector3(), dir = new Vector3(), side = new Vector3(), t0 = new Vector3(), t1 = new Vector3();
