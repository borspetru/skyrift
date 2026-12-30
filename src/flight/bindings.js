/** Which button and key does what while flying. Menus keep fixed buttons, so nobody can lock themselves out of them. */

/**
 * Everything that can be assigned, in the order the settings show it. `pad` is a Gamepad API button number (see PAD in
 * InputManager.js) or null when the stick does it, `key` a KeyboardEvent.code. Pause always stays on Menu and Esc.
 */
export const ACTIONS = [
  { id: 'backflip', group: 'Tricks', label: 'Backflip', pad: 0, key: 'Space' },
  { id: 'twist', group: 'Tricks', label: 'Twist', pad: 1, key: 'KeyC' },
  { id: 'focus', group: 'Tricks', label: 'Slow time', pad: 5, key: 'KeyF' },
  { id: 'tuck', group: 'Flying', label: 'Tuck', pad: 6, key: 'ShiftLeft' },
  { id: 'camera', group: 'Flying', label: 'Change view', pad: 3, key: 'KeyV' },
  { id: 'respawn', group: 'Flying', label: 'Back to checkpoint', pad: 2, key: 'KeyX' },
  { id: 'restart', group: 'Flying', label: 'Restart the run', pad: 8, key: 'KeyR' },
  { id: 'noseDown', group: 'Steering', label: 'Nose down', pad: null, key: 'KeyW' },
  { id: 'noseUp', group: 'Steering', label: 'Nose up', pad: null, key: 'KeyS' },
  { id: 'left', group: 'Steering', label: 'Turn left', pad: null, key: 'KeyA' },
  { id: 'right', group: 'Steering', label: 'Turn right', pad: null, key: 'KeyD' },
];

/**
 * Buttons and keys that can be given to an action. Menu, Esc and the system keys stay out of reach, and so do Ctrl and
 * Alt: held together with W or an arrow key, the browser would close the game or leave the page in the middle of a run.
 */
export const canBindPad = (button) => Number.isInteger(button) && button >= 0 && button <= 15 && button !== 9;
const KEYS = /^(Key[A-Z]|Digit\d|Numpad\w+|Space|Tab|Enter|Backspace|Shift(Left|Right)|Arrow(Up|Down|Left|Right)|Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight|Backslash|Minus|Equal|Backquote|IntlBackslash|CapsLock|Insert|Delete|Home|End|PageUp|PageDown)$/;
export const canBindKey = (code) => typeof code === 'string' && KEYS.test(code);

export const defaultBindings = () => ({
  pad: Object.fromEntries(ACTIONS.filter((a) => a.pad !== null).map((a) => [a.id, a.pad])),
  keys: Object.fromEntries(ACTIONS.map((a) => [a.id, a.key])),
});

/** A complete, legal copy of `value`. A bad, missing or doubled entry only costs that one action its choice. */
export function cleanBindings(value) {
  const out = defaultBindings();
  for (const [device, legal] of [['pad', canBindPad], ['keys', canBindKey]]) {
    const defaults = out[device], given = value?.[device], ids = Object.keys(defaults);
    if (!given || typeof given !== 'object') continue;
    const next = {}, used = new Set();
    const take = (id, input) => { next[id] = input; used.add(input); };
    for (const id of ids) if (legal(given[id]) && !used.has(given[id])) take(id, given[id]);
    // The rest get their default, or another default nobody uses. There are as many defaults as actions, so one is always left.
    for (const id of ids) if (!(id in next)) take(id, used.has(defaults[id]) ? Object.values(defaults).find((v) => !used.has(v)) : defaults[id]);
    out[device] = Object.fromEntries(ids.map((id) => [id, next[id]]));
  }
  return out;
}

/** Gives `input` to an action, in a new object: bindings are never changed in place. Whoever had it takes the old one in exchange, so nothing is ever left without a button. */
export function bind(bindings, device, id, input) {
  const next = cleanBindings(bindings), map = next[device];
  if (!(id in map) || !(device === 'pad' ? canBindPad : canBindKey)(input)) return { bindings: next, swapped: null };
  const other = Object.keys(map).find((k) => k !== id && map[k] === input) ?? null;
  if (other) map[other] = map[id];
  map[id] = input;
  return { bindings: next, swapped: other };
}
