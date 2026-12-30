import { h, svg } from './dom.js';
import { cleanBindings } from '../flight/bindings.js';

// Every prompt holds both versions; CSS shows the one for the device in use.
const disc = (letter, color) => `<svg class="gx" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="#10202c"/><circle cx="16" cy="16" r="14" fill="none" stroke="${color}" stroke-width="2"/><text x="16" y="22.3" text-anchor="middle" font-size="18" font-weight="700" fill="${color}">${letter}</text></svg>`;
const trigger = (label, right) => `<svg class="gx gx-wide" viewBox="5 0 30 32"><path d="M7 30V17C7 7 13 2 22 2h11v28z"${right ? ' transform="matrix(-1 0 0 1 40 0)"' : ''} fill="#10202c" stroke="#f3f7f6" stroke-width="2" stroke-linejoin="round"/><text x="${right ? 19 : 21}" y="23" text-anchor="middle" font-size="14" font-weight="700" fill="#f3f7f6">${label}</text></svg>`;
const bumper = (label, d) => `<svg class="gx gx-bumper" viewBox="0 5 40 23"><path d="${d}" fill="#10202c" stroke="#f3f7f6" stroke-width="2" stroke-linejoin="round"/><text x="20" y="22" text-anchor="middle" font-size="15" font-weight="700" fill="#f3f7f6">${label}</text></svg>`;
const stick = (label, arrows = '') => `<svg class="gx" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="#10202c"/><circle cx="16" cy="16" r="9" fill="#f3f7f6"/><text x="16" y="20.8" text-anchor="middle" font-size="13" font-weight="700" fill="#10202c">${label}</text>${arrows}</svg>`;
/** A stick pushed in like a button: the arrow points down onto it. */
const stickPress = (label) => `<svg class="gx" viewBox="0 0 32 32"><circle cx="16" cy="19" r="12" fill="#10202c"/><circle cx="16" cy="19" r="8.500" fill="#f3f7f6"/><text x="16" y="23.500" text-anchor="middle" font-size="12.500" font-weight="700" fill="#10202c">${label}</text><path d="M16 9.500l5-6.500H11z" fill="#ff5a24"/></svg>`;
const ARROW = {
  up: '<path d="M16 1.5l4 4.2h-8z" fill="#ff5a24"/>', down: '<path d="M16 30.5l4-4.2h-8z" fill="#ff5a24"/>',
  left: '<path d="M1.5 16l4.2-4v8z" fill="#ff5a24"/>', right: '<path d="M30.5 16l-4.2-4v8z" fill="#ff5a24"/>',
};
const small = (inner) => `<svg class="gx" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#10202c" stroke="#f3f7f6" stroke-width="2"/>${inner}</svg>`;
const dpad = (hot = '') => `<svg class="gx" viewBox="0 0 32 32"><path d="M11 2h10v9h9v10h-9v9H11v-9H2V11h9z" fill="#10202c" stroke="#f3f7f6" stroke-width="2" stroke-linejoin="round"/>${hot}</svg>`;

const XBOX = {
  a: disc('A', '#7fd35a'), b: disc('B', '#ff6d60'), x: disc('X', '#62b5ff'), y: disc('Y', '#ffd046'),
  lt: trigger('LT'), rt: trigger('RT', true), l3: stickPress('L'), r3: stickPress('R'), lb: bumper('LB', 'M2 26V18C2 11 8 7 16 7h22v19z'), rb: bumper('RB', 'M38 26V18C38 11 32 7 24 7H2v19z'),
  ls: stick('L', ARROW.up + ARROW.down + ARROW.left + ARROW.right),
  lsX: stick('L', ARROW.left + ARROW.right), lsLeft: stick('L', ARROW.left), lsRight: stick('L', ARROW.right), lsUp: stick('L', ARROW.up), lsDown: stick('L', ARROW.down),
  rs: stick('R', ARROW.up + ARROW.down + ARROW.left + ARROW.right),
  view: small('<path d="M9 9h9v8H9z" fill="none" stroke="#f3f7f6" stroke-width="2"/><path d="M14 15h9v8h-9z" fill="#10202c" stroke="#f3f7f6" stroke-width="2"/>'),
  menu: small('<path d="M9 11h14M9 16h14M9 21h14" stroke="#f3f7f6" stroke-width="2.4"/>'),
  dUp: dpad('<path d="M16 4l5 6.500H11z" fill="#ff5a24"/>'), dDown: dpad('<path d="M16 28l5-6.500H11z" fill="#ff5a24"/>'),
  dLeft: dpad('<path d="M4 16l6.500-5v10z" fill="#ff5a24"/>'), dRight: dpad('<path d="M28 16l-6.500-5v10z" fill="#ff5a24"/>'),
  dpad: dpad(), dpadX: dpad('<path d="M8.5 12.5L5 16l3.500 3.500zM23.500 12.500L27 16l-3.500 3.500z" fill="#ff5a24"/>'),
  dpadY: dpad('<path d="M12.500 8.500L16 5l3.500 3.500zM12.500 23.500L16 27l3.500-3.500z" fill="#ff5a24"/>'),
};

/** Gamepad API button number -> glyph. */
const PAD_BUTTONS = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'view', 'menu', 'l3', 'r3', 'dUp', 'dDown', 'dLeft', 'dRight'];

const KEY_NAMES = {
  ArrowUp: '\u2191', ArrowDown: '\u2193', ArrowLeft: '\u2190', ArrowRight: '\u2192', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift',
  Escape: 'Esc', CapsLock: 'Caps Lock', PageUp: 'Page Up', PageDown: 'Page Down', Insert: 'Ins', Delete: 'Del',
  Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`', IntlBackslash: '\\',
};
const NUMPAD = { Add: '+', Subtract: '-', Multiply: '*', Divide: '/', Decimal: '.', Comma: ',', Equal: '=' };
/** What is printed on a key. On a French or German keyboard that is not what its code says, so the browser is asked. */
let layout = null;
const askLayout = () => navigator.keyboard?.getLayoutMap?.().then((map) => { layout = map; update(); }, () => {});

function keyName(code) {
  if (code.startsWith('Numpad')) return `Num ${NUMPAD[code.slice(6)] ?? code.slice(6)}`;
  const printed = layout?.get(code);
  if (printed?.trim()) return printed.toUpperCase();
  return KEY_NAMES[code] ?? code.replace(/^(Key|Digit)/, '');
}

/** Prompts that cannot be moved: action -> [xbox glyph names, key labels or codes]. */
const FIXED = {
  confirm: [['a'], ['Enter']],
  back: [['b'], ['Esc']],
  apply: [['x'], ['KeyF']],
  move: [['dpad'], ['\u2190', '\u2191', '\u2193', '\u2192']],
  adjust: [['dpadX'], ['\u2190', '\u2192']],
  scroll: [['dpadY'], ['\u2191', '\u2193']],
  look: [['rs'], ['Right mouse button']],
  tabLeft: [['lb'], ['KeyQ']],
  tabRight: [['rb'], ['KeyE']],
  pause: [['menu'], ['Esc']],
};
/** The stick always steers; the keys for it can be moved: action -> [xbox glyph names, the actions whose keys to show]. */
const STEERING = {
  steer: [['ls'], ['noseDown', 'left', 'noseUp', 'right']],
  turn: [['lsX'], ['left', 'right']],
  noseDown: [['lsUp'], ['noseDown']],
  noseUp: [['lsDown'], ['noseUp']],
  left: [['lsLeft'], ['left']],
  right: [['lsRight'], ['right']],
};

let bindings = cleanBindings();

const xboxParts = (action) => (FIXED[action] ?? STEERING[action])?.[0] ?? [PAD_BUTTONS[bindings.pad[action]]];
function keyParts(action) {
  if (FIXED[action]) return FIXED[action][1].map((k) => (k.startsWith('Key') ? keyName(k) : k));
  const { keys } = bindings;
  // Both Shift keys tuck, unless the other one has its own job.
  if (action === 'tuck' && /^Shift/.test(keys.tuck) && !Object.entries(keys).some(([id, code]) => id !== 'tuck' && /^Shift/.test(code))) return ['Shift'];
  return (STEERING[action]?.[1] ?? [action]).map((id) => keyName(keys[id] ?? ''));
}
const drawPad = (names) => names.filter((n) => XBOX[n]).map((n) => svg(XBOX[n]));
const drawKeys = (names) => names.map((k) => h('kbd', null, k));

export const xboxGlyph = (action) => h('span.gl-x', { 'data-bound': action }, drawPad(xboxParts(action)));
export const keyGlyph = (action) => h('span.gl-k', { 'data-bound': action }, drawKeys(keyParts(action)));

/** Prompt that follows the device in use, and the player's own buttons for as long as it is on the page. */
export const glyph = (action) => h('span.gl', null, xboxGlyph(action), keyGlyph(action));

/** Redraws every prompt on the page. Only happens when a button is moved. */
function update() {
  for (const el of document.querySelectorAll('[data-bound]')) {
    const { bound: action } = el.dataset;
    el.replaceChildren(...(el.classList.contains('gl-x') ? drawPad(xboxParts(action)) : drawKeys(keyParts(action))));
  }
}

export function setBindings(next) {
  bindings = cleanBindings(next);
  update();
}
askLayout();
