import * as THREE from 'three';
import { breathe } from '../assets/slices.js';

const SLICE = 10; // ms of work before the browser may draw the loading screen again
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Gets a course ready so that nothing is prepared during play, while the page stays responsive:
 *  1. geometry goes to the graphics card in small portions;
 *  2. one rehearsed frame, with everything visible and nothing drawn, shows which shaders every pass will use (shadows, reflection,
 *     world, clouds, effects, occlusion, post). They are compiled together in the background, and nothing is drawn until they are done;
 *  3. then all of it is really drawn once, again in small portions, because drivers finish some work at the first draw.
 */
export class WarmUp {
  /** @param {import('./Renderer.js').Renderer} owner  @param {(dt:number, view:null) => void} draw draws one frame with nothing culled */
  constructor(owner, draw) {
    this.owner = owner; this.draw = draw;
    this.kept = new WeakSet(); // programs held on to, so that a course seen before starts at once
    this.camera = new THREE.PerspectiveCamera(); this.camera.layers.enableAll();
  }

  async run(onProgress = () => {}) {
    const { webgl, scene } = this.owner, times = [performance.now()], lap = () => times.push(performance.now());
    scene.updateMatrixWorld();
    await this.#geometry((p) => onProgress(p * 0.1)); lap();
    const jobs = this.#rehearse();
    await this.#compile(jobs); lap();
    await this.#compiled((p) => onProgress(0.1 + p * 0.7)); lap();
    const { length } = webgl.info.programs;
    await this.#drawAll((p) => onProgress(0.8 + p * 0.2)); lap();
    this.timing = Object.fromEntries(['geometry', 'compile', 'wait', 'draw'].map((k, i) => [k, Math.round(times[i + 1] - times[i])])); // ms, for reports
    this.missed = webgl.info.programs.slice(length).map((p) => p.name); // shaders the rehearsal did not foresee; tests/render-start.mjs shows them
    for (const { material, copy } of jobs) {
      // Hand-written shaders get a new number with every new material, so an old program would never be found again
      if (!material.isShaderMaterial) for (const p of webgl.properties.get(material).programs?.values() ?? []) if (!this.kept.has(p)) { this.kept.add(p); p.usedTimes++; }
      if (copy) material.dispose();
    }
  }

  /** Runs `fn` with three's one draw function replaced. */
  #instead(draw, fn) {
    const { webgl } = this.owner, real = webgl.renderBufferDirect;
    webgl.renderBufferDirect = (...a) => draw(real, a);
    try { fn(); } finally { webgl.renderBufferDirect = real; }
  }

  async #geometry(onProgress) {
    const { webgl, scene, post } = this.owner, meshes = [];
    scene.traverse((o) => { if (o.geometry) meshes.push(o); });
    for (let i = 0; i < meshes.length;) {
      const end = performance.now() + SLICE;
      webgl.setRenderTarget(post.hdr);
      this.#instead(() => {}, () => {
        while (i < meshes.length && performance.now() < end) {
          const o = meshes[i++], { visible, frustumCulled, children } = o;
          o.visible = true; o.frustumCulled = false; o.children = NONE; // just this one, wherever it is
          try { webgl.render(o, this.camera); } finally { o.visible = visible; o.frustumCulled = frustumCulled; o.children = children; }
        }
      });
      onProgress(i / meshes.length);
      await breathe();
    }
    webgl.renderLists.dispose();
  }

  /** One frame that draws nothing and writes down which material every pass draws which kind of object with. */
  #rehearse() {
    const { scene } = this.owner, jobs = new Map(), copies = new Map();
    const add = (root, material, object, copy = false) => {
      const g = object.geometry, key = `${material.uuid}|${object.type}|${!!object.isInstancedMesh}|${!!object.isSkinnedMesh}|${!!object.instanceColor}|${Object.keys(g.attributes)}|${g.attributes.color?.itemSize}`;
      if (!jobs.has(key)) jobs.set(key, { root, material, object, copy });
    };
    scene.traverse((o) => { if (o.geometry && o.material) for (const m of [o.material].flat()) add(scene, m, o); });
    this.#instead((_, [, root, , material, object]) => {
      if (root === scene) return;
      const shared = root === null && !Object.hasOwn(material, 'onBeforeCompile'); // three's own shadow material: one object, changed for every mesh
      if (shared) {
        const look = [material.type, material.side, material.alphaTest > 0, material.map?.channel, material.alphaMap?.channel].join('|');
        if (!copies.has(look)) copies.set(look, material.clone());
        material = copies.get(look);
      }
      add(root, material, object, shared);
    }, () => { this.owner.shadows.invalidate(); this.draw(0, null); });
    return [...jobs.values()];
  }

  /** Starts every compilation; the browser works on them in parallel, in the background. */
  async #compile(jobs) {
    const { webgl, scene, camera, post } = this.owner, { fog, environment } = scene, layers = camera.layers.mask;
    for (let i = 0; i < jobs.length;) {
      const end = performance.now() + SLICE;
      webgl.setRenderTarget(post.hdr);
      camera.layers.enableAll(); // lights of every layer, as in play
      while (i < jobs.length && performance.now() < end) {
        const j = jobs[i++], shadow = j.root === null;
        // Shadow maps are drawn without fog or surroundings, which is part of what identifies a shader
        if (shadow) scene.fog = scene.environment = null;
        try { webgl.compile(cast(j), camera, shadow ? scene : j.root); } finally { scene.fog = fog; scene.environment = environment; }
      }
      camera.layers.mask = layers;
      webgl.getContext().flush();
      await breathe();
    }
  }

  async #compiled(onProgress) {
    const { webgl } = this.owner, gl = webgl.getContext(), waiting = new Set(webgl.info.programs), total = waiting.size;
    gl.flush();
    while (!gl.isContextLost()) {
      for (const p of waiting) if (!p.program || p.isReady()) waiting.delete(p);
      onProgress(1 - waiting.size / Math.max(1, total));
      if (!waiting.size) return;
      await wait(12);
    }
  }

  /** Draws every object in every pass once. Each round is a full frame that skips what was drawn before and stops when time is up. */
  async #drawAll(onProgress) {
    const { webgl, shadows } = this.owner, done = new Set();
    for (let round = 0; round < 40; round++) {
      const end = performance.now() + SLICE * 2.5; // the walk through the scene alone takes a while
      let left = 0, fresh = 0;
      this.#instead((real, a) => {
        const target = webgl.getRenderTarget(), key = `${a[4].id}|${a[3].id}|${target?.texture.id}|${a[5]?.start}`;
        if (a[1]?.isScene || a[1] === null) {
          if (done.has(key)) return;
          if (fresh > 0 && performance.now() > end) { left++; return; }
          done.add(key); fresh++;
        }
        real.apply(webgl, a);
      }, () => { shadows.invalidate(); this.draw(0, null); });
      onProgress(done.size / (done.size + left));
      await this.finished();
      if (!left) return;
    }
  }

  /** Resolves when the graphics card has caught up, without blocking the page as readPixels or finish would. */
  async finished() {
    const gl = this.owner.webgl.getContext(), fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    for (let i = 0; i < 500 && fence && !gl.isContextLost(); i++) {
      await wait(1);
      const s = gl.getSyncParameter(fence, gl.SYNC_STATUS);
      if (s === gl.SIGNALED) break;
    }
    if (fence) gl.deleteSync(fence);
  }

  /** Resolves after `frames` smooth frames in a row, or after `within` ms on a machine that cannot manage that. */
  settled(frames = 5, within = 700) {
    return new Promise((resolve) => {
      let last = 0, good = 0; const start = performance.now();
      const tick = (now) => {
        good = last && now - last < 25 ? good + 1 : 0; last = now;
        if (good >= frames || now - start > within) resolve(good >= frames); else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }
}

const NONE = [];
/** All that webgl.compile() asks of a scene, for one object with a material that need not be its own. */
const cast = ({ object, material }) => ({ traverse: (fn) => fn(Object.create(object, { material: { value: material } })), traverseVisible() {} });
