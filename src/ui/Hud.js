import { Quaternion, Vector3 } from 'three';
import { h, svg, formatDelta, formatScore, reducedMotion } from './dom.js';
import { glyph } from './glyphs.js';

// Every number the HUD usually shows is prepared once, so showing it allocates nothing.
const NUM = Array.from({ length: 2000 }, (_, i) => String(i));
const PAD = Array.from({ length: 100 }, (_, i) => String(i).padStart(2, '0'));
const MS_TO_KMH = 3.6;
const FULL_SPEED = 80;
const ARROW_RX = 0.4, ARROW_RY = 0.34; // where the off-screen arrow sits, as a share of the screen
const ARROW_RY_LESSON = 0.24; // stays clear of the lesson card at the top
const RING_SIZE = 8;
const WARNINGS = { stall: ['Stall', 'Dive to get your speed back'], bounds: ['Turn back', 'You are leaving the course'] };

/** Text that only touches the page when its value changes. */
class NumberText {
  constructor(el, table = NUM) {
    this.node = document.createTextNode('');
    this.table = table;
    this.last = null;
    el.append(this.node);
  }
  set(v) {
    if (v === this.last) return;
    this.last = v;
    this.node.data = this.table[v] ?? formatScore(v);
  }
}

/** Shows or hides an element by class, only when it changes. */
class Flag {
  constructor(el, cls, on = false) { this.el = el; this.cls = cls; this.on = on; el.classList.toggle(cls, on); }
  set(on) {
    if (on === this.on) return;
    this.on = on;
    this.el.classList.toggle(this.cls, on);
  }
}

/** Horizontal bar moved with a transform. */
class Bar {
  constructor(el) { this.el = el; this.last = -1; }
  set(v) {
    const q = Math.round(Math.max(0, Math.min(1, v)) * 400);
    if (q === this.last) return;
    this.last = q;
    this.el.style.transform = `scaleX(${q / 400})`;
  }
}

export class Hud {
  constructor({ bus, save }) {
    this.bus = bus;
    this.save = save;
    this.v = new Vector3();
    this.q = new Quaternion();
    this.visible = false;
    this.lastState = null;
    this.lastTick = 0;
    this.lastSplit = undefined;
    this.lastWarning = null;
    this.arrowAngle = 0;
    this.offscreen = false;
    this.goTimer = 0;
    this.lessonShown = false;
    this.fpsFrames = 0;
    this.fpsTime = 0;
    this.popIndex = 0;
    this.#build();
    this.resize = this.resize.bind(this);
    addEventListener('resize', this.resize);
    this.resize();
    bus.on('run:nearmiss', (e) => this.nearMiss(e));
    bus.on('run:ring', (e) => this.ringPassed(e));
    bus.on('run:start', () => this.reset());
  }

  #build() {
    const $ = (this.$ = {});
    const box = (cls) => h(`span.${cls}`);
    const timer = h('div.hud-timer', null, $.min = box('n'), h('i', null, ':'), $.sec = box('n.n2'), h('i', null, '.'), $.cs = box('n.n2.n-cs'));
    this.el = h('div.hud', { 'aria-hidden': 'true' },
      h('div.hud-frame', null,
        h('div.hud-tl.plate', null,
          h('div.hud-label', null, 'Rings'),
          h('div.hud-rings', null, $.ring = box('n.n2'), h('i', null, '/'), $.total = box('n.n2.dim')),
          h('div.track', null, $.ringBar = h('div.fill'))),
        h('div.hud-tc', null, h('div.plate', null, timer, h('div.hud-practice', null, 'Practice')), $.split = h('div.hud-split', null, $.splitText = document.createTextNode(''))),
        $.scoreBox = h('div.hud-tr.plate', null,
          h('div.hud-label', null, 'Score'), $.score = h('div.hud-score'),
          $.comboBox = h('div.hud-combo', null, h('b', null, '\u00d7', $.combo = h('span')), h('div.track', null, $.comboBar = h('div.fill')))),
        h('div.hud-bl.plate', null,
          h('div.hud-row', null, $.speed = h('span.hud-big'), h('span.unit', null, 'km/h')),
          h('div.gauge', null, $.speedBar = h('div.fill'), h('div.gauge-ticks'))),
        h('div.hud-br.plate', null, h('div.hud-label', null, 'Altitude'), h('div.hud-row', null, $.alt = h('span.hud-mid'), h('span.unit', null, 'm'))),
        $.boost = h('div.hud-boost.plate', null, glyph('boost'), h('span.hud-label', null, 'Boost'), h('div.boost-track', null, $.boostBar = h('div.fill'), h('div.boost-cuts'))),
        $.fps = h('div.hud-fps', null, $.fpsText = h('span'), ' fps')),
      $.stall = h('div.hud-stall', null, $.warnTitle = h('b'), $.warnText = h('span')),
      $.count = h('div.hud-count'),
      $.pops = h('div.hud-pops', null, ...Array.from({ length: 4 }, () => h('div.pop', null, h('b'), h('span')))),
      $.arrow = h('div.hud-arrow', null, svg('<svg viewBox="0 0 60 60"><path d="M57 30L15 53l8-23-8-23z" fill="#ff5a24" stroke="#0a1a26" stroke-width="4" stroke-linejoin="round"/></svg>')),
      $.arrowDist = h('div.hud-dist', null, h('span'), ' m'),
      $.marker = h('div.hud-dist.hud-marker', null, h('span'), ' m'));

    this.text = {
      min: new NumberText($.min), sec: new NumberText($.sec, PAD), cs: new NumberText($.cs, PAD),
      ring: new NumberText($.ring, PAD), total: new NumberText($.total, PAD), speed: new NumberText($.speed), alt: new NumberText($.alt),
      score: new NumberText($.score), combo: new NumberText($.combo), fps: new NumberText($.fpsText),
      arrow: new NumberText($.arrowDist.firstChild), marker: new NumberText($.marker.firstChild),
    };
    this.bars = { ring: new Bar($.ringBar), combo: new Bar($.comboBar), speed: new Bar($.speedBar), boost: new Bar($.boostBar) };
    this.flags = {
      shown: new Flag(this.el, 'is-on'), practice: new Flag(this.el, 'is-practice'), split: new Flag($.split, 'is-on'), ahead: new Flag($.split, 'is-ahead'),
      score: new Flag($.scoreBox, 'is-on'), combo: new Flag($.comboBox, 'is-on'), stall: new Flag($.stall, 'is-on'),
      boosting: new Flag($.boost, 'is-boosting'), low: new Flag($.boost, 'is-low'), arrow: new Flag($.arrow, 'is-on'),
      arrowDist: new Flag($.arrowDist, 'is-on'), marker: new Flag($.marker, 'is-on'), fps: new Flag($.fps, 'is-on'),
    };
    this.pops = [...$.pops.children];
  }

  // The size is only read when the window changes, never during a frame.
  resize() { this.w = innerWidth; this.h = innerHeight; }

  show(on) {
    if (on === this.visible) return;
    this.visible = on;
    this.flags.shown.set(on);
  }

  reset() {
    this.lastState = null;
    this.lastTick = 0;
    this.goTimer = 0;
    this.lastSplit = undefined;
    this.$.count.textContent = '';
  }

  /** @param s HudState  @param {import('three').PerspectiveCamera} camera  @param {number} dt frame time */
  update(s, camera, dt) {
    const { text, bars, flags } = this;
    const t = Math.max(0, s.time ?? 0);
    const cs = Math.floor(t * 100 + 1e-6);
    text.min.set(Math.floor(cs / 6000));
    text.sec.set(Math.floor(cs / 100) % 60);
    text.cs.set(cs % 100);

    text.ring.set(s.ringIndex);
    text.total.set(s.ringTotal);
    bars.ring.set(s.ringTotal ? s.ringIndex / s.ringTotal : 0);

    text.speed.set(Math.round(s.speed * MS_TO_KMH));
    bars.speed.set(s.speed / FULL_SPEED);
    text.alt.set(Math.max(0, Math.round(s.altitude)));
    bars.boost.set(s.boost);
    flags.low.set(s.boost < 0.12);
    this.#warn(s.state !== 'running' ? null : s.stalled ? 'stall' : s.warning ?? null);
    flags.practice.set(s.mode === 'practice');

    if (s.split !== this.lastSplit) this.#showSplit(s.split);

    const scoring = s.mode === 'score';
    flags.score.set(scoring);
    if (scoring) {
      text.score.set(Math.round(s.score));
      flags.combo.set(s.combo > 1);
      text.combo.set(Math.floor(s.combo));
      bars.combo.set(s.comboTimer);
    }

    this.#countdown(s, dt);
    this.#pointAtRing(s, camera, dt);
    this.#fps(dt);
  }

  #warn(kind) {
    if (kind === this.lastWarning) return;
    this.lastWarning = kind;
    const text = WARNINGS[kind];
    this.flags.stall.set(!!text);
    if (text) [this.$.warnTitle.textContent, this.$.warnText.textContent] = text;
  }

  setBoosting(on) { this.flags.boosting.set(on); }

  #showSplit(split) {
    this.lastSplit = split;
    this.flags.split.set(split != null);
    if (split == null) return;
    this.flags.ahead.set(split < 0);
    this.$.splitText.data = formatDelta(split);
    if (!reducedMotion()) this.$.split.animate([{ transform: 'translateX(-50%) scale(1.25)' }, { transform: 'translateX(-50%) scale(1)' }], { duration: 260, easing: 'ease-out' });
  }

  #countdown(s, dt) {
    const el = this.$.count;
    if (s.state === 'countdown') {
      const tick = Math.ceil(s.countdown);
      if (tick !== this.lastTick && tick > 0) {
        this.lastTick = tick;
        el.textContent = NUM[tick];
        this.#pulse(el, 900);
        this.bus.emit('ui:sound', { name: 'tick' });
      }
    } else if (this.lastState === 'countdown') {
      el.textContent = 'Go';
      this.lastTick = 0;
      this.goTimer = 0.8;
      this.#pulse(el, 800);
      this.bus.emit('ui:sound', { name: 'go' });
    } else if (this.goTimer > 0) {
      this.goTimer -= dt;
      if (this.goTimer <= 0) el.textContent = '';
    }
    this.lastState = s.state;
  }

  #pulse(el, duration) {
    const frames = reducedMotion()
      ? [{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }]
      : [{ opacity: 0, transform: 'scale(1.5)' }, { opacity: 1, transform: 'scale(1)', offset: 0.18 }, { opacity: 1, transform: 'scale(1)', offset: 0.7 }, { opacity: 0, transform: 'scale(.92)' }];
    el.animate(frames, { duration, fill: 'forwards' });
  }

  nearMiss({ distance, points } = {}) {
    if (!this.visible) return;
    this.pop(points > 0 ? `Near miss +${Math.round(points)}` : 'Near miss', Number.isFinite(distance) ? `${distance.toFixed(1)} m` : '');
  }

  ringPassed({ type } = {}) {
    if (this.visible && type === 'boost') this.pop('Boost ring', '');
  }

  pop(title, detail) {
    const el = this.pops[this.popIndex++ % this.pops.length];
    el.firstChild.textContent = title;
    el.lastChild.textContent = detail;
    const flat = reducedMotion();
    el.animate([
      { opacity: 0, transform: flat ? 'none' : 'translate(-1.5rem, 0)' },
      { opacity: 1, transform: 'none', offset: 0.12 },
      { opacity: 1, transform: flat ? 'none' : 'translate(0, -.6rem)', offset: 0.65 },
      { opacity: 0, transform: flat ? 'none' : 'translate(0, -2.4rem)' },
    ], { duration: 1300, easing: 'ease-out' });
    el.style.order = this.popIndex;
  }

  /**
   * Projects the next ring with the camera's own position and rotation (its matrices are a frame old here).
   * On screen: a small distance tag above the ring. Off screen or behind: an arrow on an ellipse near the edge.
   */
  #pointAtRing(s, camera, dt) {
    const { flags, v } = this;
    const ring = s.nextRing;
    if (!ring || !camera || s.state === 'finished') {
      flags.arrow.set(false); flags.arrowDist.set(false); flags.marker.set(false);
      return;
    }
    v.copy(ring).sub(camera.position);
    const dist = v.length();
    v.applyQuaternion(this.q.copy(camera.quaternion).invert());
    const p = camera.projectionMatrix.elements;
    const front = v.z < -0.1;
    const nx = front ? (v.x * p[0]) / -v.z : 0;
    const ny = front ? (v.y * p[5]) / -v.z : 0;
    const limit = this.offscreen ? 0.86 : 0.96; // two thresholds, so it cannot flicker at the edge
    this.offscreen = !front || Math.abs(nx) > limit || Math.abs(ny) > limit;
    const shown = dist > 200 ? Math.round(dist / 10) * 10 : Math.round(dist);

    flags.arrow.set(this.offscreen);
    flags.arrowDist.set(this.offscreen);
    flags.marker.set(!this.offscreen && dist > 30);
    if (this.offscreen) {
      // View-space x and y give the way to turn even when the ring is behind.
      const len = Math.hypot(v.x, v.y);
      if (len > 0.5) {
        const target = Math.atan2(-v.y, v.x);
        const diff = Math.atan2(Math.sin(target - this.arrowAngle), Math.cos(target - this.arrowAngle));
        this.arrowAngle += this.wasOff ? diff * (1 - Math.exp(-dt * 14)) : diff;
      }
      const cx = Math.cos(this.arrowAngle), cy = Math.sin(this.arrowAngle);
      const x = this.w * (0.5 + cx * ARROW_RX), y = this.h * (0.5 + cy * (this.lessonShown && cy < 0 ? ARROW_RY_LESSON : ARROW_RY));
      const back = this.h * (0.06 + 0.02 * Math.abs(cx));
      this.$.arrow.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) rotate(${this.arrowAngle.toFixed(3)}rad)`;
      this.$.arrowDist.style.transform = `translate3d(${(x - cx * back).toFixed(1)}px,${(y - cy * back).toFixed(1)}px,0) translate(-50%,-50%)`;
      this.text.arrow.set(shown);
    } else if (flags.marker.on) {
      const lift = (RING_SIZE * p[5] * this.h) / (2 * dist) + this.h * 0.022;
      const x = this.w * (0.5 + nx / 2), y = Math.max(this.h * (this.lessonShown ? 0.24 : 0.14), this.h * (0.5 - ny / 2) - lift);
      this.$.marker.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-50%)`;
      this.text.marker.set(shown);
    }
    this.wasOff = this.offscreen;
  }

  #fps(dt) {
    const on = this.save.settings.showFps;
    this.flags.fps.set(on);
    if (!on) return;
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime < 0.5) return;
    this.text.fps.set(Math.round(this.fpsFrames / this.fpsTime));
    this.fpsFrames = this.fpsTime = 0;
  }
}
