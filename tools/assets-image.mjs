// Texture and HDRI processing.
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
sharp.cache(false); sharp.concurrency(2);

const save = (img, file, q) => { fs.mkdirSync(path.dirname(file), { recursive: true }); return img.webp({ quality: q, smartSubsample: true, effort: 4 }).toFile(file); };

/** Writes <out>_color/_normal/_arm(.webp) and optionally _emissive. Returns {files, bytes, gpu}. */
export async function textureSet(src, out, { size = 2048, armSize = size / 2, normalSize = size, color, metal = 1, opacityInAlpha = false } = {}) {
  const files = {}; let gpu = 0; const mem = (s) => { gpu += s * s * 4 * 4 / 3; };
  let c = sharp(src.color).removeAlpha().resize(size, size, { fit: 'fill' });
  if (color) c = color(c);
  if (src.opacity && opacityInAlpha) {
    const a = await sharp(src.opacity).greyscale().resize(size, size, { fit: 'fill' }).extractChannel(0).raw().toBuffer();
    const rgb = await c.raw().toBuffer(); const rgba = Buffer.alloc(size * size * 4);
    for (let i = 0; i < size * size; i++) { rgba[i * 4] = rgb[i * 3]; rgba[i * 4 + 1] = rgb[i * 3 + 1]; rgba[i * 4 + 2] = rgb[i * 3 + 2]; rgba[i * 4 + 3] = a[i]; }
    Object.assign(files, await foliageColor(rgba, size, size, out)); mem(size);
  } else { await save(c, out + '_color.webp', 86); files.color = out + '_color.webp'; mem(size); }
  if (src.normal) { await save(sharp(src.normal).removeAlpha().resize(normalSize, normalSize, { fit: 'fill' }), out + '_normal.webp', 90); files.normal = out + '_normal.webp'; mem(normalSize); }
  await packArm(src, out + '_arm.webp', armSize, metal); files.arm = out + '_arm.webp'; mem(armSize);
  if (src.emission) { const s = size / 2; await save(sharp(src.emission).removeAlpha().resize(s, s, { fit: 'fill' }), out + '_emissive.webp', 86); files.emissive = out + '_emissive.webp'; mem(s); }
  return { files, bytes: Object.values(files).reduce((s, f) => s + fs.statSync(f).size, 0), gpu: Math.round(gpu) };
}

export async function packArm(src, file, size, metal = 1) {
  if (src.arm) {
    const b = await sharp(src.arm).toColourspace('srgb').removeAlpha().resize(size, size, { fit: 'fill' }).raw().toBuffer(); const n = b.length / 3; let ao = 0, grey = 0;
    for (let i = 0; i < b.length; i += 3) { ao += b[i]; grey += Math.abs(b[i] - b[i + 1]) + Math.abs(b[i + 1] - b[i + 2]); }
    const noAO = ao / n < 13, roughOnly = grey / n < 6; // some sources leave occlusion black, others ship a plain roughness image
    for (let i = 0; i < b.length; i += 3) { if (noAO || roughOnly) b[i] = 255; b[i + 2] = roughOnly ? 0 : Math.round(b[i + 2] * metal); }
    return save(sharp(b, { raw: { width: size, height: size, channels: 3 } }), file, 84);
  }
  const ch = async (f, d) => (f ? sharp(f).removeAlpha().greyscale().resize(size, size, { fit: 'fill' }).extractChannel(0).raw().toBuffer() : Buffer.alloc(size * size, d));
  const [a, r, m] = await Promise.all([ch(src.ao, 255), ch(src.rough, 200), ch(src.metal, 0)]);
  const b = Buffer.alloc(size * size * 3);
  for (let i = 0; i < size * size; i++) { b[i * 3] = a[i]; b[i * 3 + 1] = r[i]; b[i * 3 + 2] = m[i]; }
  return save(sharp(b, { raw: { width: size, height: size, channels: 3 } }), file, 84);
}

/** Spreads opaque colours into transparent texels so mipmaps do not get dark fringes. */
export function dilate(rgba, w, h, passes = 24, thr = 100) {
  let mask = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) mask[i] = rgba[i * 4 + 3] >= thr ? 1 : 0;
  let front = []; for (let i = 0; i < w * h; i++) if (!mask[i]) front.push(i);
  for (let p = 0; p < passes && front.length; p++) {
    const next = [], fill = [];
    for (const i of front) {
      const x = i % w, y = (i / w) | 0; let r = 0, g = 0, b = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y * w + X; if (mask[j]) { r += rgba[j * 4]; g += rgba[j * 4 + 1]; b += rgba[j * 4 + 2]; n++; } }
      if (n) fill.push(i, r / n, g / n, b / n); else next.push(i);
    }
    for (let k = 0; k < fill.length; k += 4) { const i = fill[k]; rgba[i * 4] = fill[k + 1]; rgba[i * 4 + 1] = fill[k + 2]; rgba[i * 4 + 2] = fill[k + 3]; mask[i] = 1; }
    front = next;
  }
  let r = 0, g = 0, b = 0, n = 0; for (let i = 0; i < w * h; i++) if (mask[i]) { r += rgba[i * 4]; g += rgba[i * 4 + 1]; b += rgba[i * 4 + 2]; n++; }
  if (n) for (const i of front) { rgba[i * 4] = r / n; rgba[i * 4 + 1] = g / n; rgba[i * 4 + 2] = b / n; }
}

/** Colour+alpha with a precomputed mip strip whose alpha keeps the same coverage at every level (foliage does not thin out far away). */
export async function foliageColor(rgba, w, h, out, cut = 0.5) {
  dilate(rgba, w, h);
  const cov = (buf, s) => { let n = 0; for (let i = 3; i < buf.length; i += 4) if (buf[i] * s >= cut * 255) n++; return n / (buf.length / 4); };
  const target = cov(rgba, 1);
  // Alpha 0 would let the encoder drop the colour underneath, so the minimum is 2.
  const write = (buf, W, H, f) => { for (let i = 3; i < buf.length; i += 4) if (buf[i] < 2) buf[i] = 2; return save(sharp(buf, { raw: { width: W, height: H, channels: 4 } }), f, 86); };
  let cur = Buffer.from(rgba), W = w, H = h; let total = 0, y = 0; const levels = [];
  while (W > 1 || H > 1) {
    const nw = Math.max(1, W >> 1), nh = Math.max(1, H >> 1); const o = Buffer.alloc(nw * nh * 4);
    for (let j = 0; j < nh; j++) for (let i = 0; i < nw; i++) for (let c = 0; c < 4; c++) { const x1 = Math.min(W - 1, i * 2 + 1), y1 = Math.min(H - 1, j * 2 + 1); o[(j * nw + i) * 4 + c] = (cur[(j * 2 * W + i * 2) * 4 + c] + cur[(j * 2 * W + x1) * 4 + c] + cur[(y1 * W + i * 2) * 4 + c] + cur[(y1 * W + x1) * 4 + c] + 2) >> 2; }
    let lo = 0.25, hi = 8; for (let k = 0; k < 16; k++) { const m = (lo + hi) / 2; if (cov(o, m) < target) lo = m; else hi = m; }
    const scaled = Buffer.from(o); for (let i = 3; i < scaled.length; i += 4) scaled[i] = Math.min(255, Math.round(o[i] * hi));
    levels.push({ buf: scaled, w: nw, h: nh, y }); y += nh; cur = o; W = nw; H = nh;
  }
  const strip = Buffer.alloc((w >> 1) * y * 4);
  for (const l of levels) for (let j = 0; j < l.h; j++) l.buf.copy(strip, ((l.y + j) * (w >> 1)) * 4, j * l.w * 4, (j + 1) * l.w * 4);
  await write(Buffer.from(rgba), w, h, out + '_color.webp');
  await write(strip, w >> 1, y, out + '_mips.webp');
  return { color: out + '_color.webp', mips: out + '_mips.webp' };
}

// ---------------------------------------------------------------- HDRI

export function readHDR(file) {
  const b = fs.readFileSync(file); let p = 0; const line = () => { const s = p; while (b[p] !== 10) p++; return b.toString('latin1', s, p++); };
  let l; do l = line(); while (l !== ''); const [, H, W] = line().match(/-Y (\d+) \+X (\d+)/).map(Number);
  const out = new Float32Array(W * H * 3), scan = new Uint8Array(W * 4);
  for (let y = 0; y < H; y++) {
    if (b[p] === 2 && b[p + 1] === 2) {
      p += 4;
      for (let c = 0; c < 4; c++) { let x = 0; while (x < W) { let n = b[p++]; if (n > 128) { n -= 128; scan.fill(b[p++], c * W + x, c * W + x + n); x += n; } else { for (let k = 0; k < n; k++) scan[c * W + x++] = b[p++]; } } }
    } else for (let x = 0; x < W; x++) for (let c = 0; c < 4; c++) scan[c * W + x] = b[p++];
    for (let x = 0; x < W; x++) { const e = scan[3 * W + x]; if (!e) continue; const f = 2 ** (e - 136); const o = (y * W + x) * 3; out[o] = (scan[x] + 0.5) * f; out[o + 1] = (scan[W + x] + 0.5) * f; out[o + 2] = (scan[2 * W + x] + 0.5) * f; }
  }
  return { w: W, h: H, data: out };
}
export function writeHDR(file, { w, h, data }) {
  const parts = [Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`)]; const s = new Uint8Array(w * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) { const o = (y * w + x) * 3, r = data[o], g = data[o + 1], b = data[o + 2], m = Math.max(r, g, b); if (m < 1e-32) { s[x] = s[w + x] = s[2 * w + x] = s[3 * w + x] = 0; continue; } const e = Math.ceil(Math.log2(m) + 1e-9), f = 256 / 2 ** e; s[x] = Math.min(255, r * f); s[w + x] = Math.min(255, g * f); s[2 * w + x] = Math.min(255, b * f); s[3 * w + x] = e + 128; }
    const o = [2, 2, w >> 8, w & 255];
    for (let c = 0; c < 4; c++) {
      let x = 0; const at = (i) => s[c * w + i];
      while (x < w) {
        let run = 1; while (x + run < w && run < 127 && at(x + run) === at(x)) run++;
        if (run >= 4) { o.push(128 + run, at(x)); x += run; continue; }
        const st = x; while (x < w && x - st < 128) { if (x + 3 < w && at(x) === at(x + 1) && at(x) === at(x + 2) && at(x) === at(x + 3)) break; x++; }
        o.push(x - st); for (let i = st; i < x; i++) o.push(at(i));
      }
    }
    parts.push(Buffer.from(o));
  }
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.concat(parts));
}

const lum = (d, o) => 0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2];
/** three.js world direction of an equirectangular pixel (matches scene.background / scene.environment sampling). */
export function pixelDir(x, y, w, h) { const a = ((x + 0.5) / w - 0.5) * 2 * Math.PI, e = (0.5 - (y + 0.5) / h) * Math.PI; return [Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)]; }

/**
 * Finds the brightest region, removes the sun disc from the lighting map and writes:
 *  <out>.hdr (2K, sun removed: use for environment light) and <out>_4k/_8k.jpg backgrounds (sRGB, linear value = decoded * bgScale).
 */
export async function hdri(file2k, file8k, out, { below, whitePercentile = 0.985 } = {}) {
  const env = readHDR(file2k); const { w, h, data } = env;
  // Brightest region: weighted centre of what lies within a small disc around the brightest blurred spot.
  let best = -1, bx = 0, by = 0; const R = 5;
  for (let y = R; y < h / 2; y += 2) for (let x = 0; x < w; x += 2) { let s = 0; for (let j = -R; j <= R; j += 2) for (let i = -R; i <= R; i += 2) s += Math.min(6e4, lum(data, ((y + j) * w + ((x + i + w) % w)) * 3)); if (s > best) { best = s; bx = x; by = y; } }
  const c0 = pixelDir(bx, by, w, h); const dir = [0, 0, 0];
  const solid = (y) => (2 * Math.PI / w) * (Math.PI / h) * Math.cos((0.5 - (y + 0.5) / h) * Math.PI);
  const near = (deg) => { const l = []; const cd = Math.cos(deg * Math.PI / 180); for (let y = Math.max(0, by - 200); y < Math.min(h, by + 200); y++) for (let x = 0; x < w; x++) { const d = pixelDir(x, y, w, h); if (d[0] * c0[0] + d[1] * c0[1] + d[2] * c0[2] > cd) l.push([x, y, d]); } return l; };
  for (const [x, y, d] of near(3)) { const L = lum(data, (y * w + x) * 3) ** 2; for (let k = 0; k < 3; k++) dir[k] += d[k] * L; }
  const len = Math.hypot(...dir); for (let k = 0; k < 3; k++) dir[k] /= len;
  // Everything above the surrounding glow level counts as sun and is moved into the directional light.
  const ring = near(8).map(([x, y]) => lum(data, (y * w + x) * 3)).sort((a, b) => a - b); const cap = Math.max(1, ring[Math.floor(ring.length * 0.9)] * 1.5);
  const E = [0, 0, 0];
  for (const [x, y] of near(8)) { const o = (y * w + x) * 3, L = lum(data, o); if (L <= cap) continue; const f = cap / L, sa = solid(y); for (let k = 0; k < 3; k++) { E[k] += data[o + k] * (1 - f) * sa; data[o + k] *= f; } }
  if (below) mirror(env, below);
  const amb = [0, 0, 0], low = [0, 0, 0]; for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) { const s = solid(y) * 16, o = (y * w + x) * 3, t = y < h / 2 ? amb : low; for (let k = 0; k < 3; k++) t[k] += data[o + k] * s / (2 * Math.PI); }
  writeHDR(out + '.hdr', env);
  const big = readHDR(file8k); if (below) mirror(big, below);
  // Background scale: a high percentile maps to white, so clouds and dark skies keep their detail and only the sun clips.
  const sample = []; for (let y = 0; y < big.h / 2; y += 6) for (let x = 0; x < big.w; x += 6) sample.push(Math.max(big.data[(y * big.w + x) * 3], big.data[(y * big.w + x) * 3 + 1], big.data[(y * big.w + x) * 3 + 2]));
  sample.sort((a, b) => a - b); const scale = +Math.max(0.05, sample[Math.floor(sample.length * whitePercentile)]).toFixed(3);
  const px = Buffer.alloc(big.w * big.h * 3); let seed = 1; const enc = new Uint8Array(65536); const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
  for (let i = 0; i < px.length; i++) { const v = Math.min(1, big.data[i] / scale); const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055; px[i] = Math.min(255, s * 255 + rnd()); }
  const img = () => sharp(px, { raw: { width: big.w, height: big.h, channels: 3 }, limitInputPixels: false });
  await img().jpeg({ quality: 88, chromaSubsampling: '4:4:4', mozjpeg: true }).toFile(out + '_8k.jpg');
  await img().resize(4096, 2048).jpeg({ quality: 92, chromaSubsampling: '4:4:4', mozjpeg: true }).toFile(out + '_4k.jpg');
  const m = Math.max(...E, 1e-6);
  return { bgScale: scale, sun: { dir: dir.map((v) => +v.toFixed(4)), elevation: +Math.asin(dir[1]).toFixed(4), azimuth: +Math.atan2(-dir[0], -dir[2]).toFixed(4), color: E.map((v) => +(v / m).toFixed(3)), irradiance: +m.toFixed(3) }, ambientUp: amb.map((v) => +v.toFixed(3)), ambientDown: low.map((v) => +v.toFixed(3)) };
}

/**
 * Replaces everything under the horizon with haze: a blurred reflection of the sky near the horizon that turns
 * into the average horizon colour times k further down. Players look down a lot, so this must look like open air.
 */
function mirror({ w, h, data }, k, from = 0.503) {
  const y0 = Math.floor(h * from), row = new Float32Array(w * 3); const L = [];
  for (let y = 0; y < y0; y += 8) for (let x = 0; x < w; x += 8) L.push(lum(data, (y * w + x) * 3));
  const cap = L.sort((a, b) => a - b)[Math.floor(L.length * 0.93)]; const at = (y, x, c) => { const o = (y * w + (((x % w) + w) % w)) * 3; return data[o + c] * Math.min(1, cap / Math.max(1e-9, lum(data, o))); };
  const haze = [0, 0, 0]; let n = 0; for (let y = Math.floor(h * 0.44); y < h * 0.49; y += 2) for (let x = 0; x < w; x += 4) { for (let c = 0; c < 3; c++) haze[c] += at(y, x, c); n++; } for (let c = 0; c < 3; c++) haze[c] *= k / n;
  const out = [];
  for (let y = y0; y < h; y++) {
    const src = Math.max(0, 2 * y0 - 1 - y), t = (y - y0) / (h - y0), r = Math.max(2, Math.floor(w * (0.006 + 0.3 * t))), f = 0.1 + 0.9 * Math.min(1, t * 2.6);
    for (let c = 0; c < 3; c++) { let q = 0; for (let j = -r; j <= r; j++) q += at(src, j, c); for (let x = 0; x < w; x++) { const v = q / (2 * r + 1); row[x * 3 + c] = v + (haze[c] - v) * f; q += at(src, x + r + 1, c) - at(src, x - r, c); } }
    out.push(row.slice());
  }
  out.forEach((q, j) => data.set(q, (y0 + j) * w * 3));
}
