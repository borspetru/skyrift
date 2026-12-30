import { Quaternion, Vector3 } from 'three';
import { FIXED_DT, PILOT_RADIUS, PILOT_RADIUS_TUCKED } from '../core/constants.js';
import { ringCrossing } from '../courses/rings.js';
import { yawOf, pitchOf } from '../courses/route.js';
import { GhostPlayer, GhostRecorder } from './Ghost.js';
import { Focus, FOCUS } from './Focus.js';
import { Scoring, SCORING, medalFor, splitAgainst } from './Scoring.js';
import { Tricks, TRICKS } from './Tricks.js';

const COUNTDOWN = 3;
const QUICK_COUNTDOWN = 1.5; // restarts: still 3-2-1, but quick, so "one more go" costs nothing
const CRASH_TIME = 0.8;
const GRACE = 0.8; // seconds after a respawn in which touching something slides instead of crashing
const OUTRO_LIFT = 3.6; // m/s2 of rising air that cancels the glider's sink, so the final circle never ends
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const aim = new Vector3(), turned = new Quaternion();
const BOOST_RING_SPEED = 14;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * One run of one course in one mode. `t` is run time: negative during the countdown, 0 at GO.
 * Moving obstacles use the same clock, so every attempt meets them in the same phase.
 */
export class Session {
  /** @param {{bus, course, flight, mode:'time'|'score'|'practice', save?, getSettings?, bounce?, online?}} o  `online`: a race against friends, so nobody can slow time down. `bounce` glances off everything instead of crashing; only tests that scrape along rock use it */
  constructor({ bus, course, flight, mode = 'time', save = null, getSettings = () => ({}), bounce = false, online = false }) {
    Object.assign(this, { bus, course, flight, mode, save, getSettings, bounce, online });
    this.practice = mode === 'practice';
    this.scoring = new Scoring();
    this.recorder = new GhostRecorder();
    this.tricks = new Tricks({ bus });
    this.focus = new Focus({ bus });
    this.nextRing = new Vector3();
    this.hud = {
      mode, state: 'countdown', countdown: 3, time: 0, ringIndex: 0, ringTotal: course.rings.length, speed: 0, altitude: 0,
      split: null, score: 0, combo: 1, comboTimer: 0, nextRing: this.nextRing, stalled: false, warning: null,
      trickReady: null, trick: null, focus: 0, focusOn: false, online,
    };
    this.p0 = new Vector3();
    this.windOut = new Vector3();
    this.tumble = new Vector3();
    this.spin = new Vector3(); // rad/s, about world axes
    this.started = false;
    this.autopilot = { steerX: 0, steerY: 0, tuck: 0, lookX: 0, lookY: 0 };
    this.restart();
  }

  restart() {
    const length = this.started ? QUICK_COUNTDOWN : COUNTDOWN;
    this.countdownLength = length;
    this.tick = -Math.round(length / FIXED_DT);
    this.t = this.tick * FIXED_DT;
    this.state = 'countdown';
    this.ringIndex = 0;
    this.checkpoint = -1;
    this.crashes = 0;
    this.ringsMissed = 0;
    this.topSpeed = 0;
    this.time = 0;
    this.crashTimer = 0;
    this.graceUntil = -Infinity;
    this.splits = [];
    this.collected = new Set();
    this.split = null;
    this.boosting = this.stalled = false;
    this.result = null;
    this.glideS = null;
    this.circling = false;
    this.scoring.reset();
    this.tricks.reset();
    this.focus.reset();
    this.recorder.reset();
    this.best = this.practice ? null : this.save?.getBest?.(this.course.def.id, this.mode) ?? null;
    this.ghost = this.practice ? null : GhostPlayer.from(this.save?.getGhost?.(this.course.def.id, this.mode));
    this.course.reset();
    this.flight.reset(this.course.start);
    this.course.setRingProgress(0);
    this.#updateHud();
  }

  /** Back to the last checkpoint (or the start). The clock keeps running. */
  respawn() {
    if (this.state !== 'running' && this.state !== 'crashed') return;
    const pose = this.checkpoint >= 0 ? this.course.respawns[this.checkpoint] : this.course.start;
    this.course.reset();
    this.flight.reset(pose);
    // Rings after the checkpoint have to be flown again, so the next target is always ahead of the player.
    this.ringIndex = this.checkpoint + 1;
    this.splits.length = Math.min(this.splits.length, this.ringIndex);
    this.scoring.crash();
    this.tricks.reset();
    this.focus.stop();
    this.state = 'running';
    this.graceUntil = this.t + GRACE;
    this.course.setRingProgress(this.ringIndex);
    this.#flags();
    this.#updateHud();
    this.bus.emit('run:respawn', { checkpoint: this.checkpoint });
  }

  /** Advances exactly one fixed step. */
  step(dt, input) {
    this.started = true;
    this.tick++;
    this.t = this.tick * FIXED_DT;
    if (this.state !== 'running') this.tricks.watch(input);
    switch (this.state) {
      case 'countdown':
        if (this.tick >= 0) this.state = 'running';
        break;
      case 'running': this.#fly(dt, input); break;
      case 'crashed':
        this.#tumbleStep(dt);
        this.crashTimer -= dt;
        if (this.crashTimer <= 0) this.respawn();
        break;
      case 'finished': this.#glide(dt); break;
    }
    if (this.state !== 'finished' && this.t >= 0) {
      this.time = this.t;
      this.recorder.record(this.t, this.flight.state);
    }
    this.#updateHud();
  }

  /** Once per frame with real time. Returns how fast the world runs: 1, or less in slow time. */
  slowTime(dt, input) {
    if (this.online) return 1;
    const scale = this.focus.update(dt, input, this.state === 'running');
    this.hud.focus = this.focus.meter;
    this.hud.focusOn = this.focus.on;
    return scale;
  }

  /** Buttons that are down now, such as the one that closed the pause menu, do nothing until they are pressed again. */
  releaseButtons() { this.tricks.release(); this.focus.release(); }

  #radius() { return PILOT_RADIUS + (PILOT_RADIUS_TUCKED - PILOT_RADIUS) * this.flight.state.tuck; }

  /** Moves the flight model and the course one step, returns the collision (or null). */
  #advance(dt, input, lift = 0) {
    const { flight, course, t } = this, s = flight.state;
    this.p0.copy(s.pos);
    course.wind(s.pos, t, this.windOut).y += lift;
    flight.step(dt, input, this.windOut);
    course.step(dt, t, s);
    while (course.cues?.length) this.bus.emit('course:cue', course.cues.shift()); // { type, pos, delay }: warnings to be heard
    return course.collision.sweep(this.p0, s.pos, this.#radius(), t, dt);
  }

  #fly(dt, input) {
    const { flight, course, scoring, tricks, t } = this, s = flight.state;
    const hit = this.#advance(dt, tricks.step(dt, input, s));
    this.topSpeed = Math.max(this.topSpeed, s.speed);
    this.#flags();
    if (hit) {
      if (this.bounce || t < this.graceUntil) this.#slide(hit);
      else { this.#crash(hit.point, hit.normal, hit.fraction); return; }
    }
    if (tricks.landed) this.#landTrick(tricks.landed);
    this.#checkRings(dt);
    if (this.state !== 'running') return;

    const radius = this.#radius();
    const near = course.collision.nearest(s.pos, SCORING.lowDistance + radius, t);
    const miss = scoring.step(dt, t, near.distance - radius, near.id, s.speed);
    if (miss) {
      this.focus.add(FOCUS.nearMiss);
      this.bus.emit('run:nearmiss', { distance: miss.distance, points: miss.points });
    }
    this.#emitCombo();
    this.#checkBounds();
  }

  #landTrick(id) {
    const { boost, charge } = TRICKS[id], points = this.scoring.trick(id, TRICKS[id].points, this.t), share = this.scoring.trickShare;
    this.flight.addBoost(boost * share);
    this.focus.add(charge * share);
    this.bus.emit('trick:land', { id, points });
  }

  #checkRings(dt) {
    const { course, p0 } = this, s = this.flight.state, rings = course.rings;
    // Time trials need every ring in order. Elsewhere any later ring counts and the skipped ones are lost.
    const last = this.mode === 'time' ? this.ringIndex : rings.length - 1;
    for (let i = this.ringIndex; i <= last && i < rings.length; i++) {
      let ring = rings[i], k = ringCrossing(ring, p0, s.pos);
      if (k < 0 && ring.alt) { ring = ring.alt; k = ringCrossing(ring, p0, s.pos); }
      if (k < 0) continue;
      if (i > this.ringIndex) { this.ringsMissed += i - this.ringIndex; this.scoring.breakCombo(); }
      this.#passRing(ring, this.t - dt + k * dt);
      return;
    }
  }

  #passRing(ring, time) {
    const { flight, scoring } = this, s = flight.state;
    const first = !this.collected.has(ring.index);
    this.collected.add(ring.index);
    this.ringIndex = ring.index + 1;
    this.splits[ring.index] = time;
    this.split = this.mode === 'time' ? splitAgainst(this.best, ring.index, time) : null;
    if (first) { scoring.ring(ring.type); this.focus.add(ring.type === 'boost' ? FOCUS.boostRing : FOCUS.ring); }
    if (ring.type !== 'finish') flight.addBoost(ring.type === 'boost' ? SCORING.boostRingBoost : SCORING.ringBoost);
    if (ring.type === 'boost' && s.speed > 1) {
      const v = Math.min(95, s.speed + BOOST_RING_SPEED);
      s.vel.multiplyScalar(v / s.speed);
      s.speed = v;
    }
    if (this.course.rings[ring.index].checkpoint) this.checkpoint = ring.index;
    this.course.setRingProgress(this.ringIndex);
    this.bus.emit('run:ring', { index: ring.index, total: this.course.rings.length, type: ring.type, split: this.split, checkpoint: this.checkpoint === ring.index, shortcut: !!ring.alternate });
    this.#emitCombo();
    if (this.ringIndex >= this.course.rings.length) this.#finish(time);
  }

  #crash(point, normal, fraction = 1) {
    const s = this.flight.state;
    const speed = s.speed;
    this.crashes++;
    this.scoring.crash();
    this.tricks.cancel();
    this.focus.stop();
    s.pos.lerpVectors(this.p0, s.pos, fraction).addScaledVector(normal, 0.03);
    this.tumble.copy(s.vel).addScaledVector(normal, -1.6 * Math.min(0, s.vel.dot(normal))).multiplyScalar(0.24);
    // The side that hits stops first, so the body rolls over it: the way and the speed decide the spin.
    this.spin.crossVectors(normal, s.vel).multiplyScalar(0.22);
    // Head-on, the legs still carry on and flip the body over its head.
    this.spin.addScaledVector(aim.set(1, 0, 0).applyQuaternion(s.quat), 0.14 * Math.min(0, s.vel.dot(normal))).clampLength(5, 13);
    s.vel.set(0, 0, 0); s.speed = 0; s.boosting = false; s.stalled = false; s.steerX = 0; s.steerY = 0;
    this.state = 'crashed';
    this.crashTimer = CRASH_TIME;
    this.#flags();
    this.bus.emit('run:crash', { pos: point.clone(), normal: normal.clone(), speed });
    this.#emitCombo();
  }

  /** The pilot bounces off and spins for a moment before the respawn. Never passes through anything. */
  #tumbleStep(dt) {
    const s = this.flight.state;
    this.course.step(dt, this.t, null);
    this.p0.copy(s.pos);
    this.tumble.y -= 20 * dt;
    s.pos.addScaledVector(this.tumble, dt);
    const hit = this.course.collision.sweep(this.p0, s.pos, 0.4, this.t, dt);
    if (hit) {
      s.pos.lerpVectors(this.p0, s.pos, hit.fraction).addScaledVector(hit.normal, 0.01);
      this.tumble.addScaledVector(hit.normal, -1.4 * Math.min(0, this.tumble.dot(hit.normal))).multiplyScalar(0.6);
      this.spin.multiplyScalar(0.55);
    }
    const rate = this.spin.length();
    if (rate > 1e-3) s.quat.premultiply(turned.setFromAxisAngle(aim.copy(this.spin).divideScalar(rate), rate * dt)).normalize();
  }

  /** Just after a respawn: glance off the surface, keeping most of the speed. */
  #slide(hit) {
    const s = this.flight.state, n = hit.normal;
    s.pos.copy(hit.point).addScaledVector(n, this.#radius() + 0.03);
    const into = s.vel.dot(n);
    if (into < 0) s.vel.addScaledVector(n, -1.35 * into);
    // Moving obstacles push, so the player cannot be swallowed by one.
    if (hit.speed > 0) s.vel.addScaledVector(n, Math.min(30, hit.speed));
    const speed = Math.max(16, s.vel.length() * (1 - Math.min(0.3, -Math.min(0, into) / 120)));
    s.vel.setLength(speed); s.speed = speed;
    // Point the nose along the new direction, otherwise the glider would steer straight back into the wall.
    s.yaw += wrap(yawOf(s.vel) - s.yaw) * 0.8;
    s.pitch += (pitchOf(s.vel) - s.pitch) * 0.8;
    this.scoring.breakCombo();
  }

  /** After the finish: follow the rest of the path, then circle in open air for as long as the results are up. */
  #glide(dt) {
    this.tricks.coast(dt);
    const s = this.flight.state, { path, outro } = this.course;
    this.glideS = path.project(s.pos, this.glideS ?? path.project(s.pos));
    if (!this.circling && this.glideS < path.length - 25) path.pointAt(this.glideS + 28, aim);
    else {
      this.circling = true;
      const [x, y, z] = outro.center, lead = Math.atan2(s.pos.z - z, s.pos.x - x) + outro.side * (30 / outro.radius);
      aim.set(x + Math.cos(lead) * outro.radius, y, z + Math.sin(lead) * outro.radius);
    }
    aim.sub(s.pos);
    this.autopilot.steerX = clamp(-wrap(yawOf(aim) - s.yaw) * 1.6, -0.7, 0.7);
    this.autopilot.steerY = clamp((clamp(pitchOf(aim), -0.3, 0.2) - s.pitch) * 2, -0.6, 0.6);
    const hit = this.#advance(dt, this.autopilot, OUTRO_LIFT);
    if (hit) this.#slide(hit);
    this.#flags();
  }

  #checkBounds() {
    const { min, max } = this.course.bounds, p = this.flight.state.pos, m = 60;
    const outside = p.x < min[0] || p.x > max[0] || p.y < min[1] || p.y > max[1] || p.z < min[2] || p.z > max[2];
    this.warning = p.x < min[0] + m || p.x > max[0] - m || p.y < min[1] + m * 0.4 || p.y > max[1] - m * 0.4 || p.z < min[2] + m || p.z > max[2] - m ? 'bounds' : null;
    if (!outside) return;
    this.#crash(p, UP);
  }

  #flags() {
    const s = this.flight.state;
    if (s.boosting !== this.boosting) this.bus.emit('flight:boost', { on: (this.boosting = s.boosting) });
    if (s.stalled !== this.stalled) this.bus.emit('flight:stall', { on: (this.stalled = s.stalled) });
  }

  #emitCombo() {
    if (this.scoring.combo !== this.lastCombo) this.bus.emit('run:combo', { combo: (this.lastCombo = this.scoring.combo) });
  }

  #finish(time) {
    const { course, mode, scoring } = this, medals = course.def.medals;
    this.time = time;
    this.state = 'finished';
    this.tricks.finish();
    this.focus.stop();
    if (mode === 'score' && medals?.time) scoring.points += Math.max(0, medals.time.bronze - time) * SCORING.timeBonus;
    const previous = this.best && (mode === 'time' ? this.best.time : this.best.score);
    const result = {
      courseId: course.def.id, mode, time, score: scoring.score, medal: medalFor(medals, mode, time, scoring.score),
      best: false, previousBest: Number.isFinite(previous) ? previous : null, splits: Array.from(this.splits), crashes: this.crashes, unlocked: [],
      nearMisses: scoring.nearMisses, tricks: scoring.tricks, maxCombo: scoring.maxCombo, topSpeed: this.topSpeed, ringsMissed: this.ringsMissed,
    };
    if (!this.practice && this.save?.submit) {
      const saved = this.save.submit(result, this.recorder.data());
      result.best = !!saved?.best;
      result.unlocked = saved?.unlocked ?? [];
    }
    this.result = result;
    this.#updateHud();
    this.bus.emit('run:finish', { result });
  }

  #updateHud() {
    const h = this.hud, s = this.flight.state, rings = this.course.rings;
    h.state = this.state;
    h.countdown = this.state === 'countdown' ? Math.min(3, Math.max(1, Math.ceil((-this.t / this.countdownLength) * 3))) : 0;
    h.time = this.practice ? 0 : this.time;
    h.ringIndex = this.ringIndex;
    h.speed = s.speed;
    h.altitude = s.pos.y - (this.course.def.altitudeBase ?? 0);
    h.split = this.split;
    h.score = this.scoring.score;
    h.combo = this.scoring.combo;
    h.comboTimer = this.scoring.comboTimer;
    h.stalled = s.stalled;
    h.trickReady = this.state === 'running' ? this.tricks.ready : null;
    h.trick = this.tricks.state.id;
    h.focus = this.focus.meter;
    h.focusOn = this.focus.on;
    h.warning = this.state === 'running' ? this.warning ?? null : null;
    this.nextRing.copy(rings[Math.min(this.ringIndex, rings.length - 1)].center);
  }
}

const UP = new Vector3(0, 1, 0);
