import { h, svg } from './dom.js';

// Both versions of every prompt are built once; CSS shows the one for the device in use.
const disc = (letter, color) => `<svg class="gx" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="#10202c"/><circle cx="16" cy="16" r="14" fill="none" stroke="${color}" stroke-width="2"/><text x="16" y="22.3" text-anchor="middle" font-size="18" font-weight="700" fill="${color}">${letter}</text></svg>`;
const trigger = (label) => `<svg class="gx gx-wide" viewBox="0 0 40 32"><path d="M7 30V17C7 7 13 2 22 2h11v28z" fill="#10202c" stroke="#f3f7f6" stroke-width="2" stroke-linejoin="round"/><text x="21" y="23" text-anchor="middle" font-size="14" font-weight="700" fill="#f3f7f6">${label}</text></svg>`;
const bumper = (label, d) => `<svg class="gx gx-bumper" viewBox="0 5 40 23"><path d="${d}" fill="#10202c" stroke="#f3f7f6" stroke-width="2" stroke-linejoin="round"/><text x="20" y="22" text-anchor="middle" font-size="15" font-weight="700" fill="#f3f7f6">${label}</text></svg>`;
const stick = (label, arrows = '') => `<svg class="gx" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="#10202c"/><circle cx="16" cy="16" r="9" fill="#f3f7f6"/><text x="16" y="20.8" text-anchor="middle" font-size="13" font-weight="700" fill="#10202c">${label}</text>${arrows}</svg>`;
const ARROW = {
  up: '<path d="M16 1.5l4 4.2h-8z" fill="#ff5a24"/>', down: '<path d="M16 30.5l4-4.2h-8z" fill="#ff5a24"/>',
  left: '<path d="M1.5 16l4.2-4v8z" fill="#ff5a24"/>', right: '<path d="M30.5 16l-4.2-4v8z" fill="#ff5a24"/>',
};
const small = (inner) => `<svg class="gx" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#10202c" stroke="#f3f7f6" stroke-width="2"/>${inner}</svg>`;
const dpad = (hot = '') => `<svg class="gx" viewBox="0 0 32 32"><path d="M11 2h10v9h9v10h-9v9H11v-9H2V11h9z" fill="#10202c" stroke="#f3f7f6" stroke-width="2" stroke-linejoin="round"/>${hot}</svg>`;

const XBOX = {
  a: disc('A', '#7fd35a'), b: disc('B', '#ff6d60'), x: disc('X', '#62b5ff'), y: disc('Y', '#ffd046'),
  lt: trigger('LT'), lb: bumper('LB', 'M2 26V18C2 11 8 7 16 7h22v19z'), rb: bumper('RB', 'M38 26V18C38 11 32 7 24 7H2v19z'),
  ls: stick('L', ARROW.up + ARROW.down + ARROW.left + ARROW.right),
  lsX: stick('L', ARROW.left + ARROW.right), lsUp: stick('L', ARROW.up), lsDown: stick('L', ARROW.down),
  rs: stick('R', ARROW.up + ARROW.down + ARROW.left + ARROW.right),
  view: small('<path d="M9 9h9v8H9z" fill="none" stroke="#f3f7f6" stroke-width="2"/><path d="M14 15h9v8h-9z" fill="#10202c" stroke="#f3f7f6" stroke-width="2"/>'),
  menu: small('<path d="M9 11h14M9 16h14M9 21h14" stroke="#f3f7f6" stroke-width="2.4"/>'),
  dpad: dpad(), dpadX: dpad('<path d="M8.5 12.5L5 16l3.500 3.500zM23.500 12.500L27 16l-3.500 3.500z" fill="#ff5a24"/>'),
  dpadY: dpad('<path d="M12.500 8.500L16 5l3.500 3.500zM12.500 23.500L16 27l3.500-3.500z" fill="#ff5a24"/>'),
};

/** action -> [xbox glyph names, keyboard key labels] */
const ACTIONS = {
  confirm: [['a'], ['Enter']],
  back: [['b'], ['Esc']],
  move: [['dpad'], ['\u2190', '\u2191', '\u2193', '\u2192']],
  adjust: [['dpadX'], ['\u2190', '\u2192']],
  scroll: [['dpadY'], ['\u2191', '\u2193']],
  steer: [['ls'], ['W', 'A', 'S', 'D']],
  turn: [['lsX'], ['A', 'D']],
  noseDown: [['lsUp'], ['W']],
  noseUp: [['lsDown'], ['S']],
  look: [['rs'], ['Right mouse button']],
  tabLeft: [['lb'], ['Q']],
  tabRight: [['rb'], ['E']],
  tuck: [['lt'], ['Shift']],
  respawn: [['x'], ['X']],
  camera: [['y'], ['V']],
  restart: [['view'], ['R']],
  pause: [['menu'], ['Esc']],
};

export const xboxGlyph = (action) => h('span.gl-x', null, ACTIONS[action][0].map((g) => svg(XBOX[g])));
export const keyGlyph = (action) => h('span.gl-k', null, ACTIONS[action][1].map((k) => h('kbd', null, k)));

/** Prompt that follows the device in use. */
export const glyph = (action) => h('span.gl', null, xboxGlyph(action), keyGlyph(action));
