import * as THREE from 'three';
import { EventBus } from './events.js';
import { FIXED_DT, MAX_FRAME_DT, COURSE_IDS, FLIGHT } from './constants.js';
import { FlightModel } from '../flight/FlightModel.js';
import { InputManager } from '../flight/InputManager.js';
import { CameraRig } from '../flight/CameraRig.js';
import { Pilot } from '../flight/Pilot.js';
import { AssetManager } from '../assets/AssetManager.js';
import { Renderer } from '../render/Renderer.js';
import { loadCourse } from '../courses/CourseRuntime.js';
import { Session } from '../modes/Session.js';
import { SaveStore } from '../save/SaveStore.js';
import { UI } from '../ui/UI.js';
import { Tutorial } from '../ui/Tutorial.js';
import { AudioEngine } from '../audio/AudioEngine.js';
import { Online } from '../net/Online.js';

const IDLE_INPUT = Object.freeze({ steerX: 0, steerY: 0, tuck: 0, lookX: 0, lookY: 0 });
const ATTRACT_SPEED = 24;

const makeView = () => ({
  pos: new THREE.Vector3(), vel: new THREE.Vector3(), quat: new THREE.Quaternion(),
  yaw: 0, pitch: 0, roll: 0, speed: 0, boost: 0, boosting: false, tuck: 0, stalled: false, steerX: 0, steerY: 0,
});

function copyView(from, to) {
  to.pos.copy(from.pos); to.vel.copy(from.vel); to.quat.copy(from.quat);
  to.yaw = from.yaw; to.pitch = from.pitch; to.roll = from.roll; to.speed = from.speed;
  to.boost = from.boost; to.boosting = from.boosting; to.tuck = from.tuck;
  to.stalled = from.stalled; to.steerX = from.steerX; to.steerY = from.steerY;
}

const lerpAngle = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;

/** Owns every system and the application state machine: boot, title, loading, playing, paused, results. */
export class Game {
  constructor({ canvas, uiRoot }) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.state = 'boot';
    this.bus = new EventBus();
    this.save = new SaveStore();
    this.getSettings = () => this.save.settings;

    this.ui = new UI({ root: uiRoot, bus: this.bus, save: this.save });
    this.audio = new AudioEngine({ bus: this.bus, getSettings: this.getSettings });
    this.input = new InputManager({ bus: this.bus, element: canvas, getSettings: this.getSettings });
    this.renderer = new Renderer({ canvas, getSettings: this.getSettings, bus: this.bus });
    this.assets = new AssetManager({ renderer: this.renderer.webgl ?? this.renderer.renderer });
    this.cameraRig = new CameraRig(this.renderer.camera, { getSettings: this.getSettings });
    this.flight = new FlightModel();

    this.prev = makeView();
    this.curr = makeView();
    this.view = makeView();
    this.trick = { id: null, time: 0, duration: 0, dir: 1 }; // as drawn
    this.accumulator = 0;
    this.time = 0;
    this.course = null;
    this.session = null;
    this.tutorial = null;
    this.online = new Online(this);
    this.last = { courseId: COURSE_IDS[0], mode: 'time' };
    this.loadToken = 0;
    this.frame = this.frame.bind(this);
    this.#wire();
  }

  #wire() {
    const { bus } = this;
    bus.on('cmd:play', ({ courseId, mode }) => this.play(courseId, mode));
    bus.on('cmd:tutorial', () => this.play(COURSE_IDS[0], 'practice', { tutorial: true }));
    bus.on('cmd:retry', () => this.restart());
    bus.on('cmd:next', () => this.next());
    bus.on('cmd:resume', () => this.resume());
    bus.on('cmd:menu', (data) => this.toMenu(data?.screen ?? 'title'));
    bus.on('input:pause', () => { if (this.state === 'playing') this.pause(); });
    bus.on('input:restart', () => {
      if (this.state !== 'playing') return;
      if (this.online.racing) this.ui.toast('No restarts in a race with friends'); else this.restart();
    });
    bus.on('input:respawn', () => { if (this.state === 'playing') this.session.respawn(); });
    bus.on('input:camera', () => {
      if (this.state !== 'playing') return;
      this.cameraRig.toggle();
      this.pilot.setFirstPerson(this.cameraRig.mode === 'first');
    });
    bus.on('run:respawn', () => { this.pilot.setCrashed?.(false); this.#syncViews(); });
    bus.on('run:crash', (e) => {
      this.pilot.setCrashed?.(true);
      this.cameraRig.shake(1);
      this.input.rumble(1, 0.6, 320);
      this.renderer.fx.burst('debris', e.pos, e.normal);
    });
    bus.on('run:nearmiss', () => this.input.rumble(0.15, 0.6, 110));
    bus.on('trick:start', () => this.input.rumble(0.1, 0.35, 160));
    bus.on('trick:land', () => this.input.rumble(0.55, 0.45, 170));
    bus.on('focus:on', () => this.input.rumble(0.3, 0.1, 240));
    bus.on('flight:boost', ({ on }) => { if (on) { this.cameraRig.shake(0.25); this.input.rumble(0.35, 0.5, 220); } });
    bus.on('run:finish', ({ result }) => this.#finish(result));
    bus.on('settings:change', () => this.renderer.applySettings());
    bus.on('style:change', (style) => this.pilot?.setStyle(style));
    addEventListener('resize', () => this.renderer.resize());
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.state === 'playing') this.pause(); });
  }

  async boot() {
    this.ui.show('loading', {});
    this.input.setContext('menu');
    requestAnimationFrame(this.frame);
    await this.assets.load(['pilot'], (p) => this.ui.setProgress(p * 0.15, 'Packing the wingsuit'));
    this.pilot = new Pilot({ assets: this.assets, materials: this.renderer.materials });
    this.pilot.setStyle(this.save.style);
    this.renderer.scene.add(this.pilot.object3D);
    this.ghost = this.pilot.createGhost();
    this.ghost.setVisible(false);
    this.renderer.scene.add(this.ghost.object3D);
    await this.#loadCourse(COURSE_IDS[0], 0.15);
    this.toMenu('title');
  }

  /** Swaps the active course. Returns false when a newer request has replaced this one. */
  async #loadCourse(id, from = 0) {
    const token = ++this.loadToken;
    if (this.course?.def.id === id) return true;
    const old = this.course;
    this.session = null;
    this.course = null;
    this.renderer.setCourse(null);
    this.cameraRig.setCollision(null);
    old?.dispose();
    const course = await loadCourse(id, {
      assets: this.assets, materials: this.renderer.materials, fx: this.renderer.fx, quality: this.save.settings,
      onProgress: (p) => this.ui.setProgress(from + p * (0.75 - from), 'Shaping the sky'), cancelled: () => token !== this.loadToken,
    });
    if (!course) return false;
    this.course = course;
    this.renderer.setCourse(course);
    this.cameraRig.setCollision(course.collision);
    this.audio.setCourse(id);
    this.#buildAttractPath(course.def);
    await this.renderer.warmUp((p) => this.ui.setProgress(0.75 + p * 0.24, 'Warming up the light'));
    return token === this.loadToken;
  }

  /** `round`: a round in an online room. It begins when the host says so. */
  async play(courseId, mode, { tutorial = false, round = null } = {}) {
    if (this.state === 'loading') return;
    this.last = { courseId, mode };
    this.state = 'loading';
    this.input.setContext('menu');
    this.ui.show('loading', { courseId, mode });
    try {
      if (!(await this.#loadCourse(courseId))) return;
    } catch (err) {
      this.fail(err);
      return;
    }
    const online = round !== null;
    const first = !online && (tutorial || (!this.save.tutorialDone && courseId === COURSE_IDS[0]));
    this.session = new Session({
      bus: this.bus, course: this.course, flight: this.flight,
      mode: first ? 'practice' : mode, save: this.save, getSettings: this.getSettings, online,
    });
    this.tutorial = first ? new Tutorial({ bus: this.bus, ui: this.ui }) : null;
    // Behind the loading screen the first view and the HUD are drawn already. The countdown starts once that runs smoothly.
    this.#syncViews();
    this.pilot.setFirstPerson(this.cameraRig.mode === 'first');
    this.ui.setProgress(1, 'Ready');
    this.ui.prepareReveal();
    this.ui.hud.update(this.session.hud, this.renderer.camera, 0);
    const { session } = this;
    await this.renderer.settled();
    if (this.state !== 'loading' || this.session !== session) return;
    if (!online) this.#begin();
    else { this.ui.setProgress(1, 'Waiting for the others'); this.online.loaded(round); }
  }

  /** The host has given the start. */
  beginOnline() { if (this.state === 'loading' && this.session?.online) this.#begin(); }

  #begin() {
    this.session.restart();
    this.pilot.setCrashed?.(false);
    this.accumulator = 0;
    this.#syncViews();
    this.pilot.setFirstPerson(this.cameraRig.mode === 'first');
    this.ui.hide({ reveal: this.state === 'loading' });
    this.input.setContext('game');
    this.audio.setPaused(false);
    this.state = 'playing';
    this.bus.emit('run:start', { courseId: this.course.def.id, mode: this.session.mode });
  }

  restart() { if (this.session && !this.session.online) this.#begin(); }

  next() {
    const i = COURSE_IDS.indexOf(this.last.courseId);
    const id = COURSE_IDS[i + 1];
    if (id && this.save.isUnlocked(id)) this.play(id, this.last.mode);
    else this.toMenu('courses');
  }

  pause() {
    this.state = 'paused';
    this.input.setContext('menu');
    this.audio.setPaused(!this.online.racing);
    this.ui.show('pause', { ...this.last });
  }

  resume() {
    if (this.state !== 'paused') return;
    this.session.releaseButtons();
    this.ui.hide();
    this.input.setContext('game');
    this.audio.setPaused(false);
    this.state = 'playing';
  }

  #finish(result) {
    this.state = 'results';
    this.input.setContext('menu');
    if (this.online.racing) this.online.finished(result); else this.ui.show('results', { result });
  }

  toMenu(screen, data = {}) {
    this.session = null;
    this.tutorial = null;
    this.state = 'title';
    this.ghost.setVisible(false);
    this.pilot.setFirstPerson(false);
    this.cameraRig.snap(this.view);
    this.input.setContext('menu');
    this.audio.setPaused(false);
    this.audio.setCourse('menu');
    this.ui.show(screen, data);
  }

  fail(err) {
    console.error(err);
    this.state = 'error';
    this.input.setContext('menu');
    this.ui.show('error', { message: err?.message ?? String(err) });
  }

  #syncViews() {
    this.flight.copyState(this.curr);
    copyView(this.curr, this.prev);
    copyView(this.curr, this.view);
    this.cameraRig.snap(this.view);
  }

  #interpolate(k) {
    const { prev, curr, view } = this;
    copyView(curr, view);
    view.pos.lerpVectors(prev.pos, curr.pos, k);
    view.quat.slerpQuaternions(prev.quat, curr.quat, k);
    view.vel.lerpVectors(prev.vel, curr.vel, k);
    view.speed = prev.speed + (curr.speed - prev.speed) * k;
    view.yaw = lerpAngle(prev.yaw, curr.yaw, k);
    view.pitch = lerpAngle(prev.pitch, curr.pitch, k);
    view.roll = lerpAngle(prev.roll, curr.roll, k);
  }

  // Title background: the pilot glides along the course's own guide path.
  #buildAttractPath(def) {
    this.attractCurve = new THREE.CatmullRomCurve3(def.path.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
    this.attractLength = this.attractCurve.getLength();
    this.attractS = 0;
    this.attractAhead ??= new THREE.Vector3();
    this.attractEuler ??= new THREE.Euler(0, 0, 0, 'YXZ');
  }

  #attract(dt) {
    if (!this.attractCurve) return;
    this.attractS += (ATTRACT_SPEED * dt) / this.attractLength;
    const wrapped = this.attractS >= 0.96;
    if (wrapped) this.attractS = 0;
    const v = this.view;
    this.attractCurve.getPointAt(this.attractS, v.pos);
    this.attractCurve.getTangentAt(this.attractS, v.vel);
    this.attractCurve.getTangentAt(Math.min(1, this.attractS + 14 / this.attractLength), this.attractAhead);
    const yaw = Math.atan2(-v.vel.x, -v.vel.z);
    const turn = lerpAngle(0, Math.atan2(-this.attractAhead.x, -this.attractAhead.z) - yaw, 1);
    const smooth = 1 - Math.exp(-dt * 3);
    v.yaw = yaw;
    v.pitch = Math.asin(THREE.MathUtils.clamp(v.vel.y, -1, 1));
    v.roll += (THREE.MathUtils.clamp(turn * 1.6, -0.9, 0.9) - v.roll) * smooth;
    v.steerX = THREE.MathUtils.clamp(-turn * 1.5, -1, 1);
    v.steerY = 0;
    v.speed = FLIGHT.CRUISE;
    v.vel.multiplyScalar(ATTRACT_SPEED);
    v.boosting = false; v.tuck = 0; v.stalled = false;
    v.quat.setFromEuler(this.attractEuler.set(v.pitch, v.yaw, v.roll));
    if (wrapped) this.cameraRig.snap(v);
  }

  frame(now) {
    requestAnimationFrame(this.frame);
    const dt = Math.min(MAX_FRAME_DT, Math.max(0, (now - (this.lastNow ?? now)) / 1000));
    this.lastNow = now;
    try { this.#tick(dt); } catch (err) { if (this.state !== 'error') this.fail(err); }
  }

  #tick(dt) {
    this.input.update(dt);
    const { course, session } = this;
    if (!course || !this.pilot) return;

    const running = this.state === 'playing' && session;
    // Slow time: the world, and everything that moves with it, gets less time than the player. The steps stay the same.
    const slow = session && this.state !== 'paused' ? session.slowTime(dt, running ? this.input.state : null) : 1;
    const worldDt = dt * slow;
    // A race with friends goes on behind the pause menu: hands off the controls, but no standing still.
    const flying = running || (this.state === 'paused' && this.online.racing);
    if (flying || (this.state === 'results' && session)) { // after the finish the session glides on by itself
      this.accumulator += worldDt;
      while (this.accumulator >= FIXED_DT) {
        copyView(this.curr, this.prev);
        session.step(FIXED_DT, running ? this.input.state : IDLE_INPUT);
        this.flight.copyState(this.curr);
        this.accumulator -= FIXED_DT;
      }
      this.#interpolate(this.accumulator / FIXED_DT);
    } else if (!session) {
      this.#attract(dt);
    }

    const frozen = this.state === 'paused' && !flying;
    const animDt = frozen ? 0 : worldDt;
    this.time += animDt;
    const input = running ? this.input.state : IDLE_INPUT;
    const trick = session ? session.tricks.sample(FIXED_DT - this.accumulator, this.trick) : null;
    this.pilot.setTrick?.(trick);
    this.cameraRig.setTrick?.(trick);
    this.pilot.update(animDt, this.view);
    this.cameraRig.update(animDt, this.view, input);
    course.update(animDt, session ? session.t : this.time, this.renderer.camera);
    this.#updateGhost(session);
    this.online.update(dt);
    const slowed = session?.focus.amount ?? 0;
    this.audio.setSlow(slowed);
    this.audio.update(dt, this.view, worldDt);
    if (running) {
      this.tutorial?.update(dt, this.view, this.input.state);
      this.ui.update(session.hud, this.renderer.camera, dt);
      this.online.updateHud(dt);
    }
    this.renderer.post.setSlow(slowed);
    this.renderer.render(animDt, this.view);
  }

  #updateGhost(session) {
    const pose = session?.mode !== 'practice' && !session?.online ? session?.ghost?.sample(session.t) : null;
    this.ghost.setVisible(!!pose);
    if (pose) this.ghost.setPose(pose.pos, pose.quat, pose.tuck);
  }
}
