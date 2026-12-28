// node tests/render-shots.mjs name "query" [name "query" ...]  -> shots/render-<name>.jpg
import { launch, openPage, ROOT } from '../tools/browser.mjs';
import path from 'node:path';
const args = process.argv.slice(2), jobs = [];
for (let i = 0; i + 1 < args.length; i += 2) jobs.push([args[i], args[i + 1]]);
const browser = await launch({ width: Number(process.env.W ?? 1920), height: Number(process.env.H ?? 1080) });
try {
  for (const [name, query] of jobs) {
    const page = await openPage(browser);
    let fail; const crashed = new Promise((_, no) => { fail = no; }); crashed.catch(() => {});
    page.on('pageerror', (e) => fail(new Error(e.message))); // do not wait out the timeout after a crash
    try {
      await page.goto(`http://localhost:5173/tests/render.html?hold=1&${query}`, { waitUntil: 'load', timeout: 60000 });
      await Promise.race([page.waitForFunction('window.ready === true', { timeout: 110000 }), crashed]);

      await page.evaluate(() => { window.step(1 / 60); window.step(1 / 60); });
      if (await page.evaluate(() => R.webgl.getContext().isContextLost())) throw new Error('graphics context lost');
      await page.screenshot({ path: path.join(ROOT, 'shots', `render-${name}.jpg`), type: 'jpeg', quality: 88 });
      const s = await page.evaluate(() => ({ calls: R.stats.calls, tris: R.stats.triangles, sky: R.stats.sky }));
      console.log(name, 'ok', JSON.stringify(s));
    } catch (e) { console.log(name, 'FAILED', e.message.split('\n')[0]); }
    const p = [...new Set(page.problems)];
    if (p.length) console.log(p.slice(0, 6).map((x) => x.slice(0, 1800)).join('\n'));
    await page.close();
  }
} finally { await browser.close(); }
