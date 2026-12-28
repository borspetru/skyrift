// node tests/course-shots.mjs <courseId> [--at 0,300,900 | --every 200] [--eye x,y,z --target x,y,z] [--collider] [--basic] [--shortcut] [--tag name] [--small]
// Screenshots of a course along its path: shots/course-<id>[-tag]-<metres>.jpg
import { launch, openPage } from '../tools/browser.mjs';

const args = process.argv.slice(2), id = args[0];
const flag = (n) => args.includes(`--${n}`), value = (n) => (flag(n) ? args[args.indexOf(`--${n}`) + 1] : null);
const nums = (s) => s.split(',').map(Number);
const small = flag('small');
const browser = await launch({ width: small ? 960 : 1600, height: small ? 540 : 900 });
try {
  const page = await openPage(browser, `http://localhost:5173/tests/course.html?course=${id}&still${flag('basic') ? '&basic=1' : ''}${flag('shortcut') ? '&shortcut' : ''}${flag('collider') ? '&collider=1' : ''}`);
  await page.waitForFunction('window.__ready || window.__failed', { timeout: 60000 }).catch((e) => { throw new Error(`${e.message}\n${page.problems.join('\n')}`); });
  const failed = await page.evaluate('window.__failed');
  if (failed) throw new Error(failed);
  const len = await page.evaluate('window.__view.length');
  console.log(`loaded in ${(await page.evaluate('window.__view.loadMs')).toFixed(0)} ms, path ${len.toFixed(0)} m`);
  const list = flag('eye') ? [{ eye: nums(value('eye')), target: nums(value('target')) }]
    : (flag('at') ? nums(value('at')) : Array.from({ length: Math.ceil(len / Number(value('every') ?? 200)) }, (_, i) => i * Number(value('every') ?? 200))).map((s) => ({ s }));
  for (const o of list) {
    const st = await page.evaluate((x) => window.__view.shoot(x), o);
    const file = `shots/course-${id}${value('tag') ? `-${value('tag')}` : ''}${o.s !== undefined ? `-${String(Math.round(o.s)).padStart(4, '0')}` : ''}.jpg`;
    await page.screenshot({ path: file, type: 'jpeg', quality: 82 });
    console.log(file, JSON.stringify(st));
  }
  if (page.problems.length) console.log('problems:', [...new Set(page.problems)].slice(0, 15).join('\n'));
} finally { await browser.close(); }
