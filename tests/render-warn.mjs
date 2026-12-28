// Lists shader programs whose driver log is not empty, with enough source to identify them.
// node tests/render-warn.mjs "env=gardens"
import { launch, openPage } from '../tools/browser.mjs';
const b = await launch({ width: 960, height: 540 });
try {
  const p = await openPage(b);
  p.on('console', (m) => { if (m.type() !== 'log') console.log(m.type(), m.text().slice(0, 300)); });
  p.on('pageerror', (e) => console.log('pageerror', e.message));
  const t = Date.now();
  await p.goto(`http://localhost:5173/tests/render.html?hold=1&t=0.2&${process.argv[2] ?? ''}`);
  await p.waitForFunction('window.ready === true', { timeout: 110000 });
  console.log('ready after', Date.now() - t, 'ms');
  console.log(await p.evaluate(() => {
    const gl = R.webgl.getContext(), list = R.webgl.info.programs;
    const bad = list.filter((q) => gl.getProgramInfoLog(q.program)?.trim());
    return JSON.stringify({ programs: list.length, lost: gl.isContextLost(), stats: R.stats }) + '\n'
      + bad.map((q) => `${q.name || q.type}: ${gl.getProgramInfoLog(q.program).trim()}\n${gl.getShaderSource(q.fragmentShader).split('void main')[0].slice(-900)}`).join('\n----\n');
  }));
} finally { await b.close(); }
