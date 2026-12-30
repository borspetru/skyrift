// Drives the menus, tutorial and HUD: node tests/ui-nav.mjs
import { launch, openPage } from '../tools/browser.mjs';

const browser = await launch({ width: 1920, height: 1080 });
let failed = 0;
const check = (ok, text) => { if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', text); };
const url = (q) => `http://localhost:5173/tests/ui.html?${q}`;
try {
  const page = await openPage(browser);
  const open = async (q) => {
    for (let attempt = 0; ; attempt++) {
      try { await page.goto(url(q), { waitUntil: 'load' }); await page.waitForFunction('window.testReady', { timeout: 8000 }); break; } catch (err) {
        // Other people may be saving files that this page imports.
        console.log('     page did not start', err.message, page.problems.splice(0));
        await pause(2000);
        if (attempt === 2) throw err;
      }
    }
    await new Promise((r) => setTimeout(r, 500));
  };
  // Controllers are read once per frame, so on a busy PC a 60 ms tap can fall between two frames. Hold it until it was seen.
  const drawn = () => page.evaluate(() => { const t = performance.now(); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => { (window.slowest ??= []).push(performance.now() - t); r(); }))); });
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  // 1. Focus graph: from the default focus everything can be reached, and from everything the way back exists.
  for (const [w, h] of process.argv.includes('--quick') ? [] : [[1920, 1080], [1280, 720], [3440, 1440]]) {
    await page.setViewport({ width: w, height: h });
    for (const q of ['title', 'welcome', 'quit', 'closed', 'courses', 'customise', 'settings', 'howto', 'credits', 'pause', 'results', 'fail', 'last', 'practice', 'error', 'online', 'code', 'name', 'connecting', 'blocked', 'missing', 'version', 'lobby&room=host', 'lobby&room=guest', 'roundup&room=host', 'roundup&room=guest', 'leaveroom&room=host', 'pause&room=host'].flatMap((s) => (s === 'courses' ? ['screen=courses', 'screen=courses&medals=0'] : [`screen=${s}`]))) {
      await open(q);
      const res = await page.evaluate(() => {
        const { ui, bus } = window.test, nav = ui.nav, dirs = ['up', 'down', 'left', 'right'];
        const tabs = ui.current === 'settings' ? ['tab:graphics', 'tab:controls', 'tab:buttons', 'tab:audio', 'tab:accessibility'] : [null];
        const out = [];
        for (const tab of tabs) {
          if (tab) document.querySelector(`[data-tab="${tab}"]`).click();
          const keys = nav.all().map((e) => e.dataset.focus), start = nav.el.dataset.focus;
          const edges = {};
          for (const k of keys) {
            edges[k] = new Set();
            for (const d of dirs) {
              nav.focus(nav.byKey(k));
              const before = JSON.stringify(ui.save.settings);
              bus.emit('ui:nav', { dir: d });
              edges[k].add(nav.el.dataset.focus);
              if (before !== JSON.stringify(ui.save.settings)) ui.save.resetSettings();
            }
          }
          const reach = (from, next) => { const seen = new Set([from]), todo = [from]; while (todo.length) for (const n of next(todo.pop())) if (keys.includes(n) && !seen.has(n)) { seen.add(n); todo.push(n); } return seen; };
          const there = reach(start, (k) => edges[k]);
          const back = reach(start, (k) => keys.filter((x) => edges[x].has(k)));
          out.push({ tab, n: keys.length, unique: new Set(keys).size === keys.length, lost: keys.filter((k) => !there.has(k)), stuck: keys.filter((k) => !back.has(k)) });
        }
        return out;
      });
      const bad = res.filter((r) => r.lost.length || r.stuck.length || !r.unique || !r.n);
      check(!bad.length, `focus ${w}x${h} ${q} (${res.map((r) => r.n).join('+')} items) ${bad.length ? JSON.stringify(bad) : ''}`);
    }
  }
  await page.setViewport({ width: 1920, height: 1080 });

  // 2. The real InputManager with a simulated Xbox controller and nothing else.
  const pad = async (q) => {
    await page.evaluateOnNewDocument(() => {
      const b = () => ({ pressed: false, touched: false, value: 0 });
      window.pad = { id: 'Xbox One Controller (test)', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, b), timestamp: 0 };
      window.padOn = true;
      navigator.getGamepads = () => (window.padOn ? [window.pad, null, null, null] : [null, null, null, null]);
    });
    await open(q);
  };
  const press = async (i) => { await page.evaluate((n) => { window.pad.buttons[n] = { pressed: true, value: 1 }; }, i); await pause(60); await drawn(); await page.evaluate((n) => { window.pad.buttons[n] = { pressed: false, value: 0 }; }, i); await pause(60); };
  const A = 0, B = 1, X = 2, MENU = 9, LB = 4, RB = 5, UP = 12, DOWN = 13, LEFT = 14, RIGHT = 15;
  const state = () => page.evaluate(() => ({ screen: window.test.ui.current, focus: window.test.ui.nav.el?.dataset.focus, device: window.test.ui.root.dataset.device }));
  const last = (name) => page.evaluate((n) => window.test.events.filter((e) => e.name === n).at(-1)?.data ?? null, name);
  const at = async (screen, focus, text) => { const s = await state(); check(s.screen === screen && (focus === null || s.focus === focus), `${text}: ${s.screen}/${s.focus}`); };

  await pad('screen=title&medals=0&input=1');
  await press(DOWN); await press(UP);
  check((await state()).device === 'xbox', 'prompts switch to the controller on first press');
  await at('title', 'play', 'title');
  await press(A); await at('welcome', 'tutorial', 'first Play offers training');
  await press(A); check(await page.evaluate(() => window.test.events.some((e) => e.name === 'cmd:tutorial')), 'training starts');
  await press(DOWN); await press(A); await at('courses', 'cloud-gardens', 'skip goes to courses');
  check(await page.evaluate(() => window.test.save.tutorialDone), 'skipping is remembered');
  await press(RIGHT); await press(A);
  check((await last('cmd:play')) === null, 'a locked course cannot be started');
  const tab = () => page.evaluate(() => document.querySelector('.seg.is-chosen')?.dataset.tab);
  await press(LEFT); await press(UP); await at('courses', 'cloud-gardens', 'the stick never leaves the cards');
  await press(RB); check(await tab() === 'mode:score', 'RB: next mode'); await press(RB); await press(RB); check(await tab() === 'mode:time', 'RB goes round'); await press(LB); check(await tab() === 'mode:practice', 'LB goes back'); await press(LB); await at('courses', 'cloud-gardens', 'LB and RB keep the card');
  await press(A);
  check(JSON.stringify(await last('cmd:play')) === '{"courseId":"cloud-gardens","mode":"score"}', 'starts the chosen course and mode');
  await press(B); await at('title', 'play', 'back to title');
  await press(DOWN); await press(A); await at('online', 'host', 'play online'); await press(B); await press(DOWN); await press(A); await at('customise', 'suit-signal', 'customise');
  await press(RIGHT); await press(RIGHT);
  check((await last('style:change')).suitId === 'suit-canopy', 'a locked suit can be previewed');
  await press(A);
  check((await page.evaluate(() => window.test.save.style.suitId)) === 'suit-signal', 'but not worn');
  await press(B);
  check((await last('style:change')).suitId === 'suit-signal', 'leaving restores the worn suit');
  await at('title', 'customise', 'title remembers the last choice');
  await press(DOWN); await press(A); await at('settings', 'preset', 'settings');
  await press(LEFT);
  check(await page.evaluate(() => { const s = window.test.save.settings; return s.preset === 'medium' && s.ao === false; }), 'preset changes its group');
  check(JSON.stringify(await last('settings:change')) === '{"key":"preset","value":"medium"}', 'settings:change is sent');
  await press(DOWN); await press(DOWN); await press(A);
  check(await page.evaluate(() => { const s = window.test.save.settings; return s.ao === true && s.preset === 'custom'; }), 'one effect makes it custom');
  // Leaving without confirming asks. B goes back to the settings, "Undo changes" puts the old ones back.
  const kept = () => page.evaluate(() => { const t = window.test; return new t.SaveStore(t.storage).settings; });
  const apply = () => page.evaluate(() => { const e = document.querySelector('.apply'); return { ready: e.classList.contains('is-ready'), text: e.lastElementChild.textContent }; });
  check((await kept()).preset === 'high' && (await apply()).ready, 'nothing is saved yet, and the confirm button lights up');
  await press(B); await at('settings', 'save', 'leaving asks first'); await press(X); await press(RB); await at('settings', 'save', 'which holds until it is answered');
  await press(B); await at('settings', 'ao', 'B goes back to the same row'); check((await page.evaluate(() => window.test.save.settings.ao)) === true, 'with the changes still there');
  await press(B); await press(DOWN); await at('settings', 'undo', 'undo is the second answer'); await press(A); await at('title', 'settings', 'undo leaves');
  check(await page.evaluate(() => { const s = window.test.save.settings; return s.preset === 'high' && s.shadows === 2; }) && JSON.stringify(await last('settings:change')).includes('"key"'), 'and the old settings are back');
  await press(A); await press(LEFT); await press(X); check((await kept()).preset === 'medium' && !(await apply()).ready && (await apply()).text === 'Settings saved', `X confirms: ${JSON.stringify(await apply())}`);
  await press(X); check((await page.evaluate(() => document.querySelector('.help').textContent)).startsWith('Nothing to confirm'), 'X with nothing changed says so');
  await press(RIGHT); await press(B); await press(A); await at('title', 'settings', 'save changes leaves'); check((await kept()).preset === 'high' && (await page.evaluate(() => document.querySelector('.toasts').textContent)).includes('Settings saved'), 'and keeps them');
  await press(A); await press(B); await at('title', 'settings', 'no question when nothing changed');

  // Assigning buttons with nothing but the controller.
  const map = () => page.evaluate(() => window.test.save.settings.bindings), help = () => page.evaluate(() => document.querySelector('.help').textContent);
  await press(A); await press(RB); await press(RB); await at('settings', 'bind-backflip', 'the buttons tab starts with the tricks');
  const listening = () => page.evaluate(() => !!document.querySelector('.is-listening'));
  await press(A); check(await listening(), 'A listens'); await press(A); check(!(await listening()) && (await map()).pad.backflip === 0, 'the same button changes nothing');
  await press(A); await press(B); let m = await map(); check(m.pad.backflip === 1 && m.pad.twist === 0 && (await help()).includes('Swapped') && (await help()).includes('Twist'), `B is taken over, and it says so: ${await help()}`);
  await at('settings', 'bind-backflip', 'the press did not also go back');
  await press(A); await press(RB); check((await tab()) === 'tab:buttons' && (await map()).pad.backflip === 5, 'RB can be assigned without changing the tab');
  await press(A); await press(DOWN); m = await map(); check(m.pad.backflip === DOWN, 'the d-pad too'); await at('settings', 'bind-backflip', 'without moving the selection');
  await press(A); await press(7); check((await map()).pad.backflip === 7, 'and a trigger'); await press(A); await press(X); check((await map()).pad.backflip === X && (await apply()).ready, 'and X, without confirming');
  await press(A); await press(MENU); check(!(await listening()) && (await map()).pad.backflip === X && (await state()).screen === 'settings', 'Menu cancels');
  await press(A); await page.evaluate(() => { window.pad.axes[1] = 1; }); await pause(900); await at('settings', 'bind-backflip', 'the stick does nothing meanwhile'); await page.evaluate(() => { window.pad.axes[1] = 0; });
  await pause(5600); check(!(await listening()), 'it gives up by itself after 6 seconds'); await press(DOWN); await at('settings', 'bind-twist', 'then the menu works again'); await press(UP);
  const shown = () => page.evaluate(() => document.querySelector('.scr-settings [data-focus="bind-tuck"] .bind-key').textContent.replace(/Press.*/, ''));
  await page.keyboard.press('ArrowDown', { delay: 60 }); await page.keyboard.press('ArrowDown', { delay: 60 }); await page.keyboard.press('ArrowDown', { delay: 60 }); await at('settings', 'bind-tuck', 'the keyboard');
  await page.keyboard.press('Enter', { delay: 60 }); await page.keyboard.press('ControlLeft', { delay: 60 }); check(await listening() && (await help()).includes('cannot be used'), 'Ctrl is refused and it keeps listening');
  await page.keyboard.press('KeyW', { delay: 60 }); m = await map(); check(m.keys.tuck === 'KeyW' && m.keys.noseDown === 'ShiftLeft' && (await shown()) === 'W', `W swaps with steering: ${await help()}`);
  await page.keyboard.press('Enter', { delay: 60 }); await page.keyboard.press('Escape', { delay: 60 }); check(!(await listening()) && (await state()).screen === 'settings', 'Esc cancels and stays');
  await page.keyboard.press('Enter', { delay: 60 }); await page.keyboard.press('KeyF', { delay: 60 }); check((await map()).keys.tuck === 'KeyF' && (await apply()).ready, 'F can be assigned without confirming');
  check((await kept()).bindings.pad.backflip === 0, 'nothing of this is saved'); await page.keyboard.press('KeyF', { delay: 60 });
  check((await kept()).bindings.pad.backflip === X && (await kept()).bindings.keys.tuck === 'KeyF', 'until it is confirmed with F');
  await page.evaluate(() => window.test.ui.nav.focus(window.test.ui.nav.byKey('bind-left'))); await press(A); check(!(await listening()) && (await help()).includes('left stick'), 'steering stays on the stick');
  await page.evaluate(() => window.test.ui.nav.focus(window.test.ui.nav.byKey('reset-buttons'))); await press(A); m = await map(); check(m.pad.backflip === 0 && m.keys.tuck === 'ShiftLeft', 'reset buttons'); await press(X);
  await press(B); await press(DOWN); await press(A); await at('howto', 'tutorial', 'how to play');
  const signs = () => page.evaluate(() => { const td = (i) => [...document.querySelectorAll('.controls tbody tr')].find((r) => r.textContent.startsWith('Backflip')).children[i]; return td(1).querySelector('text')?.textContent + td(2).textContent; });
  const first = await signs(); await page.evaluate(() => { const { bus, save } = window.test; save.setSetting('bindings', { pad: { backflip: 7 }, keys: { backflip: 'KeyG' } }); bus.emit('settings:change', { key: 'bindings', value: save.settings.bindings }); });
  check(first === 'ASpace' && await signs() === 'RTG', `signs follow while they are on screen: ${first} > ${await signs()}`);
  await page.evaluate(() => { const { bus, save } = window.test; save.resetSettings(); bus.emit('settings:change', { key: 'bindings', value: save.settings.bindings }); });
  await press(B); await press(DOWN); await press(A); await at('credits', 'credits', 'credits');
  await press(B); await at('title', 'credits', 'back from credits');
  await press(B); await at('title', 'credits', 'back on the title does nothing');

  // Every setting, with left/right and with A.
  const settingsResult = await page.evaluate(() => {
    const { ui, bus, save } = window.test, missing = new Set(Object.keys(save.settings).filter((k) => k !== 'bindings')), bad = [];
    ui.show('settings');
    for (const tab of ['graphics', 'controls', 'audio', 'accessibility']) {
      document.querySelector(`[data-tab="tab:${tab}"]`).click();
      for (const el of ui.nav.all().filter((e) => e.classList.contains('row') && !['reset', 'fullscreen', 'apply'].includes(e.dataset.focus))) {
        const key = el.dataset.focus;
        missing.delete(key);
        ui.nav.focus(el);
        for (const steps of [() => { bus.emit('ui:nav', { dir: 'left' }); }, () => { bus.emit('ui:nav', { dir: 'right' }); }, () => bus.emit('ui:confirm')]) {
          save.setSetting(key, key === 'preset' ? 'medium' : save.settings[key] === true || save.settings[key] === false || key === 'ltMode' ? save.settings[key] : 1);
          if (typeof save.settings[key] === 'number') save.setSetting(key, key === 'sensitivity' ? 1 : key === 'maxRenderScale' ? 0.7 : key === 'shadows' || key === 'particles' ? 1 : 0.5);
          const was = save.settings[key];
          steps();
          if (save.settings[key] === was) bad.push(key);
        }
      }
    }
    save.setSetting('sensitivity', 1.5); save.setSetting('bindings', { pad: { backflip: 7 } });
    ui.nav.focus(ui.nav.byKey('reset')); bus.emit('ui:confirm');
    const back = save.settings.preset === 'high' && save.settings.shadows === 2 && save.settings.sensitivity === 1 && save.settings.bindings.pad.backflip === 0;
    const open = save.unsaved.includes('bindings') && save.unsaved.includes('sensitivity');
    bus.emit('ui:apply');
    return { missing: [...missing], bad, back, open, reset: !save.unsaved.length };
  });
  check(!settingsResult.missing.length && !settingsResult.bad.length, `every setting is listed and changes ${JSON.stringify(settingsResult)}`);
  check(settingsResult.back && settingsResult.open && settingsResult.reset, 'reset puts back every setting and button, and is kept once confirmed');

  // 3. Pause, results, unplugging.
  await page.evaluate(() => { const t = window.test; t.events.length = 0; t.start('pause'); });
  await press(B); check((await last('cmd:resume')) !== null || (await page.evaluate(() => window.test.events.some((e) => e.name === 'cmd:resume'))), 'B resumes from pause');
  for (const [i, name] of [[1, 'cmd:retry'], [2, 'input:respawn'], [4, 'cmd:menu']]) {
    await page.evaluate(() => { const t = window.test; t.events.length = 0; t.start('pause'); });
    for (let k = 0; k < i; k++) await press(DOWN);
    await press(A);
    check(await page.evaluate((n) => window.test.events.some((e) => e.name === n), name), `pause menu sends ${name}`);
  }
  await page.evaluate(() => window.test.start('pause'));
  for (let k = 0; k < 3; k++) await press(DOWN);
  await press(A); await at('settings', 'preset', 'settings from pause'); await press(B); await at('pause', 'settings', 'and back to pause');
  await press(A); await press(RIGHT); await press(B); await at('settings', 'save', 'from pause it asks too'); await press(A); await at('pause', 'settings', 'and then returns to pause');
  await page.evaluate(() => window.test.save.resetSettings());
  await page.evaluate(() => { window.test.events.length = 0; window.test.start('fail'); });
  await press(A); check(!(await page.evaluate(() => window.test.events.some((e) => e.name === 'cmd:retry'))), 'results ignore a press in the first moment');
  await pause(700); await press(A); check(await page.evaluate(() => window.test.events.some((e) => e.name === 'cmd:retry')), 'then Retry works');
  await press(DOWN); await press(A); check(!(await page.evaluate(() => window.test.events.some((e) => e.name === 'cmd:next'))), 'locked Next is refused');
  await press(B); check((await last('cmd:menu'))?.screen === 'courses', 'B on results goes to course select');
  await page.evaluate(() => { window.test.start('title'); window.padOn = false; });
  await pause(150);
  check(await page.evaluate(() => window.test.ui.noticeOpen), 'unplugging shows the notice');
  const under = (await state()).focus;
  await page.keyboard.press('ArrowDown', { delay: 60 }); await at('title', under, 'menus wait behind it');
  await page.keyboard.press('Enter'); await pause(80);
  check(!(await page.evaluate(() => window.test.ui.noticeOpen)), 'Enter closes it'); await at('title', under, 'without pressing the menu below');
  check((await state()).device === 'keyboard', 'prompts switch to the keyboard');
  await page.evaluate(() => { window.padOn = true; }); await pause(150);
  await page.evaluate(() => { window.padOn = false; }); await pause(150);
  await page.evaluate(() => { window.padOn = true; }); await pause(150);
  check(!(await page.evaluate(() => window.test.ui.noticeOpen)), 'plugging it back in closes it');

  // 4. Keyboard and mouse.
  await page.evaluate(() => window.test.ui.nav.focus(window.test.ui.nav.byKey('play')));
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowDown', { delay: 60 }); await page.keyboard.press('Enter', { delay: 60 }); await pause(100);
  await at('customise', null, 'keyboard opens customise'); await page.keyboard.press('Escape'); await pause(60);
  const click = async (sel) => { const p = await page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel); await page.mouse.move(p[0], p[1], { steps: 3 }); await page.mouse.click(p[0], p[1]); await pause(120); };
  await click('[data-focus="settings"]'); await at('settings', 'preset', 'mouse opens settings');
  for (let i = 0; i < 3; i++) await page.keyboard.press('KeyE', { delay: 60 }); check(await tab() === 'tab:audio', 'E: next tab'); await at('settings', 'master', 'and its first row is ready');
  await page.keyboard.press('KeyQ', { delay: 60 }); check(await tab() === 'tab:buttons', 'Q: tab before');
  await click('[data-focus="bind-focus"] .bind-key'); check(await listening(), 'a click on a row listens'); await click('[data-focus="bind-twist"]'); check(!(await listening()), 'a second click means never mind'); await at('settings', 'bind-focus', 'and presses nothing');
  await click('[data-focus="bind-focus"]'); await page.keyboard.press('KeyB', { delay: 60 }); check((await map()).keys.focus === 'KeyB', 'a key after a click'); await click('.apply'); check((await kept()).bindings.keys.focus === 'KeyB', 'a click confirms');
  await click('[data-tab="tab:audio"]'); check(await tab() === 'tab:audio', 'a click on a tab works');
  await page.evaluate(() => window.test.save.setSetting('music', 1));
  await click('[data-focus="music"] .slider');
  check(Math.abs((await page.evaluate(() => window.test.save.settings.music)) - 0.5) < 0.06, 'mouse sets a slider');
  await click('.seg-key'); await click('.seg-key'); check(await tab() === 'tab:controls', 'so does a click on the LB sign'); await click('[data-focus="invertY"]');
  check(await page.evaluate(() => window.test.save.settings.invertY), 'mouse flips a switch once');
  await page.keyboard.press('Enter'); await pause(80);
  check(!(await page.evaluate(() => window.test.save.settings.invertY)), 'Enter after a click acts once');
  await page.keyboard.press('Space'); await pause(80);
  check(await page.evaluate(() => window.test.save.settings.invertY), 'Space after a click acts once');
  await click('.prompts button.prompt'); await at('settings', 'save', 'mouse Back asks'); await click('[data-focus="undo"]'); await at('title', null, 'and a click answers');

  // 4b. Full screen. Real browser full screen; Esc is sent to the page, not to the browser's own handling.
  await pad('screen=settings&input=1');
  const fs = () => page.evaluate(() => { const row = document.querySelector('[data-focus="fullscreen"]'); return { real: !!document.fullscreenElement, shown: row?.querySelector('.row-value').textContent, first: row?.previousElementSibling === null, screen: window.test.ui.current, toast: document.querySelector('.toasts').textContent, locked: window.test.ui.fullscreen.locked }; });
  await press(UP);
  check((await fs()).first && (await state()).focus === 'fullscreen', 'full screen is the first graphics row');
  const allow = (yes) => page.evaluate((v) => Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { isActive: v, hasBeenActive: v } }), yes);
  await allow(false); await press(A); await pause(150);
  let f = await fs();
  check(!f.real && f.shown === 'Off' && f.toast.includes('Press F11 for full screen'), 'refused without a gesture: shows the F11 note');
  await allow(true);
  await page.evaluate(() => { const el = document.documentElement; el.requestFullscreen = () => Promise.reject(new TypeError('refused')); document.querySelector('.toasts').replaceChildren(); });
  await press(A); await pause(150); f = await fs();
  check(f.shown === 'Off' && f.toast.includes('Press F11'), 'refused by the browser: shows the F11 note');
  await page.evaluate(() => { delete document.documentElement.requestFullscreen; });
  await page.keyboard.press('Enter', { delay: 60 }); await pause(500); f = await fs();
  check(f.real && f.shown === 'On', 'Enter turns it on');
  console.log(`     Esc handed to the game in full screen (keyboard lock): ${f.locked}`);
  await page.evaluate(() => { window.test.ui.fullscreen.locked = false; });
  await page.keyboard.press('Escape', { delay: 60 }); await pause(80);
  check((await fs()).screen === 'settings', 'without keyboard lock, Esc does not also go back');
  await page.evaluate(() => { document.exitFullscreen(); return new Promise((r) => document.addEventListener('fullscreenchange', () => r(), { once: true })); });
  await page.keyboard.press('Escape', { delay: 60 });
  check((await fs()).screen === 'settings', 'an Esc arriving just after leaving is ignored');
  await pause(500); f = await fs();
  check(!f.real && f.shown === 'Off', 'the switch follows when the browser leaves full screen');
  await page.keyboard.press('Enter', { delay: 60 }); await pause(500);
  await page.keyboard.press('ArrowLeft', { delay: 60 }); await pause(500); f = await fs();
  check(!f.real && f.shown === 'Off', 'the switch turns it off again');
  await page.evaluate(() => { window.test.ui.fullscreen.locked = true; });
  await page.keyboard.press('Escape', { delay: 60 }); await pause(80);
  check((await fs()).screen === 'title', 'a normal Esc goes back once');

  // 4c. Quit.
  await page.evaluate(() => { window.closes = 0; window.close = () => { window.closes++; }; });
  await press(UP); await press(UP);
  await page.evaluate(() => window.test.ui.nav.focus(window.test.ui.nav.byKey('credits')));
  await press(DOWN); await at('title', 'quit', 'Quit game is last on the title');
  await press(A); await at('quit', 'stay', 'quit asks first, on the safe answer');
  await press(A); await at('title', 'quit', 'keep playing returns');
  await press(A); await press(DOWN); await press(A);
  check((await page.evaluate(() => window.closes)) === 1 && (await state()).screen === 'quit', 'quit asks the window to close');
  await pause(650);
  check((await page.evaluate(() => document.querySelector('.menu-layer').textContent)).includes('You can close this window now.'), 'if it stays open, says so');
  await press(A); await at('title', null, 'and the game can still be used');
  await press(A); await press(DOWN); await press(A); await press(B); await pause(650);
  await at('title', null, 'going back cancels the closing note');
  const opened = new Promise((r) => browser.once('targetcreated', r));
  await page.evaluate((u) => { window.open(u); }, url('screen=quit'));
  const child = await (await opened).page();
  await child.waitForFunction('window.testReady');
  const gone = new Promise((r) => { child.once('close', () => r(true)); setTimeout(() => r(false), 3000); });
  await child.evaluate(() => { const t = window.test; setTimeout(() => { t.ui.nav.focus(t.ui.nav.byKey('leave')); t.bus.emit('ui:confirm'); }, 0); });
  check(await gone, 'a window that may be closed really closes');

  // 4d. The five real courses: what the menus show against what the course files say, and unlocking in order.
  await open('screen=title&medals=0');
  const real = await page.evaluate(async () => {
    const { ui, save, courseInfo, COURSE_IDS, start } = window.test;
    const { medalFor } = await import('/src/modes/Scoring.js');
    const { formatScore, formatTime } = await import('/src/ui/dom.js');
    const text = (sel) => document.querySelector(sel)?.textContent.replace(/\s+/g, ' ') ?? '';
    const defs = await Promise.all(COURSE_IDS.map(async (id) => (await import(`/src/courses/defs/${id}.js`)).default));
    const bad = [], order = [];
    const goals = (def, mode) => ['gold', 'silver', 'bronze'].map((t) => (mode === 'time' ? formatTime : formatScore)(def.medals[mode][t]));
    for (const [i, def] of defs.entries()) {
      if (def.id !== COURSE_IDS[i] || courseInfo(def.id).name !== def.name || courseInfo(def.id).blurb !== def.blurb) bad.push(`${def.id} name or blurb`);
      const m = def.medals;
      if (!(m.time.gold < m.time.silver && m.time.silver < m.time.bronze && m.score.gold > m.score.silver && m.score.silver > m.score.bronze)) bad.push(`${def.id} medal order`);
      for (const mode of ['time', 'score']) {
        save.setLast(def.id, mode); start('courses');
        const card = document.querySelector(`[data-focus="${def.id}"]`), detail = text('.course-detail');
        if (!card?.querySelector('.poster *') || !card.textContent.includes(def.name)) bad.push(`${def.id} card`);
        if (!detail.includes(def.name) || !detail.includes(save.isUnlocked(def.id) ? def.blurb : 'To open this course')) bad.push(`${def.id} detail: ${detail}`);
        for (const g of goals(def, mode)) if (!detail.includes(g)) bad.push(`${def.id} ${mode} target ${g} not in: ${detail}`);
        const wide = [...document.querySelectorAll('.course-detail *, .card-foot *')].filter((e) => e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).display !== 'inline');
        if (wide.length) bad.push(`${def.id} text cut: ${wide[0].textContent}`);
      }
      order.push(COURSE_IDS.filter((id) => save.isUnlocked(id)).length);
      const splits = Array.from({ length: 24 }, (_, k) => k + 1), run = (time) => ({ courseId: def.id, mode: 'time', time, score: 0, medal: medalFor(def.medals, 'time', time, 0), splits });
      const slow = run(def.medals.time.bronze + 5);
      if (slow.medal || save.submit(slow).unlocked.length) bad.push(`${def.id}: no medal should open nothing`);
      ui.show('results', { result: { ...slow, best: true, unlocked: [] } });
      if (i < 4 && !text('[data-focus="next"]').includes(`Bronze or better on ${def.name}`)) bad.push(`${def.id} locked next: ${text('[data-focus="next"]')}`);
      const good = run(def.medals.time.bronze - 1), saved = save.submit(good);
      ui.show('results', { result: { ...good, best: saved.best, unlocked: saved.unlocked, previousBest: slow.time } });
      const page = text('.scr-results');
      if (good.medal !== 'bronze' || !page.includes('Bronze medal') || !page.includes(`${def.name}, Time Attack`)) bad.push(`${def.id} results`);
      for (const g of goals(def, 'time')) if (!page.includes(g)) bad.push(`${def.id} results target ${g}`);
      const next = defs[i + 1];
      if (next && !(saved.unlocked.includes(next.id) && text('[data-focus="next"]').includes(next.name) && text('.unlocks').includes(next.name) && ui.nav.el.dataset.focus === 'next')) bad.push(`${def.id} should open ${next.id}`);
      if (!next && document.querySelector('[data-focus="next"]')) bad.push('the last course has no next');
    }
    return { bad, order };
  });
  check(!real.bad.length, `five real courses: names, blurbs, posters, targets and results ${JSON.stringify(real.bad)}`);
  check(real.order.join() === '1,2,3,4,5', `a bronze opens exactly the next course: ${real.order}`);

  // 5. Tutorial: idling never advances it, doing the thing does.
  await open('screen=hud&mode=practice&medals=0');
  const tut = await page.evaluate(() => {
    const { Tutorial, bus, ui, hud, save } = window.test, dt = 1 / 60;
    const idle = { speed: 30, pitch: 0, roll: 0, tuck: 0, boosting: false, steerX: 0, steerY: 0, vel: { y: -3 } };
    const none = { steerX: 0, steerY: 0, tuck: 0 };
    hud.state = 'running'; ui.runState = 'running';
    const t = new Tutorial({ bus, ui }), log = [];
    const go = (view, input, s) => { for (let i = 0; i < s * 60; i++) t.update(dt, { ...idle, ...view }, { ...none, ...input }); };
    const doing = [
      () => { go({}, { steerX: -1 }, 1); if (t.step !== 0) log.push('steer: one side was enough'); go({}, { steerX: 1 }, 1); },
      () => { for (let v = 30; v < 50; v++) go({ pitch: -0.6, speed: v }, { steerY: -1 }, 0.1); },
      () => go({ pitch: 0.4, vel: { y: 12 } }, { steerY: 1 }, 1.2),
      () => go({ tuck: 1 }, { tuck: 1 }, 1.2),
      () => { go({ pitch: 0.6, vel: { y: 12 } }, {}, 1); if (t.step !== 4) log.push('backflip: climbing was enough'); bus.emit('trick:start', { id: 'backflip', dir: 1, duration: 1.15 }); go({}, {}, 1); bus.emit('trick:land', { id: 'backflip', points: 300 }); go({}, {}, 0.1); },
      () => { bus.emit('trick:start', { id: 'twist', dir: 1, duration: 0.8 }); bus.emit('trick:cancel', { id: 'twist' }); go({}, {}, 0.5); if (t.step !== 5 || t.wait) log.push('twist: a broken one counted'); bus.emit('trick:land', { id: 'twist', points: 200 }); go({}, {}, 0.1); },
      () => { bus.emit('focus:on', {}); go({}, {}, 1.4); },
      () => { bus.emit('run:ring', { index: 0, total: 9, type: 'normal' }); go({}, {}, 0.1); bus.emit('run:ring', { index: 1, total: 9, type: 'normal' }); go({}, {}, 0.1); },
      () => { bus.emit('run:respawn'); go({}, {}, 0.2); if (t.step !== 8 || t.wait) log.push('respawn: a crash respawn counted'); bus.emit('input:respawn'); go({}, {}, 0.1); },
    ];
    doing.forEach((act, i) => {
      go({}, {}, 3);
      if (t.step !== i) log.push(`${i}: moved on by itself to ${t.step}`);
      act(); go({}, {}, 1.2);
      if (t.step !== i + 1) log.push(`${i}: did not advance (${t.step})`);
    });
    const done = save.tutorialDone, card = ui.prompt.textContent;
    go({}, {}, 7);
    const hidden = !ui.prompt.classList.contains('is-on');
    // With LT set to turn, the wing lesson asks for the opposite.
    save.setSetting('ltMode', 'turn');
    const other = new Tutorial({ bus, ui }), run = (view, s) => { for (let i = 0; i < s * 60; i++) other.update(dt, { ...idle, ...view }, none); };
    other.index = 3; save.setSetting('ltMode', 'speed'); bus.emit('settings:change', { key: 'ltMode', value: 'speed' });
    const plainCard = ui.prompt.textContent; save.setSetting('ltMode', 'turn'); bus.emit('settings:change', { key: 'ltMode', value: 'turn' });
    const swapCard = ui.prompt.textContent; run({ tuck: 1 }, 3); const held = other.step; run({ tuck: 0 }, 2.2);
    const swapLog = [plainCard, swapCard, held, other.step], swapped = plainCard.includes('Tuck') && swapCard.includes('Open your wings') && held === 3 && other.step === 4;
    save.setSetting('ltMode', 'speed');
    save.tutorialDone = false;
    const second = new Tutorial({ bus, ui });
    window.test.start('pause');
    const offered = !!ui.nav.byKey('skip');
    ui.nav.focus(ui.nav.byKey('skip')); bus.emit('ui:confirm');
    return { swapped, swapLog, log, done, card, hidden, offered, skipped: save.tutorialDone && second.finished && !ui.tutorialActive };
  });
  check(!tut.log.length && tut.done && tut.hidden, `tutorial advances only on real actions ${JSON.stringify(tut.log)}`);
  check(tut.swapped, `LT set to turn: its own lesson and progress ${JSON.stringify(tut.swapLog)}`);
  check(tut.offered && tut.skipped, 'tutorial can be skipped from pause');

  // Online: a code typed with nothing but a controller, and the room's settings.
  await pad('screen=code&input=1');
  const tapPad = async (b) => { await page.evaluate((n) => { const x = window.pad.buttons[n]; x.pressed = x.touched = true; x.value = 1; }, b); await drawn(); await pause(60); await page.evaluate((n) => { const x = window.pad.buttons[n]; x.pressed = x.touched = false; x.value = 0; }, b); await drawn(); await pause(60); };
  const typed = () => page.evaluate(() => document.querySelector('.typed').textContent);
  await tapPad(0); await tapPad(15); await tapPad(0); // A, right, B: the room code had three characters already
  check(await typed() === 'KM7AB', `a code typed with the controller (${await typed()})`);
  await tapPad(0);
  check(await page.evaluate(() => window.test.events.some((e) => e.name === 'cmd:online' && e.data.join === 'KM7AB')), 'the last letter leads to Join');
  await pad('screen=lobby&room=host&input=1');
  await tapPad(5); await tapPad(13); await tapPad(15);
  const chosen = await page.evaluate(() => { const { room } = window.test.ui; return [room.mode, room.courseId].join(); });
  check(chosen === 'score,red-canyon', `RB changes the mode, right the map (${chosen})`);

  // 6. HUD: arrow direction, cost per frame, layout work.
  await open('screen=hud');
  const arrows = await page.evaluate(async () => {
    const { ui, hud, camera, RING_AT } = window.test, out = {};
    window.test.setLive(false);
    for (const [k, p] of Object.entries(RING_AT)) {
      hud.nextRing.set(...p);
      for (let i = 0; i < 120; i++) ui.update(hud, camera, 1 / 60);
      out[k] = { arrow: ui.hud.flags.arrow.on, marker: ui.hud.flags.marker.on, x: Math.cos(ui.hud.arrowAngle), y: Math.sin(ui.hud.arrowAngle) };
    }
    return out;
  });
  check(arrows.ahead.marker && !arrows.ahead.arrow, 'a ring ahead gets a distance tag');
  check(arrows.right.arrow && arrows.right.x > 0.9 && arrows.left.x < -0.9 && arrows.above.y < -0.9 && arrows.below.y > 0.9, 'arrow points right, left, up and down');
  check(arrows.behind.arrow && arrows.behind.x > 0 && !arrows.behind.marker, 'a ring behind on the right points right');
  const before = await page.metrics();
  const cost = await page.evaluate(async () => {
    const { ui, hud, camera } = window.test;
    let ms = 0;
    for (let i = 0; i < 600; i++) {
      hud.time = i / 60; hud.speed = 30 + 25 * Math.sin(i / 40); hud.altitude = 400 - i * 0.2; hud.score = i * 7; hud.comboTimer = (i % 60) / 60;
      hud.nextRing.set(Math.sin(i / 60) * 200, 5, -120);
      const t = performance.now(); ui.update(hud, camera, 1 / 60); ms += performance.now() - t;
      await new Promise(requestAnimationFrame);
    }
    return ms / 600;
  });
  const after = await page.metrics();
  console.log(`     HUD: ${(cost * 1000).toFixed(0)} us of script per frame; ${((after.LayoutDuration - before.LayoutDuration) * 1000 / 600).toFixed(3)} ms layout and ${((after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000 / 600).toFixed(3)} ms style per frame`);
  check(cost < 0.25, 'HUD script is cheap');

  const problems = page.problems.filter((p) => !/404/.test(p));
  check(!problems.length, `no console errors ${JSON.stringify(problems)}`);
} finally { await browser.close(); }
console.log(failed ? `${failed} FAILED` : 'all UI checks passed');
process.exit(failed ? 1 : 0);
