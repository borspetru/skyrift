import { h, svg } from '../dom.js';
import { COURSE_IDS } from '../../core/constants.js';
import { medal } from '../art.js';
import { footer, logo, menuItem } from './parts.js';

export function title(ui) {
  const { save } = ui;
  const go = (screen) => () => ui.open(screen);
  return {
    el: h('section.screen.scr-title', null,
      h('div.sheet', null,
        logo(),
        h('nav.menu', null,
          menuItem(ui, { key: 'play', label: 'Play', main: true, onconfirm: () => ui.open(save.tutorialDone ? 'courses' : 'welcome') }),
          menuItem(ui, { key: 'online', label: 'Play online', onconfirm: go('online') }),
          menuItem(ui, { key: 'customise', label: 'Customise', onconfirm: go('customise') }),
          menuItem(ui, { key: 'settings', label: 'Settings', onconfirm: go('settings') }),
          menuItem(ui, { key: 'howto', label: 'How to play', onconfirm: go('howto') }),
          menuItem(ui, { key: 'credits', label: 'Credits', onconfirm: go('credits') }),
          menuItem(ui, { key: 'quit', label: 'Quit game', onconfirm: go('quit') })),
        h('div.shelf', { 'aria-label': 'Best medals' }, COURSE_IDS.map((id) => svg(medal(save.getMedal(id))))),
        footer({ action: 'move', label: 'Move' }, { action: 'confirm', label: 'Choose' }))),
    start: 'play',
  };
}

const CLOSE_WAIT = 500;

/** Asks first, because one stray press should not end the game. */
export function quit(ui) {
  let timer = 0;
  const leave = () => {
    if (timer) return;
    window.close();
    // Still here: the browser only lets a page close the window it was opened in by the launcher.
    timer = setTimeout(() => ui.replace('closed'), CLOSE_WAIT);
  };
  return {
    el: h('section.screen.scr-title', null,
      h('div.sheet', null,
        h('h2.head', null, 'Quit the game?'),
        h('p.lead', null, ui.save.persistent ? 'Your medals, times and settings are saved.' : 'This browser is not letting the game save, so your progress will be lost.'),
        h('nav.menu', null,
          menuItem(ui, { key: 'stay', label: 'Keep playing', main: true, onconfirm: () => ui.back() }),
          menuItem(ui, { key: 'leave', label: 'Quit game', onconfirm: leave })),
        h('div.grow'),
        footer({ action: 'confirm', label: 'Choose' }, { action: 'back', label: 'Back', onclick: () => ui.back() }))),
    start: 'stay',
    leave: () => clearTimeout(timer),
  };
}

/** For windows that the game may not close itself. */
export function closed(ui) {
  return {
    el: h('section.screen.scr-title', null,
      h('div.sheet', null,
        h('h2.head', null, 'Thanks for flying'),
        h('p.lead', null, 'You can close this window now.'),
        h('nav.menu', null, menuItem(ui, { key: 'title', label: 'Back to the title', onconfirm: () => ui.back() })),
        h('div.grow'),
        footer({ action: 'confirm', label: 'Back to the title' }))),
    start: 'title',
  };
}

/** Shown on the first Play: the training flight, or straight to the courses. */
export function welcome(ui) {
  return {
    el: h('section.screen.scr-title', null,
      h('div.sheet', null,
        h('h2.head', null, 'First flight?'),
        h('p.lead', null, 'You have no engine, only height. Learn to dive, climb and use your wings in about a minute.'),
        h('nav.menu', null,
          menuItem(ui, { key: 'tutorial', label: 'Fly the training run', main: true, onconfirm: () => ui.bus.emit('cmd:tutorial') }),
          menuItem(ui, { key: 'skip', label: 'Skip to the courses', onconfirm: () => { ui.save.tutorialDone = true; ui.replace('courses'); } })),
        h('div.grow'),
        footer({ action: 'confirm', label: 'Choose' }, { action: 'back', label: 'Back', onclick: () => ui.back() }))),
    start: 'tutorial',
  };
}
