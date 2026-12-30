import { ACTIONS, canBindKey, canBindPad, cleanBindings } from './bindings.js';

/**
 * Xbox controller, keyboard and mouse, merged into one InputState plus bus events.
 *
 * `invertY` off means flight-stick style on every device: pull back (stick down, S, mouse towards you) = nose up.
 *
 * Rules that keep it trustworthy:
 * - The active device only changes on deliberate input: a fresh button press, or a stick/trigger that really moved.
 * - Changing context (or losing window focus) blocks everything currently held until it is let go once, so a press
 *   never leaks from a menu into the game or back. Only the steering stick stays live, as it is not a button.
 *
 * What the buttons do in flight comes from `settings.bindings`. Menus, pause and the look stick are fixed.
 * `input:capture {on}` hands the next press to the settings screen as `input:captured {device: 'pad'|'keys', input}`
 * instead of using it: `refused: true` means it cannot be assigned (still listening), and device null that it was cancelled.
 * `input:typing {on}` turns the keyboard into one for writing: `input:text {text}` or `{back: true}`. Arrows, Enter and Esc stay.
 */

/** Standard Gamepad API mapping, as reported for Xbox controllers. */
export const PAD = {
  A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15,
};
const PAD_BUTTONS = 17;

const DEAD_ZONE = 0.16;
const OUTER_ZONE = 0.96;      // worn sticks rarely reach a full 1.0
const LOOK_DEAD_ZONE = 0.18;
const TRIGGER_DEAD_ZONE = 0.06;
const PRESS = 0.4, RELEASE = 0.25;          // trigger used as a button, with hysteresis
const NAV_ON = 0.55, NAV_OFF = 0.35;
const NAV_DELAY = 0.4, NAV_REPEAT = 0.11;
const WAKE_STICK = 0.45, WAKE_MOVE = 0.25;  // stick must be this far out AND have moved this much to switch device

const KEY_ATTACK = 9, KEY_RELEASE = 12;     // 1/s: keys ramp like a thumb instead of snapping
const MOUSE_RANGE = 260;                    // pixels of mouse travel for full deflection at sensitivity 1
const MOUSE_RETURN = 1.1;                   // 1/s: the virtual stick eases back to centre
const RELOCK_INTERVAL = 0.4;

const valueOf = (button) => button?.value ?? (button?.pressed ? 1 : 0);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Mouse travel in pixels, without a longer rest, that counts as reaching for the mouse and not as bumping the desk.
const WAKE_MOUSE_MENU = 6, WAKE_MOUSE_GAME = 40;
const MOUSE_REST = 300, MOUSE_SETTLE = 250; // ms

/** Mostly linear near the centre for small corrections, progressively stronger towards the rim. */
const curve = (m) => 0.55 * m + 0.45 * m * m * m;

/**
 * Radial dead zone and response curve: direction is preserved, magnitude is reshaped.
 * `sensitivity` scales the response; the rim always gives full deflection.
 */
export function shapeStick(x, y, out, dead = DEAD_ZONE, sensitivity = 1) {
  const m = Math.hypot(x, y);
  if (!(m > dead)) { out.x = 0; out.y = 0; return out; }
  const t = clamp((m - dead) / (OUTER_ZONE - dead), 0, 1);
  // Exponent form keeps 0 -> 0 and 1 -> 1 for any sensitivity.
  const k = curve(t) ** (1 / clamp(sensitivity, 0.25, 4)) / m;
  out.x = clamp(x * k, -1, 1); out.y = clamp(y * k, -1, 1);
  return out;
}

/** These always steer as well, unless the player has given them another job. */
const ARROWS = { left: 'ArrowLeft', right: 'ArrowRight', noseDown: 'ArrowUp', noseUp: 'ArrowDown' };
/** Actions that happen once per press. The others are read as held: see #updateState. */
const PRESS_EVENTS = { camera: 'input:camera', respawn: 'input:respawn', restart: 'input:restart' };
const NAV_KEYS = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
};
const TAB_KEYS = { KeyQ: -1, KeyE: 1 };
const isGameKey = (code) => code === 'Escape' || canBindKey(code);
const isTextField = (el) => !!el && (el.isContentEditable || el.tagName === 'TEXTAREA' ||
  (el.tagName === 'INPUT' && /^(text|search|number|email|url|password|)$/.test(el.type)));

export class InputManager {
  #bus; #element; #getSettings; #off = [];
  #context = 'menu';
  #boundFrom = {}; #padOf = {}; #keysOf = {}; #padAction = new Map(); #keyAction = new Map();
  #capturing = false;
  #typing = false;
  #keys = new Set();
  #blockedKeys = new Set();
  #tapped = new Set();      // pressed since the last frame: even a tap shorter than a frame is seen once
  #mouse = { x: 0, y: 0 };
  #mouseLook = { x: 0, y: 0 };
  #mouseButtons = 0;
  #mouseTravel = 0; #mouseTime = 0; #mouseQuiet = 0;
  #keySteer = { x: 0, y: 0 };
  #keyTuck = 0;
  #stick = { x: 0, y: 0 };
  #look = { x: 0, y: 0 };
  #pad = null;              // the live Gamepad snapshot for this frame
  #padIndex = -1;
  #held = new Uint8Array(PAD_BUTTONS);
  #blocked = new Uint8Array(PAD_BUTTONS);
  #rest = new Float32Array(4);
  #restAge = 0;
  #navDir = null; #navTime = 0; #navBlocked = false;
  #locked = false; #lockWait = 0; #ignoreEscape = false; #expectUnlock = false;
  #pausedByPlayer = false;
  #seenPad = false;
  #rumbleEnd = 0; #rumblePower = 0;

  constructor({ bus, element, getSettings }) {
    this.#bus = bus; this.#element = element; this.#getSettings = getSettings;
    this.state = { steerX: 0, steerY: 0, tuck: 0, lookX: 0, lookY: 0, backflip: false, twist: false, focus: false };
    this.device = 'keyboard';
    this.connected = false;

    const on = (target, type, fn, opts) => {
      target.addEventListener(type, fn, opts);
      this.#off.push(() => target.removeEventListener(type, fn, opts));
    };
    on(window, 'keydown', (e) => this.#keyDown(e), true);
    on(window, 'keyup', (e) => this.#keyUp(e), true);
    on(window, 'blur', () => this.#blur());
    on(window, 'mousemove', (e) => this.#mouseMove(e));
    on(window, 'mousedown', (e) => this.#mouseDown(e));
    on(window, 'wheel', () => this.#setDevice('keyboard'), { passive: true });
    on(window, 'mouseup', (e) => { this.#mouseButtons &= ~(1 << e.button); });
    on(window, 'contextmenu', (e) => { if (this.#context === 'game') e.preventDefault(); });
    on(document, 'pointerlockchange', () => this.#lockChange());
    on(document, 'pointerlockerror', () => { this.#lockWait = RELOCK_INTERVAL; });
    // Polling notices changes too; the event just makes unplugging immediate.
    on(window, 'gamepaddisconnected', () => this.#pollPad(0));
    this.#off.push(bus.on('input:typing', ({ on: writing }) => { this.#typing = !!writing; }));
    this.#off.push(bus.on('input:capture', ({ on: listening }) => { this.#capturing = listening && this.#context === 'menu'; }));
  }

  get context() { return this.#context; }
  /** True while the mouse is steering (for a "click to steer" hint). */
  get pointerLocked() { return this.#locked; }

  dispose() {
    for (const off of this.#off.splice(0)) off();
    this.#releasePointer();
    document.documentElement.classList.remove('pad-in-use');
  }

  setContext(context) {
    const changed = context !== this.#context;
    this.#context = context;
    if (changed) { this.#cancelCapture(); this.#releaseAll(); }
    if (context === 'game') { this.#pausedByPlayer = false; this.#requestPointer(); } else this.#releasePointer();
    this.#updateCursor();
  }

  // --- Frame update --------------------------------------------------------------------------------------------

  update(dt) {
    this.#lockWait = Math.max(0, this.#lockWait - dt);
    this.#readBindings();
    this.#pollPad(dt);
    this.#updateKeyboard(dt);
    if (this.#context === 'menu') { if (!this.#capturing) this.#updateNav(dt); this.#clearState(); } else this.#updateState();
    this.#tapped.clear();
  }

  // --- Assigned buttons -----------------------------------------------------------------------------------------

  /** Looks the buttons up once per change: bindings are replaced as a whole, never edited in place. */
  #readBindings() {
    const { bindings } = this.#getSettings();
    if (bindings === this.#boundFrom) return;
    const { pad, keys } = cleanBindings(bindings);
    this.#boundFrom = bindings;
    this.#padOf = pad;
    this.#padAction = new Map(Object.entries(pad).map(([id, button]) => [button, id]));
    this.#keyAction = new Map(Object.entries(keys).map(([id, code]) => [code, id]));
    this.#keysOf = Object.fromEntries(ACTIONS.map(({ id }) => {
      // Both Shift keys tuck while that is on Shift, as nobody thinks of them as two buttons.
      const extra = ARROWS[id] ?? (id === 'tuck' ? { ShiftLeft: 'ShiftRight', ShiftRight: 'ShiftLeft' }[keys.tuck] : null);
      return [id, extra && !this.#keyAction.has(extra) ? [keys[id], extra] : [keys[id]]];
    }));
  }

  #cancelCapture() {
    if (!this.#capturing) return;
    this.#capturing = false;
    this.#bus.emit('input:captured', { device: null });
  }

  /** Passes a press on to the settings screen. The caller makes sure it does nothing else until it is let go. */
  #captured(device, input, legal) {
    if (legal) this.#capturing = false;
    this.#navBlocked = true;
    this.#navDir = null;
    this.#bus.emit('input:captured', legal ? { device, input } : { device, input, refused: true });
  }

  #clearState() {
    const s = this.state;
    s.steerX = 0; s.steerY = 0; s.tuck = 0; s.lookX = 0; s.lookY = 0;
    s.backflip = false; s.twist = false; s.focus = false;
  }

  #updateState() {
    const s = this.state, settings = this.#getSettings();
    const invert = settings.invertY ? -1 : 1;
    if (this.device === 'xbox' && this.#pad) {
      const { axes, buttons } = this.#pad;
      shapeStick(axes[0] || 0, axes[1] || 0, this.#stick, DEAD_ZONE, settings.sensitivity ?? 1);
      shapeStick(axes[2] || 0, axes[3] || 0, this.#look, LOOK_DEAD_ZONE);
      s.steerX = this.#stick.x; s.steerY = this.#stick.y * invert;
      s.lookX = this.#look.x; s.lookY = -this.#look.y;
      const { tuck, backflip, twist, focus } = this.#padOf;
      if (tuck === PAD.LT || tuck === PAD.RT) {
        const pull = this.#blocked[tuck] ? 0 : valueOf(buttons[tuck]);
        s.tuck = clamp((pull - TRIGGER_DEAD_ZONE) / (0.95 - TRIGGER_DEAD_ZONE), 0, 1);
      } else s.tuck = this.#down(tuck) ? 1 : 0;
      s.backflip = this.#down(backflip); s.twist = this.#down(twist); s.focus = this.#down(focus);
    } else {
      const mouse = settings.mouseSteer !== false && this.#locked;
      s.steerX = clamp(this.#keySteer.x + (mouse ? this.#mouse.x : 0), -1, 1);
      s.steerY = clamp(this.#keySteer.y + (mouse ? this.#mouse.y : 0), -1, 1) * invert;
      s.lookX = this.#mouseLook.x; s.lookY = -this.#mouseLook.y;
      s.tuck = this.#keyTuck;
      const { backflip, twist, focus } = this.#keysOf;
      s.backflip = this.#anyKey(backflip); s.twist = this.#anyKey(twist); s.focus = this.#anyKey(focus);
    }
    // Swapped: wings stay folded for speed, and holding the tuck button opens them to turn.
    if (settings.ltMode === 'turn') s.tuck = 1 - s.tuck;
  }

  // --- Gamepad ----------------------------------------------------------------------------------------------------

  #down(button) { return this.#held[button] === 1 && !this.#blocked[button]; }

  #findPad() {
    let pads;
    try { pads = navigator.getGamepads?.() ?? []; } catch { return null; }
    let best = null;
    for (const p of pads) {
      if (!p || p.connected === false || p.axes.length < 2) continue;
      if (p.index === this.#padIndex) return p;
      // Ignore odd HID devices when a properly mapped controller is there.
      if (!best || (p.mapping === 'standard' && best.mapping !== 'standard')) best = p;
    }
    return best;
  }

  #pollPad(dt) {
    const pad = this.#findPad();
    this.#pad = pad;
    if (!pad) {
      if (this.connected) this.#unplugged();
      return;
    }
    const fresh = pad.index !== this.#padIndex || !this.connected;
    if (fresh) {
      this.connected = true;
      this.#padIndex = pad.index;
      this.#held.fill(0);
      // Browsers reveal a controller on its first press. On the title screen that press should count;
      // in the middle of a run it must not trigger anything.
      this.#blocked.fill(this.#seenPad || this.#context === 'game' ? 1 : 0);
      this.#seenPad = true;
      this.#navBlocked = true;
      for (let i = 0; i < 4; i++) this.#rest[i] = pad.axes[i] || 0;
      // Connecting a controller is choosing it, unless the keyboard is being held right now.
      if (this.device === 'keyboard' && !this.#keys.size) this.#setDevice('xbox');
      else this.#bus.emit('input:device', { device: this.device, connected: true });
    }
    let active = false;
    // Buttons
    for (let i = 0; i < PAD_BUTTONS; i++) {
      const b = pad.buttons[i];
      if (!b) continue;
      const was = this.#held[i];
      const down = i === PAD.LT || i === PAD.RT ? valueOf(b) > (was ? RELEASE : PRESS) : b.pressed;
      this.#held[i] = down ? 1 : 0;
      if (!down) { this.#blocked[i] = 0; continue; }
      if (was) continue;
      active = true;
      if (!this.#blocked[i]) { this.#setDevice('xbox'); this.#pressed(i); }
    }
    // Sticks: a drifting stick sits still, so compare against a slowly adapting resting position.
    for (let i = 0; i < 4; i += 2) {
      const x = pad.axes[i] || 0, y = pad.axes[i + 1] || 0;
      if (Math.hypot(x, y) > WAKE_STICK && Math.hypot(x - this.#rest[i], y - this.#rest[i + 1]) > WAKE_MOVE) active = true;
    }
    this.#restAge += dt;
    if (this.#restAge > 0.5) {
      this.#restAge = 0;
      for (let i = 0; i < 4; i++) this.#rest[i] = pad.axes[i] || 0;
    }
    if (active) this.#setDevice('xbox');
  }

  #unplugged() {
    this.connected = false;
    this.#padIndex = -1;
    this.#held.fill(0);
    this.#navDir = null;
    this.#cancelCapture();
    const wasPlaying = this.device === 'xbox' && this.#context === 'game';
    this.device = 'keyboard';
    this.#clearState();
    this.#updateCursor();
    this.#bus.emit('input:device', { device: 'keyboard', connected: false });
    if (wasPlaying) this.#pause();
  }

  #pressed(button) {
    if (this.#capturing) {
      this.#blocked[button] = 1;
      if (button === PAD.MENU) this.#cancelCapture(); else this.#captured('pad', button, canBindPad(button));
    } else if (this.#context === 'game') {
      const event = PRESS_EVENTS[this.#padAction.get(button)];
      if (button === PAD.MENU) this.#pause();
      else if (event) this.#bus.emit(event);
    } else if (button === PAD.A) this.#bus.emit('ui:confirm');
    else if (button === PAD.B) this.#bus.emit('ui:back');
    else if (button === PAD.X) this.#bus.emit('ui:apply');
    else if (button === PAD.LB || button === PAD.RB) this.#bus.emit('ui:tab', { dir: button === PAD.LB ? -1 : 1 });
    // The Menu button also closes the pause screen it opened.
    else if (button === PAD.MENU && this.#pausedByPlayer) this.#bus.emit('ui:back');
  }

  /** Strong/weak motor 0..1 for `ms`. A weak effect never cuts a stronger one short. */
  rumble(strong, weak, ms) {
    const scale = clamp(this.#getSettings().rumble ?? 1, 0, 1);
    const pad = this.#pad;
    if (!pad || this.device !== 'xbox' || scale <= 0 || !(ms > 0)) return;
    const power = Math.max(strong, weak), now = performance.now();
    if (now < this.#rumbleEnd && power < this.#rumblePower) return;
    this.#rumbleEnd = now + ms; this.#rumblePower = power;
    const params = {
      startDelay: 0, duration: Math.min(ms, 5000),
      strongMagnitude: clamp(strong * scale, 0, 1), weakMagnitude: clamp(weak * scale, 0, 1),
    };
    try {
      const actuator = pad.vibrationActuator;
      if (actuator?.playEffect) actuator.playEffect('dual-rumble', params)?.catch?.(() => {});
      else pad.hapticActuators?.[0]?.pulse?.(params.strongMagnitude, params.duration)?.catch?.(() => {});
    } catch { /* rumble is optional */ }
  }

  #stopRumble() {
    this.#rumbleEnd = 0;
    try { this.#pad?.vibrationActuator?.reset?.()?.catch?.(() => {}); } catch { /* optional */ }
  }

  // --- Menu navigation ------------------------------------------------------------------------------------------------

  #navDirection() {
    if (this.#pad) {
      if (this.#down(PAD.UP)) return 'up';
      if (this.#down(PAD.DOWN)) return 'down';
      if (this.#down(PAD.LEFT)) return 'left';
      if (this.#down(PAD.RIGHT)) return 'right';
      const x = this.#pad.axes[0] || 0, y = this.#pad.axes[1] || 0;
      const m = Math.max(Math.abs(x), Math.abs(y));
      if (this.#navBlocked) { if (m < NAV_OFF) this.#navBlocked = false; }
      // The threshold is far above any drift, so a worn stick cannot scroll the menu by itself.
      else if (m > (this.#navDir ? NAV_OFF : NAV_ON)) {
        if (Math.abs(x) > Math.abs(y)) return x > 0 ? 'right' : 'left';
        return y > 0 ? 'down' : 'up';
      }
    }
    for (const code in NAV_KEYS) if ((!this.#typing || code.startsWith('Arrow')) && this.#keys.has(code) && !this.#blockedKeys.has(code)) return NAV_KEYS[code];
    return null;
  }

  #startNav(dir) {
    this.#navDir = dir;
    this.#navTime = NAV_DELAY;
    if (dir) this.#bus.emit('ui:nav', { dir });
  }

  #updateNav(dt) {
    const dir = this.#navDirection();
    if (dir !== this.#navDir) this.#startNav(dir);
    else if (dir) {
      this.#navTime -= dt;
      if (this.#navTime <= 0) {
        this.#navTime = Math.max(this.#navTime + NAV_REPEAT, 0);
        this.#bus.emit('ui:nav', { dir });
      }
    }
  }

  // --- Keyboard ---------------------------------------------------------------------------------------------------------

  #anyKey(codes) {
    for (const c of codes) if (this.#tapped.has(c) || (this.#keys.has(c) && !this.#blockedKeys.has(c))) return true;
    return false;
  }

  #updateKeyboard(dt) {
    const ramp = (from, to) => {
      const k = Math.abs(to) > Math.abs(from) || to * from < 0 ? KEY_ATTACK : KEY_RELEASE;
      const next = from + (to - from) * (1 - Math.exp(-k * dt));
      return Math.abs(next - to) < 0.004 ? to : next;
    };
    const keys = this.#keysOf;
    const tx = (this.#anyKey(keys.right) ? 1 : 0) - (this.#anyKey(keys.left) ? 1 : 0);
    const ty = (this.#anyKey(keys.noseUp) ? 1 : 0) - (this.#anyKey(keys.noseDown) ? 1 : 0);
    this.#keySteer.x = ramp(this.#keySteer.x, tx);
    this.#keySteer.y = ramp(this.#keySteer.y, ty);
    this.#keyTuck = ramp(this.#keyTuck, this.#anyKey(keys.tuck) ? 1 : 0);
    const back = Math.exp(-MOUSE_RETURN * dt);
    this.#mouse.x *= back; this.#mouse.y *= back;
    if (!(this.#mouseButtons & 4)) { const f = Math.exp(-7 * dt); this.#mouseLook.x *= f; this.#mouseLook.y *= f; }
    if (this.#context === 'game' && !this.#locked && this.#lockWait === 0 && this.#mouseButtons) this.#requestPointer();
  }

  #keyDown(e) {
    if (isTextField(e.target)) return;
    if (isGameKey(e.code) && !e.ctrlKey && !e.altKey && !e.metaKey) e.preventDefault();
    if (e.repeat || this.#keys.has(e.code)) return;
    this.#keys.add(e.code);
    if (this.#capturing) {
      this.#blockedKeys.add(e.code);
      this.#setDevice('keyboard');
      if (e.code === 'Escape') this.#cancelCapture(); else this.#captured('keys', e.code, canBindKey(e.code) && !e.ctrlKey && !e.altKey && !e.metaKey);
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) { this.#blockedKeys.add(e.code); return; }
    if (e.code === 'Escape' && this.#ignoreEscape) return;
    this.#setDevice('keyboard');
    if (this.#context === 'game') {
      this.#tapped.add(e.code);
      this.#readBindings();
      const event = PRESS_EVENTS[this.#keyAction.get(e.code)];
      if (e.code === 'Escape') this.#pause();
      else if (event) this.#bus.emit(event);
      // Chrome needs a fresh key press or click before it allows mouse capture again.
      else if (!this.#locked && this.#lockWait === 0) this.#requestPointer();
    } else if (this.#typing && e.code === 'Backspace') this.#bus.emit('input:text', { back: true });
    else if (this.#typing && e.key?.length === 1) this.#bus.emit('input:text', { text: e.key });
    else if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') this.#bus.emit('ui:confirm');
    else if (e.code === 'Escape' || e.code === 'Backspace') this.#bus.emit('ui:back');
    else if (e.code === 'KeyF') this.#bus.emit('ui:apply');
    else if (NAV_KEYS[e.code]) this.#startNav(NAV_KEYS[e.code]); // at once, so quick taps count even when a frame takes long
    else if (TAB_KEYS[e.code]) this.#bus.emit('ui:tab', { dir: TAB_KEYS[e.code] });
  }

  #keyUp(e) {
    this.#keys.delete(e.code);
    this.#blockedKeys.delete(e.code);
    if (e.code === 'Escape') this.#ignoreEscape = false;
  }

  // --- Mouse --------------------------------------------------------------------------------------------------------------

  /** True while the controller is steering or a button is held, so a nudged mouse cannot take a run over. */
  #padBusy() {
    if (!this.#pad) return false;
    const { axes } = this.#pad;
    return Math.hypot(axes[0] || 0, axes[1] || 0) > WAKE_MOVE || Math.hypot(axes[2] || 0, axes[3] || 0) > WAKE_MOVE || this.#held.includes(1);
  }

  /** Hands over from the controller to the mouse once it really travels. */
  #wakeMouse(e) {
    const now = performance.now();
    // Letting go of a captured pointer makes the browser report a jump.
    if (now < this.#mouseQuiet) return;
    if (now - this.#mouseTime > MOUSE_REST) this.#mouseTravel = 0;
    this.#mouseTime = now;
    this.#mouseTravel += Math.hypot(e.movementX || 0, e.movementY || 0);
    const game = this.#context === 'game';
    if (game && this.#padBusy()) this.#mouseTravel = 0;
    if (this.#mouseTravel < (game ? WAKE_MOUSE_GAME : WAKE_MOUSE_MENU)) return;
    this.#setDevice('keyboard');
    if (game) this.#requestPointer();
  }

  #mouseMove(e) {
    if (this.device === 'xbox') { this.#wakeMouse(e); return; }
    if (!this.#locked || this.#context !== 'game') return;
    // Some Windows drivers report one huge jump right after capture.
    const dx = clamp(e.movementX || 0, -150, 150), dy = clamp(e.movementY || 0, -150, 150);
    const stick = this.#mouseButtons & 4 ? this.#mouseLook : this.#mouse;
    const scale = (this.#getSettings().sensitivity ?? 1) / MOUSE_RANGE;
    stick.x += dx * scale; stick.y += dy * scale;
    const m = Math.hypot(stick.x, stick.y);
    if (m > 1) { stick.x /= m; stick.y /= m; }
  }

  #mouseDown(e) {
    this.#setDevice('keyboard');
    if (this.#context !== 'game') return;
    if (this.#locked) this.#mouseButtons |= 1 << e.button;
    else this.#requestPointer();
  }

  #requestPointer() {
    if (this.device !== 'keyboard' || this.#getSettings().mouseSteer === false) return;
    if (this.#locked || !this.#element?.requestPointerLock) return;
    this.#lockWait = RELOCK_INTERVAL;
    // Fails harmlessly without a recent click or key press; the next one tries again.
    try { this.#element.requestPointerLock()?.catch?.(() => {}); } catch { /* unsupported */ }
  }

  #releasePointer() {
    if (!this.#locked) return;
    this.#expectUnlock = true;
    document.exitPointerLock?.();
  }

  #lockChange() {
    const locked = document.pointerLockElement === this.#element && !!this.#element;
    if (locked === this.#locked) return;
    this.#locked = locked;
    this.#mouse.x = this.#mouse.y = 0;
    this.#mouseButtons = 0;
    if (locked) {
      this.#expectUnlock = false;
      if (this.#context !== 'game') this.#releasePointer(); // the lock arrived after a menu opened
      return;
    }
    const expected = this.#expectUnlock;
    this.#expectUnlock = false;
    if (!expected && this.#context === 'game') {
      // The player pressed Esc. Chrome may still deliver that key press; it must not also close the pause menu.
      this.#ignoreEscape = true;
      setTimeout(() => { this.#ignoreEscape = false; }, 250);
      this.#pause();
    }
  }

  // --- Shared ----------------------------------------------------------------------------------------------------------------

  #pause() {
    this.#pausedByPlayer = true;
    this.#stopRumble();
    this.#bus.emit('input:pause');
  }

  #setDevice(device) {
    if (device === this.device) return;
    this.device = device;
    this.#mouse.x = this.#mouse.y = 0;
    this.#mouseTravel = 0;
    if (device === 'xbox') { this.#mouseQuiet = performance.now() + MOUSE_SETTLE; this.#releasePointer(); }
    this.#updateCursor();
    this.#bus.emit('input:device', { device, connected: this.connected });
  }

  #updateCursor() {
    // ui.css hides the pointer everywhere, menus included, while the controller is in use.
    document.documentElement.classList.toggle('pad-in-use', this.device === 'xbox');
    if (this.#element?.style) this.#element.style.cursor = this.#context === 'game' ? 'none' : '';
  }

  #releaseAll() {
    this.#tapped.clear();
    for (const k of this.#keys) this.#blockedKeys.add(k);
    this.#blocked.set(this.#held);
    this.#navBlocked = true;
    this.#navDir = null;
    this.#keySteer.x = this.#keySteer.y = this.#keyTuck = 0;
    this.#mouse.x = this.#mouse.y = this.#mouseLook.x = this.#mouseLook.y = 0;
    this.#mouseButtons = 0;
    this.#clearState();
  }

  #blur() {
    this.#cancelCapture();
    this.#releaseAll();
    // Key-up events are lost while another window has focus.
    this.#keys.clear();
    this.#blockedKeys.clear();
    this.#blocked.fill(1);
    this.#stopRumble();
    if (this.#context === 'game') this.#pause();
  }
}
