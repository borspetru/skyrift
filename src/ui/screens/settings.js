import { h, svg } from '../dom.js';
import { SETTINGS_SCHEMA, defaultSettings } from '../../save/settingsSchema.js';
import { focusable } from '../FocusNav.js';
import { footer, tabBar } from './parts.js';

const percent = (v) => `${Math.round(v * 100)}%`;
const levels = (...names) => (v) => names[v];
const PRESET_NAMES = { low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra', custom: 'Custom' };

/** key -> [label, help, format] */
const TEXT = {
  preset: ['Quality preset', 'Sets all the effects below in one go. Drop a step if flying feels choppy.', (v) => PRESET_NAMES[v]],
  shadows: ['Shadows', 'How sharp shadows are, near and far. Costly at the top end.', levels('Off', 'Low', 'Medium', 'High')],
  ao: ['Ambient occlusion', 'Soft darkening in corners and cracks. Costly.'],
  reflections: ['Reflections', 'Real reflections on water, ice and wet streets. Costly.'],
  volumetrics: ['Light shafts', 'Sun rays through arches and cloud, and glowing cones from neon.'],
  motionBlur: ['Motion blur', 'Blurs the edges of the view as you speed up.'],
  motionBlurStrength: ['Motion blur strength', 'How strong the blur is at full speed.', percent],
  bloom: ['Glow', 'Lets bright things such as rings and signs glow.'],
  sss: ['Light through ice and leaves', 'Lets light soak through ice, leaves and wing fabric.'],
  particles: ['Particles', 'Wind streaks, snow, rain and spray.', levels('Few', 'Normal', 'Many')],
  antialias: ['Smooth edges', 'Removes jagged edges. Cheap.'],
  autoResolution: ['Automatic resolution', 'Lowers sharpness for a moment instead of dropping frames.'],
  maxRenderScale: ['Render resolution', 'The sharpest the picture may get. Lower is faster.', percent],
  showFps: ['Show frame rate', 'A small frame counter in the corner while you fly.'],
  ltMode: ['Holding LT or Shift', 'Speed up: fly normally and hold to go faster. Turn hard: always fly fast and hold to turn.', (v) => ({ speed: 'Speed up', turn: 'Turn hard' })[v]],
  sensitivity: ['Steering sensitivity', 'How strongly the glider answers the stick, mouse and keys.', (v) => `${v.toFixed(1)}\u00d7`],
  invertY: ['Invert up and down', 'Swaps which way lifts the nose.'],
  mouseSteer: ['Steer with the mouse', 'Turn off to steer with the keyboard only.'],
  rumble: ['Controller rumble', 'Strength for boosts, near misses and crashes.', percent],
  master: ['Overall volume', 'Everything at once.', percent],
  music: ['Music', 'The score that follows your flying.', percent],
  sfx: ['Sound effects', 'Wind, rings, boosts and crashes.', percent],
  cameraShake: ['Camera shake', 'Set to 0% if shaking makes you uncomfortable.', percent],
};

// Comfort settings are repeated under Accessibility so they are easy to find.
const TABS = [
  { id: 'graphics', label: 'Graphics', keys: ['preset', 'shadows', 'ao', 'reflections', 'volumetrics', 'motionBlur', 'motionBlurStrength', 'bloom', 'sss', 'particles', 'antialias', 'autoResolution', 'maxRenderScale', 'showFps'] },
  { id: 'controls', label: 'Controls', keys: ['ltMode', 'sensitivity', 'invertY', 'mouseSteer', 'rumble'] },
  { id: 'audio', label: 'Audio', keys: ['master', 'music', 'sfx'] },
  { id: 'accessibility', label: 'Accessibility', keys: ['cameraShake', 'motionBlur', 'motionBlurStrength', 'rumble', 'sensitivity'] },
];

export function settings(ui) {
  const { bus, save } = ui;
  const list = h('div.rows');
  const help = h('p.help');
  let rows = [];
  let showFullscreen = () => {};
  const hintMore = () => list.classList.toggle('has-more', list.scrollTop + list.clientHeight < list.scrollHeight - 4);
  list.addEventListener('scroll', hintMore);

  const refresh = () => rows.forEach((r) => r.show(save.settings[r.key]));
  const set = (key, value) => {
    if (!save.setSetting(key, value)) return false;
    refresh();
    bus.emit('settings:change', { key, value: save.settings[key] });
    ui.sound('adjust', SETTINGS_SCHEMA[key].type === 'range' ? value / SETTINGS_SCHEMA[key].max : 0.5);
    return true;
  };

  function row(key) {
    const s = SETTINGS_SCHEMA[key];
    const [label, about, format] = TEXT[key];
    const value = h('span.row-value');
    const on = { focus: () => { help.textContent = about; } };
    let control, show, step;

    if (s.type === 'bool') {
      control = h('span.switch', null, h('span.knob'));
      show = (v) => { control.classList.toggle('is-on', v); value.textContent = v ? 'On' : 'Off'; };
      step = () => set(key, !save.settings[key]);
      on.confirm = step;
    } else if (s.type === 'range') {
      const fill = h('span.fill'), dot = h('span.dot');
      control = h('span.slider', { 'data-own-click': '' }, h('span.rail', null, fill), dot);
      show = (v) => {
        const k = (v - s.min) / (s.max - s.min);
        fill.style.transform = `scaleX(${k})`;
        dot.style.left = `${k * 100}%`;
        value.textContent = format(v);
      };
      step = (dir) => set(key, save.settings[key] + (dir === 'right' ? 1 : -1) * s.step);
      const drag = (e) => {
        const r = control.getBoundingClientRect();
        set(key, s.min + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (s.max - s.min));
      };
      control.addEventListener('pointerdown', (e) => { control.setPointerCapture(e.pointerId); ui.nav.focus(el, { silent: true }); drag(e); });
      control.addEventListener('pointermove', (e) => { if (e.buttons & 1) drag(e); });
      // Confirm steps up and wraps round, so a slider can be set with one button too.
      on.confirm = () => set(key, save.settings[key] >= s.max ? s.min : save.settings[key] + Math.max(s.step, (s.max - s.min) / 10));
    } else {
      const options = s.type === 'enum' ? s.values.filter((v) => v !== 'custom') : Array.from({ length: s.max + 1 }, (_, i) => i);
      const pips = options.map(() => h('i'));
      const move = (d, wrap) => {
        const i = options.indexOf(save.settings[key]);
        const next = i < 0 ? options.indexOf('high') : wrap ? (i + d + options.length) % options.length : Math.max(0, Math.min(options.length - 1, i + d));
        return set(key, options[next]);
      };
      const arrow = (d, text, name) => h('button.nudge', { type: 'button', tabindex: '-1', 'data-own-click': '', 'aria-label': name, onclick: () => { ui.nav.focus(el, { silent: true }); move(d, options.length === 2); } }, text);
      control = h('span.chooser', null, arrow(-1, '\u2039', 'Lower'), h('span.pips', null, pips), arrow(1, '\u203a', 'Higher'));
      show = (v) => { value.textContent = format(v); pips.forEach((p, i) => p.classList.toggle('is-on', options.length === 2 ? i === options.indexOf(v) : i <= options.indexOf(v))); };
      step = (dir) => move(dir === 'right' ? 1 : -1, options.length === 2); // two choices: either way flips
      on.confirm = () => move(1, true);
    }
    // Left and right always belong to the row, even at the end of its range.
    on.adjust = (dir) => { if (dir !== 'left' && dir !== 'right') return false; step(dir); return true; };
    on.key = key;
    const el = focusable(h('div.row', { role: 'group', 'aria-label': label }, h('span.row-label', null, label), control, value), on);
    show(save.settings[key]);
    return { key, el, show };
  }

  // Not a saved setting: the browser decides, and F11 or Esc can change it at any moment.
  function fullscreenRow() {
    const { fullscreen } = ui;
    const control = h('span.switch', null, h('span.knob')), value = h('span.row-value');
    const about = 'Fills the whole screen. F11 does the same.';
    const show = () => { control.classList.toggle('is-on', fullscreen.on); value.textContent = fullscreen.on ? 'On' : 'Off'; };
    const flip = async () => {
      const on = !fullscreen.on;
      if (await fullscreen.set(on)) { ui.sound('adjust', 0.5); return; }
      const note = on ? 'Press F11 for full screen' : 'Press F11 to leave full screen';
      ui.sound('denied');
      ui.toast(note);
      if (ui.nav.el === el) help.textContent = `${note}. The browser only accepts it from the keyboard.`;
    };
    const el = focusable(h('div.row', { role: 'group', 'aria-label': 'Full screen' }, h('span.row-label', null, 'Full screen'), control, value), {
      key: 'fullscreen',
      focus: () => { help.textContent = about; },
      confirm: flip,
      adjust: (dir) => { if (dir !== 'left' && dir !== 'right') return false; flip(); return true; },
    });
    show();
    showFullscreen = show;
    return el;
  }

  function resetRow() {
    const label = h('span.row-label', null, 'Reset all settings');
    let armed = false;
    const el = h('div.row.row-reset', null, label);
    return focusable(el, {
      key: 'reset',
      focus: () => { armed = false; label.textContent = 'Reset all settings'; help.textContent = 'Puts every setting back to how it was. Your medals and times are safe.'; },
      confirm: () => {
        if (!armed) { armed = true; label.textContent = 'Press again to reset'; ui.sound('move'); return; }
        const before = { ...save.settings };
        save.resetSettings();
        for (const [k, v] of Object.entries(defaultSettings())) if (before[k] !== v) bus.emit('settings:change', { key: k, value: v });
        armed = false;
        label.textContent = 'All settings reset';
        ui.sound('confirm');
        refresh();
      },
    });
  }

  function open(tabId) {
    const tab = TABS.find((t) => t.id === tabId);
    rows = tab.keys.map(row);
    list.replaceChildren(...(tabId === 'graphics' ? [fullscreenRow()] : []), ...rows.map((r) => r.el), resetRow());
    list.scrollTop = 0;
    help.textContent = '';
    requestAnimationFrame(hintMore);
  }
  open('graphics');
  const tabs = tabBar(ui, { name: 'tab', value: 'graphics', options: TABS, onchange: (id) => {
    open(id);
    ui.nav.focus(ui.nav.byKey(rows[0].key), { silent: true });
  } });

  return {
    el: h('section.screen.scr-settings', null,
      h('div.sheet.sheet-wide', null,
        h('h2.head', null, 'Settings'),
        tabs.el,
        list, help,
        footer({ action: 'adjust', label: 'Change' }, { action: 'back', label: 'Back', onclick: () => ui.back() }))),
    start: 'preset',
    tab: tabs.step,
    fullscreen: () => showFullscreen(),
  };
}
