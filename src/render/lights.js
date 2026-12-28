import * as THREE from 'three';
import { G, LAYER, SK_COMMON, SK_DEPTH, toColor, toVec3 } from './globals.js';
import { FX_BLEND } from './particles.js';

const DOWN = new THREE.Vector3(0, -1, 0);
const coneGeo = (() => { const g = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true); g.translate(0, -0.5, 0); return g; })(); // 0 at the lamp, -1 at the end

/**
 * A visible beam in dusty air (search lights, neon spill, sun through a gap).
 * opts: { pos, dir, length, angle (half, radians), color, intensity, radius (at the lamp), flicker }
 */
export function createLightCone(ctx, opts = {}) {
  const length = opts.length ?? 30, r0 = opts.radius ?? 0.25, r1 = r0 + Math.tan(opts.angle ?? 0.3) * length;
  const mat = new THREE.ShaderMaterial({
    name: 'light-cone', transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, ...FX_BLEND,
    uniforms: { uC: { value: new THREE.Vector4(r0, r1, length, opts.flicker ?? 0) }, uColor: { value: toColor(opts.color ?? '#ffe9c0') }, uI: { value: opts.intensity ?? 1 } },
    vertexShader: /* glsl */`
      uniform vec4 uC; varying vec3 vW, vN, vL; varying float vK;
      void main() {
        float k = -position.y; float r = mix(uC.x, uC.y, k);
        vec3 p = vec3(position.x * r, -k * uC.z, position.z * r);
        vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz; vK = k; vL = p;
        vN = normalize(mat3(modelMatrix) * vec3(position.x, (uC.y - uC.x) / uC.z, position.z));
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      ${SK_COMMON}${SK_DEPTH}
      uniform vec4 uC; uniform vec3 uColor; uniform float uI; varying vec3 vW, vN, vL; varying float vK;
      void main() {
        vec3 V = normalize(cameraPosition - vW);
        float face = abs(dot(normalize(vN), V));
        float a = face * face * face * (0.55 + 0.45 * face); // long soft edge, so it reads as lit air and not a solid
        float fall = pow(1.0 - vK, 1.4) * (0.35 + 0.65 / (1.0 + vK * uC.z * 0.10)) + 0.05 * (1.0 - vK);
        float dust = 0.55 + 0.9 * texture2D(skNoise, vW.xz * 0.035 + vec2(vW.y * 0.05 - skTime * 0.02, skTime * 0.013)).r * texture2D(skNoise, vW.xy * 0.09 + skTime * 0.01).g * 1.6;
        float soft = clamp((skSceneDepth(gl_FragCoord.xy / skRes) - 1.0 / gl_FragCoord.w) * 0.35, 0.0, 1.0) * smoothstep(0.5, 6.0, distance(cameraPosition, vW));
        float fl = 1.0 - uC.w * (0.5 + 0.5 * sin(skTime * 4.1 + uC.z) * sin(skTime * 1.3 + uC.z * 0.7)); // slow and smooth, never a strobe
        float e = a * fall * dust * soft * fl * uI * 0.20;
        e *= 1.0 - skFogAmount(cameraPosition, -V, distance(cameraPosition, vW)) * 0.7;
        gl_FragColor = vec4(uColor * e, 0.0);
      }`,
  });
  const mesh = new THREE.Mesh(coneGeo, mat);
  if (opts.pos) toVec3(opts.pos, mesh.position);
  if (opts.dir) mesh.quaternion.setFromUnitVectors(DOWN, toVec3(opts.dir).normalize());
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -length / 2, 0), Math.hypot(length / 2, r1));
  mesh.renderOrder = 10; mesh.layers.set(LAYER.FX); mesh.layers.enable(LAYER.MIRROR);
  return {
    object3D: mesh, material: mat,
    setIntensity(v) { mat.uniforms.uI.value = v; },
    setDirection(d) { mesh.quaternion.setFromUnitVectors(DOWN, d); },
    update() {}, dispose() { mat.dispose(); mesh.removeFromParent(); },
  };
}

const MAX_BOLTS = 6, SEGS = 26, BRANCHES = 5, QUADS = SEGS + BRANCHES * 7;
const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), s1 = new THREE.Vector3(), s2 = new THREE.Vector3(), p = new THREE.Vector3();

/**
 * Safe for people with photosensitive epilepsy, whatever a course asks for: strikes anywhere in the scene keep at least FLASH_GAP
 * apart (so at most two flashes in any second; the guideline allows three), each is one smooth rise and decay, and FLASH_MAX
 * limits how much the sky and fog brighten.
 */
const FLASH_GAP = 0.7, FLASH_MAX = 0.4, FLASH_RISE = 0.12, FLASH_END = 0.9, TOGETHER = 0.06, MAX_WAIT = 1.5;
const ss = THREE.MathUtils.smoothstep;

/** Reusable lightning bolts: a jagged branching ribbon, a glow, a flash of the whole sky and fog. */
export class Lightning {
  constructor() {
    this.object3D = new THREE.Group();
    this.object3D.name = 'lightning';
    this.bolts = [];
    this.flash = 0;
    this.hits = []; // times of recent and coming flashes, in order
    for (let i = 0; i < MAX_BOLTS; i++) this.bolts.push(this.#make());
  }

  #make() {
    const geo = new THREE.BufferGeometry();
    const n = QUADS * 4;
    const A = new THREE.BufferAttribute(new Float32Array(n * 3), 3), B = new THREE.BufferAttribute(new Float32Array(n * 3), 3), C = new THREE.BufferAttribute(new Float32Array(n * 4), 4);
    const idx = [];
    for (let i = 0; i < QUADS; i++) {
      idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
      [[-1, 0], [1, 0], [1, 1], [-1, 1]].forEach(([x, y], k) => { C.setX(i * 4 + k, x); C.setY(i * 4 + k, y); });
    }
    geo.setAttribute('position', A); geo.setAttribute('aB', B); geo.setAttribute('aC', C); geo.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      name: 'lightning', transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, ...FX_BLEND,
      uniforms: { uE: { value: 0 }, uGrow: { value: 1 }, uColor: { value: new THREE.Color('#b9ccff') } },
      vertexShader: /* glsl */`
        attribute vec3 aB; attribute vec4 aC; varying vec2 vC; varying float vT; uniform vec2 skRes;
        void main() {
          vec4 A = viewMatrix * vec4(position, 1.0), B = viewMatrix * vec4(aB, 1.0);
          vec4 v = mix(A, B, aC.y); vec2 dir = normalize(B.xy - A.xy + 1e-5);
          float w = aC.z + abs(v.z) * 0.010;
          v.xy += vec2(-dir.y, dir.x) * aC.x * w + dir * (aC.y - 0.5) * w * 0.3;
          vC = vec2(aC.x, aC.y); vT = aC.w; gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */`
        uniform float uE, uGrow; uniform vec3 uColor; varying vec2 vC; varying float vT;
        void main() {
          if (vT > uGrow) discard;
          float x = abs(vC.x), core = smoothstep(0.10, 0.03, x), glow = pow(1.0 - x, 3.0) * 0.22;
          gl_FragColor = vec4((vec3(1.0) * core * 24.0 + uColor * glow * 6.0) * uE, core * uE);
        }`,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 14; mesh.layers.set(LAYER.FX); mesh.layers.enable(LAYER.MIRROR);
    this.object3D.add(mesh);
    return { mesh, geo, mat, hit: -1, active: false, dur: 0, charge: 0, power: 1 };
  }

  #shape(bolt, from, to, width, seed) {
    const A = bolt.geo.attributes.position, B = bolt.geo.attributes.aB, C = bolt.geo.attributes.aC;
    let r = seed >>> 0;
    const rnd = () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r / 4294967296; };
    let q = 0;
    const put = (v0, v1, w, t) => {
      for (let k = 0; k < 4; k++) { const i = q * 4 + k; A.setXYZ(i, v0.x, v0.y, v0.z); B.setXYZ(i, v1.x, v1.y, v1.z); C.setZ(i, w); C.setW(i, t); }
      q++;
    };
    d.subVectors(to, from); const len = d.length(); d.divideScalar(len || 1);
    s1.set(d.y, d.z, -d.x).cross(d).normalize(); s2.crossVectors(d, s1);
    const jag = len * 0.045;
    a.copy(from);
    for (let i = 1; i <= SEGS; i++) {
      const k = i / SEGS, env = Math.sin(Math.PI * Math.min(k * 1.02, 1)) * 0.8 + 0.2;
      p.lerpVectors(from, to, k);
      if (i < SEGS) p.addScaledVector(s1, (rnd() - 0.5) * 2 * jag * env).addScaledVector(s2, (rnd() - 0.5) * 2 * jag * env);
      put(a, p, width, k); a.copy(p);
      if (i % 5 === 2 && q < QUADS - 7) {
        b.copy(a); const bx = (rnd() - 0.5) * 1.6, by = (rnd() - 0.5) * 1.6; const step = len * 0.022;
        for (let j = 0; j < 6; j++) {
          p.copy(b).addScaledVector(d, step * (0.6 + rnd() * 0.5)).addScaledVector(s1, step * (bx + (rnd() - 0.5) * 1.6)).addScaledVector(s2, step * (by + (rnd() - 0.5) * 1.6));
          put(b, p, width * 0.55 * (1 - j / 7), k + j * 0.02); b.copy(p);
        }
      }
    }
    while (q < QUADS) put(to, to, 0, 2);
    A.needsUpdate = B.needsUpdate = C.needsUpdate = true;
  }

  /** The first time from `at` on that keeps its distance from every other flash; null if that is too long to wait. */
  #slot(at, now) {
    while (this.hits.length && this.hits[0] < now - 2) this.hits.shift();
    let t = at;
    for (const h of this.hits) {
      if (Math.abs(h - at) <= TOGETHER) return h; // strikes together: one flash
      if (Math.abs(h - t) < FLASH_GAP) t = h + FLASH_GAP;
    }
    if (t - at > MAX_WAIT) return null;
    this.hits.push(t); this.hits.sort((x, y) => x - y);
    return t;
  }

  /**
   * opts: { from, to, duration, charge (seconds of faint build-up first), width, intensity (0 = no light on the sky), color, seed }
   * Comes a little later, or not at all (returns null), when other strikes are too close in time.
   */
  strike(opts, now) {
    const charge = opts.charge ?? 0, hit = this.#slot(now + charge, now);
    if (hit === null) return null;
    let bolt = this.bolts[0];
    for (const c of this.bolts) if (!c.active) { bolt = c; break; } else if (c.hit < bolt.hit) bolt = c;
    toVec3(opts.from, bolt.from ??= new THREE.Vector3()); toVec3(opts.to, bolt.to ??= new THREE.Vector3());
    this.#shape(bolt, bolt.from, bolt.to, opts.width ?? 0.9, opts.seed ?? Math.round(bolt.from.x * 31 + bolt.to.z * 17 + now * 997));
    bolt.hit = hit; bolt.dur = Math.max(0.35, opts.duration ?? 0.55); bolt.charge = charge; bolt.power = Math.min(1, opts.intensity ?? 1);
    toColor(opts.color ?? '#b9ccff', bolt.mat.uniforms.uColor.value);
    bolt.active = true;
    return bolt;
  }

  update(now, camera) {
    let flash = 0;
    for (const bolt of this.bolts) {
      if (!bolt.active) { bolt.mesh.visible = false; continue; }
      const t = now - bolt.hit, u = bolt.mat.uniforms; let e = 0;
      if (t < 0) { // leader creeping towards the target
        const k = bolt.charge > 0 ? Math.max(0, 1 + t / bolt.charge) : 0;
        u.uGrow.value = k * k; e = 0.12 * k;
      } else if (t < Math.max(bolt.dur, FLASH_END)) {
        const k = Math.min(1, t / bolt.dur);
        u.uGrow.value = 3; e = Math.max(ss(t, 0, 0.07) * (1 - k) * (1 - k), bolt.charge > 0 ? 0.12 * (1 - ss(t, 0, 0.07)) : 0);
        const near = camera ? 1 / (1 + p.lerpVectors(bolt.from, bolt.to, 0.6).distanceTo(camera.position) / 350) : 1;
        flash = Math.max(flash, ss(t, 0, FLASH_RISE) * (1 - ss(t, FLASH_RISE, FLASH_END)) * bolt.power * Math.min(1, 0.35 + near));
      } else bolt.active = false;
      u.uE.value = e; bolt.mesh.visible = e > 0.001;
    }
    G.skWeather.value.y = this.flash = flash * FLASH_MAX;
  }

  clear() { for (const c of this.bolts) c.active = c.mesh.visible = false; G.skWeather.value.y = this.flash = 0; }
  dispose() { for (const c of this.bolts) { c.geo.dispose(); c.mat.dispose(); } }
}
