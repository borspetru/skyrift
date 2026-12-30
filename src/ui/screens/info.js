import { h, svg } from '../dom.js';
import { figure } from '../art.js';
import { SUITS } from '../../save/catalog.js';
import { keyGlyph, xboxGlyph } from '../glyphs.js';
import { focusable } from '../FocusNav.js';
import { footer, menuItem } from './parts.js';

const CONTROLS = [
  ['steer', 'Steer', 'or move the mouse'], ['look', 'Look around', 'and move'], ['tuck', 'Tuck: narrow and fast'],
  ['backflip', 'Backflip', null, 'while climbing steeply'], ['twist', 'Twist', null, 'while turning hard'], ['focus', 'Slow time', null, 'from a quarter full meter'],
  ['respawn', 'Back to checkpoint'], ['camera', 'Switch camera'], ['restart', 'Restart the run'], ['pause', 'Pause'],
];

export function howto(ui) {
  const swapped = ui.save.settings.ltMode === 'turn';
  const tips = [
    ['Dive, then climb', 'Falling gives you speed and climbing spends it. Go too slowly and you stall.'],
    ['Rings push you', 'Every ring gives you a burst of speed by itself. Purple rings push hardest.'],
    ['Do tricks, slow time', 'Tricks, near misses and rings fill the slow time meter. Use it to slip through tight places.'],
    ['Crash and carry on', 'You are back at your last checkpoint in under a second.'],
  ];
  return {
    el: h('section.screen.scr-howto', null,
      h('div.page', null,
        h('h2.head', null, 'How to play'),
        h('div.howto', null,
          h('table.controls', null,
            h('thead', null, h('tr', null, h('th'), h('th', null, 'Xbox controller'), h('th', null, 'Keyboard and mouse'))),
            h('tbody', null, CONTROLS.map(([action, label, extra, when]) => h('tr', null, h('th', null, swapped && action === 'tuck' ? 'Open wings: turn hard' : label, when ? h('small', null, when) : null), h('td', null, xboxGlyph(action)), h('td', null, keyGlyph(action), extra ? h('small', null, extra) : null))))),
          h('div.tips', null, tips.map(([t, d]) => h('div.tip', null, h('h3', null, t), h('p', null, d))), h('div.tips-art', { html: figure(SUITS[0], '#ffffff') }))),
        h('nav.menu.menu-row', null, menuItem(ui, { key: 'tutorial', label: 'Fly the training run', main: true, onconfirm: () => ui.bus.emit('cmd:tutorial') })),
        h('p.moved', null, 'You can choose other buttons under Settings, Buttons.'),
        footer({ action: 'confirm', label: 'Start training' }, { action: 'back', label: 'Back', onclick: () => ui.back() }))),
    start: 'tutorial',
  };
}

/** Enough Markdown for CREDITS.md: headings, lists, tables, bold and links (shown as text). */
function markdown(text) {
  const inline = (s) => s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, a, b) => (a === b ? a : `${a} (${b})`)).replace(/<(https?:[^>]+)>/g, '$1').replace(/\*\*|__|`/g, '').trim();
  const out = [];
  let table = null, para = null;
  for (const line of text.split(/\r?\n/)) {
    const row = /^\s*\|(.+)\|\s*$/.exec(line);
    if (row) {
      const cells = row[1].split('|').map(inline);
      if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
      if (!table) out.push(table = h('table'));
      table.append(h('tr', null, cells.map((c) => h(table.children.length ? 'td' : 'th', null, c))));
      continue;
    }
    table = null;
    if (!line.trim()) { para = null; continue; }
    const head = /^(#+)\s+(.*)/.exec(line);
    if (head) {
      para = null;
      if (head[1].length > 1) out.push(h(head[1].length < 3 ? 'h3' : 'h4', null, inline(head[2]))); // the screen has its own title
    }
    else if (/^\s*[-*]\s+/.test(line)) out.push(para = h('p.li', null, inline(line.replace(/^\s*[-*]\s+/, ''))));
    else if (para) para.append(` ${inline(line)}`); // a wrapped line carries on the paragraph
    else out.push(para = h('p', null, inline(line)));
  }
  return out;
}

export function credits(ui) {
  const body = h('div.credits', null, h('p', null, 'Loading credits\u2026'));
  import('../../../CREDITS.md?raw').then((m) => m.default)
    .then((text) => body.replaceChildren(...markdown(text)))
    .catch(() => body.replaceChildren(h('p', null, 'The full list of assets and licences is in CREDITS.md, in the game folder.')));
  focusable(body, {
    key: 'credits',
    adjust: (dir) => {
      if (dir === 'up' || dir === 'down') body.scrollBy({ top: (dir === 'down' ? 1 : -1) * body.clientHeight * 0.3 });
      return true;
    },
  });
  return {
    el: h('section.screen.scr-credits', null, h('div.page', null, h('h2.head', null, 'Credits'), body,
      footer({ action: 'scroll', label: 'Scroll' }, { action: 'back', label: 'Back', onclick: () => ui.back() }))),
    start: 'credits',
  };
}

export function error(ui, data) {
  return {
    el: h('section.screen.scr-error', null, h('div.page', null,
      h('div.error-art', { html: figure({ primary: '#93a6ae', accent: '#0a1a26' }, '#ff5a24') }),
      h('h2.head', null, 'The game hit a problem'),
      h('p.lead', null, 'Your medals and times are saved. Restarting the game usually fixes this. If it keeps happening, choose the Low preset in Settings or update your graphics driver.'),
      h('p.detail', null, data.message || 'No details were given.'),
      h('nav.menu.menu-row', null,
        menuItem(ui, { key: 'reload', label: 'Restart the game', main: true, onconfirm: () => location.reload() }),
        menuItem(ui, { key: 'menu', label: 'Back to the title', onconfirm: () => ui.bus.emit('cmd:menu', { screen: 'title' }) })),
      footer({ action: 'confirm', label: 'Choose' }))),
    start: 'reload',
  };
}
