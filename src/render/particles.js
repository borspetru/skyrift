import * as THREE from 'three';
import { LAYER, SK_COMMON, SK_DEPTH, SK_ROOF, toColor, toVec3 } from './globals.js';

/** Premultiplied blending on the HDR target: solid particles and pure light in one draw; keeps the alpha mask. */
export const FX_BLEND = {
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
};

const corner = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
const cornerAttr = new THREE.BufferAttribute(corner, 3);
const cornerIndex = new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1);

function instanced(count) {
  const g = new THREE.InstancedBufferGeometry();
  g.index = cornerIndex; g.setAttribute('position', cornerAttr);
  g.instanceCount = count;
  return g;
}
function seeds(count, seed = 1) {
  const a = new Float32Array(count * 4);
  let s = seed * 9301 + 49297;
  for (let i = 0; i < a.length; i++) { s = (s * 1103515245 + 12345) % 2147483648; a[i] = s / 2147483648; }
  return new THREE.InstancedBufferAttribute(a, 4);
}

/** Look of each kind that surrounds the camera. vel in m/s, stretch = streak length in seconds of travel. */
const AMBIENT = {
  wind: { count: 260, box: [70, 40, 70], vel: [0, 0, 0], width: 0.012, stretch: 0.028, color: '#ffffff', alpha: 0.30, round: 0, windy: 1 },
  snow: { count: 5200, box: [60, 36, 60], vel: [2.5, -2.6, 1], width: 0.035, stretch: 0.012, color: '#ffffff', alpha: 0.9, round: 1, swirl: 0.7, windy: 0.5 },
  rain: { count: 5200, box: [44, 30, 44], vel: [3, -24, 1.5], width: 0.011, stretch: 0.030, color: '#cfe0f0', alpha: 0.34, round: 0, windy: 0.3 },
  dust: { count: 1100, box: [60, 34, 60], vel: [1.2, 0.15, 0.6], width: 0.022, stretch: 0.010, color: '#ffe2b8', alpha: 0.5, round: 1, swirl: 0.9, windy: 0.4 },
  petals: { count: 420, box: [60, 36, 60], vel: [2.2, -0.9, 1.0], width: 0.075, stretch: 0.004, color: '#ffd3dc', alpha: 0.95, round: 2, swirl: 1.6, windy: 0.7 },
  embers: { count: 420, box: [60, 40, 60], vel: [0.8, 2.6, 0.4], width: 0.03, stretch: 0.014, color: '#ff8a3a', alpha: 1, round: 1, swirl: 1.2, windy: 0.3, glow: 5 },
};

/**
 * Weather and air that follows the camera. Positions are pure functions of time wrapped around the camera
 * in the vertex shader, so thousands of particles cost one draw call and no CPU work.
 */
export function createAmbient(ctx, type, opts = {}) {
  const c = { ...AMBIENT[type], ...opts };
  const max = Math.round(c.count * (opts.amount ?? 1) * 2);
  const geo = instanced(max);
  geo.setAttribute('aSeed', seeds(max, type.length));
  const box = toVec3(c.box), vel = toVec3(c.vel);
  const mat = new THREE.ShaderMaterial({
    name: `particles-${type}`, transparent: true, depthWrite: false, fog: false, ...FX_BLEND,
    defines: { ROUND: c.round, ...((opts.indoors ?? !(type === 'rain' || type === 'snow')) ? {} : { OUTDOORS: 1 }) },
    uniforms: {
      uBox: { value: box }, uOff: { value: new THREE.Vector3() }, uVel: { value: vel.clone() }, uCamVel: { value: new THREE.Vector3() },
      uLook: { value: new THREE.Vector4(c.width, c.stretch, c.alpha, c.swirl ?? 0) }, uColor: { value: toColor(c.color) }, uGlow: { value: c.glow ?? 1 }, uLevel: { value: 1 },
    },
    vertexShader: /* glsl */`
      attribute vec4 aSeed;
      uniform vec3 uBox, uOff, uVel, uCamVel; uniform vec4 uLook; uniform float skTime, uLevel; uniform vec2 skRes;
      varying vec2 vC; varying float vA; varying vec3 vP; varying float vSpin;
      #ifdef OUTDOORS
      ${SK_ROOF}
      #endif
      void main() {
        vec3 p = aSeed.xyz * uBox + uOff;
        vec3 sw = vec3(sin(skTime * 1.3 + aSeed.w * 40.0), cos(skTime * 1.1 + aSeed.w * 57.0) * 0.6, sin(skTime * 0.9 + aSeed.w * 71.0)) * uLook.w;
        p = mod(p + sw - cameraPosition + uBox * 0.5, uBox) - uBox * 0.5;
        vec3 rel = uVel * (0.75 + aSeed.w * 0.5) - uCamVel;
        vec3 streak = rel * uLook.y;
        float len = length(streak), size = uLook.x * (0.6 + aSeed.w * 0.9);
        vec3 toCam = normalize(-p + 1e-4);
        vec3 axis = len > 1e-4 ? streak / len : vec3(0.0, 1.0, 0.0);
        vec3 side = normalize(cross(axis, toCam) + 1e-5);
        float d = length(p);
        // Never thinner than about a pixel: fade instead, which avoids shimmer
        float px = d * 1.2 / skRes.y, w = max(size, px);
        vec3 w3 = p + cameraPosition;
        #if ROUND == 0
          w3 += side * position.x * w + axis * position.y * (len * 0.5 + w);
        #else
          vec3 upv = cross(toCam, side);
          w3 += side * position.x * w + axis * position.y * len * 0.5 + upv * position.y * w;
        #endif
        vec3 e = abs(p) / (uBox * 0.5);
        vA = (1.0 - smoothstep(0.72, 1.0, max(e.x, max(e.y, e.z)))) * smoothstep(0.6, 3.0, d) * min(size / px, 1.0) * uLook.z * step(aSeed.w * 0.999, uLevel);
        #ifdef OUTDOORS
          if (vA > 0.002 && skRoofed(p + cameraPosition)) vA = 0.0;
        #endif
        vC = position.xy; vP = w3; vSpin = aSeed.x * 6.28 + skTime * (2.0 + aSeed.y * 3.0);
        gl_Position = vA > 0.002 ? projectionMatrix * viewMatrix * vec4(w3, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: /* glsl */`
      ${SK_COMMON}
      uniform vec3 uColor; uniform float uGlow;
      varying vec2 vC; varying float vA; varying vec3 vP; varying float vSpin;
      void main() {
        #if ROUND == 0
          float m = (1.0 - vC.x * vC.x) * (1.0 - vC.y * vC.y);
        #elif ROUND == 1
          float m = smoothstep(1.0, 0.25, length(vC));
        #else
          vec2 q = vec2(vC.x, vC.y / max(abs(cos(vSpin)), 0.18));
          float m = smoothstep(1.0, 0.8, length(q * vec2(1.0, 1.0 + 0.5 * q.x)));
        #endif
        vec3 rd = normalize(vP - cameraPosition);
        vec3 light = skSunColor * (0.16 + 0.5 * pow(max(dot(rd, skSunDir), 0.0), 6.0)) + skSky(vec3(0.0, 1.0, 0.0), 5.0) * 0.8;
        float a = m * vA;
        gl_FragColor = vec4(uColor * (uGlow > 1.0 ? vec3(uGlow) : light) * a, a * (uGlow > 1.0 ? 0.3 : 0.85));
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false; mesh.renderOrder = 20; mesh.layers.set(LAYER.FX);
  const camVel = mat.uniforms.uCamVel.value, off = mat.uniforms.uOff.value;
  const last = new THREE.Vector3(), step = new THREE.Vector3();
  let first = true, lastT = 0;
  return {
    object3D: mesh, material: mat, max, type,
    /** level 0..1 scales how many are drawn. */
    setLevel(v) { geo.instanceCount = Math.max(0, Math.round((max / 2) * v)); mesh.visible = geo.instanceCount > 0; },
    update(dt, t, camera) {
      if (!camera || t === lastT) return;
      const h = Math.min(Math.max(t - lastT, 1e-3), 0.1); lastT = t;
      if (first) { last.copy(camera.position); first = false; }
      step.subVectors(camera.position, last).divideScalar(h); last.copy(camera.position);
      if (step.lengthSq() < 200 * 200) camVel.lerp(step, 1 - Math.exp(-h * 14));
      const w = ctx.wind;
      const vx = vel.x + (w ? w.x * w.z * 6 * (c.windy ?? 0) : 0), vz = vel.z + (w ? w.y * w.z * 6 * (c.windy ?? 0) : 0);
      mat.uniforms.uVel.value.set(vx, vel.y, vz);
      off.x = (off.x + vx * h) % box.x; off.y = (off.y + vel.y * h) % box.y; off.z = (off.z + vz * h) % box.z;
    },
    dispose() { geo.dispose(); mat.dispose(); mesh.removeFromParent(); },
  };
}

/** A looping fountain of droplets at one place. opts: { pos, dir, spread, up, out, count, life, size, color, gravity } */
export function createSpray(ctx, opts = {}) {
  const count = opts.count ?? 160;
  const geo = instanced(count);
  geo.setAttribute('aSeed', seeds(count, 7));
  const life = opts.life ?? 1.6, up = opts.up ?? 6, g = opts.gravity ?? 12, spread = opts.spread ?? 2;
  const dir = toVec3(opts.dir ?? [0, 1, 0]).normalize();
  const mat = new THREE.ShaderMaterial({
    name: 'spray', transparent: true, depthWrite: false, fog: false, ...FX_BLEND,
    uniforms: {
      uDir: { value: dir }, uP: { value: new THREE.Vector4(life, up, g, spread) }, uOut: { value: opts.out ?? 3 }, uSize: { value: opts.size ?? 0.3 },
      uColor: { value: toColor(opts.color ?? '#eef8ff') }, tPuff: { value: ctx.noise.puffs },
    },
    vertexShader: /* glsl */`
      attribute vec4 aSeed; uniform vec3 uDir; uniform vec4 uP; uniform float uOut, uSize, skTime;
      varying vec2 vC; varying float vA; varying vec3 vP; varying float vK;
      void main() {
        float k = fract(skTime / uP.x * (0.8 + aSeed.y * 0.4) + aSeed.w), t = k * uP.x, a = aSeed.x * 6.2831;
        vec3 c = vec3(cos(a), 0.0, sin(a));
        vec3 p = c * uP.w * sqrt(aSeed.z) + uDir * uP.y * (0.4 + aSeed.y * 0.8) * t + c * uOut * aSeed.z * t;
        p.y -= 0.5 * uP.z * t * t;
        vec4 w = modelMatrix * vec4(p, 1.0); vP = w.xyz; vK = k;
        vec4 v = viewMatrix * w; float s = uSize * (0.35 + k * 1.6) * (0.5 + aSeed.z);
        float cr = cos(aSeed.w * 9.0 + k), sr = sin(aSeed.w * 9.0 + k);
        v.xy += mat2(cr, sr, -sr, cr) * position.xy * s;
        vA = smoothstep(0.0, 0.08, k) * (1.0 - k); vC = (position.xy * 0.5 + 0.5) * 0.5 + vec2(step(0.5, aSeed.x), step(0.5, aSeed.y)) * 0.5;
        gl_Position = projectionMatrix * v;
      }`,
    fragmentShader: /* glsl */`
      ${SK_COMMON}${SK_DEPTH}
      uniform sampler2D tPuff; uniform vec3 uColor; varying vec2 vC; varying float vA; varying vec3 vP; varying float vK;
      void main() {
        float a = texture2D(tPuff, vC).a * vA * 0.75;
        a *= clamp((skSceneDepth(gl_FragCoord.xy / skRes) - 1.0 / gl_FragCoord.w) * 1.5 + 0.2, 0.0, 1.0);
        if (a < 0.004) discard;
        vec3 rd = normalize(vP - cameraPosition);
        vec3 light = skSunColor * (0.22 + 0.6 * pow(max(dot(rd, skSunDir), 0.0), 5.0)) + skSky(vec3(0.0, 1.0, 0.0), 5.0) * 0.8;
        vec3 col = mix(uColor * light, skFogTint(rd), skFogAmount(cameraPosition, rd, length(vP - cameraPosition)));
        gl_FragColor = vec4(col * a, a);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  if (opts.pos) toVec3(opts.pos, mesh.position);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), spread + up * life + 4);
  mesh.renderOrder = 12; mesh.layers.set(LAYER.FX);
  return { object3D: mesh, material: mat, update() {}, dispose() { geo.dispose(); mat.dispose(); mesh.removeFromParent(); } };
}

/**
 * A column of rising air made visible: spiralling dust and grit inside a soft, translucent body.
 * Origin is the middle of the foot; it rises along +Y. opts: { pos, radius, height, speed (m/s), color, density (0..1), count, swirl }
 */
export function createUpdraft(ctx, opts = {}) {
  const radius = opts.radius ?? 12, height = opts.height ?? 80, speed = opts.speed ?? 16, density = opts.density ?? 0.6;
  const count = opts.count ?? Math.round(Math.min(900, 160 + radius * height * 0.35)), color = opts.color ?? '#e8b98a';
  const group = new THREE.Group();
  if (opts.pos) toVec3(opts.pos, group.position);
  const geo = instanced(count);
  geo.setAttribute('aSeed', seeds(count, 11));
  const mat = new THREE.ShaderMaterial({
    name: 'updraft', transparent: true, depthWrite: false, fog: false, ...FX_BLEND,
    uniforms: { uU: { value: new THREE.Vector4(radius, height, speed, opts.swirl ?? 1.1) }, uColor: { value: toColor(color) }, uAlpha: { value: 0.45 + density * 0.5 } },
    vertexShader: /* glsl */`
      attribute vec4 aSeed; uniform vec4 uU; uniform float skTime, uAlpha; uniform vec2 skRes;
      varying vec2 vC; varying float vA; varying vec3 vP;
      void main() {
        float v = uU.z * (0.6 + aSeed.y * 0.8), k = fract(aSeed.w + skTime * v / uU.y);
        float a = aSeed.x * 6.2831 + k * uU.w * 6.2831 + sin(skTime * 0.7 + aSeed.y * 30.0) * 0.25;
        float r = uU.x * sqrt(0.06 + 0.94 * aSeed.z) * (0.72 + 0.4 * k);   // opens a little towards the top
        vec3 p = (modelMatrix * vec4(cos(a) * r, k * uU.y, sin(a) * r, 1.0)).xyz;
        vec3 dir = normalize(vec3(-sin(a) * r * uU.w * 6.2831 / uU.y, 1.0, cos(a) * r * uU.w * 6.2831 / uU.y));
        vec3 toCam = cameraPosition - p; float d = length(toCam);
        vec3 side = normalize(cross(dir, toCam) + 1e-5);
        float size = 0.018 + 0.028 * aSeed.y * aSeed.y, px = d * 1.3 / skRes.y, w = max(size, px);
        p += side * position.x * w + dir * position.y * (v * 0.045 + w);
        vA = smoothstep(0.0, 0.10, k) * smoothstep(1.0, 0.72, k) * min(size * 2.5 / px, 1.0) * uAlpha * 0.75 * smoothstep(0.8, 5.0, d);
        vC = position.xy; vP = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */`
      ${SK_COMMON}
      uniform vec3 uColor; varying vec2 vC; varying float vA; varying vec3 vP;
      void main() {
        float a = (1.0 - vC.x * vC.x) * (1.0 - vC.y * vC.y) * vA;
        vec3 rd = normalize(vP - cameraPosition);
        vec3 light = skSunColor * (0.24 + 0.5 * pow(max(dot(rd, skSunDir), 0.0), 5.0)) + skSky(vec3(0.0, 1.0, 0.0), 5.0) * 0.9;
        vec3 col = mix(uColor * light, skFogTint(rd), skFogAmount(cameraPosition, rd, distance(vP, cameraPosition)));
        gl_FragColor = vec4(col * a, a * 0.8);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, height / 2, 0), Math.hypot(height / 2, radius * 1.2));
  mesh.renderOrder = 12; mesh.layers.set(LAYER.FX);
  group.add(mesh);
  // Drawn at half resolution with the clouds, so flying through it stays cheap
  const body = density > 0 ? ctx.fx.createCloudBank({ center: [0, height * 0.42, 0], size: [radius * 1.5, height * 0.95, radius * 1.5], density: density * 0.75 - 0.2, count: opts.puffs ?? 26, puff: radius * 0.95, soft: 0.8, color, rise: Math.min(1.6, speed / (height * 0.1)), auto: false }) : null;
  if (body) group.add(body.object3D);
  return {
    object3D: group, material: mat,
    update(dt, t, camera) { body?.update(dt, t, camera); },
    dispose() { body?.dispose(); geo.dispose(); mat.dispose(); group.removeFromParent(); },
  };
}

const BURSTS = {
  debris: [{ n: 14, kind: 0, size: 1.2, speed: 4, life: 1.2, color: '#b9b3a8', g: -0.6 }, { n: 26, kind: 2, size: 0.035, speed: 17, life: 0.85, color: '#ffb45a', g: 9 }], // plus solid fragments
  dust: [{ n: 20, kind: 0, size: 1.4, speed: 4, life: 1.6, color: '#d8c4a4', g: -0.5 }],
  snow: [{ n: 26, kind: 0, size: 1.1, speed: 6, life: 1.4, color: '#f4f9ff', g: 2 }, { n: 30, kind: 1, size: 0.07, speed: 10, life: 1.0, color: '#ffffff', g: 12 }],
  spray: [{ n: 40, kind: 0, size: 0.6, speed: 9, life: 1.1, color: '#eaf7ff', g: 11 }],
  sparks: [{ n: 46, kind: 2, size: 0.05, speed: 22, life: 0.7, color: '#ffd27a', g: 10 }],
  ring: [{ n: 44, kind: 2, size: 0.07, speed: 17, life: 0.65, color: '#ffe15a', g: 0 }],
};
const WHITE = new THREE.Color(1, 1, 1);
const CHUNKS = 72, UP = new THREE.Vector3(0, 1, 0);

/** Broken rock: solid, faceted, lit and shadowed like the scenery. Only costs anything for the two seconds after a crash. */
class Chunks {
  constructor(materials) {
    const geo = new THREE.IcosahedronGeometry(1, 0), p = geo.attributes.position, v = new THREE.Vector3(); // unindexed: every face is flat
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const k = 0.72 + 0.5 * Math.abs(Math.sin(v.x * 12.9 + v.y * 78.2 + v.z * 37.7)); // the same corner always moves the same way
      p.setXYZ(i, v.x * k * 1.15, v.y * k * 0.7, v.z * k * 0.9);
    }
    geo.computeVertexNormals();
    const mat = materials.prepare(new THREE.MeshStandardMaterial({ color: '#8a867f', roughness: 0.95, metalness: 0 }), { noise: 0, sharp: true });
    const mesh = this.mesh = new THREE.InstancedMesh(geo, mat, CHUNKS);
    mesh.name = 'debris'; mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = true; mesh.count = 0; mesh.visible = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const c = new THREE.Color(); for (let i = 0; i < CHUNKS; i++) mesh.setColorAt(i, c.setScalar(0.65 + ((i * 37) % 60) / 100));
    this.items = Array.from({ length: CHUNKS }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), axis: new THREE.Vector3(), spin: 0, size: 0, age: 0, life: 0 }));
    this.next = 0; this.left = 0;
    this.m = new THREE.Matrix4(); this.s = new THREE.Vector3(); this.dq = new THREE.Quaternion();
  }

  spawn(pos, normal, n, scale) {
    const up = normal ?? UP;
    for (let i = 0; i < n; i++) {
      const c = this.items[this.next = (this.next + 1) % CHUNKS], r = Math.random();
      c.v.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize().addScaledVector(up, 1.1).normalize();
      c.p.copy(pos).addScaledVector(c.v, 0.3 + Math.random() * 0.5).addScaledVector(up, 0.15);
      c.size = (0.025 + 0.055 * r + 0.15 * r ** 9) * scale; // mostly gravel, now and then a real lump
      c.v.multiplyScalar((3 + Math.random() * 9) * (1.2 - r * 0.4));
      c.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(); c.spin = 4 + Math.random() * 14;
      c.q.setFromAxisAngle(c.axis, Math.random() * 6); c.age = 0; c.life = 1.3 + Math.random() * 0.9;
    }
    this.left = 2.3; this.mesh.count = CHUNKS;
  }

  update(dt) {
    const { mesh } = this;
    mesh.visible = this.left > 0;
    if (!mesh.visible || dt <= 0) return;
    this.left -= dt;
    for (let i = 0; i < CHUNKS; i++) {
      const c = this.items[i]; c.age += dt;
      const k = c.life > 0 ? c.age / c.life : 1;
      c.v.y -= 15 * dt; c.v.multiplyScalar(1 - 0.35 * dt); c.p.addScaledVector(c.v, dt);
      c.q.premultiply(this.dq.setFromAxisAngle(c.axis, c.spin * dt));
      mesh.setMatrixAt(i, this.m.compose(c.p, c.q, this.s.setScalar(k < 1 ? c.size * Math.min(1, (1 - k) * 5) : 0)));
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh.dispose(); }
}
const POOL = 512;
const tmpN = new THREE.Vector3(), tmpV = new THREE.Vector3(), tmpC = new THREE.Color();

/** One-shot bursts from a fixed pool: the CPU only writes when something happens. */
export class BurstPool {
  constructor(noise, materials) {
    this.chunks = new Chunks(materials);
    this.sparks = 0.3; this.dust = new THREE.Color();
    const geo = this.geo = instanced(POOL);
    const mk = (n) => new THREE.InstancedBufferAttribute(new Float32Array(POOL * n), n).setUsage(THREE.DynamicDrawUsage);
    this.aPos = mk(4); this.aVel = mk(4); this.aCol = mk(4); this.aEx = mk(2);
    for (let i = 0; i < POOL; i++) this.aPos.setW(i, -100);
    geo.setAttribute('aPos', this.aPos); geo.setAttribute('aVel', this.aVel); geo.setAttribute('aCol', this.aCol); geo.setAttribute('aEx', this.aEx);
    this.mat = new THREE.ShaderMaterial({
      name: 'bursts', transparent: true, depthWrite: false, fog: false, ...FX_BLEND, uniforms: { tPuff: { value: noise.puffs } },
      vertexShader: /* glsl */`
        attribute vec4 aPos, aVel, aCol; attribute vec2 aEx; // aPos.w birth, aVel.w life, aCol.a size, aEx = kind, gravity
        uniform float skTime; varying vec2 vC, vU; varying float vA, vKind, vR; varying vec3 vCol, vP;
        void main() {
          float k = (skTime - aPos.w) / max(aVel.w, 0.01), t = k * aVel.w;
          if (k < 0.0 || k > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          float h = fract(aPos.w * 91.7 + float(gl_InstanceID) * 0.618);
          float drag = aEx.x < 0.5 ? 3.2 : 0.9, travel = (1.0 - exp(-drag * t)) / drag;
          vec3 p = aPos.xyz + aVel.xyz * travel - vec3(0.0, 0.5 * aEx.y * t * t, 0.0);
          vec4 v = viewMatrix * vec4(p, 1.0); vP = p; float s = aCol.a * (aEx.x < 0.5 ? 0.45 + 1.9 * sqrt(k) : aEx.x < 1.5 ? 1.0 - smoothstep(0.7, 1.0, k) : 1.0 - k * 0.4); vR = s;
          vec2 q = position.xy;
          if (aEx.x > 1.5) {
            vec3 vv = (viewMatrix * vec4(aVel.xyz * exp(-drag * t) - vec3(0.0, aEx.y * t, 0.0), 0.0)).xyz * 0.02;
            vec2 ax = normalize(vv.xy + 1e-4); v.xy += ax * q.y * (length(vv.xy) + s) + vec2(ax.y, -ax.x) * q.x * s; // this order keeps the quad facing the camera
          } else { float a = h * 6.28 + t * (aEx.x > 0.5 ? 14.0 : 0.6) * (h - 0.5); v.xy += mat2(cos(a), sin(a), -sin(a), cos(a)) * q * s; }
          vC = q; vU = (q * 0.5 + 0.5) * 0.5 + vec2(step(0.5, h), step(0.5, fract(h * 7.0))) * 0.5;
          vA = aEx.x < 0.5 ? (1.0 - k) * smoothstep(0.0, 0.06, k) * 0.55 : aEx.x < 1.5 ? 1.0 : 1.0 - k * k; vKind = aEx.x; vCol = aCol.rgb;
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */`
        ${SK_COMMON}${SK_DEPTH}
        uniform sampler2D tPuff; varying vec2 vC, vU; varying float vA, vKind, vR; varying vec3 vCol, vP;
        void main() {
          vec3 rd = normalize(vP - cameraPosition), light = skSunColor * (0.24 + 0.3 * pow(max(dot(rd, skSunDir), 0.0), 5.0)) + skSky(vec3(0.0, 1.0, 0.0), 5.0) * 0.8;
          if (vKind < 0.5) {
            // Soft where it meets rock, and thin right in front of the lens
            float z = 1.0 / gl_FragCoord.w, gap = skSceneDepth(gl_FragCoord.xy / skRes) - z;
            float a = texture2D(tPuff, vU).a * vA * smoothstep(0.0, 1.0, gap / (vR * 0.9 + 0.1)) * smoothstep(0.3, 1.0 + vR * 2.0, z);
            gl_FragColor = vec4(vCol * light * a, a);
          }
          else if (vKind < 1.5) { float m = step(abs(vC.x) * 0.9 + abs(vC.y) * 0.6 + vC.x * vC.y * 0.4, 0.7); if (m < 0.5) discard; gl_FragColor = vec4(vCol * light * (0.6 + 0.5 * vC.y) * vA, vA); }
          else { float m = (1.0 - vC.x * vC.x) * (1.0 - vC.y * vC.y) * vA; gl_FragColor = vec4(vCol * 7.0 * m, m * 0.4); }
        }`,
    });
    this.object3D = new THREE.Mesh(geo, this.mat);
    this.object3D.name = 'bursts';
    this.object3D.frustumCulled = false; this.object3D.renderOrder = 15; this.object3D.layers.set(LAYER.FX);
    this.next = 0; this.amount = 1; this.until = 0;
  }

  /** @param {{color?, dust?, sparks?: number}} [look] what courses are made of: rock by default */
  setDebris(look) {
    this.chunks.mesh.material.color.copy(toColor(look?.color ?? '#8a867f'));
    this.dust.copy(toColor(look?.dust ?? look?.color ?? '#b9b3a8')); if (look?.color && !look.dust) this.dust.lerp(WHITE, 0.3);
    this.sparks = look?.sparks ?? 0.3;
  }

  spawn(type, pos, normal, time, scale = 1) {
    const debris = type === 'debris' || !BURSTS[type];
    if (debris) this.chunks.spawn(pos, normal, Math.round(34 * this.amount), scale);
    for (const b of BURSTS[type] ?? BURSTS.debris) {
      const n = Math.round(b.n * this.amount * (debris && b.kind === 2 ? this.sparks : 1));
      if (debris && b.kind === 0) tmpC.copy(this.dust); else tmpC.set(b.color);
      for (let i = 0; i < n; i++) {
        const k = this.next = (this.next + 1) % POOL;
        // Hemisphere around the surface normal (rings burst outwards in their own plane)
        tmpV.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize();
        if (normal) { tmpN.copy(normal); if (type === 'ring') tmpV.addScaledVector(tmpN, -tmpV.dot(tmpN) * 0.8).normalize(); else tmpV.addScaledVector(tmpN, 0.9).normalize(); }
        const s = b.speed * (0.35 + Math.random() * 0.9) * scale, off = type === 'ring' ? 2.5 * scale : 0.3;
        this.aPos.setXYZW(k, pos.x + tmpV.x * off, pos.y + tmpV.y * off, pos.z + tmpV.z * off, time);
        this.aVel.setXYZW(k, tmpV.x * s, tmpV.y * s, tmpV.z * s, b.life * (0.6 + Math.random() * 0.6));
        const v = 0.75 + Math.random() * 0.5;
        this.aCol.setXYZW(k, tmpC.r * v, tmpC.g * v, tmpC.b * v, b.size * (0.5 + Math.random()));
        this.aEx.setXY(k, b.kind, b.g);
      }
    }
    this.until = time + 3;
    for (const a of [this.aPos, this.aVel, this.aCol, this.aEx]) a.needsUpdate = true;
  }

  update(time, dt = 0) { this.object3D.visible = time < this.until; this.chunks.update(dt); }
  dispose() { this.geo.dispose(); this.mat.dispose(); this.chunks.dispose(); }
}
