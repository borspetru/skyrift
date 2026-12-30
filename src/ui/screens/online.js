import { h, svg, formatScore, formatTime } from '../dom.js';
import { COURSE_IDS, MODES } from '../../core/constants.js';
import { SUITS } from '../../save/catalog.js';
import { CODE_CHARS, CODE_LENGTH, MAX_PLAYERS, NAME_LENGTH, cleanCode, cleanName, ranking } from '../../net/protocol.js';
import { MEDAL_NAMES, figure, medal } from '../art.js';
import { courseInfo, MODE_INFO } from '../courseInfo.js';
import { focusable } from '../FocusNav.js';
import { footer, menuItem, tabBar } from './parts.js';

const later = (text) => (text ? `, ${text}` : '');
const suitOf = (id) => SUITS.find((s) => s.id === id) ?? SUITS[0];
const chip = (p) => h('span.who-art', { html: figure(suitOf(p.suit)) });
/** Friendlier names for what the host can choose. */
const MODE_TEXT = { time: 'First to the finish wins.', score: 'The most points win.', practice: 'Fly around together. Nobody wins.' };

/** The way in: what you are called, a new room, or a friend's room. */
export function online(ui) {
  const { save, bus } = ui;
  return {
    el: h('section.screen.scr-title', null,
      h('div.sheet', null,
        h('h2.head', null, 'Play online'),
        h('p.lead', null, `One of you creates a room. The others join with its code. Up to ${MAX_PLAYERS} players.`),
        h('nav.menu', null,
          menuItem(ui, { key: 'host', label: 'Create a room', main: true, onconfirm: () => bus.emit('cmd:online', { host: true }) }),
          menuItem(ui, { key: 'join', label: 'Join a room', onconfirm: () => ui.open('keypad', { kind: 'code' }) }),
          menuItem(ui, { key: 'name', label: 'Your name', note: save.playerName, onconfirm: () => ui.open('keypad', { kind: 'name' }) })),
        h('div.grow'),
        h('p.small-print', null, 'Your PCs connect directly, so players in a room can find out each other\u2019s internet address. Only play with people you know.'),
        footer({ action: 'confirm', label: 'Choose' }, { action: 'back', label: 'Back', onclick: () => ui.back() }))),
    start: 'host',
  };
}

const KINDS = {
  code: { title: 'Room code', lead: 'Type the code your friend sees, or paste it.', keys: [...CODE_CHARS], max: CODE_LENGTH, done: 'Join', clean: cleanCode },
  name: { title: 'Your name', lead: 'This is what your friends see.', keys: [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-'], max: NAME_LENGTH, done: 'Save', space: true, clean: (t) => (t.trim() ? cleanName(t, '') : '') },
};

/** Letters to pick with a controller. A keyboard simply types. */
export function keypad(ui, data) {
  const { bus, save } = ui, kind = KINDS[data.kind] ?? KINDS.code, isCode = data.kind !== 'name';
  let text = isCode ? data.value ?? '' : save.playerName;
  const slots = h(`div.typed${isCode ? '.is-code' : ''}`, { role: 'textbox', 'aria-label': kind.title });
  const draw = () => {
    if (isCode) slots.replaceChildren(...Array.from({ length: kind.max }, (_, i) => h(`span${i === text.length ? '.is-next' : ''}`, null, text[i] ?? '')));
    else slots.replaceChildren(h('span', null, text.replaceAll(' ', '\u00a0')), h('i.caret'));
    slots.setAttribute('aria-valuetext', text);
    done.classList.toggle('is-off', !ready());
  };
  const ready = () => (isCode ? text.length === kind.max : kind.clean(text).length > 0);
  const add = (s) => {
    const before = text;
    for (const c of s) {
      const next = isCode ? c.toUpperCase() : c;
      if ([...text].length >= kind.max || (isCode ? !kind.keys.includes(next) : !/[\p{L}\p{N} ._'-]/u.test(next))) continue;
      text += next;
    }
    if (text === before) { ui.sound('denied'); return; }
    ui.sound('move');
    draw();
    if (isCode && ready()) ui.nav.focus(done, { silent: true }); // one press left
  };
  const erase = () => { if (!text) { ui.sound('denied'); return; } text = [...text].slice(0, -1).join(''); ui.sound('back'); draw(); };
  const finish = () => {
    if (!ready()) { ui.deny(done); return; }
    ui.sound('confirm');
    if (isCode) { bus.emit('cmd:online', { join: text }); return; }
    save.playerName = text;
    ui.goBack();
  };
  const key = (label, act, cls = '') => focusable(h(`button.key${cls}`, { type: 'button', tabindex: '-1' }, label), { key: `key-${label}`, confirm: act });
  const done = key(kind.done, finish, '.key-wide.key-done');
  const off = [
    // Enter types the letter in focus for somebody using the arrows, but finishes for somebody who typed the word.
    bus.on('input:text', (e) => { if (e.back) erase(); else { add(e.text); if (!isCode) ui.nav.focus(done, { silent: true }); } }),
  ];
  const paste = (e) => { const s = e.clipboardData?.getData('text') ?? ''; if (isCode) text = ''; add(isCode ? cleanCode(s) : [...cleanName(s, '')].slice(0, kind.max).join('')); draw(); };
  document.addEventListener('paste', paste);
  bus.emit('input:typing', { on: true });
  draw();
  return {
    el: h('section.screen.scr-title', null,
      h('div.sheet.sheet-wide', null,
        h('h2.head', null, kind.title), h('p.lead', null, kind.lead), slots,
        h('div.keys', null, kind.keys.map((c) => key(c, () => add(c))), kind.space ? key('Space', () => add(' '), '.key-wide') : null, key('Delete', erase, '.key-wide'), done),
        h('div.grow'),
        footer({ action: 'confirm', label: 'Choose' }, { action: 'apply', label: kind.done, onclick: finish, cls: 'only-pad' }, { action: 'back', label: 'Back', onclick: () => ui.back() }))),
    start: isCode ? 'key-A' : 'key-Save',
    apply: finish,
    leave: () => { bus.emit('input:typing', { on: false }); document.removeEventListener('paste', paste); for (const f of off) f(); },
  };
}

const TROUBLE = {
  missing: (code) => ['No room with this code', `Nobody has the room ${code} open. Check the code with your friend.`],
  offline: () => ['No connection', 'The game could not reach the meeting server. Check your internet connection and try again.'],
  blocked: () => ['The networks would not connect', 'The room is there, but your network or your friend\u2019s blocks direct connections. Another network often helps, for example a phone hotspot, or let another friend create the room.'],
  full: () => ['This room is full', `A room has space for ${MAX_PLAYERS} players.`],
  version: () => ['Different versions of the game', 'You and your friend need the same version of SKYRIFT. Both download the newest one and try again.'],
  lost: () => ['The room has closed', 'Your friend closed the room, or the connection was lost.'],
};

/** While a room is opened or joined, and when that did not work. */
export function connecting(ui, data) {
  const { bus } = ui, [title, text] = data.why ? (TROUBLE[data.why] ?? TROUBLE.offline)(data.code ?? '') : [data.join ? 'Joining the room\u2026' : 'Opening a room\u2026', 'This takes a few seconds.'];
  const cancel = () => bus.emit('cmd:online', { cancel: true });
  const again = data.why && data.why !== 'version' && data.why !== 'lost';
  return {
    el: h('section.screen.scr-title', null,
      h('div.sheet', null,
        h('h2.head', null, title), h('p.lead', null, text),
        h('nav.menu', null,
          again ? menuItem(ui, { key: 'again', label: data.why === 'missing' ? 'Change the code' : 'Try again', main: true, onconfirm: () => (data.why === 'missing' ? ui.replace('keypad', { kind: 'code', value: '' }) : bus.emit('cmd:online', data.join ? { join: data.join } : { host: true })) }) : null,
          menuItem(ui, { key: 'cancel', label: data.why ? 'Back' : 'Cancel', main: !again, onconfirm: cancel })),
        h('div.grow'),
        footer({ action: 'confirm', label: 'Choose' }, { action: 'back', label: data.why ? 'Back' : 'Cancel', onclick: cancel }))),
    start: again ? 'again' : 'cancel',
    back: cancel,
  };
}

/** The room between two rounds. */
export function lobby(ui) {
  const { bus, save, room } = ui;
  if (!room) return connecting(ui, { why: 'lost' });
  const list = h('ul.who'), note = h('p.lobby-note'), copied = h('span', null, 'Copy the code');
  const open = COURSE_IDS.filter((id) => save.isUnlocked(id));

  const option = (key, label, value, change) => {
    const text = h('b');
    const step = (dir) => { change(dir); ui.sound('move'); };
    const arrow = (dir, sign) => h('button.opt-arrow', { type: 'button', tabindex: '-1', 'data-own-click': true, 'aria-label': dir < 0 ? 'Previous' : 'Next', onclick: () => step(dir) }, sign);
    const el = focusable(h('div.item.item-opt', { role: 'group', 'aria-label': label }, h('span.item-label', null, h('small', null, label), arrow(-1, '\u25c2'), text, arrow(1, '\u25b8'))), {
      key, confirm: () => step(1), adjust: (dir) => { if (dir !== 'left' && dir !== 'right') return false; step(dir === 'left' ? -1 : 1); return true; },
    });
    return { el, draw: () => { text.textContent = value(); } };
  };
  const course = room.host ? option('course', 'Map', () => courseInfo(room.courseId).name, (d) => {
    const i = open.indexOf(room.courseId);
    room.choose({ courseId: open[(i + d + open.length) % open.length] });
    save.setLast(room.courseId, room.mode);
  }) : null;
  const tabs = room.host ? tabBar(ui, { name: 'mode', value: room.mode, options: MODES.map((id) => ({ id, label: MODE_INFO[id].name })), onchange: (mode) => { room.choose({ mode }); save.setLast(room.courseId, mode); } }) : null;

  const start = room.host ? menuItem(ui, { key: 'start', label: 'Start', main: true, onconfirm: () => room.launch() }) : null;
  const copy = async () => {
    let ok = true;
    try { await navigator.clipboard.writeText(room.code); } catch { ok = false; }
    copied.textContent = ok ? 'Copied' : `The code is ${room.code}`;
    ui.sound(ok ? 'confirm' : 'denied');
  };
  const draw = () => {
    const host = room.players.find((p) => p.id === 0)?.name ?? 'the host';
    list.replaceChildren(...room.players.map((p) => h(`li${p.id === room.id ? '.is-me' : ''}`, null, chip(p), h('b', null, p.name),
      h('span', null, [p.id === 0 ? 'Host' : '', p.id === room.id ? 'You' : ''].filter(Boolean).join(', ') || (p.phase === 'lobby' ? 'Ready' : 'Flying')))),
    ...(room.players.length < 2 ? [h('li.is-empty', null, 'Waiting for friends\u2026')] : []));
    course?.draw();
    const busy = room.stage !== 'lobby';
    note.textContent = busy ? 'A round is being flown. You are in the next one.'
      : room.host ? MODE_TEXT[room.mode] : `${courseInfo(room.courseId).name}, ${MODE_INFO[room.mode].name}. ${host} starts the round.`;
  };
  draw();
  const off = bus.on('net:room', draw);
  const leave = () => ui.open('leaveroom');
  return {
    el: h('section.screen.scr-lobby', null,
      h('div.sheet.sheet-wide', null,
        h('p.kicker', null, 'Room code'),
        h('div.code', { 'aria-label': `Room code ${[...room.code].join(' ')}` }, [...room.code].map((c) => h('span', null, c))),
        h('div.lobby-mid', null, list),
        tabs?.el, note,
        h('nav.menu.menu-tight', null, start, course?.el,
          focusable(h('button.item', { type: 'button', tabindex: '-1' }, h('span.item-label', null, copied)), { key: 'copy', confirm: copy }),
          menuItem(ui, { key: 'leave', label: 'Leave the room', onconfirm: leave })),
        h('div.grow'),
        footer({ action: 'confirm', label: 'Choose' }, room.host ? { action: 'adjust', label: 'Change the map' } : null, { action: 'back', label: 'Leave', onclick: leave }))),
    start: room.host ? 'start' : 'copy',
    tab: tabs?.step,
    back: leave,
    leave: off,
  };
}

/** Asks first: for the host it ends the room for everybody. */
export function leaveroom(ui) {
  const { room, bus } = ui;
  return {
    el: h('section.screen.scr-title', null,
      h('div.sheet', null,
        h('h2.head', null, 'Leave the room?'),
        h('p.lead', null, room?.host && room.players.length > 1 ? 'You opened this room, so it closes for everybody.' : 'You can join again with the same code while the room is open.'),
        h('nav.menu', null,
          menuItem(ui, { key: 'stay', label: 'Stay', main: true, onconfirm: () => ui.goBack() }),
          menuItem(ui, { key: 'leave', label: 'Leave the room', onconfirm: () => bus.emit('cmd:online', { leave: true }) })),
        h('div.grow'),
        footer({ action: 'confirm', label: 'Choose' }, { action: 'back', label: 'Stay', onclick: () => ui.back() }))),
    start: 'stay',
  };
}

/** After the finish: who came where. Fills up while the others are still flying. */
export function roundup(ui, data) {
  const { bus, room } = ui, mine = data.result, mode = mine.mode, info = courseInfo(mine.courseId);
  const ranked = mode !== 'practice';
  if (!room) return connecting(ui, { why: 'lost' });
  const head = h('h2.head'), table = h('ol.places'), wait = h('p.lobby-note');
  const draw = () => {
    const live = new Map((data.live?.() ?? []).map((f) => [f.id, f]));
    const flew = room.players.filter((p) => p.result || p.phase === 'flying').map((p) => ({ ring: 0, gap: 0, score: 0, ...pick(live.get(p.id)), ...p }));
    const order = ranking(flew, mode), place = order.findIndex((p) => p.id === room.id) + 1, busy = order.filter((p) => !p.result);
    const sure = ranked && (mode === 'time' || !busy.length);
    head.textContent = !ranked ? 'Finished' : !sure ? 'Finished' : place === 1 ? (order.length > 1 ? 'You won' : 'Finished') : `You came ${ORDINAL[place] ?? place}`;
    table.replaceChildren(...order.map((p, i) => h(`li${p.id === room.id ? '.is-me' : ''}`, null,
      h('span.place', null, p.result && sure ? String(i + 1) : '\u2013'), chip(p), h('b', null, p.name),
      h('span.place-medal', null, p.result?.medal ? svg(medal(p.result.medal)) : null),
      h('span.place-value', null, !p.result ? 'Still flying' : mode === 'score' ? formatScore(p.result.score) : formatTime(p.result.time)),
      h('span.place-note', null, p.result ? `${p.result.crashes === 1 ? '1 crash' : `${p.result.crashes} crashes`}${later(p.result.tricks ? (p.result.tricks === 1 ? '1 trick' : `${p.result.tricks} tricks`) : '')}` : ''))));
    const host = room.players.find((p) => p.id === 0)?.name ?? 'the host';
    wait.textContent = busy.length && room.host ? 'Start the next round now, or wait until everybody is there.' : room.host ? '' : `${host} starts the next round.`;
  };
  draw();
  const off = bus.on('net:room', draw), timer = setInterval(draw, 1000);
  const chime = mine.medal ? setTimeout(() => ui.sound('medal', { bronze: 0, silver: 0.5, gold: 1 }[mine.medal]), 650) : 0;
  const leave = () => ui.open('leaveroom');
  return {
    el: h('section.screen.scr-results', null,
      h('div.sheet.sheet-wide', null,
        h('p.kicker', null, `${info.name}, ${MODE_INFO[mode].name}`), head, table,
        h('p.lobby-note', null, [mine.best && ranked ? 'New best for you. ' : '', mine.medal ? `${MEDAL_NAMES[mine.medal]} medal earned.` : ''].join('')), wait,
        h('div.grow'),
        h('nav.menu.menu-tight', null,
          room.host ? menuItem(ui, { key: 'again', label: 'Fly again', main: true, onconfirm: () => { room.launch(); } }) : null,
          room.host ? menuItem(ui, { key: 'room', label: 'Back to the room', onconfirm: () => room.toLobby() }) : null,
          menuItem(ui, { key: 'leave', label: 'Leave the room', main: !room.host, onconfirm: leave })),
        footer({ action: 'confirm', label: 'Choose' }))),
    start: room.host ? 'again' : 'leave',
    back: () => (room.host ? room.toLobby() : leave()),
    leave: () => { off(); clearInterval(timer); clearTimeout(chime); },
    guard: 0.6,
  };
}
const pick = (f) => (f ? { ring: f.track.ring, gap: f.track.gap, score: f.track.score } : null);
const ORDINAL = [null, 'first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
