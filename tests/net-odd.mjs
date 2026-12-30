// The awkward moments online: joining during a race, ending a round in mid-air, "Fly again", a friend whose game suddenly closes.
// node tests/net-odd.mjs [--url U]      under a minute; needs the internet
import { launch, openPage } from '../tools/browser.mjs';

const i = process.argv.indexOf('--url'), url = i < 0 ? 'http://localhost:5173/' : process.argv[i + 1];
let bad = 0; const check = (ok, what, more = '') => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, more); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await launch({ width: 960, height: 540, exclusive: true });
try {
  const start = async (name) => {
    const c = await browser.createBrowserContext(), p = await openPage({ newPage: () => c.newPage() });
    await p.goto(url, { waitUntil: 'load' });
    await p.waitForFunction(() => window.__skyrift?.state === 'title', { timeout: 90000 });
    await p.evaluate((n) => { const g = __skyrift; g.save.tutorialDone = true; g.save.playerName = n; g.save.setPreset?.('low'); g.save.setLast('cloud-gardens', 'time'); }, name);
    return p;
  };
  const screen = (p, n, ms = 30000) => p.waitForFunction((x) => __skyrift.ui.current === x, { timeout: ms }, n);
  const press = (p, key) => p.evaluate((k) => { const { nav } = __skyrift.ui; nav.focus(nav.byKey(k)); nav.confirm(); }, key);
  const command = (p, what) => p.evaluate((w) => __skyrift.bus.emit('cmd:online', w), what);
  const flying = (p, t = 0) => p.waitForFunction((x) => __skyrift.state === 'playing' && __skyrift.session.t >= x, { timeout: 60000, polling: 50 }, t);
  const names = (p) => p.evaluate(() => __skyrift.ui.room?.players.map((x) => `${x.name}:${x.phase}`).join(' '));
  const [a, b] = await Promise.all([start('Ana'), start('Bogdan')]);

  await command(a, { host: true }); await screen(a, 'lobby');
  const code = await a.evaluate(() => __skyrift.ui.room.code);
  await press(a, 'start'); await flying(a, 1);
  check(true, 'the host can fly alone');
  await command(b, { join: code }); await screen(b, 'lobby'); await sleep(500);
  check(/being flown/.test(await b.evaluate(() => document.querySelector('.lobby-note').textContent)), 'joining during a race: wait for the next round', await names(b));
  check(await a.evaluate(() => __skyrift.state === 'playing' && __skyrift.online.remotes.list.length === 0), 'the race of the others is not disturbed');
  await a.evaluate(() => __skyrift.pause()); await screen(a, 'pause'); await press(a, 'round');
  await screen(a, 'lobby'); await sleep(400);
  check(await b.evaluate(() => __skyrift.ui.room.stage === 'lobby' && __skyrift.ui.current === 'lobby'), 'the host ends the round for everybody');
  await press(a, 'start'); await sleep(250); await a.evaluate(() => __skyrift.online.room.toLobby()); // changes their mind while it loads
  await Promise.all([screen(a, 'lobby'), screen(b, 'lobby')]); check(true, 'back to the room while the map is loading');
  await press(a, 'start'); await Promise.all([flying(a, 0.5), flying(b, 0.5)]); check(true, 'and the next round still starts');
  // "Fly again" while the friend is still in the air
  await a.evaluate(() => { const g = __skyrift; g.session.ringIndex = g.course.rings.length; g.online.finished({ ...{ courseId: 'cloud-gardens', mode: 'time', time: 60, score: 0, medal: null, best: false, crashes: 0, tricks: 0 } }); });
  await screen(a, 'roundup'); await sleep(300); await press(a, 'again');
  await Promise.all([a, b].map((p) => p.waitForFunction(() => __skyrift.online.room.round === 4 && __skyrift.state === 'playing' && __skyrift.session.t > 0.5, { timeout: 60000 })));
  check(true, '"Fly again" takes everybody along');
  await b.close(); // a crash or a pulled plug, without a goodbye
  const t0 = Date.now(); await a.waitForFunction(() => __skyrift.online.room.players.length === 1, { timeout: 30000 });
  check(await a.evaluate(() => __skyrift.state === 'playing'), 'a friend whose game closes is taken off the list', `after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await a.evaluate(() => { __skyrift.pause(); }); await screen(a, 'pause'); await press(a, 'quit'); await screen(a, 'leaveroom'); await press(a, 'leave'); await screen(a, 'online');
  await a.evaluate(() => __skyrift.bus.emit('cmd:play', { courseId: 'cloud-gardens', mode: 'time' })); await flying(a, 0.2);
  check(await a.evaluate(() => !__skyrift.session.online && !__skyrift.online.racing), 'flying alone afterwards is an ordinary run');
  check(!a.problems.length && !b.problems.length, 'no errors', [...new Set([...a.problems, ...b.problems])].slice(0, 5).join('\n'));
} catch (err) { bad++; console.error(err); } finally { await browser.close(); }
console.log(bad ? `${bad} FAILED` : 'all passed');
process.exitCode = bad ? 1 : 0;
