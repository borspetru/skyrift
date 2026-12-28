// Shared helper: launches the installed Chrome on the real GPU for tests and screenshots.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);

// Machine-wide queue so several agents testing at once cannot overload the PC.
const LOCK_DIR = path.join(ROOT, '.cache', 'browser-locks');
const SLOTS = 1; // one game page needs about 2 GB, and this PC has little memory to spare
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

function tryTake(slot) {
  const file = path.join(LOCK_DIR, `slot-${slot}`);
  try {
    fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
    return file;
  } catch {
    try {
      const pid = Number(fs.readFileSync(file, 'utf8'));
      if (pid && !alive(pid)) fs.rmSync(file, { force: true });
    } catch {}
    return null;
  }
}

async function acquire(exclusive) {
  fs.mkdirSync(LOCK_DIR, { recursive: true });
  const held = [];
  const release = () => { for (const f of held.splice(0)) fs.rmSync(f, { force: true }); };
  const deadline = Date.now() + 10 * 60 * 1000;
  // Exclusive callers take slots in order and keep them, so two of them cannot deadlock.
  while (Date.now() < deadline) {
    if (exclusive) {
      const got = tryTake(held.length);
      if (got) held.push(got);
      if (held.length === SLOTS) return release;
      if (got) continue;
    } else {
      for (let i = SLOTS - 1; i >= 0; i--) {
        const got = tryTake(i);
        if (got) { held.push(got); return release; }
      }
    }
    await sleep(250);
  }
  release();
  throw new Error('Timed out waiting for a free browser slot');
}

export async function launch({ width = 1920, height = 1080, uncapped = false, exclusive = false } = {}) {
  const executablePath = CANDIDATES.find((p) => fs.existsSync(p));
  if (!executablePath) throw new Error('No Chrome or Edge found');
  const release = await acquire(exclusive);
  process.once('exit', release);
  const profiles = path.join(ROOT, '.cache', 'profiles');
  fs.mkdirSync(profiles, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(profiles, 'p-'));
  let browser;
  try { browser = await puppeteer.launch({
    executablePath,
    headless: true,
    userDataDir,
    protocolTimeout: 120000,
    defaultViewport: { width, height, deviceScaleFactor: 1 },
    args: [
      '--use-angle=d3d11',
      '--force_high_performance_gpu',
      '--enable-gpu',
      '--ignore-gpu-blocklist',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--mute-audio',
      `--window-size=${width},${height}`,
      ...(uncapped ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
    ],
  }); } catch (err) { release(); throw err; }
  const close = browser.close.bind(browser);
  browser.close = async () => {
    try { await close(); } finally { release(); }
    // Only ever removes the throwaway profile created above.
    try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  };
  return browser;
}

/** Opens a page and records console errors, page errors and failed requests on page.problems. */
export async function openPage(browser, url) {
  const page = await browser.newPage();
  page.problems = [];
  page.on('console', (m) => { if (['error', 'warn'].includes(m.type())) page.problems.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => page.problems.push(`pageerror: ${e.stack || e.message}`));
  page.on('requestfailed', (r) => page.problems.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => { if (r.status() >= 400) page.problems.push(`http ${r.status()}: ${r.url()}`); });
  if (url) await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  return page;
}
