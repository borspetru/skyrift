/** Progress of one lesson: `test` returns how much was done this frame, in seconds of doing it. */
const LESSONS = [
  {
    title: 'Steer', action: 'turn', text: 'Bank left, then bank right.', parts: 2,
    track(l, dt, view, input) {
      const steer = Math.abs(input.steerX) > 0.02 ? input.steerX : view.steerX;
      if (steer < -0.35) l.a += dt;
      if (steer > 0.35) l.b += dt;
      return (Math.min(1, l.a / 0.7) + Math.min(1, l.b / 0.7)) / 2;
    },
  },
  {
    title: 'Dive for speed', action: 'noseDown', text: 'Tip your nose down. Falling is your engine.',
    track(l, dt, view) {
      if (view.pitch < -0.12) l.a = Math.max(l.a, view.speed);
      l.from ||= Math.min(view.speed, 36);
      return (l.a - l.from) / (46 - l.from);
    },
  },
  {
    title: 'Pull up', action: 'noseUp', text: 'Lift your nose and trade that speed for height.',
    track(l, dt, view, input) {
      if (view.pitch > 0.08 && view.vel.y > 0 && (input.steerY > 0.15 || view.steerY > 0.15 || l.a > 0)) l.a += view.vel.y * dt;
      return l.a / 9;
    },
  },
  {
    title: 'Tuck', action: 'tuck', text: 'Hold to fold your wings: narrower and faster, but harder to turn.',
    track(l, dt, view) { if (view.tuck > 0.55) l.a += dt; return l.a / 0.9; },
    // Used instead when LT is set to turn: the wings are folded until it is held.
    swapped: {
      title: 'Open your wings', action: 'tuck', text: 'You fly fast with folded wings. Hold to open them and turn hard.',
      track(l, dt, view) { if (view.tuck < 0.45) l.a += dt; return l.a / 0.9; },
    },
  },
  {
    // Tricks need height, so these three start again from the last checkpoint.
    title: 'Backflip', action: 'backflip', lift: true, text: 'Dive, pull up steeply, then press it.',
    track(l, dt, view) {
      if (view.vel.y > 0) l.a = Math.max(l.a, view.pitch / 0.4);
      return trick(l, 'backflip');
    },
  },
  {
    title: 'Twist', action: 'twist', text: 'Dive for speed, turn hard, and press it while you are leaning.',
    track(l, dt, view) {
      l.a = Math.max(l.a, Math.abs(view.roll) / 0.7);
      return trick(l, 'twist');
    },
  },
  {
    title: 'Slow time', action: 'focus', text: 'Press to slow the world. Tricks and rings fill the bar.',
    track(l, dt) { if (l.slow) l.a += dt; return l.a / 1.2; },
  },
  {
    // The drills before this cost height, so it starts from the last checkpoint: nobody has to climb to the rings.
    title: 'Fly the rings', lift: true, text: 'Back up high! Each ring gives you a burst of speed. Fly through two. An orange arrow points to any you cannot see.',
    track(l) { return l.rings / 2; },
  },
  {
    title: 'Start again from a checkpoint', action: 'respawn', text: 'Crashed or lost? Go back to your last checkpoint at any time. Try it now.',
    track(l) { return l.respawns; },
  },
];
/** A trick lesson: getting into position is the first half, doing it the rest. */
const trick = (l, id) => (l.landed === id ? 1 : l.doing === id ? 0.75 : Math.min(0.5, l.a * 0.5));
/** With inverted controls the opposite push lifts the nose. */
const SWAP = { noseDown: 'noseUp', noseUp: 'noseDown' };
const DONE_PAUSE = 0.9;
const OUTRO = 6;

/**
 * The first flight. One prompt at a time, and each moves on only when the player has really done it.
 * It can be skipped from the pause menu.
 */
export class Tutorial {
  static #active = null;

  constructor({ bus, ui }) {
    Tutorial.#active?.dispose();
    Tutorial.#active = this;
    this.bus = bus;
    this.ui = ui;
    this.index = 0;
    this.wait = 0;
    this.finished = false;
    this.offs = [
      bus.on('run:ring', () => { if (this.lesson) this.lesson.rings++; }),
      bus.on('trick:start', ({ id }) => { if (this.lesson) this.lesson.doing = id; }),
      bus.on('trick:cancel', () => { if (this.lesson) this.lesson.doing = null; }),
      bus.on('trick:land', ({ id }) => { if (this.lesson) this.lesson.landed = id; }),
      bus.on('focus:on', () => { if (this.lesson) this.lesson.slow = true; }),
      // Respawning by hand and after a crash both arrive as run:respawn; only the player's own press counts.
      bus.on('input:respawn', () => { if (this.lesson && !this.wait) this.lesson.respawns = 1; }),
      // Changing the controls halfway through rewrites the lesson on screen.
      bus.on('settings:change', ({ key }) => { if ((key === 'ltMode' || key === 'invertY') && !this.finished && !this.wait) this.#begin(); }),
      bus.on('tutorial:skip', () => this.finish()),
      bus.on('run:finish', () => this.finish()),
      ...['cmd:menu', 'cmd:play', 'cmd:next', 'cmd:tutorial'].map((e) => bus.on(e, () => this.dispose())),
    ];
    ui.tutorialActive = true;
    this.#begin();
  }

  get step() { return this.index; }
  static get steps() { return LESSONS.length; }

  get #current() {
    const l = LESSONS[this.index];
    return l.swapped && this.ui.save.settings.ltMode === 'turn' ? l.swapped : l;
  }

  #begin() {
    this.lesson = { a: 0, b: 0, from: 0, rings: 0, respawns: 0, doing: null, landed: null, slow: false };
    const { title, text, action: plain } = this.#current;
    const action = this.ui.save.settings.invertY ? SWAP[plain] ?? plain : plain;
    this.ui.showPrompt({ title, text, action, step: this.index + 1, steps: LESSONS.length });
  }

  update(dt, view, input) {
    if (this.finished) {
      if (this.wait > 0 && (this.wait -= dt) <= 0) this.ui.hidePrompt();
      return;
    }
    if (this.wait > 0) {
      if ((this.wait -= dt) > 0) return;
      this.wait = 0;
      this.index++;
      if (this.index >= LESSONS.length) { this.#outro(); return; }
      this.#begin();
      if (LESSONS[this.index].lift) this.bus.emit('input:respawn');
      return;
    }
    if (this.ui.runState === 'countdown') return;
    const done = this.#current.track(this.lesson, dt, view, input) ?? 0;
    this.ui.setPromptProgress(Math.max(0, Math.min(1, done)));
    if (done >= 1) {
      this.wait = DONE_PAUSE;
      this.ui.completePrompt();
      this.bus.emit('ui:sound', { name: 'step', value: this.index / (LESSONS.length - 1) });
    }
  }

  #outro() {
    this.finish();
    this.ui.showPrompt({ title: "You're ready", text: 'Follow the rings to the finish, or pause to choose a course.', action: 'pause' });
    this.wait = OUTRO;
  }

  /** Marks the tutorial as done, whether it was completed or skipped. */
  finish() {
    if (this.finished) return;
    this.finished = true;
    this.ui.save.tutorialDone = true;
    this.ui.tutorialActive = false;
    this.ui.hidePrompt();
    this.bus.emit('tutorial:done');
  }

  dispose() {
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.ui.tutorialActive = false;
    this.ui.hidePrompt();
    this.finished = true;
    this.wait = 0;
    if (Tutorial.#active === this) Tutorial.#active = null;
  }
}
