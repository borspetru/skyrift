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
/** What a trick is called, and what to do first when it is asked for at the wrong moment. */
const TRICKS = { backflip: ['Backflip', 'Climb steeply first'], twist: ['Twist', 'Turn hard first'] };
/** Where the trick prompt may stand, as shares of the screen: under the pilot, or beside it when the next ring is there. */
const PROMPT_SPOTS = [[0.5, 0.84], [0.72, 0.68], [0.28, 0.68]];
const PROMPT_HALF = [0.11, 0.05];
const SLOW_NEED = 0.25; // of the meter, to begin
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
    this.lastTrick = null;
    this.lastDenied = 0;
    this.target = { x: 0, y: 0, r: 0 }; // what the prompt keeps clear of: the next ring or the arrow to it, in pixels
    this.#build();
    this.resize = this.resize.bind(this);
    addEventListener('resize', this.resize);
    this.resize();
    bus.on('run:nearmiss', (e) => this.nearMiss(e));
    bus.on('run:ring', (e) => this.ringPassed(e));
    bus.on('run:start', () => this.reset());
    bus.on('run:crash', (e) => this.crashed(e));
    bus.on('run:respawn', () => this.clearCrash());
    bus.on('trick:land', (e) => this.trickLanded(e));
    bus.on('trick:denied', (e) => this.trickDenied(e));
    bus.on('focus:empty', () => this.slowEmpty());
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
        $.speedBox = h('div.hud-bl.plate', null,
          h('div.hud-row', null, $.speed = h('span.hud-big'), h('span.unit', null, 'km/h')),
          h('div.gauge', null, $.speedBar = h('div.fill'), h('div.gauge-ticks'))),
        $.slowBox = h('div.hud-slow.plate', null, glyph('focus'), h('div.hud-slow-body', null, h('span', null, 'Slow time'), h('div.track', null, $.slowBar = h('div.fill')))),
        h('div.hud-br.plate', null, h('div.hud-label', null, 'Altitude'), h('div.hud-row', null, $.alt = h('span.hud-mid'), h('span.unit', null, 'm'))),
        $.fps = h('div.hud-fps', null, $.fpsText = h('span'), ' fps')),
      $.stall = h('div.hud-stall', null, $.warnTitle = h('b'), $.warnText = h('span')),
      $.hit = h('div.hud-hit'),
      $.crash = h('div.hud-crash', null, h('b', null, 'Crashed'), $.crashText = h('span')),
      $.trick = h('div.hud-trick', null, ...Object.entries(TRICKS).map(([id, [name]]) => h('div', { 'data-trick': id }, glyph(id), h('b', null, name)))),
      $.count = h('div.hud-count'),
      $.pops = h('div.hud-pops', null, ...Array.from({ length: 4 }, () => h('div.pop', null, h('b'), h('span')))),
      $.arrow = h('div.hud-arrow', null, svg('<svg viewBox="0 0 60 60"><path d="M57 30L15 53l8-23-8-23z" fill="#ff5a24" stroke="#0a1a26" stroke-width="4" stroke-linejoin="round"/></svg>')),
      $.arrowDist = h('div.hud-dist', null, h('span'), ' m'),
      $.marker = h('div.hud-dist.hud-marker', null, h('span'), ' m'),
      $.tags = h('div.hud-tags'), $.board = h('ol.hud-board'));

    this.text = {
      min: new NumberText($.min), sec: new NumberText($.sec, PAD), cs: new NumberText($.cs, PAD),
      ring: new NumberText($.ring, PAD), total: new NumberText($.total, PAD), speed: new NumberText($.speed), alt: new NumberText($.alt),
      score: new NumberText($.score), combo: new NumberText($.combo), fps: new NumberText($.fpsText),
      arrow: new NumberText($.arrowDist.firstChild), marker: new NumberText($.marker.firstChild),
    };
    this.bars = { ring: new Bar($.ringBar), combo: new Bar($.comboBar), speed: new Bar($.speedBar), slow: new Bar($.slowBar) };
    this.flags = {
      shown: new Flag(this.el, 'is-on'), practice: new Flag(this.el, 'is-practice'), split: new Flag($.split, 'is-on'), ahead: new Flag($.split, 'is-ahead'),
      score: new Flag($.scoreBox, 'is-on'), combo: new Flag($.comboBox, 'is-on'), stall: new Flag($.stall, 'is-on'),
      boosting: new Flag($.speedBox, 'is-boosting'), arrow: new Flag($.arrow, 'is-on'),
      arrowDist: new Flag($.arrowDist, 'is-on'), marker: new Flag($.marker, 'is-on'), fps: new Flag($.fps, 'is-on'),
      slowReady: new Flag($.slowBox, 'is-ready'), slowOn: new Flag($.slowBox, 'is-active'), crash: new Flag($.crash, 'is-on'), trick: new Flag($.trick, 'is-on'),
      online: new Flag(this.el, 'is-online'),
    };
    this.pops = [...$.pops.children];
    this.tags = [];
    this.boardWait = 0;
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
    this.clearCrash();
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

    flags.online.set(!!s.online);
    const slow = s.focus ?? 0;
    bars.slow.set(slow);
    flags.slowReady.set(!!s.focusOn || slow >= SLOW_NEED);
    flags.slowOn.set(!!s.focusOn);

    this.#countdown(s, dt);
    this.#pointAtRing(s, camera, dt);
    this.#promptTrick(s.trick ? null : s.trickReady ?? null);
    this.#fps(dt);
  }

  /**
   * Online: a name over every friend in sight, and the order on the left.
   * @param list net/Remotes.js `list`  @param me { id, name, ring, gap, score }  @param {(list, mode) => object[]} rank
   */
  updateRivals(list, me, mode, rank, camera, dt) {
    const p = camera.projectionMatrix.elements;
    this.q.copy(camera.quaternion).invert();
    while (this.tags.length < list.length) {
      const el = h('div.hud-tag', null, h('b'), h('span'));
      this.$.tags.append(el);
      this.tags.push({ el, on: new Flag(el, 'is-on'), name: null, far: new NumberText(el.lastChild) });
    }
    this.tags.forEach((tag, i) => {
      const f = list[i], v = f?.shown ? this.v.copy(f.view.pos).sub(camera.position) : null, dist = v?.length() ?? 0;
      v?.applyQuaternion(this.q);
      const x = v ? (v.x * p[0]) / -v.z : 2, y = v ? ((v.y + 1.1) * p[5]) / -v.z : 2;
      const on = !!v && v.z < -1 && Math.abs(x) < 0.95 && Math.abs(y) < 0.95 && dist > 3 && !f.finished;
      tag.on.set(on);
      if (!on) return;
      if (tag.name !== f.name) { tag.name = f.name; tag.el.firstChild.textContent = f.name; }
      tag.far.set(dist > 100 ? Math.round(dist / 10) * 10 : Math.round(dist));
      tag.el.style.transform = `translate3d(${(this.w * (0.5 + x / 2)).toFixed(1)}px,${(this.h * (0.5 - y / 2)).toFixed(1)}px,0) translate(-50%,-120%)`;
    });
    if ((this.boardWait -= dt) > 0) return;
    this.boardWait = 0.25;
    const rows = rank([me, ...list.filter((f) => f.phase === 'flying' || f.result).map((f) => ({ id: f.id, name: f.name, result: f.result, ring: f.track.ring, gap: f.track.gap, score: f.track.score }))], mode);
    const key = rows.map((r) => `${r.id}${r.name}${r.result ? 1 : 0}`).join();
    if (key === this.boardKey) return;
    this.boardKey = key;
    this.$.board.replaceChildren(...rows.map((r, i) => h(`li${r.id === me.id ? '.is-me' : ''}${r.result ? '.is-done' : ''}`, null, mode === 'practice' ? null : h('i', null, String(i + 1)), h('b', null, r.name))));
  }

  #warn(kind) {
    if (kind === this.lastWarning) return;
    this.lastWarning = kind;
    const text = WARNINGS[kind];
    this.flags.stall.set(!!text);
    if (text) [this.$.warnTitle.textContent, this.$.warnText.textContent] = text;
  }

  /** `[button] Backflip` for as long as the trick can be done. It picks its place once, so it never moves while it is read. */
  #promptTrick(id) {
    if (id === this.lastTrick) return;
    this.lastTrick = id;
    this.flags.trick.set(!!id);
    if (!id) return;
    const el = this.$.trick, { x, y, r } = this.target;
    for (const o of el.children) o.classList.toggle('is-on', o.dataset.trick === id);
    const free = ([a, b]) => {
      const dx = Math.max(0, Math.abs(a * this.w - x) - PROMPT_HALF[0] * this.w), dy = Math.max(0, Math.abs(b * this.h - y) - PROMPT_HALF[1] * this.h);
      return Math.hypot(dx, dy) > r;
    };
    const [a, b] = PROMPT_SPOTS.find(free) ?? PROMPT_SPOTS[0];
    el.style.left = `${a * 100}%`; el.style.top = `${b * 100}%`;
  }

  crashed({ normal } = {}) {
    // Leaving the course has no surface: its normal is exactly up.
    this.$.crashText.textContent = this.lastWarning === 'bounds' && normal?.y === 1 ? 'You left the course' : 'Back to your last checkpoint';
    this.flags.crash.set(true);
    const flat = reducedMotion();
    this.$.crash.animate([{ opacity: 0, transform: flat ? 'none' : 'scale(1.35)' }, { opacity: 1, transform: 'none' }], { duration: flat ? 80 : 130, easing: 'ease-out' });
    if (!flat) this.$.hit.animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: 650, easing: 'ease-out' });
  }

  clearCrash() { this.flags.crash.set(false); }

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

  trickLanded({ id, points } = {}) {
    if (this.visible && TRICKS[id]) this.pop(points > 0 ? `${TRICKS[id][0]} +${Math.round(points)}` : TRICKS[id][0], '', 'is-trick');
  }

  trickDenied({ id } = {}) {
    if (!TRICKS[id] || !this.#complain()) return;
    const stalled = this.lastWarning === 'stall';
    this.pop(stalled ? 'Too slow' : TRICKS[id][1], stalled ? 'Dive first' : TRICKS[id][0], 'is-denied');
  }

  slowEmpty() {
    if (!this.#complain()) return;
    this.pop('Slow time is empty', 'Tricks fill it', 'is-denied');
    if (!reducedMotion()) this.$.slowBox.animate([0, -6, 5, -3, 0].map((x) => ({ translate: `${x}px 0` })), { duration: 260 });
  }

  /** Somebody hammering a button is told once, not five times. */
  #complain() {
    const now = performance.now();
    if (!this.visible || now - this.lastDenied < 900) return false;
    this.lastDenied = now;
    return true;
  }

  pop(title, detail, kind = '') {
    const el = this.pops[this.popIndex++ % this.pops.length];
    el.className = `pop ${kind}`;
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
      this.target.x = x; this.target.y = y; this.target.r = this.h * 0.07;
      this.$.arrow.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) rotate(${this.arrowAngle.toFixed(3)}rad)`;
      this.$.arrowDist.style.transform = `translate3d(${(x - cx * back).toFixed(1)}px,${(y - cy * back).toFixed(1)}px,0) translate(-50%,-50%)`;
      this.text.arrow.set(shown);
    } else {
      const size = (RING_SIZE * p[5] * this.h) / (2 * dist);
      this.target.x = this.w * (0.5 + nx / 2); this.target.y = this.h * (0.5 - ny / 2); this.target.r = size;
      if (!flags.marker.on) { this.wasOff = false; return; }
      const lift = size + this.h * 0.022;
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
