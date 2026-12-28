import { h, svg } from '../dom.js';
import { SUITS, TRAILS } from '../../save/catalog.js';
import { styleOf } from '../../save/SaveStore.js';
import { checkIcon, figure, lockIcon } from '../art.js';
import { unlockText } from '../courseInfo.js';
import { focusable } from '../FocusNav.js';
import { footer } from './parts.js';

const trailArt = ({ color }) => `<svg viewBox="0 0 100 40" aria-hidden="true"><path d="M2 32C30 32 42 8 98 8" fill="none" stroke="${color}" stroke-width="7"/><path d="M2 39C34 39 48 20 98 18" fill="none" stroke="${color}" stroke-width="3" opacity=".6"/></svg>`;

export function customise(ui) {
  const { bus, save } = ui;
  const name = h('b'), hint = h('span');
  const swatches = [];
  const worn = (kind) => save.style[`${kind}Id`];

  // Looking at something previews it on the pilot; only choosing it keeps it.
  const preview = (kind, item) => {
    const { suitId, trailId } = save.style;
    bus.emit('style:change', kind === 'suit' ? styleOf(item.id, trailId) : styleOf(suitId, item.id));
    const open = save.isUnlocked(item.id);
    name.textContent = item.name;
    hint.textContent = open ? (worn(kind) === item.id ? 'Wearing this now' : 'Unlocked') : `Locked: ${unlockText(item.id)}`;
  };
  const refresh = () => {
    for (const { el, kind, id } of swatches) el.classList.toggle('is-chosen', worn(kind) === id);
  };

  const swatch = (kind, item, art) => {
    const open = save.isUnlocked(item.id);
    const el = h(`button.swatch.sw-${kind}${open ? '' : '.is-locked'}`, { type: 'button', tabindex: '-1', 'aria-label': item.name, 'data-entry': worn(kind) === item.id },
      h('div.sw-art', { html: art }), open ? svg(checkIcon) : svg(lockIcon));
    swatches.push({ el, kind, id: item.id });
    return focusable(el, {
      key: item.id,
      focus: () => preview(kind, item),
      confirm: () => {
        if (!open) { ui.deny(el); return; }
        save.setStyle({ [kind]: item.id });
        ui.sound('confirm');
        refresh();
        preview(kind, item);
      },
    });
  };

  const el = h('section.screen.scr-customise', null,
    h('div.sheet.sheet-wide', null,
      h('h2.head', null, 'Customise'),
      h('h3.sub', null, 'Suit'), h('div.swatches', { 'data-group': 'remember' }, SUITS.map((s) => swatch('suit', s, figure(s, save.style.trail)))),
      h('h3.sub', null, 'Trail'), h('div.swatches', { 'data-group': 'remember' }, TRAILS.map((t) => swatch('trail', t, trailArt(t)))),
      h('div.sw-info', null, name, hint),
      h('div.grow'),
      footer({ action: 'confirm', label: 'Wear' }, { action: 'back', label: 'Back', onclick: () => ui.back() })));
  refresh();
  return { el, start: worn('suit'), leave: () => bus.emit('style:change', save.style) };
}
