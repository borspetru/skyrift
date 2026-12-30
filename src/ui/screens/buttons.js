import { h } from '../dom.js';
import { ACTIONS, bind, defaultBindings } from '../../flight/bindings.js';
import { sameSetting } from '../../save/settingsSchema.js';
import { focusable } from '../FocusNav.js';
import { keyGlyph, xboxGlyph } from '../glyphs.js';

const LISTEN_MS = 6000; // the bar under the row runs for as long: see .is-listening in ui.css
const HELP = {
  backflip: 'Only works while you climb steeply.',
  twist: 'Only works while you turn hard.',
  focus: 'Slows the world down for a moment. Tricks, near misses and rings fill it up.',
  camera: 'Switches between behind the pilot and first person.',
  respawn: 'Takes you to the last ring you flew through.',
  restart: 'Starts the course again from the beginning.',
};
const STICK = 'The left stick always steers. Only the key can be changed.';

/**
 * The rows that assign buttons. Choosing one listens for the next press on either device, so the column of whatever the
 * player is holding is the one that changes.
 * @param {{set(key, value): boolean, say(news: boolean, ...content), onlisten(on: boolean)}} screen
 */
export function buttonRows(ui, { set, say, onlisten }) {
  const { bus, save } = ui;
  const rows = new Map();
  let listening = null, timer = 0;
  const mark = (action, device) => (device === 'pad' ? xboxGlyph(action.id) : keyGlyph(action.id));

  function stop() {
    if (!listening) return;
    clearTimeout(timer);
    rows.get(listening.id).classList.remove('is-listening');
    listening = null;
    ui.nav.locked = false;
    bus.emit('input:capture', { on: false });
    onlisten(false);
  }
  function cancel() { stop(); say(false, 'Nothing changed.'); }

  function listen(action) {
    if (action.pad === null && ui.device === 'xbox') { ui.deny(rows.get(action.id)); say(false, STICK); return; }
    listening = action;
    rows.get(action.id).classList.add('is-listening');
    ui.nav.locked = true;
    ui.sound('confirm');
    say(false, 'Choose a new button or key for ', h('b', null, action.label), '.');
    onlisten(true);
    timer = setTimeout(cancel, LISTEN_MS);
    bus.emit('input:capture', { on: true });
  }

  function captured({ device, input, refused }) {
    if (!listening) return;
    if (!device) { cancel(); return; }
    if (refused) { ui.sound('denied'); say(true, 'That key cannot be used. Press another one.'); return; }
    if (device === 'pad' && listening.pad === null) {
      ui.sound('denied');
      say(true, STICK);
      bus.emit('input:capture', { on: true });
      return;
    }
    const action = listening, { bindings, swapped } = bind(save.settings.bindings, device, action.id, input);
    stop();
    set('bindings', bindings); // redraws the buttons, so the messages below show the new ones
    const other = ACTIONS.find((a) => a.id === swapped);
    if (other) say(true, 'Swapped: ', h('b', null, action.label), ' is now ', mark(action, device), ' and ', h('b', null, other.label), ' is now ', mark(other, device));
    else say(true, h('b', null, action.label), ' is now ', mark(action, device));
    for (const a of [action, other]) if (a) flash(rows.get(a.id).querySelector(device === 'pad' ? '.bind-pad' : '.bind-key'));
  }
  const flash = (cell) => { cell.classList.remove('is-new'); void cell.offsetWidth; cell.classList.add('is-new'); };

  function row(action) {
    const about = () => (action.id === 'tuck'
      ? (save.settings.ltMode === 'turn' ? 'Hold it to open your wings and turn hard.' : 'Hold it to fold your wings and go faster.')
      : HELP[action.id] ?? STICK);
    const el = h('div.row.row-bind', { role: 'group', 'aria-label': action.label }, h('span.row-label', null, action.label),
      h(`span.bind.bind-pad${action.pad === null ? '.is-fixed' : ''}`, null, xboxGlyph(action.id), h('span.bind-ask', null, 'Press a button\u2026')),
      h('span.bind.bind-key', null, keyGlyph(action.id), h('span.bind-ask', null, 'Press a key\u2026')));
    rows.set(action.id, el);
    return focusable(el, {
      key: `bind-${action.id}`,
      focus: () => say(false, about()),
      confirm: () => listen(action),
      adjust: (dir) => dir === 'left' || dir === 'right',
    });
  }

  function build() {
    rows.clear();
    let group = null;
    const out = [];
    for (const action of ACTIONS) {
      if (action.group !== group) {
        out.push(h('div.bind-head', null, h('span', null, action.group), group ? null : [h('span.bind-pad', null, 'Xbox controller'), h('span.bind-key', null, 'Keyboard')]));
        group = action.group;
      }
      out.push(row(action));
    }
    out.push(focusable(h('div.row.row-reset', null, h('span.row-label', null, 'Reset buttons')), {
      key: 'reset-buttons',
      focus: () => say(false, 'Puts every button and key back to how it was at the start.'),
      confirm: () => {
        const same = sameSetting(save.settings.bindings, defaultBindings());
        set('bindings', defaultBindings());
        if (same) ui.sound('move');
        say(true, same ? 'Every button is already where it started.' : 'Every button is back where it started.');
      },
      adjust: (dir) => dir === 'left' || dir === 'right',
    }));
    return out;
  }

  return { build, captured, cancel, stop, get listening() { return !!listening; } };
}
