// The real pilot in the real renderer. Usage: node tests/flight-render.mjs [env] [raw=<model url>]
import { launch, openPage, ROOT } from '../tools/browser.mjs';
const args = process.argv.slice(2), raw = args.find((a) => a.startsWith('raw='))?.slice(4) ?? null;
const env = args.find((a) => !a.startsWith('raw=')) ?? 'gardens';
const browser = await launch({ width: 1600, height: 900 });
try {
  const page = await openPage(browser, `http://localhost:5173/tests/render.html?env=${env}&hold=1&nopilot`);
  await page.waitForFunction('window.ready', { timeout: 45000 }).catch((e) => { throw new Error([e.message, ...page.problems].join('\n')); });
  console.log('pilot source:', await page.evaluate(async (raw) => { const m = await import('/tests/flight-render.js'); return (await m.setup(window.R, window.assets, raw)).pilot.source; }, raw));
  const start = { pos: [0, 20, 60], speed: 42 };
  for (const [name, s, sec, control, o] of [
    ['cruise', start, 0.6, {}, {}], ['bank', start, 0.8, { steerX: 1 }, {}], ['boost', { ...start, speed: 65, pos: [0, 24, 90] }, 0.8, { boost: true }, {}],
    ['first', start, 0.6, {}, { first: true }], ['ghost', start, 0.6, {}, { ghost: true }], ['side', start, 0.8, { lookX: 0.75, lookY: 0.1 }, {}],
  ]) {
    await page.evaluate((a) => window.fly.run(...a), [s, sec, control, o]);
    await page.screenshot({ path: `${ROOT}/shots/flight-real-${name}.jpg`, type: 'jpeg', quality: 90 });
  }
  if (page.problems.length) console.log('PROBLEMS\n' + [...new Set(page.problems)].join('\n').slice(0, 3000));
} finally { await browser.close(); }
