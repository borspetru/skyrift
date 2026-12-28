import * as THREE from 'three';
import { G, nextRing } from './globals.js';
import { createWater, createIceFloor, createWetGround, createWaterfall } from './surfaces.js';
import { createCloudBank, createCloudSea } from './clouds.js';
import { createAmbient, createSpray, createUpdraft, BurstPool } from './particles.js';
import { createRing } from './rings.js';
import { createLightCone, Lightning } from './lights.js';

const v = new THREE.Vector3(), n = new THREE.Vector3();

/**
 * Everything animated that is not a plain mesh. Each create* returns { object3D, update(dt,t,camera), dispose() }.
 * The renderer updates every live effect itself once per frame, so authors only add object3D to their group
 * (calling update() again is harmless). setCourse(null) disposes whatever is still alive.
 */
export class Effects {
  constructor({ scene, materials, reflections, noise, wind }) {
    this.scene = scene;
    this.ctx = { materials, reflections, noise, wind, fx: this };
    this.live = new Set();
    this.particleLevel = 1;
    this.bursts = new BurstPool(noise, materials);
    this.bolts = new Lightning();
    scene.add(this.bursts.object3D, this.bursts.chunks.mesh, this.bolts.object3D);
  }

  #track(effect, opts) {
    if (opts?.auto === false) return effect; // owned by a parent effect
    // The renderer ticks effects with its own clock; a second call from a course would double their speed
    effect.tick = effect.update.bind(effect);
    effect.update = () => {};
    const dispose = effect.dispose;
    effect.dispose = () => { this.live.delete(effect); dispose(); };
    this.live.add(effect);
    return effect;
  }

  createWater(o = {}) { return this.#track(createWater(this.ctx, o)); }
  createIceFloor(o = {}) { return this.#track(createIceFloor(this.ctx, o)); }
  createWetGround(o = {}) { return this.#track(createWetGround(this.ctx, o)); }
  createWaterfall(o = {}) { return this.#track(createWaterfall(this.ctx, o)); }
  createCloudBank(o = {}) { return this.#track(createCloudBank(this.ctx, o), o); }
  /** Low, shapeless mist, e.g. over an ice floor. Same options as createCloudBank. */
  createMist(o = {}) { return this.createCloudBank({ density: 0.3, ...o, soft: o.soft ?? 1 }); }
  createCloudSea(o = {}) { return this.#track(createCloudSea(this.ctx, o)); }
  createUpdraft(o = {}) { return this.#track(createUpdraft(this.ctx, o)); }
  createLightCone(o = {}) { return this.#track(createLightCone(this.ctx, o)); }
  createRing(o = {}) { return this.#track(createRing(this.ctx, o)); }

  /** type 'spray' is a fountain at opts.pos; every other type fills the air around the camera. */
  createParticles(o = {}) {
    const type = o.type ?? 'dust';
    if (type === 'spray') return this.#track(createSpray(this.ctx, o), o);
    if (type === 'debris') return this.#track({ object3D: new THREE.Group(), update() {}, dispose() { this.object3D.removeFromParent(); } }, o); // debris only exists as bursts
    const p = createAmbient(this.ctx, type, o);
    p.ambient = true; p.setLevel(this.particleLevel);
    return this.#track(p, o);
  }

  /**
   * One-shot: 'debris' | 'dust' | 'snow' | 'spray' | 'sparks' | 'ring'.
   * Debris takes its colour and spark amount from EnvDef.debris = { color, dust, sparks (0..1) }; neutral grey rock by default.
   */
  burst(type, pos, normal, scale = 1) {
    if (Array.isArray(pos)) pos = v.set(...pos);
    if (Array.isArray(normal)) normal = n.set(...normal);
    this.bursts.spawn(type, pos, normal ?? null, G.skTime.value, scale);
  }

  /**
   * Fires a bolt. opts: { from, to, duration, charge, width, intensity (0..1, its light on sky and fog), color }. Cleans up after
   * itself. Never strobes: one smooth flash per strike, and strikes less than 0.7 s apart wait for each other or are left out.
   */
  lightning(o) {
    const bolt = this.bolts.strike(o, G.skTime.value), hit = bolt?.hit;
    return { object3D: bolt?.mesh ?? new THREE.Object3D(), update() {}, dispose() { if (bolt && bolt.hit === hit) bolt.active = false; } };
  }

  get hasSea() { for (const e of this.live) if (e.sea && e.object3D.visible) return true; return false; }

  setParticles(level) {
    this.particleLevel = [0, 0.5, 1][level] ?? 1;
    this.bursts.amount = [0.4, 1, 1.4][level] ?? 1;
    for (const e of this.live) if (e.ambient) e.setLevel(this.particleLevel);
  }

  update(dt, t, camera) {
    nextRing.w = 0;
    for (const e of this.live) {
      if (!e.object3D.parent) this.scene.add(e.object3D);
      e.tick(dt, t, camera);
    }
    this.bursts.update(t, dt);
    this.bolts.update(t, camera);
  }

  disposeAll(keep) {
    for (const e of [...this.live]) if (!keep?.has(e)) e.dispose();
    this.bolts.clear();
  }
}
