import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { readHdr } from './hdr.js';
import { breathe } from './slices.js';
import { Uploader } from './upload.js';

// The dev server lists public/ only at startup, so in development files are read from their real path: newly built
// assets then work without a restart. Production builds use the normal public URL.
const BASE = import.meta.env?.DEV ? new URL('/public/assets/', location.origin).href : new URL(`${import.meta.env?.BASE_URL ?? './'}assets/`, document.baseURI).href;
const PARALLEL = 6;

/**
 * Loads models, texture sets and skies listed in public/assets/manifest.json.
 *
 *   await assets.load(['boulder-blocky', 'grass', 'sky-cloud-gardens'], (p) => bar.set(p));
 *   assets.model('boulder-blocky').lods[0].parts   // [{ geometry, material }]
 *
 * Everything returned here is shared and owned by the manager: clone a material before changing it, and
 * never dispose it yourself. unload(ids) frees what no other loaded id still uses.
 */
export class AssetManager {
  #manifest = null;
  #entries = new Map(); // id -> { value, urls:Set }
  #pending = new Map(); // id -> Promise
  #textures = new Map(); // key -> { promise, texture, refs }
  #decoding = 0; #waiting = [];
  #gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

  constructor({ renderer = null } = {}) {
    this.renderer = renderer;
    this.uploader = renderer?.initTexture ? new Uploader(renderer) : null;
    this.anisotropy = Math.min(8, renderer?.capabilities.getMaxAnisotropy() ?? 8);
    /** Estimated GPU memory of everything loaded: textures with mipmaps, skies and geometry. */
    this.stats = { gpuBytes: 0 };
  }

  /** The parsed manifest (sizes, LOD distances, sun directions, suggested uses). */
  async manifest() {
    this.#manifest ??= fetchRetry(`${BASE}manifest.json`, null, 'no-cache').then((b) => new Response(b).json());
    try { return await this.#manifest; } catch (e) { this.#manifest = null; throw e; }
  }

  /**
   * Loads any mix of ids. onProgress gets 0..1 by downloaded bytes (the last few percent are decoding and upload).
   * One failing asset rejects with an error naming it; assets already loaded stay available.
   */
  async load(ids, onProgress = () => {}, { background = '4k' } = {}) {
    const m = await this.manifest();
    const wanted = [...new Set(ids)];
    const unknown = wanted.filter((id) => !find(m, id));
    if (unknown.length) throw new Error(`Unknown asset: ${unknown.join(', ')}`);
    const files = new Map();
    for (const id of wanted) if (!this.#entries.has(id)) for (const f of filesOf(find(m, id), background)) files.set(f, m.sizes[f] ?? 1);
    const total = [...files.values()].reduce((s, v) => s + v, 0) || 1;
    const seen = new Map(); let last = 0;
    const report = (file, bytes) => {
      if (!files.has(file)) return;
      seen.set(file, Math.min(bytes, files.get(file)));
      let s = 0; for (const v of seen.values()) s += v;
      const p = Math.min(0.96, (s / total) * 0.96);
      if (p > last) { last = p; onProgress(p); }
    };
    onProgress(0);
    const errors = [];
    await Promise.all(wanted.map((id) => this.#loadOne(id, m, report, background).catch((e) => errors.push(`${id}: ${e.message}`))));
    if (errors.length) throw new Error(`Could not load ${errors.length} asset(s). ${errors.join('; ')}`);
    onProgress(1);
  }

  isLoaded(id) { return this.#entries.has(id); }

  /** @returns {{ lods: {parts:{geometry:THREE.BufferGeometry, material:THREE.MeshStandardMaterial}[], distance:number}[], collider:THREE.BufferGeometry|null, size:THREE.Vector3, info:object }} */
  model(id) { return this.#get(id, 'model'); }

  /** Rigged model: a fresh clone with its own skeleton. */
  gltf(id) {
    const { scene, animations, info } = this.#get(id, 'gltf');
    return { scene: cloneSkinned(scene), animations, info };
  }

  /** @returns {{ map, normalMap, armMap, emissiveMap?, mips?, alphaTest?, tile:number }} tiling PBR set; armMap = AO, roughness, metalness in R, G, B. */
  textureSet(id) { return this.#get(id, 'textures'); }

  /** Lighting environment (linear, sun disc removed) with .userData = { sun, bgScale, ambientUp, ambientDown }. */
  hdri(id) { return this.#get(id, 'hdri').env; }

  /** Sharp sky image (sRGB). Linear radiance = texel * info.bgScale. */
  background(id) { const e = this.#get(id, 'hdri'); return { texture: e.background, info: e.info }; }

  unload(ids) {
    for (const id of ids) {
      const e = this.#entries.get(id);
      if (!e) continue;
      this.#entries.delete(id);
      e.dispose();
      for (const key of e.textures) this.#release(key);
    }
  }

  dispose() {
    this.unload([...this.#entries.keys()]);
  }

  // ------------------------------------------------------------------ internals

  #get(id, type) {
    const e = this.#entries.get(id);
    if (!e) throw new Error(`Asset "${id}" is not loaded`);
    if (e.type !== type) throw new Error(`Asset "${id}" is a ${e.type}, not a ${type}`);
    return e.value;
  }

  #loadOne(id, m, report, background) {
    if (this.#entries.has(id)) return Promise.resolve();
    if (!this.#pending.has(id)) {
      const textures = [];
      const type = m.hdris[id] ? 'hdri' : m.textures[id] ? 'textures' : m.models[id].rigged ? 'gltf' : 'model';
      const info = find(m, id);
      const job = this[`_${type}`](info, { report, background, tex: (file, o) => { const k = textureKey(file, o); textures.push(k); return this.#texture(k, file, o, report); } })
        .then(({ value, dispose }) => { this.#entries.set(id, { type, value, dispose, textures, info }); })
        .catch((e) => { for (const k of textures) this.#release(k); throw e; })
        .finally(() => this.#pending.delete(id));
      this.#pending.set(id, job);
    }
    return this.#pending.get(id);
  }

  async _model(info, { report, tex }) {
    const [buf, col, mats] = await Promise.all([
      fetchRetry(BASE + info.file, (n) => report(info.file, n)),
      info.collider ? fetchRetry(BASE + info.collider, (n) => report(info.collider, n)) : null,
      this.#materials(info, tex),
    ]);
    const gltf = await this.#gltf.parseAsync(buf, '');
    await breathe(); // models arrive in bunches; unpack them one at a time
    const lods = info.lodDistances.map((distance) => ({ distance, parts: [] }));
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const [, level, name] = o.userData.name?.match(/^lod(\d):(.*)$/) ?? o.name.match(/^lod(\d)(.*)$/);
      const geometry = plainGeometry(o.geometry, o.matrixWorld);
      o.geometry.dispose(); o.material.dispose();
      const material = mats.get(name) ?? mats.get(o.material.name);
      if (!material) throw new Error(`material "${name}" missing`);
      lods[level].parts.push({ geometry, material });
    });
    const collider = col ? readCollider(col) : null;
    const value = { lods, collider, size: new THREE.Vector3(...info.size), info };
    const bytes = lods.flatMap((l) => l.parts).reduce((n, p) => n + geometryBytes(p.geometry), 0);
    this.stats.gpuBytes += bytes;
    const dispose = () => {
      this.stats.gpuBytes -= bytes;
      for (const l of lods) for (const p of l.parts) p.geometry.dispose();
      collider?.dispose();
      for (const mat of mats.values()) mat.dispose();
    };
    return { value, dispose };
  }

  async #materials(info, tex) {
    const out = new Map();
    await Promise.all(Object.entries(info.materials).map(async ([name, m]) => {
      const clamp = !!m.mips && !m.repeat;
      const [map, normalMap, arm, emissiveMap] = await Promise.all([
        m.color ? tex(m.color, { srgb: true, mips: m.mips, clamp }) : null,
        m.normal ? tex(m.normal, { clamp }) : null,
        m.arm ? tex(m.arm, { clamp }) : null,
        m.emissive ? tex(m.emissive, { srgb: true, clamp }) : null,
      ]);
      const mat = new THREE.MeshStandardMaterial({ name, map, normalMap, aoMap: arm, roughnessMap: arm, metalnessMap: arm, emissiveMap });
      mat.roughness = m.params?.roughness ?? 1; mat.metalness = m.params?.metalness ?? (arm ? 1 : 0);
      if (m.params?.color) mat.color.setRGB(...m.params.color);
      if (emissiveMap) mat.emissive.set(0xffffff);
      if (m.glow) { mat.emissive.setRGB(...m.glow.color); mat.emissiveIntensity = m.glow.intensity; }
      if (m.alphaTest) { mat.alphaTest = m.alphaTest; mat.alphaToCoverage = false; }
      if (m.doubleSided) mat.side = THREE.DoubleSide;
      mat.userData = { foliage: !!m.foliage, asset: name };
      out.set(name, mat);
    }));
    return out;
  }

  async _textures(info, { tex }) {
    const [map, normalMap, armMap, emissiveMap] = await Promise.all([
      tex(info.color, { srgb: true, mips: info.mips }), tex(info.normal, {}), tex(info.arm, {}),
      info.emissive ? tex(info.emissive, { srgb: true }) : null,
    ]);
    const value = { map, normalMap, armMap, tile: info.tile, info };
    if (emissiveMap) value.emissiveMap = emissiveMap;
    if (info.alphaTest) value.alphaTest = info.alphaTest;
    return { value, dispose() {} };
  }

  async _hdri(info, { report, tex, background }) {
    const [buf, bg] = await Promise.all([
      fetchRetry(BASE + info.file, (n) => report(info.file, n)),
      tex(info.background[background] ?? info.background['4k'], { srgb: true, equirect: true }),
    ]);
    const d = await readHdr(buf);
    const env = new THREE.DataTexture(d.data, d.width, d.height, THREE.RGBAFormat, THREE.HalfFloatType);
    env.mapping = THREE.EquirectangularReflectionMapping;
    env.colorSpace = THREE.LinearSRGBColorSpace;
    env.minFilter = env.magFilter = THREE.LinearFilter;
    env.wrapS = THREE.RepeatWrapping; env.flipY = false; env.generateMipmaps = false; env.needsUpdate = true;
    env.userData = { sun: info.sun, bgScale: info.bgScale, ambientUp: info.ambientUp, ambientDown: info.ambientDown };
    this.stats.gpuBytes += d.width * d.height * 8;
    await this.uploader?.upload(env);
    return { value: { env, background: bg, info }, dispose: () => { env.dispose(); this.stats.gpuBytes -= d.width * d.height * 8; } };
  }

  async _gltf(info, { report }) {
    const buf = await fetchRetry(BASE + info.file, (n) => report(info.file, n));
    const g = await this.#gltf.parseAsync(buf, '');
    const textures = new Set(); let bytes = 0;
    g.scene.traverse((o) => { if (o.isMesh) bytes += geometryBytes(o.geometry); if (o.isMesh) for (const v of Object.values(o.material)) if (v?.isTexture) { v.anisotropy = this.anisotropy; textures.add(v); } });
    for (const t of textures) bytes += (t.image.width * t.image.height * 16) / 3;
    this.stats.gpuBytes += bytes;
    return {
      value: { scene: g.scene, animations: g.animations, info },
      dispose: () => {
        this.stats.gpuBytes -= bytes;
        g.scene.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); o.skeleton?.dispose(); } });
        for (const t of textures) { t.dispose(); t.image?.close?.(); }
      },
    };
  }

  #texture(key, file, o, report) {
    let e = this.#textures.get(key);
    if (!e) {
      e = { refs: 0, texture: null, bytes: 0 };
      this.#textures.set(key, e);
      e.promise = this.#limit(async () => {
        const t = await this.#decode(file, o, report);
        e.bytes = t.image.width * t.image.height * (o.equirect ? 4 : 16 / 3);
        if (this.uploader) { if (!o.equirect) this.#freeAfterUpload(t, file, o); await this.uploader.upload(t); }
        return t;
      }).then((t) => {
        e.texture = t;
        this.stats.gpuBytes += e.bytes;
        if (e.refs <= 0) this.#free(key, e);
        return t;
      });
      e.promise.catch(() => this.#textures.delete(key));
    }
    e.refs++;
    return e.promise;
  }

  #release(key) {
    const e = this.#textures.get(key);
    if (e && --e.refs <= 0 && e.texture) this.#free(key, e);
  }

  #free(key, e) {
    this.#textures.delete(key);
    this.stats.gpuBytes -= e.bytes;
    e.texture.onUpdate = null;
    e.texture.dispose();
    closeImages(e.texture);
  }

  /** At most four textures are decoded and waiting for upload at a time, which keeps peak memory low. */
  async #limit(job) {
    if (this.#decoding >= 4) await new Promise((r) => this.#waiting.push(r)); else this.#decoding++;
    try { return await job(); } finally { const next = this.#waiting.shift(); if (next) next(); else this.#decoding--; }
  }

  /**
   * Frees the decoded copy once the GPU has it: keeping both would cost several hundred MB of RAM per course.
   * If three.js uploads the texture again (lost graphics context, changed settings), the image is decoded again.
   * Skies keep theirs: three.js converts a background only once, so a blank first frame would stay.
   */
  #freeAfterUpload(t, file, o) {
    let reloading = false;
    t.onUpdate = () => {
      if (t.source.dataReady) {
        const size = ({ width, height }) => ({ width, height }); const image = size(t.image), mipmaps = t.mipmaps.map(size);
        closeImages(t); t.source.dataReady = false; t.image = image; t.mipmaps = mipmaps;
      } else if (!reloading) {
        reloading = true;
        this.#limit(() => this.#decode(file, o, () => {})).then((n) => {
          if (!t.onUpdate) return closeImages(n); // unloaded meanwhile
          t.image = n.image; t.mipmaps = n.mipmaps; t.source.dataReady = true; t.needsUpdate = true;
        }).catch((err) => console.error(`Could not restore texture ${file}: ${err.message}`)).finally(() => { reloading = false; });
      }
    };
  }

  async #decode(file, { srgb, mips, clamp, equirect }, report) {
    const get = (f) => fetchRetry(BASE + f, (n) => report(f, n)).then((b) => new Blob([b]));
    const [blob, strip] = await Promise.all([get(file), mips ? get(mips) : null]);
    // Colours must reach the shader untouched: no premultiply, no colour profile. Row 0 is the bottom, as three.js uvs expect.
    const o = { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
    const image = await createImageBitmap(blob, o);
    const t = new THREE.Texture(image);
    t.flipY = false;
    if (strip) {
      const levels = [image]; const w0 = image.width >> 1; let y = 0;
      for (let w = w0, h = image.height >> 1; ; w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) {
        levels.push(await createImageBitmap(strip, 0, y, w, h, o));
        y += h;
        if (w === 1 && h === 1) break;
      }
      t.mipmaps = levels; t.generateMipmaps = false;
    }
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    if (equirect) {
      t.mapping = THREE.EquirectangularReflectionMapping; t.wrapS = THREE.RepeatWrapping;
      t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;
    } else {
      t.wrapS = t.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = this.anisotropy;
    }
    t.name = file; t.needsUpdate = true;
    return t;
  }
}

const closeImages = (t) => { for (const img of t.mipmaps.length ? t.mipmaps : [t.image]) img?.close?.(); };
const geometryBytes = (g) => Object.values(g.attributes).reduce((n, a) => n + a.array.byteLength, g.index?.array.byteLength ?? 0);
const find = (m, id) => m.models[id] ?? m.textures[id] ?? m.hdris[id];
const filesOf = (d, bg) => (d.background ? [d.file, d.background[bg] ?? d.background['4k']] : d.files);
const textureKey = (file, o) => `${file}|${o.srgb ? 's' : 'l'}${o.clamp ? 'c' : 'r'}`;

/** Dequantized Float32 geometry in model space, so it can be merged, instanced or raycast like any other. */
function plainGeometry(src, matrix) {
  const g = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]]) {
    const a = src.getAttribute(name); const out = new Float32Array(a.count * size);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) out[i * size + k] = a.getComponent(i, k);
    g.setAttribute(name, new THREE.BufferAttribute(out, size));
  }
  g.setIndex(new THREE.BufferAttribute(src.index.array.slice(), 1));
  g.applyMatrix4(matrix);
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

/** Reads the collider format written by tools/assets-mesh.mjs. */
export function readCollider(buffer) {
  const [nv, ni] = new Uint32Array(buffer, 0, 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buffer.slice(8, 8 + nv * 12)), 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(buffer.slice(8 + nv * 12, 8 + nv * 12 + ni * 4)), 1));
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

let active = 0; const queue = [];
/** Fetch with a parallel limit, byte progress and three attempts. */
async function fetchRetry(url, onBytes, cache = 'default') {
  if (active >= PARALLEL) await new Promise((r) => queue.push(r));
  active++;
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await fetch(url, { cache });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        if (r.headers.get('content-type')?.startsWith('text/html')) throw new Error('file not found');
        if (!onBytes || !r.body) return await r.arrayBuffer();
        const chunks = []; let n = 0;
        for (const reader = r.body.getReader(); ;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); n += value.length; onBytes(n); }
        const out = new Uint8Array(n); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
        return out.buffer;
      } catch (e) {
        if (attempt >= 3 || /HTTP 4|not found/.test(e.message)) throw new Error(`${url.replace(BASE, '')}: ${e.message}`);
        await new Promise((r) => setTimeout(r, 300 * attempt));
      }
    }
  } finally { active--; queue.shift()?.(); }
}
