// node tests/ui-shots.mjs [filter] [sizes]  e.g. node tests/ui-shots.mjs hud 1080p
import { launch, openPage } from '../tools/browser.mjs';

const SIZES = { '720p': [1280, 720], '1080p': [1920, 1080], ultrawide: [3440, 1440] };
const SHOTS = {
  controls: 'screen=settings', 'controls-keys': 'screen=settings&device=keyboard',
  title: 'screen=title', quit: 'screen=quit', closed: 'screen=closed', welcome: 'screen=welcome', courses: 'screen=courses', 'courses-new': 'screen=courses&medals=0&device=keyboard',
  customise: 'screen=customise', settings: 'screen=settings', howto: 'screen=howto', credits: 'screen=credits',
  boot: 'screen=boot', loading: 'screen=loading', pause: 'screen=pause&bg=night', results: 'screen=results', 'results-score': 'screen=score&bg=night',
  'results-fail': 'screen=fail&bg=ice&device=keyboard', 'results-last': 'screen=last', 'results-practice': 'screen=practice', error: 'screen=error',
  'hud-sky': 'screen=hud', 'hud-night': 'screen=hud&bg=night&mode=time&ring=right&behind=1', 'hud-ice': 'screen=hud&bg=ice&ring=behind&stall=1&device=keyboard',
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
        if (n === 'disconnected') t.bus.emit('input:device', { device: 'keyboard', connected: false });
        if (n === 'hud-sky') t.bus.emit('run:nearmiss', { distance: 1.24, points: 150 });
        if (n === 'lesson') { t.tut = new t.Tutorial({ bus: t.bus, ui: t.ui }); t.ui.setPromptProgress(0.6); }
      }, name);
      await new Promise((r) => setTimeout(r, n(name)));
      await page.screenshot({ path: `shots/ui-${name}-${size}.jpg`, type: 'jpeg', quality: 82 });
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
