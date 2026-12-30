// node tests/ui-shots.mjs [filter] [sizes]  e.g. node tests/ui-shots.mjs hud 1080p
import { launch, openPage } from '../tools/browser.mjs';

const SIZES = { '720p': [1280, 720], '1080p': [1920, 1080], ultrawide: [3440, 1440] };
const SHOTS = {
  controls: 'screen=settings', 'controls-keys': 'screen=settings&device=keyboard',
  buttons: 'screen=settings', 'buttons-keys': 'screen=settings&device=keyboard', 'buttons-press': 'screen=settings', 'buttons-press-keys': 'screen=settings&device=keyboard', 'buttons-swap': 'screen=settings',
  'confirm-ready': 'screen=settings', 'confirm-saved': 'screen=settings&device=keyboard', 'confirm-ask': 'screen=settings', 'howto-keys': 'screen=howto&device=keyboard', 'howto-moved': 'screen=howto',
  title: 'screen=title', quit: 'screen=quit', closed: 'screen=closed', welcome: 'screen=welcome', courses: 'screen=courses', 'courses-new': 'screen=courses&medals=0&device=keyboard',
  customise: 'screen=customise', settings: 'screen=settings', howto: 'screen=howto', credits: 'screen=credits',
  boot: 'screen=boot', loading: 'screen=loading', pause: 'screen=pause&bg=night', results: 'screen=results', 'results-score': 'screen=score&bg=night',
  'results-fail': 'screen=fail&bg=ice&device=keyboard', 'results-last': 'screen=last', 'results-practice': 'screen=practice', error: 'screen=error',
  'hud-sky': 'screen=hud', 'hud-night': 'screen=hud&bg=night&mode=time&ring=right&behind=1', 'hud-ice': 'screen=hud&bg=ice&ring=behind&stall=1&device=keyboard',
  'net-hub': 'screen=online', 'net-code': 'screen=code', 'net-name': 'screen=name&device=keyboard', 'net-wait': 'screen=connecting', 'net-blocked': 'screen=blocked', 'net-host': 'screen=lobby&room=host', 'net-guest': 'screen=lobby&room=guest&device=keyboard',
  'net-end-host': 'screen=roundup&room=host', 'net-end-guest': 'screen=roundup&room=guest', 'net-pause': 'screen=pause&room=host', 'net-leave': 'screen=leaveroom&room=host',
  disconnected: 'screen=hud', lesson: 'screen=hud&mode=practice',
};
const [filter = '', sizes = '720p,1080p,ultrawide'] = process.argv.slice(2);

const browser = await launch();
try {
  const page = await openPage(browser);
  for (const size of sizes.split(',')) {
    const [width, height] = SIZES[size];
    await page.setViewport({ width, height });
    for (const [name, query] of Object.entries(SHOTS)) {
      if (filter && !filter.split(',').some((f) => name.startsWith(f))) continue;
      await page.goto(`http://localhost:5173/tests/ui.html?${query}`, { waitUntil: 'load' });
      await page.waitForFunction('window.testReady', { timeout: 20000 });
      await page.evaluate((n) => {
        const t = window.test;
        if (n === 'courses') t.bus.emit('ui:nav', { dir: 'right' });
        if (n === 'courses-new') { t.bus.emit('ui:nav', { dir: 'right' }); t.bus.emit('ui:nav', { dir: 'right' }); }
        if (n === 'customise') for (let i = 0; i < 3; i++) t.bus.emit('ui:nav', { dir: 'right' });
        if (n === 'settings') for (let i = 0; i < 6; i++) t.bus.emit('ui:nav', { dir: 'down' });
        if (n.startsWith('controls')) { t.bus.emit('ui:tab', { dir: 1 }); t.bus.emit('ui:nav', { dir: 'right' }); }
        const tap = (name, data) => t.bus.emit(name, data);
        if (n.startsWith('buttons')) { tap('ui:tab', { dir: 1 }); tap('ui:tab', { dir: 1 }); if (n !== 'buttons-press-keys') tap('ui:nav', { dir: 'down' }); }
        if (n.startsWith('buttons-press') || n === 'buttons-swap') tap('ui:confirm');
        if (n === 'buttons-swap') tap('input:captured', { device: 'pad', input: 0 });
        if (n.startsWith('confirm')) { for (let i = 0; i < 4; i++) tap('ui:nav', { dir: 'down' }); tap('ui:confirm'); }
        if (n === 'confirm-saved') tap('ui:apply');
        if (n === 'confirm-ask') tap('ui:back');
        if (n === 'howto-moved') { t.save.setSetting('bindings', { pad: { backflip: 7, twist: 11, focus: 12, tuck: 10, camera: 5 } }); tap('settings:change', { key: 'bindings', value: t.save.settings.bindings }); }
        if (n === 'disconnected') t.bus.emit('input:device', { device: 'keyboard', connected: false });
        if (n === 'hud-sky') t.bus.emit('run:nearmiss', { distance: 1.24, points: 150 });
        if (n === 'lesson') { t.tut = new t.Tutorial({ bus: t.bus, ui: t.ui }); t.ui.setPromptProgress(0.6); }
      }, name);
      await new Promise((r) => setTimeout(r, n(name)));
      await page.screenshot({ path: `shots/controls-${name}-${size}.jpg`, type: 'jpeg', quality: 82 });
      // Anything that spills out of its box or off the screen.
      const spill = await page.evaluate(() => [...document.querySelectorAll('.sr-ui *')].filter((e) => {
        if (!e.getClientRects().length || e.closest('svg, .hud-frame .n, .load-art, .credits, .rows, .card-art')) return false;
        if (getComputedStyle(e).visibility === 'hidden') return false;
        const r = e.getBoundingClientRect();
        return e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 0 && getComputedStyle(e).display !== 'inline'
          || (r.bottom > innerHeight + 2 && e.children.length === 0);
      }).slice(0, 6).map((e) => `${e.className || e.tagName}:${(e.textContent || '').slice(0, 30)}`));
      if (spill.length) console.log(size, name, 'overflow', spill);
    }
  }
  console.log('problems', [...new Set(page.problems)]);
} finally { await browser.close(); }

function n(name) { return name.startsWith('results') ? 1300 : name === 'hud-sky' ? 420 : 1000; }
