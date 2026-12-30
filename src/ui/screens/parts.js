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
  return h('footer.prompts', null, prompts.filter(Boolean).map(({ action, label, onclick, cls }) =>
    h(`${onclick ? 'button' : 'div'}.prompt${cls ? `.${cls}` : ''}`, onclick ? { type: 'button', tabindex: '-1', onclick } : null, glyph(action), h('span', null, label))));
}

/**
 * Tabs along the top of a screen, switched with LB and RB (Q and E), or by clicking. They are never focused, so the
 * stick always stays on the content below. Return `step` as the screen's `tab` so the buttons reach it.
 */
export function tabBar(ui, { name, options, value, onchange }) {
  const buttons = options.map((o) => h('button.seg', { type: 'button', tabindex: '-1', role: 'tab', 'data-tab': `${name}:${o.id}`, onclick: () => pick(o.id) }, o.label));
  const key = (action, dir, label) => h('button.seg-key', { type: 'button', tabindex: '-1', 'aria-label': label, onclick: () => step(dir) }, glyph(action));
  function pick(id) {
    if (id === value) return;
    value = id;
    mark();
    ui.sound('move');
    onchange(id);
  }
  function step(dir) {
    const i = options.findIndex((o) => o.id === value);
    pick(options[(i + dir + options.length) % options.length].id);
  }
  function mark() {
    buttons.forEach((b, i) => {
      const on = options[i].id === value;
      b.classList.toggle('is-chosen', on);
      b.setAttribute('aria-selected', on);
    });
  }
  mark();
  return { step, el: h('div.segs', { role: 'tablist' }, key('tabLeft', -1, 'Previous tab'), buttons, key('tabRight', 1, 'Next tab')) };
}
