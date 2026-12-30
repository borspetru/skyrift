import './ui.css';
import { h, reducedMotion } from './dom.js';
import { glyph, setBindings } from './glyphs.js';
import { FocusNav, focusable } from './FocusNav.js';
import { Fullscreen } from './Fullscreen.js';
import { Hud } from './Hud.js';
import { loadCourseDefs, setCourseDefs } from './courseInfo.js';
import { closed, quit, title, welcome } from './screens/title.js';
import { courses } from './screens/courses.js';
import { customise } from './screens/customise.js';
import { settings } from './screens/settings.js';
import { credits, error, howto } from './screens/info.js';
import { loading, pause, results } from './screens/run.js';
import { connecting, keypad, leaveroom, lobby, online, roundup } from './screens/online.js';

/**
 * A screen is a function (ui, data) returning
 * { el, start: key to focus, back?(), leave?(), tab?(dir), apply?(), captured?(press), progress?(p, label), fullscreen?(on), guard?: seconds to ignore input }.
 */
const SCREENS = { title, welcome, quit, closed, courses, customise, settings, howto, credits, loading, pause, results, error, online, keypad, connecting, lobby, leaveroom, roundup };
/** Where Back goes when the screen was opened directly by the game. */
const PARENT = { welcome: 'title', quit: 'title', closed: 'title', courses: 'title', customise: 'title', settings: 'title', howto: 'title', credits: 'title' };
const TOAST_MS = 3200;

export class UI {
  constructor({ root, bus, save }) {
    this.root = root;
    this.bus = bus;
    this.save = save;
    this.current = null;
    this.screen = null;
    this.stack = [];
    this.memory = new Map();
    this.device = 'keyboard';
    this.runState = null;
    /** The online room (net/Room.js) this player is in, or null. Set by the game. */
    this.room = null;
    this.tutorialActive = false;
    this.guardUntil = 0;

    setBindings(save.settings.bindings);
    this.sound = this.sound.bind(this);
    this.nav = new FocusNav({ sound: this.sound });
    this.fullscreen = new Fullscreen((on) => this.screen?.fullscreen?.(on));
    this.hud = new Hud({ bus, save });
    this.menu = h('div.menu-layer');
    this.prompt = h('div.lesson');
    this.toasts = h('div.toasts', { role: 'status' });
    this.audioHint = h('div.audio-hint', null, 'Press any key or click for sound');
    this.notice = h('div.notice-layer');
    root.classList.add('sr-ui');
    root.replaceChildren(this.hud.el, this.prompt, this.menu, this.notice, this.toasts, this.audioHint);
    this.#setDevice('keyboard');
    this.#wire();
    loadCourseDefs().then(() => this.#refreshCourses());
  }

  #wire() {
    const { bus } = this;
    // Buttons never take browser focus, so Enter and Space cannot press one twice.
    this.root.addEventListener('mousedown', (e) => { if (e.button === 0) e.preventDefault(); });
    const ready = () => performance.now() >= this.guardUntil;
    bus.on('ui:nav', ({ dir }) => { if (!this.noticeOpen) this.nav.move(dir); });
    bus.on('ui:confirm', () => { if (ready()) this.#confirm(); });
    bus.on('ui:tab', ({ dir }) => { if (ready() && !this.noticeOpen) this.screen?.tab?.(dir); });
    bus.on('ui:back', () => { if (ready() && !this.fullscreen.takesEscape) this.back(); });
    bus.on('ui:apply', () => { if (ready() && !this.noticeOpen) this.screen?.apply?.(); });
    bus.on('input:captured', (press) => this.screen?.captured?.(press));
    bus.on('settings:change', ({ key, value }) => { if (key === 'bindings') setBindings(value); });
    bus.on('input:device', (e) => this.#onDevice(e));
    bus.on('flight:boost', ({ on }) => this.hud.setBoosting(on));
    bus.on('audio:state', ({ blocked }) => this.audioHint.classList.toggle('is-on', !!blocked));
  }

  // ---- screens ----

  /** Shows a screen on behalf of the game. This starts a new Back history. */
  show(name, data = {}) {
    this.stack.length = 0;
    this.#mount(name, data ?? {});
  }

  /** Opens a screen from another one, so Back returns here. */
  open(name, data = {}) {
    if (this.current) this.stack.push({ name: this.current, data: this.data });
    this.#mount(name, data);
  }

  /** Swaps the screen without adding a Back step. */
  replace(name, data = {}) { this.#mount(name, data); }

  /** `reveal`: the loading screen moves out of the way instead of vanishing. */
  hide({ reveal = false } = {}) {
    if (reveal) this.#reveal();
    this.stack.length = 0;
    this.#unmount();
    this.current = null;
    this.data = null;
    this.menu.replaceChildren();
    this.nav.setRoot(null);
    this.root.classList.remove('has-menu');
    this.hud.show(true);
  }

  /** Lets the HUD draw behind the loading screen, which moves to a layer of its own now, because that costs the first frames otherwise. */
  prepareReveal() {
    if (this.current !== 'loading' || this.curtain) return;
    const { el } = this.screen, art = el.querySelector('.load-art');
    art.style.transform = getComputedStyle(art).transform; // stays where its slow drift has got to
    this.curtain = h('div.curtain', { 'aria-hidden': 'true' }, el);
    this.root.insertBefore(this.curtain, this.menu);
    this.hud.show(true);
  }

  // Only transform and opacity, so it runs smoothly while the first seconds of a course keep the page busy.
  #reveal() {
    this.prepareReveal();
    const layer = this.curtain, o = { easing: 'cubic-bezier(.5, 0, .3, 1)', fill: 'forwards' };
    if (!layer) return;
    this.curtain = null;
    if (reducedMotion()) layer.animate({ opacity: [1, 0] }, { duration: 300, fill: 'forwards' });
    else {
      layer.querySelector('.load-panel').animate({ transform: ['none', 'translateY(105%)'] }, { duration: 480, ...o });
      layer.querySelector('.load-art').animate({ opacity: [1, 0] }, { duration: 560, ...o });
    }
    setTimeout(() => layer.remove(), 600);
  }

  back() {
    if (this.closeNotice()) return;
    const name = this.current;
    if (!name || name === 'title' || name === 'loading' || name === 'error') return;
    this.sound('back');
    if (this.screen.back) this.screen.back(); else this.goBack();
  }

  /** Really leaves for the screen before, without asking the current one. */
  goBack() {
    const name = this.current;
    const prev = this.stack.pop() ?? { name: PARENT[name] ?? 'title', data: {} };
    this.#mount(prev.name, prev.data, true);
  }

  #unmount() {
    if (!this.screen) return;
    const key = this.nav.el?.dataset.focus;
    if (key) this.memory.set(this.current, key);
    this.screen.leave?.();
    this.screen = null;
  }

  #mount(name, data, returning = false) {
    const make = SCREENS[name];
    if (!make) throw new Error(`Unknown screen "${name}"`);
    this.#unmount();
    this.curtain?.remove(); this.curtain = null;
    this.current = name;
    this.data = data;
    this.screen = make(this, data);
    this.guardUntil = performance.now() + (this.screen.guard ?? 0) * 1000;
    this.menu.replaceChildren(this.screen.el);
    this.root.classList.add('has-menu');
    this.hud.show(false);
    this.nav.setRoot(this.screen.el);
    // The title and courses remember the last choice; pause and results always open on the safe default.
    const remembered = returning || name === 'title' ? this.nav.byKey(this.memory.get(name)) : null;
    this.nav.focus(remembered ?? this.nav.byKey(this.screen.start) ?? this.nav.all()[0], { silent: true });
  }

  #refreshCourses() {
    if (this.current !== 'courses') return;
    const key = this.nav.el?.dataset.focus;
    this.#mount('courses', this.data);
    this.nav.focus(this.nav.byKey(key), { silent: true });
  }

  /** Course definitions supply names, blurbs and medal targets. They are also picked up automatically. */
  setCourses(defs) {
    setCourseDefs(defs);
    this.#refreshCourses();
  }

  setProgress(p, label) { this.screen?.progress?.(p, label); }

  #confirm() {
    if (this.closeNotice()) return;
    this.nav.confirm();
  }

  /** Refused: the item shakes and says why nearby. */
  deny(el) {
    this.sound('denied');
    if (!reducedMotion()) el.animate([0, -8, 7, -4, 0].map((x) => ({ translate: `${x}px 0` })), { duration: 260 });
  }

  sound(name, value) { this.bus.emit('ui:sound', { name, value }); }

  // ---- HUD ----

  /** Call every frame while a run is on screen. */
  update(hudState, camera, dt) {
    if (!hudState) { this.hud.show(false); return; }
    this.runState = hudState.state;
    if (this.current) return;
    this.hud.show(true);
    this.hud.update(hudState, camera, dt);
  }

  // ---- lessons ----

  showPrompt({ title: heading, text, action, step, steps }) {
    this.promptBar = h('span.fill');
    this.prompt.replaceChildren(h('div.lesson-card', null,
      action ? h('div.lesson-key', null, glyph(action)) : null,
      h('div.lesson-text', null, h('h3', null, heading), h('p', null, text), step ? h('div.track', null, this.promptBar) : null),
      step ? h('div.lesson-side', null, h('b', null, `${step}/${steps}`), h('span', null, glyph('pause'), 'to skip')) : null));
    this.prompt.className = 'lesson is-on';
    this.hud.lessonShown = true;
  }

  setPromptProgress(p) { if (this.promptBar) this.promptBar.style.transform = `scaleX(${p.toFixed(3)})`; }
  completePrompt() { this.setPromptProgress(1); this.prompt.classList.add('is-done'); }
  hidePrompt() { this.prompt.classList.remove('is-on'); this.hud.lessonShown = false; }

  // ---- messages ----

  toast(text) {
    const el = h('div.toast', null, text);
    this.toasts.append(el);
    while (this.toasts.children.length > 3) this.toasts.firstChild.remove();
    setTimeout(() => el.remove(), TOAST_MS);
  }

  #setDevice(device) {
    this.device = device;
    this.root.dataset.device = device;
  }

  #onDevice({ device, connected } = {}) {
    if (device) this.#setDevice(device);
    if (connected === undefined) return;
    const was = this.connected;
    this.connected = connected;
    if (was && !connected) {
      this.#setDevice('keyboard');
      // The game only pauses if a run is under way, so this is safe from any screen.
      this.bus.emit('input:pause');
      this.#showNotice();
    } else if (was === false && connected) {
      this.closeNotice();
      this.toast('Controller connected');
    }
  }

  #showNotice() {
    const ok = focusable(h('button.item.is-main.is-focus', { type: 'button', tabindex: '-1', onclick: () => this.closeNotice() },
      h('span.item-label', null, 'Carry on with keyboard and mouse')), { key: 'ok' });
    this.notice.replaceChildren(h('div.notice', { role: 'alertdialog', 'aria-label': 'Controller disconnected' },
      h('h2.head', null, 'Controller disconnected'),
      h('p.lead', null, 'Plug it back in or switch it on to carry on where you left off.'), ok,
      h('div.prompts', null, h('div.prompt', null, glyph('confirm'), h('span', null, 'Carry on')))));
    this.notice.classList.add('is-on');
  }

  get noticeOpen() { return this.notice.classList.contains('is-on'); }

  closeNotice() {
    if (!this.noticeOpen) return false;
    this.notice.classList.remove('is-on');
    this.notice.replaceChildren();
    this.sound('confirm');
    return true;
  }
}
