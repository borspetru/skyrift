import * as THREE from 'three';
import { LAYER, G, SK_DEPTH, SK_COMMON, SK_ROOF, toColor, toVec3 } from './globals.js';
import { reflectionUniforms } from './reflections.js';

/** Flat XZ geometry facing +Y from `size` ([x,z] or number), or the author's own geometry. */
function flatGeometry({ size = 400, geometry, segments = 1 }) {
  if (geometry) return geometry;
  const [w, h] = Array.isArray(size) ? size : [size, size];
  return new THREE.PlaneGeometry(w, h, segments, segments).rotateX(-Math.PI / 2);
}

const WATER_PARS = /* glsl */`
#define SK_WATER_ON
uniform sampler2D skWaves;
uniform vec4 skWave; // scale, strength, speed, foam
uniform vec2 skFlow;
uniform vec3 skDeep, skShallow;
uniform float skClarity;
${SK_DEPTH}
${SK_ROOF}
vec2 skW2(vec2 p) { return texture2D(skWaves, p).xy * 2.0 - 1.0; }
vec3 skWaterNormal(vec3 w, float dist) {
  vec2 p = w.xz * skWave.x, f = (skWind.xy * 0.35 + skFlow) * skTime * skWave.z * skWave.x;
  // Each scale runs in its own direction with an unrelated size, so no tile repeats visibly
  const mat2 A = mat2(0.80, 0.60, -0.60, 0.80), B = mat2(0.34, -0.94, 0.94, 0.34), C = mat2(-0.71, 0.70, -0.70, -0.71);
  vec2 n = skW2(p * 0.173 - f * 0.35) * 0.55 + (skW2(A * p * 0.61 + f * 0.7 + 0.3) * A) * 0.75;
  float near = 1.0 - smoothstep(20.0, 220.0, dist), calm = 0.45 + 1.1 * texture2D(skNoise, w.xz * 0.0045 + skTime * 0.002).r; // breeze patches
  if (near > 0.01) n += ((skW2(B * p * 2.37 - f * 1.4) * B) * 0.60 + (skW2(C * p * 6.9 + f * 2.2) * C) * 0.32) * near;
  n *= calm;
  if (skWeather.x > 0.01 && dist < 70.0 && !skRoofed(w)) {
    vec2 c = floor(w.xz * 1.6), q = fract(w.xz * 1.6) - 0.5; float h = skHash(c), a = fract(skTime * 1.3 + h), r = length(q + (vec2(h, skHash(c + 7.0)) - 0.5) * 0.5);
    n += normalize(q + 1e-4) * sin((r - a * 0.5) * 44.0) * smoothstep(0.09, 0.0, abs(r - a * 0.5)) * (1.0 - a) * 1.6 * skWeather.x;
  }
  return normalize(vec3(-n.x * skWave.y, 1.0, -n.y * skWave.y));
}`;

const WATER_SHADE = /* glsl */`
{
  float nv = saturate(dot(geometryNormal, geometryViewDir));
  float fr = 0.05 + 0.95 * pow(1.0 - nv, 3.4);
  vec2 suv = gl_FragCoord.xy / skRes;
  float surf = vViewPosition.z;
  // Refraction: shift by the ripple only, and never pick up something that stands in front of the water
  vec2 bend = (geometryNormal - normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)).xy * 0.05;
  float behind = skSceneDepth(suv + bend);
  float under = max((behind > surf ? behind : skSceneDepth(suv)) - surf, 0.0);
  float depthM = under * max(0.25, abs(dot(normalize(vSkWorld - cameraPosition), vec3(0.0, 1.0, 0.0))) * 1.4);
  // Red light is lost within a metre or two, green next, blue last: sand, then turquoise, then deep blue
  float body = 1.0 - exp(-depthM * skClarity * 1.5);
  vec3 absorb = exp(-depthM * skClarity * vec3(2.6, 0.62, 0.42));
  vec3 col = mix(skDeep, skShallow, absorb.g) * (vec3(0.35) + 0.65 * absorb);
  // Light scattered back out of the water, brighter on wave crests facing the sun
  vec3 lightIn = skSunColor * skSunShadow * max(skSunDir.y, 0.05) + skSky(vec3(0.0, 1.0, 0.0), 5.0) * 1.6;
  reflectedLight.directDiffuse = col * lightIn * 0.15 * (1.0 - fr);
  reflectedLight.indirectDiffuse = vec3(0.0);
  vec2 fp = vSkWorld.xz * skWave.x + skFlow * skTime * skWave.z * skWave.x;
  float pat = texture2D(skWaves, fp * 1.9 + skTime * 0.012).a * 0.6 + texture2D(skWaves, fp * 0.7 - skTime * 0.008).a * 0.5;
  // Shore foam: a ragged line of uneven width, plus thinning rings that wash outwards
  float ragged = texture2D(skNoise, vSkWorld.xz * 0.022 + skTime * 0.004).r * 1.5 + texture2D(skNoise, vSkWorld.xz * 0.13 - skTime * 0.01).g * 0.8;
  float shore = 1.0 - smoothstep(0.0, 0.8 + 3.0 * ragged, depthM);
  float wash = 0.5 + 0.5 * sin(depthM * 3.2 - skTime * 1.1 + ragged * 7.0);
  float foam = smoothstep(0.70, 1.25, pat * 0.75 + ragged * 0.22 + shore * (0.35 + 0.45 * wash) + skWave.w * 0.35) * saturate(shore * 1.5 + skWave.w);
  reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, vec3(0.8) * lightIn * RECIPROCAL_PI * 1.4, foam * 0.88);
  reflectedLight.indirectSpecular *= 1.0 - foam * 0.8;
  diffuseColor.a = saturate(max(max(body, fr), foam)) * smoothstep(0.0, 0.5, depthM);
}`;

export function createWater(ctx, opts = {}) {
  const { materials, reflections, noise } = ctx;
  const refl = reflectionUniforms(opts.distortion ?? 0.06, 1);
  const mat = materials.prepare(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: opts.roughness ?? 0.05, metalness: 0, transparent: true, depthWrite: true }), {
    noise: 0,
    defines: { SK_WATER: 1, ...(opts.planar === false ? {} : { SK_PLANAR: 1 }) },
    programKey: 'water', waterCode: WATER_PARS, afterLight: WATER_SHADE,
    uniforms: {
      ...refl, skWaves: { value: noise.waves },
      skWave: { value: new THREE.Vector4(opts.scale ?? 0.045, opts.waves ?? 0.16, opts.speed ?? 1.6, opts.foam ?? 0) },
      skFlow: { value: new THREE.Vector2(...(opts.flow ?? [0, 0])) },
      skDeep: { value: toColor(opts.deep ?? opts.color ?? '#0a4a5c').multiplyScalar(opts.deep ? 1 : 0.32) }, // one colour is enough: the depths are a darker version of it
      skShallow: { value: toColor(opts.shallow ?? opts.color ?? '#2f9a93') },
      skClarity: { value: opts.clarity ?? 0.22 },
    },
  });
  return reflective(ctx, new THREE.Mesh(flatGeometry(opts), mat), refl, opts, LAYER.FX);
}

/** Glossy ice with cracks and depth inside. opts: { size|geometry, color, deep, textures, planar } */
export function createIceFloor(ctx, opts = {}) {
  const refl = reflectionUniforms(opts.distortion ?? 0.02, opts.reflectivity ?? 1);
  const common = {
    scale: opts.scale ?? 0.12, noise: 0.3, ice: { deep: opts.deep ?? '#0a4468' }, snow: opts.snow, roughness: opts.roughness ?? 0.55,
    sss: { color: opts.color ?? '#9fdcff', strength: 0.5, thickness: 0.6 },
    defines: opts.planar === false ? {} : { SK_PLANAR: 1 }, uniforms: refl,
  };
  const mat = opts.textures
    ? ctx.materials.fromTextureSet(opts.textures, { ...common, triplanar: true, normalScale: 0.5, metalness: 0 })
    : ctx.materials.prepare(new THREE.MeshStandardMaterial({ roughness: common.roughness, metalness: 0 }), common);
  mat.color.copy(toColor(opts.color ?? '#b9e2f2'));
  return reflective(ctx, new THREE.Mesh(flatGeometry(opts), mat), refl, opts, LAYER.WORLD);
}

/** Rain-soaked ground whose puddles mirror the scene. opts: { size|geometry, textures, scale, wet, color } */
export function createWetGround(ctx, opts = {}) {
  const refl = reflectionUniforms(opts.distortion ?? 0.03, opts.reflectivity ?? 1);
  const common = {
    scale: opts.scale ?? 0.2, noise: 0.5, wet: opts.wet ?? 0.85, tint: opts.color,
    defines: opts.planar === false ? {} : { SK_PLANAR: 1 }, uniforms: refl,
  };
  const mat = opts.textures
    ? ctx.materials.fromTextureSet(opts.textures, { ...common, triplanar: true })
    : ctx.materials.prepare(new THREE.MeshStandardMaterial({ color: opts.color ?? 0x3a3d42, roughness: 0.85, metalness: 0 }), { ...common, tint: undefined });
  return reflective(ctx, new THREE.Mesh(flatGeometry(opts), mat), refl, opts, LAYER.WORLD);
}

function reflective({ reflections }, mesh, uniforms, opts, layer) {
  mesh.layers.set(layer);
  mesh.receiveShadow = true;
  if (opts.pos) toVec3(opts.pos, mesh.position);
  const surface = { mesh, uniforms };
  if (opts.planar !== false) reflections.add(surface);
  return {
    object3D: mesh, material: mesh.material,
    update() {},
    dispose() {
      reflections.remove(surface);
      if (!opts.geometry) mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.removeFromParent();
    },
  };
}

/**
 * Falling water. Origin is the middle of the lip; it falls along -Y and faces +Z.
 * opts: { width, height, pos, yaw, color, speed, mist (0..1) }
 */
export function createWaterfall(ctx, opts = {}) {
  const { width = 8, height = 40, speed = 1 } = opts;
  const group = new THREE.Group();
  if (opts.pos) toVec3(opts.pos, group.position);
  if (opts.yaw) group.rotation.y = opts.yaw;
  const geo = new THREE.PlaneGeometry(1, 1, 12, 32);
  const mat = new THREE.ShaderMaterial({
    name: 'waterfall', transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
    uniforms: {
      tWaves: { value: ctx.noise.waves }, uSize: { value: new THREE.Vector2(width, height) },
      uSpeed: { value: speed }, uColor: { value: toColor(opts.color ?? '#bfe6ee') },
    },
    vertexShader: /* glsl */`
      uniform vec2 uSize; uniform float uSpeed; uniform float skTime;
      varying vec2 vP; varying vec3 vW; varying float vX;
      void main() {
        float y = 0.5 - position.y;                 // 0 at the lip, 1 at the foot
        float fall = y * uSize.y;
        vX = position.x;
        float x = position.x * uSize.x * (1.0 + y * 0.14);
        float out_ = min(sqrt(fall) * 0.55, 3.2) - position.x * position.x * 1.2;
        out_ += sin(fall * 0.6 - skTime * uSpeed * 9.0 + position.x * 9.0) * 0.07;
        vec4 w = modelMatrix * vec4(x, -fall, out_, 1.0);
        vW = w.xyz; vP = vec2(x, fall);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      ${SK_COMMON}${SK_DEPTH}
      uniform sampler2D tWaves; uniform vec2 uSize; uniform float uSpeed; uniform vec3 uColor;
      varying vec2 vP; varying vec3 vW; varying float vX;
      void main() {
        float t = skTime * uSpeed, y = vP.y / uSize.y;
        // Water accelerates as it falls, so the streaks stretch
        float s = sqrt(vP.y + 1.0) * 2.0;
        // Long threads of water: high frequency across the sheet, very low along the fall, in three moving layers
        float a = texture2D(skNoise, vec2(vP.x * 0.21, s * 0.020 - t * 0.16)).g, b = texture2D(skNoise, vec2(vP.x * 0.47 + 0.4, s * 0.034 - t * 0.27)).g;
        float c = texture2D(skNoise, vec2(vP.x * 0.060 + 0.2, s * 0.045 - t * 0.33)).r;
        float clump = texture2D(tWaves, vec2(vP.x * 0.11, s * 0.075 - t * 0.55)).a;
        float streak = smoothstep(0.36, 0.72, a * 0.5 + b * 0.35 + c * 0.25 + (clump - 0.4) * 0.12);
        float foam = saturate(streak + smoothstep(0.7, 1.0, y) * 0.5 + smoothstep(0.03, 0.0, y) * 0.4);
        float edge = 1.0 - smoothstep(0.30, 0.5, abs(vX) + (c - 0.5) * 0.18);
        vec3 V = normalize(cameraPosition - vW);
        vec3 light = skSunColor * (0.24 + 0.45 * pow(saturate(dot(-V, skSunDir)), 4.0)) + skSky(vec3(0.0, 1.0, 0.0), 5.0) * 0.95;
        vec3 col = mix(uColor * uColor * 0.5, vec3(0.92), foam) * light;
        float d = length(cameraPosition - vW);
        float soft = saturate((skSceneDepth(gl_FragCoord.xy / skRes) - 1.0 / gl_FragCoord.w) * 0.8);
        float alpha = edge * mix(0.42, 0.95, foam) * soft * smoothstep(1.0, 0.90, y);
        col = mix(col, skFogTint(-V), skFogAmount(cameraPosition, -V, d));
        gl_FragColor = vec4(col, alpha);
      }`.replace(/saturate/g, 'skSat').replace('uniform sampler2D tWaves', 'float skSat(float x) { return clamp(x, 0.0, 1.0); }\n      uniform sampler2D tWaves'),
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const sheet = new THREE.Mesh(geo, mat);
  sheet.frustumCulled = false; sheet.layers.set(LAYER.FX); sheet.layers.enable(LAYER.MIRROR);
  sheet.renderOrder = 2;
  group.add(sheet);
  const children = [];
  const mist = opts.mist ?? 1;
  if (mist > 0) {
    const spray = ctx.fx.createParticles({ type: 'spray', pos: [0, -height + 0.5, 2], count: Math.round(130 * mist), spread: width * 0.5, up: 7, life: 1.5, size: 0.5, auto: false });
    const cloud = ctx.fx.createCloudBank({ center: [0, -height + 1.5, 3], size: [width * 1.7, Math.min(9, height * 0.25), width * 1.1], density: 0.42 * mist, count: 9, color: '#eef8fb', rise: 0.5, auto: false });
    group.add(spray.object3D, cloud.object3D);
    children.push(spray, cloud);
  }
  return {
    object3D: group, material: mat,
    update(dt, t, camera) { for (const c of children) c.update(dt, t, camera); },
    dispose() { for (const c of children) c.dispose(); geo.dispose(); mat.dispose(); group.removeFromParent(); },
  };
}
