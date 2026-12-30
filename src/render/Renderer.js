import * as THREE from 'three';
import { patchChunks } from './chunks.js';
import { G, LAYER, toColor } from './globals.js';
import { NoiseTextures } from './noise.js';
import { Sky } from './sky.js';
import { SunShadows } from './shadows.js';
import { Materials } from './materials.js';
import { PlanarReflections } from './reflections.js';
import { Effects } from './fx.js';
import { Post } from './post.js';
import { Cover } from './cover.js';
import { WarmUp } from './warmup.js';
import { GpuTimer, AutoResolution, resolveQuality } from './quality.js';

patchChunks(); // before any material can compile

const DEFAULT_ENV = {
  exposure: 1, ambient: 1,
  sun: { azimuth: 0.7, elevation: 0.65, color: '#fff1dc', intensity: 4 },
  fog: { color: '#a9c6df', density: 0.0007, heightFalloff: 0.004, base: 0 },
  godRays: 0.7, bloom: 0.5, grade: {}, precipitation: null,
};
/** Largest internal image: 4K displays would otherwise ask four times as much of the GPU as 1080p. */
const MAX_PIXELS = [1920 * 1080, 1920 * 1080, 1920 * 1080, 2560 * 1440];

/**
 * Owns the WebGL context and draws a frame: shadows, planar reflection, world, occlusion, effects,
 * atmosphere and post. Settings apply live; see quality.js for what each preset means.
 */
export class Renderer {
  constructor({ canvas, getSettings, bus }) {
    this.canvas = canvas; this.getSettings = getSettings; this.bus = bus;
    const webgl = this.webgl = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    this.renderer = webgl;
    webgl.toneMapping = THREE.NoToneMapping;       // done in post, in HDR
    webgl.outputColorSpace = THREE.LinearSRGBColorSpace; // post writes display-encoded values itself
    webgl.autoClear = false;
    webgl.info.autoReset = false;
    webgl.setClearColor(0x000000, 1);
    webgl.setPixelRatio(1);
    webgl.shadowMap.enabled = true;
    webgl.shadowMap.type = THREE.PCFShadowMap;
    webgl.shadowMap.autoUpdate = false;
    webgl.debug.checkShaderErrors = !!import.meta.env?.DEV;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xffffff, 0.001); // switches fog on; the maths lives in chunks.js
    this.camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.25, 6000);
    this.scene.add(this.camera);
    this.time = 0;
    this.stats = { fps: 60, frameMs: 16.7, gpuMs: 0, cpuMs: 0, renderScale: 1, calls: 0, triangles: 0, width: 0, height: 0 };

    this.noise = new NoiseTextures(webgl);
    G.skNoise.value = this.noise.noise;
    this.cover = new Cover(webgl);
    this.shadows = new SunShadows(this.scene);
    this.sky = new Sky(webgl, this.scene);
    this.materials = new Materials();
    this.reflections = new PlanarReflections(webgl, this.scene);
    this.fx = new Effects({ scene: this.scene, materials: this.materials, reflections: this.reflections, noise: this.noise, wind: G.skWind.value });
    this.timer = new GpuTimer(webgl.getContext());
    this.auto = new AutoResolution();
    this.post = new Post({ webgl, scene: this.scene, camera: this.camera, shadows: this.shadows, timer: this.timer });
    this.post.hasSea = () => this.fx.hasSea;
    this.speedLines = this.fx.createParticles({ type: 'wind' });
    this.speedLines.keep = true;
    this.scene.add(this.speedLines.object3D);
    this.precipitation = null;
    this.course = null;
    this.sunColor = new THREE.Color();
    this.scale = 1; this.lost = false;
    this.preparing = false; // while a course is being prepared nothing else may draw: that would wait for unfinished shaders
    this.warmth = new WarmUp(this, (dt, view) => { this.warming = true; try { this.#draw(dt, view); } finally { this.warming = false; } });

    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => this.#restore());
    this.applySettings();
    this.setEnvironment(DEFAULT_ENV, null);
    this.resize();
  }

  /** Attaches a course's group and applies its EnvDef. null removes the current course and frees its effects. */
  setCourse(course) {
    if (this.course) { this.course.group.removeFromParent(); this.course = null; }
    if (!course) {
      this.fx.disposeAll(new Set([this.speedLines]));
      this.reflections.reset();
      this.precipitation = null;
      this.cover.clear();
      this.webgl.renderLists.dispose();
      return;
    }
    this.course = course;
    this.scene.add(course.group);
    this.materials.adopt(this.scene);
    // A light that only some passes see makes three.js choose every shader again, twice per frame
    course.group.traverse((o) => { if (o.isLight) o.layers.enableAll(); });
    const env = course.def.env ?? DEFAULT_ENV;
    let hdri = null, background = null;
    if (env.hdri && course.assets) {
      try { hdri = course.assets.hdri(env.hdri); background = course.assets.background?.(env.hdri) ?? null; } catch (err) { console.warn(`Sky "${env.hdri}" is not available, painting one instead: ${err.message}`); }
    }
    this.setEnvironment(env, hdri, background);
    this.#buildCover();
  }

  /** Rain and snow stop at roofs. */
  #buildCover() { this.cover.build(this.precipitation ? this.course : null); }

  /** Applies an EnvDef. Sun values the course leaves out come from the sky's own measured sun. */
  setEnvironment(env, hdri = null, background = null) {
    const m = hdri?.userData?.sun;
    const measured = m ? { azimuth: m.azimuth + (env.hdriRotation ?? 0), elevation: m.elevation, color: m.color, intensity: m.irradiance } : null;
    env = { ...DEFAULT_ENV, ...env, sun: { ...DEFAULT_ENV.sun, ...measured, ...env.sun }, fog: { ...DEFAULT_ENV.fog, ...env.fog } };
    this.env = env; this.hdri = hdri; this.background = background;
    const f = env.fog;
    G.skFog.value.set(f.density, f.heightFalloff, f.base, f.skyMix ?? 0.6);
    toColor(f.color, G.skFogColor.value);
    G.skFogOpt.value.set(f.max ?? 0.97, f.sunGlow ?? 0.35);
    toColor(env.sun.color, this.sunColor);
    G.skSunColor.value.copy(this.sunColor).multiplyScalar(env.sun.intensity);
    const dir = this.sky.setEnv(env, hdri, background);
    this.shadows.setSun(dir, this.sunColor, env.sun.intensity);
    G.skSunDir.value.copy(this.shadows.sunDir);
    this.scene.environment = this.sky.envRT.texture;
    const ambient = typeof env.ambient === 'number' ? env.ambient : env.ambient?.intensity ?? 1;
    this.scene.environmentIntensity = ambient;
    const cs = env.cloudShadows ?? 0;
    G.skCloud.value.set(1 / 900, typeof cs === 'number' ? cs : cs.strength ?? 0.5, 900, cs.threshold ?? 0.5);
    const w = env.wind ?? {};
    const wd = w.dir ?? [0.8, 0.6], wl = Math.hypot(wd[0], wd[1]) || 1;
    G.skWind.value.set(wd[0] / wl, wd[1] / wl, w.strength ?? 1, w.gust ?? 0.5);
    G.skWeather.value.set(env.wetness ?? (env.precipitation === 'rain' ? 0.55 : 0), 0);
    this.fx.bursts.setDebris(env.debris);
    this.post.setGrade(env);
    this.precipitation?.dispose();
    this.precipitation = env.precipitation ? this.fx.createParticles({ type: env.precipitation, amount: env.precipitationAmount ?? 1 }) : null;
    if (this.precipitation) this.scene.add(this.precipitation.object3D);
    this.post.resetHistory();
  }

  applySettings() {
    const q = this.quality = resolveQuality(this.getSettings());
    this.shadows.setLevel(q.shadows);
    this.materials.setSss(q.sss);
    this.fx.setParticles(q.particles);
    this.reflections.enabled = q.reflections;
    this.reflections.scale = q.reflectionScale;
    this.post.setOptions({
      ao: q.ao, aoHalf: q.aoHalf, aoSamples: q.aoSamples, volumetrics: q.volumetrics, volSteps: q.volSteps,
      motionBlur: q.motionBlur, mbStrength: q.mbStrength, mbTaps: q.mbTaps, bloom: q.bloom, antialias: q.antialias,
    });
    if (this.auto.scale > q.maxScale || !q.autoResolution) this.auto.scale = q.maxScale;
    if (this.stats.width) this.resize();
  }

  resize() {
    const { canvas } = this, dpr = globalThis.devicePixelRatio || 1;
    let w = Math.max(16, Math.round((canvas.clientWidth || canvas.width || 1280) * dpr)), h = Math.max(16, Math.round((canvas.clientHeight || canvas.height || 720) * dpr));
    const cap = Math.min(1, Math.sqrt(MAX_PIXELS[this.quality.tier] / (w * h)));
    this.outW = w; this.outH = h; this.capScale = cap;
    if (canvas.width !== w || canvas.height !== h) this.webgl.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.#applyScale(this.auto.scale);
  }

  #applyScale(scale) {
    this.scale = scale;
    const k = scale * this.capScale;
    const full = k > 0.995;
    const w = full ? this.outW : Math.round((this.outW * k) / 2) * 2, h = full ? this.outH : Math.round((this.outH * k) / 2) * 2;
    this.post.setSize(w, h, this.outW, this.outH);
    this.reflections.resize(w, h);
    this.stats.renderScale = scale; this.stats.width = w; this.stats.height = h;
  }

  /** @param {number} dt seconds since the last frame, 0 while paused @param {object|null} view FlightState */
  render(dt, view = null) {
    if (!this.lost && !this.preparing) this.#draw(dt, view);
  }

  #draw(dt, view) {
    const t0 = performance.now(), s = this.stats, { webgl, camera } = this;
    if (this.lastT) {
      const ms = Math.min(t0 - this.lastT, 250);
      s.frameMs += (ms - s.frameMs) * 0.06; s.fps = 1000 / s.frameMs;
    }
    this.lastT = t0;
    s.gpuMs = this.timer.profile ? Object.values(this.timer.passes).reduce((a, p) => a + p.ms, 0) : this.timer.frameMs;
    const q = this.quality;
    if (this.timer.samples > 20 || !this.timer.available) {
      const scale = this.auto.update(dt, this.timer.frameMs, s.frameMs, q.autoResolution, q.maxScale, s.cpuMs);
      if (Math.abs(scale - this.scale) > 0.001) { this.#applyScale(scale); this.timer.samples = 0; }
    }
    this.time += dt;
    G.skTime.value = this.time;
    webgl.info.reset();
    this.timer.frameBegin();
    camera.updateMatrixWorld();

    const speed = view?.speed ?? 0, m = this.speedLines.material.uniforms;
    const fast = THREE.MathUtils.smoothstep(speed, 22, 70) * (view?.boosting ? 1.25 : 1);
    m.uLook.value.z = 0.07 + 0.42 * fast; m.uLook.value.y = 0.012 + 0.030 * fast; m.uLevel.value = 0.25 + 0.75 * fast;
    this.fx.update(dt, this.time, camera);
    const shown = this.warming ? this.#showEverything() : null;
    this.scene.updateMatrixWorld();
    this.scene.matrixWorldAutoUpdate = false; // one traversal per frame, not one per pass

    // Shadow maps are drawn by the first render call that sees needsUpdate
    if (this.shadows.update(camera)) {
      this.timer.begin('shadows');
      webgl.shadowMap.needsUpdate = true;
      this.#drawShadows();
      this.timer.end();
    }
    if (this.reflections.surfaces.size) {
      this.timer.begin('reflection');
      this.reflections.render(camera);
      this.timer.end();
    }
    this.post.render(dt, view);
    this.scene.matrixWorldAutoUpdate = true;
    shown?.();
    this.timer.frameEnd();
    s.calls = webgl.info.render.calls; s.triangles = webgl.info.render.triangles;
    s.cpuMs += (performance.now() - t0 - s.cpuMs) * 0.06;
  }

  #drawShadows() {
    // Rendering with an empty layer mask for the main camera updates only the shadow maps, on their own timer
    const { webgl, camera } = this;
    this.shadowCam ??= camera.clone();
    const c = this.shadowCam;
    c.position.copy(camera.position); c.quaternion.copy(camera.quaternion); c.updateMatrixWorld();
    c.layers.set(LAYER.WORLD); c.layers.enable(LAYER.DETAIL);
    // The camera frustum is irrelevant to shadow culling, so point it at nothing to skip the colour pass
    c.projectionMatrix.makeOrthographic(1e7, 1e7 + 1, 1e7 + 1, 1e7, 0, 1); c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    this.sky.mesh.visible = false;
    webgl.setRenderTarget(this.post.hdr);
    webgl.render(this.scene, c);
    this.sky.mesh.visible = true;
  }

  /**
   * Compiles every shader and hands over every texture and mesh the course needs, so nothing stutters in play (see warmup.js).
   * The page keeps running meanwhile, but render() draws nothing until this is done.
   */
  async warmUp(onProgress) {
    if (this.lost) return;
    this.preparing = true;
    try { await this.warmth.run(onProgress); } catch (err) { console.warn('Warm-up', err); } finally { this.preparing = false; }
    this.auto.cool = Math.max(this.auto.cool, 90);
    this.timer.reset(); this.lastT = 0;
    this.shadows.invalidate(); this.post.resetHistory();
  }

  /** Resolves once frames come smoothly (or after `within` ms at the latest, so that a slow machine is never kept waiting). */
  settled(frames, within) { return this.warmth.settled(frames, within); }

  /**
   * For one warm-up frame: draws hidden effects, unused levels of detail and everything off screen. Must be undone in the same
   * frame, because the course may switch levels of detail as soon as other code runs. @returns {() => void} undo
   */
  #showEverything() {
    const hidden = [], culled = [];
    this.scene.traverse((o) => {
      if (!o.visible) { hidden.push(o); o.visible = true; }
      if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; }
    });
    return () => { for (const o of hidden) o.visible = false; for (const o of culled) o.frustumCulled = true; };
  }

  #restore() {
    // three.js re-uploads geometry, textures and programs by itself; generated textures must be redrawn
    this.lost = false;
    this.timer.restore(this.webgl.getContext());
    this.noise.generate();
    this.sky.restore();
    this.shadows.invalidate();
    this.post.resetHistory();
    this.setEnvironment(this.env, this.hdri, this.background);
    this.#buildCover();
  }

  dispose() {
    this.setCourse(null); this.fx.disposeAll(); this.post.dispose(); this.reflections.dispose(); this.cover.dispose();
    this.sky.dispose(); this.noise.dispose(); this.webgl.dispose();
  }
}
