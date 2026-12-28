import * as THREE from 'three';
import { LAYER, SK_COMMON, SK_DEPTH, toColor, toVec3 } from './globals.js';

/** The atmosphere buffer stores light added (rgb) and what is left of the scene behind it (a). */
export const ATMO_BLEND = {
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
};

const quad = new THREE.PlaneGeometry(2, 2);
const camLocal = new THREE.Vector3();

let puffTemplate = null;
function puffMaterial(noise) {
  puffTemplate ??= new THREE.ShaderMaterial({
    name: 'cloud-puffs', transparent: true, depthWrite: false, depthTest: false, fog: false, ...ATMO_BLEND,
    uniforms: { tPuff: { value: null }, uColor: { value: null }, uOpacity: { value: 1 }, uRise: { value: 0 }, uHalf: { value: null }, uSoft: { value: 0 }, uFade: { value: 1 } },
    vertexShader: /* glsl */`
      attribute vec4 aPuff;   // position in the bank, radius
      attribute vec4 aLook;   // atlas cell, rotation, drift phase, height 0..1
      uniform float skTime, uRise, uSoft; uniform vec4 skWind; uniform vec3 uHalf;
      varying vec2 vUvA, vQ; varying vec3 vW; varying float vR, vH, vRise; varying vec2 vRot;
      void main() {
        vec3 p = aPuff.xyz; float ph = aLook.z * 6.2831;
        p += vec3(sin(skTime * 0.11 + ph), sin(skTime * 0.17 + ph * 1.7) * 0.4, cos(skTime * 0.09 + ph)) * aPuff.w * 0.22;
        vRise = 1.0;
        if (uRise > 0.0) { float k = fract(aLook.z + skTime * 0.13 * uRise); p.y += k * uHalf.y * 1.5; p.xz *= 1.0 + k * 0.6; vRise = sin(k * 3.1416); }
        vec3 c = (modelMatrix * vec4(p, 1.0)).xyz;
        float a = aLook.y * 6.2831 + skTime * 0.02 * (aLook.z - 0.5);
        vRot = vec2(cos(a), sin(a));
        vec2 q = position.xy; vQ = q;
        vec4 v = viewMatrix * vec4(c, 1.0);
        v.xy += q * aPuff.w * vec2(1.0 + uSoft * 0.5, 1.0);
        vec2 r = vec2(q.x * vRot.x - q.y * vRot.y, q.x * vRot.y + q.y * vRot.x);
        vUvA = (vec2(mod(aLook.x, 2.0), floor(aLook.x * 0.5)) + r * 0.5 + 0.5) * 0.5;
        vW = c; vR = aPuff.w; vH = aLook.w;
        gl_Position = projectionMatrix * v;
      }`,
    fragmentShader: /* glsl */`
      ${SK_COMMON}${SK_DEPTH}
      uniform sampler2D tPuff; uniform vec3 uColor; uniform float uOpacity, uFade, uSoft;
      varying vec2 vUvA, vQ; varying vec3 vW; varying float vR, vH, vRise; varying vec2 vRot;
      void main() {
        float rim = dot(vQ, vQ);
        if (rim > 0.98) discard;
        vec4 s = texture2D(tPuff, vUvA);
        s.a *= smoothstep(0.98, 0.55, rim);
        // Mist has no billows: a soft blob, thinned by slowly drifting noise
        if (uSoft > 0.0) { float m = (1.0 - rim) * (1.0 - rim) * smoothstep(0.15, 0.7, texture2D(skNoise, vW.xz * 0.004 + vQ * 0.11 + skTime * 0.006).r * 0.7 + s.a * 0.3); s.a = mix(s.a, m, uSoft); s.b = mix(s.b, 0.5, uSoft); }
        float viewZ = 1.0 / gl_FragCoord.w;
        float scene = skSceneDepth(gl_FragCoord.xy / skRes);
        float thick = vR * (0.25 + s.b * 0.75);
        float a = s.a * clamp((scene - viewZ + thick * 0.35) / thick, 0.0, 1.0);
        a *= smoothstep(vR * 0.15, vR * 1.25, length(vW - cameraPosition)) * smoothstep(0.5, vR * 0.5, viewZ) * uOpacity * uFade * vRise;
        if (a < 0.004) discard;
        // Unrotate the baked normal, then light it in view space
        vec2 n2 = s.rg * 2.0 - 1.0;
        n2 = vec2(n2.x * vRot.x + n2.y * vRot.y, -n2.x * vRot.y + n2.y * vRot.x);
        vec3 n = normalize(vec3(n2 * (1.0 - uSoft * 0.8), 0.75));
        vec3 L = (viewMatrix * vec4(skSunDir, 0.0)).xyz;
        vec3 rd = normalize(vW - cameraPosition);
        float cosT = max(dot(rd, skSunDir), 0.0);
        float wrap = clamp(dot(n, L) * 0.55 + 0.45, 0.0, 1.0);
        float bulk = mix(0.55, 1.0, vH);
        float silver = (0.6 * pow(cosT, 3.0) + 2.0 * pow(cosT, 18.0)) * (1.0 - s.b * 0.85);
        vec3 side = skFogTint(rd), up = mix(skSky(vec3(0.0, 1.0, 0.0), 5.0), side, 0.45);
        vec3 amb = mix(side, up, clamp(n.y * 0.5 + 0.35 + vH * 0.25, 0.0, 1.0));
        amb = mix(vec3(dot(amb, vec3(0.2126, 0.7152, 0.0722))), amb, 0.35);   // cloud scatters every colour alike, so it is whiter than the sky
        vec3 col = skSunColor * (mix(0.25, 1.0, wrap * wrap) * bulk * 0.32 + silver * 0.30) + amb * mix(0.62, 0.95, bulk);
        col *= uColor * (1.0 + skWeather.y * 3.0);
        col = mix(col, skFogTint(rd), skFogAmount(cameraPosition, rd, length(vW - cameraPosition)) * 0.85);
        gl_FragColor = vec4(min(col, vec3(30.0)) * a, a);
      }`,
  });
  const m = puffTemplate.clone();
  m.uniforms.tPuff.value = noise.puffs;
  return m;
}

function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * A soft cloud to fly through. Drawn at half resolution, sorted, lit by the sun with a bright rim.
 * opts: { center, size:[x,y,z] or number, density 0..1, color, count, seed, puff (radius of one puff, chosen from the size if left out), soft 0..1 (0 billowing cloud, 1 shapeless mist) }
 */
export function createCloudBank({ noise }, opts = {}) {
  const centre = toVec3(opts.center ?? [0, 0, 0]);
  const size = typeof opts.size === 'number' ? new THREE.Vector3(opts.size, opts.size * 0.4, opts.size) : toVec3(opts.size ?? [60, 20, 60]);
  const density = opts.density ?? 0.7;
  const half = size.clone().multiplyScalar(0.5);
  const count = opts.count ?? THREE.MathUtils.clamp(Math.round(10 + (Math.max(size.x, size.z) / Math.max(size.y, 4)) * 7), 10, 36);
  const rnd = seeded(opts.seed ?? Math.round(centre.x * 7 + centre.y * 13 + centre.z * 29 + size.x));
  const puffs = [];
  for (let i = 0; i < count; i++) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd());
    const edge = 1 - r * 0.55;
    const h = rnd();
    puffs.push({
      x: Math.cos(a) * r * half.x, z: Math.sin(a) * r * half.z, y: (h - 0.45) * half.y * 1.3 * edge,
      r: opts.puff ? opts.puff * (0.7 + rnd() * 0.6) : (0.75 + rnd() * 0.65) * edge * Math.min(half.y * 1.25, Math.min(half.x, half.z) * 0.9) + half.y * 0.25,
      cell: Math.floor(rnd() * 4), rot: rnd(), ph: rnd(), h, d: 0,
    });
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index; geo.setAttribute('position', quad.attributes.position);
  const aPuff = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const aLook = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aPuff', aPuff); geo.setAttribute('aLook', aLook);
  geo.instanceCount = count;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), half.length() * 1.25 + half.y);
  const write = () => {
    for (let i = 0; i < count; i++) {
      const p = puffs[i];
      aPuff.setXYZW(i, p.x, p.y, p.z, p.r); aLook.setXYZW(i, p.cell, p.rot, p.ph, p.h);
    }
    aPuff.needsUpdate = aLook.needsUpdate = true;
  };
  write();
  const mat = puffMaterial(noise);
  mat.uniforms.uColor.value = toColor(opts.color ?? 0xffffff);
  mat.uniforms.uOpacity.value = THREE.MathUtils.clamp(0.35 + density * 0.62, 0.05, 1) * (1 - 0.68 * (opts.soft ?? 0));
  mat.uniforms.uRise.value = opts.rise ?? 0; mat.uniforms.uSoft.value = opts.soft ?? 0;
  mat.uniforms.uHalf.value = half;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(centre);
  mesh.layers.set(LAYER.ATMO);
  const far = (a, b) => b.d - a.d;
  let tick = Math.floor(rnd() * 8);
  return {
    object3D: mesh, material: mat,
    update(dt, t, camera) {
      if (!camera || ++tick % 8 !== 0) return;
      mesh.worldToLocal(camLocal.copy(camera.position));
      if (camLocal.lengthSq() > 1.2e6) return;
      for (const p of puffs) p.d = (p.x - camLocal.x) ** 2 + (p.y - camLocal.y) ** 2 + (p.z - camLocal.z) ** 2;
      puffs.sort(far);
      write();
    },
    dispose() { geo.dispose(); mat.dispose(); mesh.removeFromParent(); },
  };
}

/** An endless, slowly rolling sea of cloud at `height`. opts: { height, amplitude, scale, color, opacity } */
export function createCloudSea({ noise }, opts = {}) {
  const amp = opts.amplitude ?? 60;
  const mat = new THREE.ShaderMaterial({
    name: 'cloud-sea', glslVersion: THREE.GLSL3, transparent: false, depthWrite: false, depthTest: false, blending: THREE.NoBlending, side: THREE.DoubleSide, fog: false,
    uniforms: {
      uH: { value: new THREE.Vector4(opts.height ?? 0, amp, opts.scale ?? 1 / 1500, opts.opacity ?? 1) }, uColor: { value: toColor(opts.color ?? 0xffffff) },
    },
    vertexShader: /* glsl */`
      uniform vec4 uH; out vec3 vW;
      void main() {
        vW = vec3(position.x + cameraPosition.x, uH.x + uH.y, position.z + cameraPosition.z);
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        gl_Position.z = min(gl_Position.z, gl_Position.w * 0.9999); // never cut off by the far plane
      }`,
    fragmentShader: /* glsl */`
      ${SK_COMMON}${SK_DEPTH}
      layout(location = 0) out vec4 oColor;   // premultiplied colour, opacity
      layout(location = 1) out vec4 oDepth;   // view distance of the surface
      uniform vec4 uH; uniform vec3 uColor; in vec3 vW;
      float hgt(vec2 p, float lod) {
        vec2 q = p * uH.z + skWind.xy * skTime * 0.0035;
        float a = textureLod(skNoise, q, lod).a, b = textureLod(skNoise, mat2(0.8, 0.6, -0.6, 0.8) * q * 2.9 + 0.31 - skTime * 0.0012, lod).a,
              c = textureLod(skNoise, mat2(0.28, 0.96, -0.96, 0.28) * q * 8.3 + skTime * 0.003, lod).a;
        float w = textureLod(skNoise, q * 0.23 + 0.17, 0.0).r;       // banks and hollows a kilometre across
        float h = clamp(a * 0.40 + b * 0.24 + c * 0.11 + (w - 0.35) * 0.62, 0.0, 1.0);
        return h * h * (3.0 - 2.0 * h);                 // rounder tops, deeper valleys
      }
      void main() {
        vec3 ro = cameraPosition, rd = normalize(vW - ro);
        if (ro.y < uH.x + uH.y && rd.y > 0.0) discard;
        float t0 = max((uH.x + uH.y - ro.y) / min(rd.y, -1e-4), 0.0), t1 = (uH.x - ro.y) / min(rd.y, -1e-4);
        const float limit = 8800.0; if (t0 > limit) discard; t1 = min(t1, t0 + 2200.0);
        float toZ = max(dot(rd, -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])), 0.05);
        float dev = textureLod(skDepth, gl_FragCoord.xy / skRes, 0.0).r, scene = dev >= 1.0 ? 1e6 : skLinear(dev) / toZ;
        if (scene < t0) discard;
        float lod = clamp(log2(t0 / 500.0), 0.0, 5.0);
        float stepL = (t1 - t0) / 10.0, t = t0 + stepL * skIGN(gl_FragCoord.xy) * 0.6, prev = t0, hit = t1;
        vec3 p = ro;
        for (int i = 0; i < 10; i++) {
          p = ro + rd * t;
          float d = p.y - (uH.x + uH.y * hgt(p.xz, lod));
          if (d < 0.0) { float a = prev, b = t; for (int k = 0; k < 4; k++) { float m = 0.5 * (a + b); vec3 q = ro + rd * m; if (q.y < uH.x + uH.y * hgt(q.xz, lod)) b = m; else a = m; } hit = b; break; }
          prev = t; t += stepL;
        }
        p = ro + rd * hit;
        float h = hgt(p.xz, lod), e = 12.0 + hit * 0.015;
        // Relief is exaggerated for lighting: a real cloud deck towers far more than the height players can reach
        vec3 n = normalize(vec3(h - hgt(p.xz + vec2(e, 0.0), lod), e / (uH.y * 3.2), h - hgt(p.xz + vec2(0.0, e), lod)));
        vec2 sd = normalize(skSunDir.xz + 1e-4); float rise = max(skSunDir.y, 0.12) / length(skSunDir.xz + 1e-4) / (uH.y * 3.2);
        float block = max(max(hgt(p.xz + sd * 45.0, lod) - h - 45.0 * rise, hgt(p.xz + sd * 110.0, lod) - h - 110.0 * rise), hgt(p.xz + sd * 230.0, lod) - h - 230.0 * rise);
        float shade = 1.0 - smoothstep(-0.02, 0.16, block);
        float occ = smoothstep(0.10, 0.80, h), cosT = max(dot(rd, skSunDir), 0.0);
        float wrap = clamp(dot(n, skSunDir) * 0.75 + 0.25, 0.0, 1.0);
        vec3 col = skSunColor * (wrap * mix(0.03, 0.27, shade) * mix(0.45, 1.0, occ) + pow(cosT, 10.0) * 0.25 * occ)
                 + skSky(vec3(0.0, 1.0, 0.0), 5.0) * mix(0.22, 0.62, occ) * (0.7 + 0.3 * n.y);
        col *= uColor;
        // Dissolves into the same haze the sky has at the horizon, so there is no line between them
        float haze = max(max(skFogAmount(ro, rd, hit), smoothstep(500.0, 5200.0, hit)), exp(rd.y * 11.0) * 0.97);
        col = mix(col, skFogTint(rd), haze);
        float a = uH.w * clamp((scene - hit) / 26.0, 0.0, 1.0) * (1.0 - smoothstep(6200.0, limit, hit)) * smoothstep(4.0, 60.0, hit);
        oColor = vec4(min(col, vec3(30.0)) * a, a);
        oDepth = vec4(a > 0.5 ? hit * toZ : 0.0, 0.0, 0.0, 1.0);
      }`,
  });
  const geo = new THREE.CircleGeometry(9000, 48).rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'cloud-sea';
  mesh.frustumCulled = false;
  mesh.layers.set(LAYER.SEA);
  return { object3D: mesh, material: mat, sea: true, update() {}, dispose() { geo.dispose(); mat.dispose(); mesh.removeFromParent(); } };
}
