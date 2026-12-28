import { h, svg } from '../dom.js';
import { glyph } from '../glyphs.js';
import { focusable } from '../FocusNav.js';
import { lockIcon } from '../art.js';

/** The wordmark, cut along a rising glide line. */
export const logo = () => h('h1.logo', { 'aria-label': 'Skyrift' }, h('span.logo-top', { 'aria-hidden': 'true' }, 'SKYRIFT'), h('span.logo-low', { 'aria-hidden': 'true' }, 'SKYRIFT'));

/** Large menu entry. */
export function menuItem(ui, { key, label, note, onconfirm, locked, main }) {
  const el = h(`button.item${main ? '.is-main' : ''}${locked ? '.is-locked' : ''}`, { type: 'button', tabindex: '-1' },
    h('span.item-label', null, locked ? svg(lockIcon) : null, label), note ? h('span.item-note', null, note) : null);
  return focusable(el, { key, confirm: () => { if (!locked) ui.sound('confirm'); onconfirm(); } });
}

/** Row of prompts at the bottom of a screen. Prompts with a handler can be clicked. */
export function footer(...prompts) {
  return h('footer.prompts', null, prompts.filter(Boolean).map(({ action, label, onclick }) =>
    h(onclick ? 'button.prompt' : 'div.prompt', onclick ? { type: 'button', tabindex: '-1', onclick } : null, glyph(action), h('span', null, label))));
}

/** One choice out of a few, side by side. Entered at the chosen option. */
export function segmented({ name, options, value, onchange }) {
  const buttons = options.map((o) => focusable(
    h('button.seg', { type: 'button', tabindex: '-1', 'data-entry': o.id === value }, o.label),
    { key: `${name}:${o.id}`, confirm: () => pick(o.id), focus: () => pick(o.id) }));
  function pick(id) {
    if (id === value) return;
    value = id;
    mark();
    onchange(id);
  }
  function mark() {
    buttons.forEach((b, i) => {
      const on = options[i].id === value;
      b.classList.toggle('is-chosen', on);
      b.toggleAttribute('data-entry', on);
    });
  }
  mark();
  return h('div.segs', { 'data-group': name }, buttons);
}
