// Downloading and unpacking of raw source files. Downloads are untrusted data: only known hosts and
// known file types are accepted, checksums are verified when offered, archives are unpacked with path checks.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const ROOT = 'D:/Code/skyrift';
export const RAW = path.join(ROOT, '.cache/raw');
const UA = { 'User-Agent': 'asset-pipeline/1.0' };
const HOSTS = [/(^|\.)polyhaven\.(com|org)$/, /(^|\.)ambientcg\.com$/, /(^|\.)struffelproductions\.com$/, /(^|\.)quaternius\.(com|itch\.io)$/, /(^|\.)itch\.zone$/, /^itchio-mirror\.[0-9a-f]{32}\.r2\.cloudflarestorage\.com$/, /(^|\.)kenney\.nl$/];
const TYPES = /\.(gltf|glb|bin|jpe?g|png|webp|hdr|exr|zip|obj|mtl|fbx|txt)$/i;

let active = 0; const waiting = [];
async function slot(fn) {
  if (active >= 4) await new Promise((r) => waiting.push(r));
  active++;
  try { return await fn(); } finally { active--; waiting.shift()?.(); }
}

export async function getJSON(url) {
  return slot(async () => {
    const r = await fetch(url, { headers: UA });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.json();
  });
}

/** Downloads url to dest unless a complete copy is already there. */
export async function download(url, dest, { md5, size } = {}) {
  const host = new URL(url).hostname;
  if (!HOSTS.some((h) => h.test(host))) throw new Error('Host not allowed: ' + host);
  if (!TYPES.test(dest)) throw new Error('File type not allowed: ' + dest);
  if (fs.existsSync(dest) && (!size || fs.statSync(dest).size === size)) return dest;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  return slot(async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await fetch(url, { headers: UA });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const finalHost = new URL(r.url).hostname;
        if (!HOSTS.some((h) => h.test(finalHost)) && !/backblazeb2\.com$/.test(finalHost)) throw new Error('Redirected to ' + finalHost);
        const buf = Buffer.from(await r.arrayBuffer());
        if (md5 && crypto.createHash('md5').update(buf).digest('hex') !== md5) throw new Error('checksum mismatch');
        fs.writeFileSync(dest + '.part', buf);
        fs.renameSync(dest + '.part', dest);
        return dest;
      } catch (e) {
        if (attempt >= 4) throw new Error(`${url}: ${e.message}`);
        await new Promise((s) => setTimeout(s, 1500 * attempt));
      }
    }
  });
}

/** Minimal zip reader: extracts wanted files into a new folder and refuses unsafe paths. */
export function unzip(zipFile, destDir, want = /./) {
  if (fs.existsSync(path.join(destDir, '.done'))) return destDir;
  const b = fs.readFileSync(zipFile);
  let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Not a zip: ' + zipFile);
  const count = b.readUInt16LE(e + 10); let p = b.readUInt32LE(e + 16);
  const base = path.resolve(destDir);
  fs.mkdirSync(base, { recursive: true });
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw new Error('Bad zip directory');
    const method = b.readUInt16LE(p + 10), csize = b.readUInt32LE(p + 20), usize = b.readUInt32LE(p + 24);
    const nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), off = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nl).replace(/\\/g, '/');
    p += 46 + nl + xl + cl;
    if (name.endsWith('/') || !TYPES.test(name) || !want.test(name)) continue;
    const out = path.resolve(base, name);
    if (!out.startsWith(base + path.sep) || /(^|\/)\.\.(\/|$)|:/.test(name)) throw new Error('Unsafe path in zip: ' + name);
    total += usize; if (total > 3e9) throw new Error('Zip too large');
    const s = off + 30 + b.readUInt16LE(off + 26) + b.readUInt16LE(off + 28);
    const data = b.subarray(s, s + csize);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, method === 0 ? data : zlib.inflateRawSync(data, { maxOutputLength: usize + 1024 }));
  }
  fs.writeFileSync(path.join(base, '.done'), '');
  return destDir;
}

/** Poly Haven model as glTF + textures. Returns the .gltf path. */
export async function phModel(id, res = '2k') {
  const dir = path.join(RAW, 'polyhaven', id);
  const files = await getJSON('https://api.polyhaven.com/files/' + id);
  const g = files.gltf[res].gltf;
  const main = path.join(dir, `${id}_${res}.gltf`);
  await Promise.all([
    download(g.url, main, g),
    ...Object.entries(g.include).map(([rel, f]) => {
      const out = path.resolve(dir, rel);
      if (!out.startsWith(path.resolve(dir) + path.sep)) throw new Error('Unsafe path ' + rel);
      return download(f.url, out, f);
    }),
  ]);
  return main;
}

/** Poly Haven texture set. Returns {color, normal, arm} file paths. */
export async function phTexture(id, res = '2k') {
  const f = await getJSON('https://api.polyhaven.com/files/' + id);
  const dir = path.join(RAW, 'polyhaven-tex', id);
  const get = async (key) => { const x = f[key]?.[res]?.jpg; return x ? download(x.url, path.join(dir, path.basename(new URL(x.url).pathname)), x) : null; };
  const [color, normal, arm, ao, rough, metal] = await Promise.all([get('Diffuse').then((v) => v ?? get('diffuse')), get('nor_gl'), get('arm'), get('AO'), get('Rough'), get('Metal')]);
  return { color, normal, arm, ao, rough, metal };
}

export async function phHdri(id, res) {
  const f = await getJSON('https://api.polyhaven.com/files/' + id);
  const x = f.hdri[res].hdr;
  return download(x.url, path.join(RAW, 'polyhaven-hdri', path.basename(new URL(x.url).pathname)), x);
}

/** ambientCG material. Returns {color, normal, ao, rough, metal, emission, opacity}. */
export async function acgTexture(id, res = '2K') {
  const dir = path.join(RAW, 'ambientcg', id);
  const zip = path.join(dir, `${id}_${res}.zip`);
  await download(`https://ambientcg.com/get?file=${id}_${res}-JPG.zip`, zip);
  const x = path.join(dir, 'x' + res);
  unzip(zip, x, /\.(jpe?g|png)$/i);
  const files = fs.readdirSync(x);
  const pick = (re) => { const n = files.find((f) => re.test(f)); return n ? path.join(x, n) : null; };
  return { color: pick(/_Color\./), normal: pick(/_NormalGL\./), ao: pick(/_AmbientOcclusion\./), rough: pick(/_Roughness\./), metal: pick(/_Metalness\./), emission: pick(/_Emission\./), opacity: pick(/_Opacity\./) };
}

/** Alpha maps of a Poly Haven model, keyed by texture prefix ("fern_02", "island_tree_01_leaves"). */
export async function phAlphas(id, res = '1k') {
  const f = await getJSON('https://api.polyhaven.com/files/' + id); const out = {};
  await Promise.all(Object.keys(f).filter((k) => /alpha$/i.test(k)).map(async (k) => {
    const x = f[k][res]?.png; if (!x) return; const name = path.basename(new URL(x.url).pathname);
    out[name.replace(/_alpha_\w+\.png$/, '')] = await download(x.url, path.join(RAW, 'polyhaven', id, 'textures', name), x);
  }));
  return out;
}
