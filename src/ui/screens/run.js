import { h, svg, formatDelta, formatScore, formatTime } from '../dom.js';
import { COURSE_IDS } from '../../core/constants.js';
import { figure, medal, MEDAL_NAMES, poster } from '../art.js';
import { SUITS } from '../../save/catalog.js';
import { courseInfo, describeUnlock, MODE_INFO, unlockText } from '../courseInfo.js';
import { footer, logo, menuItem } from './parts.js';
import { courses, targets } from './courses.js';

const TIPS = [
  'Speed is height you have already spent. Dive early, climb late.',
  'Every ring gives you a burst of speed. Be lined up for the next one before you go through.',
  'Near misses build your combo in Score Attack. The closer the pass, the more you get.',
  'Tuck before a tight gap, not inside it.',
  'Your ghost shows your best run. Beat it at the corners, not on the straights.',
  'Stalling? Point your nose down for a second and let the speed come back.',
  'Any medal opens the next course, in Time Attack or Score Attack.',
  'Climb steeply for a backflip, turn hard for a twist. Landing one gives you a push.',
  'Slow time is made for tight gaps. Tricks fill it fastest.',
  'Practice mode has no clock. Use it to look for shortcuts.',
];

/**
 * The course screen, almost invisible. The first time its posters are drawn the graphics card needs about 0.3 s to prepare,
 * which used to freeze the picture when Play was pressed. While the game starts nobody notices.
 */
function rehearsal(ui) {
  const { el } = courses(ui);
  el.querySelector('.card').classList.add('is-focus');
  for (const e of el.querySelectorAll('[data-focus]')) e.removeAttribute('data-focus');
  return h('div.rehearsal', { 'aria-hidden': 'true' }, el);
}

export function loading(ui, data) {
  const id = data.courseId;
  const fill = h('span.fill'), wing = h('span.load-wing', null, h('span', { html: figure(SUITS.find((s) => s.id === ui.save.style.suitId), ui.save.style.trail) }));
  const pct = h('b', null, '0%'), label = h('span'), tip = h('p.tip-line');
  let i = Math.floor(performance.now()) % TIPS.length;
  tip.textContent = TIPS[i];
  const timer = setInterval(() => { tip.textContent = TIPS[++i % TIPS.length]; }, 5000);
  return {
    el: h(`section.screen.scr-loading${id ? '' : '.is-boot'}`, null,
      h('div.load-art', { html: poster(id ?? COURSE_IDS[0], 1600, 680) }),
      h('div.load-panel', null,
        id ? h('h2.head', null, courseInfo(id).name) : logo(),
        id ? h('p.load-mode', null, MODE_INFO[data.mode]?.name ?? '') : null,
        tip,
        h('div.load-bar', { role: 'progressbar', 'aria-label': 'Loading' }, h('span.rail', null, fill), wing),
        h('div.load-info', null, label, pct)),
      id ? null : rehearsal(ui)),
    progress(p, text) {
      const k = Math.max(0, Math.min(1, p || 0));
      fill.style.transform = `scaleX(${k})`;
      wing.style.transform = `translateX(${k * 100}%)`; // like the bar: keeps moving while the page is busy
      pct.textContent = `${Math.round(k * 100)}%`;
      if (text) label.textContent = text;
    },
    leave: () => clearInterval(timer),
  };
}

export function pause(ui, data) {
  const { bus, room } = ui;
  const resume = () => bus.emit('cmd:resume');
  return {
    el: h('section.screen.scr-pause', null,
      h('div.sheet', null,
        h('h2.head', null, room ? 'Menu' : 'Paused'),
        room ? h('p.lead', null, 'Your friends fly on, and so do you.') : null,
        h('p.lead', null, data.courseId ? `${courseInfo(data.courseId).name}, ${ui.tutorialActive ? 'training run' : MODE_INFO[data.mode]?.name ?? ''}` : ''),
        h('nav.menu', null,
          menuItem(ui, { key: 'resume', label: 'Resume', main: true, onconfirm: resume }),
          ui.tutorialActive ? menuItem(ui, { key: 'skip', label: 'Skip the training', onconfirm: () => { bus.emit('tutorial:skip'); resume(); } }) : null,
          room ? null : menuItem(ui, { key: 'restart', label: 'Restart the run', onconfirm: () => bus.emit('cmd:retry') }),
          menuItem(ui, { key: 'respawn', label: 'Back to checkpoint', onconfirm: () => { resume(); bus.emit('input:respawn'); } }),
          menuItem(ui, { key: 'settings', label: 'Settings', onconfirm: () => ui.open('settings') }),
          room?.host ? menuItem(ui, { key: 'round', label: 'End the round', onconfirm: () => room.toLobby() }) : null,
          room ? menuItem(ui, { key: 'quit', label: 'Leave the room', onconfirm: () => ui.open('leaveroom') })
            : menuItem(ui, { key: 'quit', label: 'Quit to the title', onconfirm: () => bus.emit('cmd:menu', { screen: 'title' }) })),
        h('div.grow'),
        footer({ action: 'confirm', label: 'Choose' }, { action: 'back', label: 'Resume', onclick: () => ui.back() }))),
    start: 'resume',
    back: resume,
  };
}

/** The run it was compared with. `previousBest` may be a number or a whole run. */
function previousRun(ui, r) {
  const stored = ui.save.getPreviousBest(r.courseId, r.mode);
  const given = r.previousBest;
  const value = typeof given === 'number' ? given : given?.[r.mode] ?? stored?.[r.mode];
  return Number.isFinite(value) ? { value, splits: given?.splits ?? stored?.splits ?? [] } : null;
}

/** One bar per ring: up is ahead of the old best, down is behind. The signed total is always written out. */
function splitChart(splits, old) {
  const deltas = splits.map((s, i) => (Number.isFinite(old[i]) ? s - old[i] : null)).filter((d) => d !== null);
  if (deltas.length < 2) return null;
  const W = 400, H = 90, mid = H / 2, step = W / deltas.length, bar = Math.min(12, step - 2);
  const most = Math.max(0.25, ...deltas.map(Math.abs));
  const bars = deltas.map((d, i) => {
    const len = Math.max(1.5, (Math.abs(d) / most) * (mid - 6));
    return `<rect class="${d <= 0 ? 'ahead' : 'behind'}" x="${(i * step + (step - bar) / 2).toFixed(1)}" y="${(d <= 0 ? mid - len - 1 : mid + 1).toFixed(1)}" width="${bar.toFixed(1)}" height="${len.toFixed(1)}" rx="1.500"><title>Ring ${i + 1}: ${formatDelta(d)} s</title></rect>`;
  }).join('');
  return h('div.splits', null,
    h('div.splits-head', null, h('span', null, 'Against your old best, ring by ring')),
    h('div.splits-body', null, h('div.splits-axis', null, h('span', null, `\u2212${most.toFixed(1)} s ahead`), h('span', null, `+${most.toFixed(1)} s behind`)),
      svg(`<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Time against your best at each ring">${bars}<path d="M0 ${mid}H${W}" class="zero"/></svg>`)));
}

/** The extra numbers a run may carry. */
function stats(r) {
  const list = [
    [r.crashes, 'Crashes'], [r.nearMisses, 'Near misses'], [r.tricks || null, 'Tricks'], [r.mode === 'score' ? r.maxCombo : null, 'Best combo', (v) => `\u00d7${v}`],
    [r.topSpeed, 'Top speed', (v) => `${Math.round(v * 3.6)} km/h`], [r.ringsMissed || null, 'Rings missed'],
  ].filter(([v]) => Number.isFinite(v));
  return list.length ? h('div.stats', null, list.map(([v, label, format = String]) => h('span', null, h('b', null, format(v)), label))) : null;
}

export function results(ui, data) {
  const { bus, save } = ui;
  const r = data.result ?? data;
  const timed = r.mode !== 'score';
  const ranked = r.mode !== 'practice';
  const info = courseInfo(r.courseId);
  const old = ranked ? previousRun(ui, r) : null;
  const value = timed ? r.time : r.score;
  const diff = old ? value - old.value : null;
  const nextId = COURSE_IDS[COURSE_IDS.indexOf(r.courseId) + 1];
  const nextOpen = nextId && save.isUnlocked(nextId);
  const chart = timed && ranked && old && r.splits?.length ? splitChart(r.splits, old.splits) : null;

  const next = nextId ? menuItem(ui, {
    key: 'next', label: 'Next course', locked: !nextOpen, note: nextOpen ? courseInfo(nextId).name : unlockText(nextId),
    onconfirm: () => (nextOpen ? bus.emit('cmd:next') : ui.deny(next)),
  }) : null;
  const toCourses = () => bus.emit('cmd:menu', { screen: 'courses' });

  const timers = [];
  if (r.medal) timers.push(setTimeout(() => ui.sound('medal', { bronze: 0, silver: 0.5, gold: 1 }[r.medal]), 650));
  if (r.unlocked?.length) timers.push(setTimeout(() => ui.sound('unlock'), 1500));

  return {
    el: h('section.screen.scr-results', null,
      h('div.sheet.sheet-wide', null,
        h('p.kicker', null, `${info.name}, ${MODE_INFO[r.mode]?.name ?? ''}`),
        h('div.result-top', null,
          h('div.result-medal', { html: medal(ranked ? r.medal : null) }),
          h('div', null,
            h('div.result-value', null, timed ? formatTime(r.time) : formatScore(r.score)),
            h('div.result-notes', null,
              r.best && ranked ? h('b.new-best', null, 'New best') : null,
              diff !== null && diff !== 0 ? h(`span.delta${(timed ? diff < 0 : diff > 0) ? '.is-ahead' : ''}`, null, timed ? `${formatDelta(diff)} s` : `${diff < 0 ? '\u2212' : '+'}${formatScore(Math.abs(diff))}`) : null,
              h('span', null, ranked ? (r.medal ? `${MEDAL_NAMES[r.medal]} medal` : 'No medal this time') : 'Practice runs are not ranked')))),
        h('div.result-mid', null, ranked ? targets(r.courseId, r.mode, r.medal) : null, chart, stats(r)),
        r.unlocked?.length ? h('ul.unlocks', null, r.unlocked.map((id) => {
          const u = describeUnlock(id);
          return h('li', null, u.suit ? h('span.u-art', { html: figure(u.suit) }) : u.trail ? h('span.u-dot', { style: { background: u.trail.color } }) : h('span.u-art.u-course', { html: poster(id, 120, 90) }),
            h('span', null, h('small', null, u.kind), h('b', null, u.name)));
        })) : null,
        h('div.grow'),
        h('nav.menu.menu-tight', null,
          nextOpen ? next : null,
          menuItem(ui, { key: 'retry', label: 'Retry', main: !nextOpen, onconfirm: () => bus.emit('cmd:retry') }),
          nextOpen ? null : next,
          menuItem(ui, { key: 'courses', label: 'Course select', onconfirm: toCourses })),
        footer({ action: 'confirm', label: 'Choose' }, { action: 'back', label: 'Course select', onclick: () => ui.back() }))),
    start: nextOpen && r.medal ? 'next' : 'retry',
    back: toCourses,
    leave: () => timers.forEach(clearTimeout),
    guard: 0.6,
  };
}
