import { h, svg, formatScore, formatTime } from '../dom.js';
import { COURSE_IDS, MODES } from '../../core/constants.js';
import { checkIcon, lockIcon, medal, MEDAL_NAMES, poster } from '../art.js';
import { courseInfo, MODE_INFO, unlockText } from '../courseInfo.js';
import { medalRank, TIERS } from '../../save/catalog.js';
import { focusable } from '../FocusNav.js';
import { footer, tabBar } from './parts.js';

/** Medal targets for a mode, best first, with a tick on those already earned. */
export function targets(courseId, mode, earned) {
  const goals = courseInfo(courseId).medals?.[mode];
  if (!goals) return null;
  return h('ul.targets', null, [...TIERS].reverse().map((tier) => h(`li${medalRank(earned) >= medalRank(tier) ? '.is-got' : ''}`, null,
    svg(medal(tier)), h('span.t-name', null, MEDAL_NAMES[tier]),
    h('span.t-goal', null, mode === 'time' ? formatTime(goals[tier]) : formatScore(goals[tier])), svg(checkIcon))));
}

export function courses(ui) {
  const { save } = ui;
  let { courseId: chosen, mode } = save.last;
  const detail = h('div.course-detail');

  const best = (id, m) => {
    const run = save.getBest(id, m);
    return h('div.best', null, svg(medal(run?.medal)), h('span', null, MODE_INFO[m].short),
      h('b', null, run ? (m === 'time' ? formatTime(run.time) : formatScore(run.score)) : '\u2013'));
  };

  const fly = (id, card) => {
    if (!save.isUnlocked(id)) { ui.deny(card); return; }
    save.setLast(id, mode);
    ui.sound('confirm');
    ui.bus.emit('cmd:play', { courseId: id, mode });
  };

  const cards = COURSE_IDS.map((id, i) => {
    const open = save.isUnlocked(id);
    const card = h(`button.card${open ? '' : '.is-locked'}`, { type: 'button', tabindex: '-1', 'data-entry': id === chosen },
      h('div.card-art', { html: poster(id) }),
      open ? null : h('div.card-lock', null, svg(lockIcon), h('span', null, unlockText(id))),
      h('div.card-foot', null, h('span.card-no', null, String(i + 1)), h('span.card-name', null, courseInfo(id).name),
        open ? h('div.card-best', null, best(id, 'time'), best(id, 'score')) : h('div.card-best', null, h('span.card-shut', null, 'Locked'))));
    return focusable(card, { key: id, confirm: () => fly(id, card), focus: () => { chosen = id; describe(); } });
  });

  function describe() {
    const info = courseInfo(chosen);
    const open = save.isUnlocked(chosen);
    const goals = mode === 'practice' ? null : targets(chosen, mode, save.getBest(chosen, mode)?.medal);
    detail.replaceChildren(
      h('div.detail-text', null, h('h3', null, info.name), h('p', null, open ? info.blurb : `To open this course: ${unlockText(chosen)}.`)),
      h('div.detail-goals', null, goals ?? h('p.quiet', null, MODE_INFO[mode].blurb)));
  }
  describe();

  const tabs = tabBar(ui, { name: 'mode', value: mode, options: MODES.map((id) => ({ id, label: MODE_INFO[id].name })),
    onchange: (id) => { mode = id; save.setLast(chosen, mode); describe(); } });

  return {
    el: h('section.screen.scr-courses', null,
      h('header.bar', null, h('h2.head', null, 'Choose a course'), tabs.el),
      h('div.cards', { 'data-group': 'remember' }, cards), detail,
      footer({ action: 'confirm', label: 'Fly' }, { action: 'back', label: 'Back', onclick: () => ui.back() }, { action: 'move', label: 'Choose a course' })),
    start: chosen,
    tab: tabs.step,
  };
}
