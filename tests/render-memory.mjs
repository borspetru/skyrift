// GPU memory: what one scene uses, and whether it is returned after the course is dropped.
// node tests/render-memory.mjs "env=gardens" [more queries]   (runs alone; reads whole-card use from nvidia-smi)
import { execFileSync } from 'node:child_process';
import { launch, openPage } from '../tools/browser.mjs';
const used = () => Number(execFileSync('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits']).toString().trim().split('\n')[0]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (const q of process.argv.slice(2)) {
  const b = await launch({ exclusive: true });
  try {
    const p = await openPage(b); await wait(800);
    const base = used();
    await p.goto(`http://localhost:5173/tests/render.html?hold=1&${q}`);
    await p.waitForFunction('window.ready === true', { timeout: 90000 });
    await wait(500);
    const loaded = used(), info = () => p.evaluate(() => ({ ...R.webgl.info.memory, programs: R.webgl.info.programs.length }));
    const a = await info();
    await p.evaluate(() => { R.setCourse(null); R.scene.clear(); assets.dispose(); for (let i = 0; i < 3; i++) R.webgl.getContext().finish(); });
    await wait(1500);
    console.log(q, JSON.stringify({ base, scene: loaded - base, afterDrop: used() - base, loaded: a, dropped: await info() }));
  } catch (e) { console.log(q, 'FAILED', e.message.split('\n')[0]); } finally { await b.close(); }
}
