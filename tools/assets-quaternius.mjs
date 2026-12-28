// Fetches the free "Standard" zip that quaternius.com links to on the author's own itch.io page.
// usage: node tools/assets-quaternius.mjs <pack-slug> <file name pattern>   (no pattern: list files)
import path from 'node:path';
import { RAW, download, unzip } from './assets-fetch.mjs';
const [slug, pattern] = process.argv.slice(2);
const base = `https://quaternius.itch.io/${slug}`;
const UA = 'asset-pipeline/1.0';
let cookie = '';
const req = async (url, opt = {}) => {
  const r = await fetch(url, { ...opt, headers: { 'User-Agent': UA, cookie, ...(opt.headers ?? {}) } });
  const set = r.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = [cookie, ...set.map((c) => c.split(';')[0])].filter(Boolean).join('; ');
  return r;
};
const page = await (await req(base)).text();
const csrf = page.match(/name="csrf_token" value="([^"]+)"/)?.[1] ?? decodeURIComponent(cookie.match(/itchio_token=([^;]+)/)?.[1] ?? '');
const form = () => ({ method: 'POST', body: new URLSearchParams({ csrf_token: csrf }) });
const r1 = await (await req(base + '/download_url', form())).json();
if (!r1.url) throw new Error('No free download offered: ' + JSON.stringify(r1).slice(0, 200));
const dl = await (await req(r1.url)).text();
const uploads = [...dl.matchAll(/data-upload_id="(\d+)"/g)].map((m) => m[1]);
const names = [...dl.matchAll(/class="name" title="([^"]+)"|title="([^"]+\.zip)"/g)].map((m) => m[1] ?? m[2]);
console.log(uploads, names);
if (process.env.DEBUG) console.log(r1.url.replace(/[\w-]{12,}/g, "<key>"), dl.match(/init_GameDownload[^;]{0,600}/)?.[0]?.replace(/[\w-]{24,}/g, "<long>"));
if (pattern) {
  const i = names.findIndex((n) => new RegExp(pattern, 'i').test(n));
  if (i < 0) throw new Error('no match');
  const r2 = await (await req(`${base}/file/${uploads[i]}?source=game_download`, form())).json();
  if (!r2.url) throw new Error(JSON.stringify(r2).slice(0, 200));
  console.log(new URL(r2.url).hostname);
  const zip = path.join(RAW, 'quaternius', slug + '.zip');
  await download(r2.url, zip);
  unzip(zip, path.join(RAW, 'quaternius', slug));
  console.log('unpacked', slug);
}
