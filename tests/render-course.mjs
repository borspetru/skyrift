// Fixed views of a real course, optionally with settings changed, for before/after comparisons.
// node tests/render-course.mjs course name "s=430" [name "eye=x,y,z&target=x,y,z&volumetrics=0"] ...   -> shots/render-course-<name>.jpg
import path from 'node:path';
import { launch, openPage, ROOT } from '../tools/browser.mjs';
const [course, ...rest] = process.argv.slice(2);
const browser = await launch({ width: 1920, height: 1080 });
try {
  const page = await openPage(browser, `http://localhost:5173/tests/course.html?course=${course}&still`);
  await page.waitForFunction('window.__ready || window.__failed', { timeout: 100000 });
  for (let i = 0; i + 1 < rest.length; i += 2) {
    const q = Object.fromEntries(new URLSearchParams(rest[i + 1])), vec = (v) => v?.split(',').map(Number) ?? null;
    const info = await page.evaluate(async ({ q, eye, target }) => {
      const v = __view, r = v.renderer, set = r.getSettings(), keep = { ...set };
      for (const k of Object.keys(set)) if (k in q) set[k] = Number.isNaN(Number(q[k])) ? q[k] : typeof set[k] === 'boolean' ? q[k] === '1' : Number(q[k]);
      if ('rays' in q) r.post.godRays = Number(q.rays);
      r.applySettings();
      const out = await v.shoot({ s: q.s === undefined ? null : Number(q.s), eye, target, t: Number(q.t ?? 5) });
      window.__undo = () => { Object.assign(set, keep); r.applySettings(); };
      return { ...out, lost: r.webgl.getContext().isContextLost() };
    }, { q, eye: vec(q.eye), target: vec(q.target) });
    await page.screenshot({ path: path.join(ROOT, 'shots', `render-course-${rest[i]}.jpg`), type: 'jpeg', quality: 88 });
    await page.evaluate(() => __undo());
    console.log(rest[i], JSON.stringify(info));
  }
  console.log('problems:', [...new Set(page.problems)].map((x) => x.slice(0, 400)).join('\n') || 'none');
} finally { await browser.close(); }
