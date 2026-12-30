import * as THREE from 'three';

/** Object layers. The world lives on layer 0; the others control which pass draws an object. */
export const LAYER = {
  WORLD: 0,
  /** Transparent effects drawn at full resolution after ambient occlusion. */
  FX: 1,
  /** Soft clouds drawn at half resolution together with the volumetric light. */
  ATMO: 2,
  /** Opaque detail that the planar reflection skips. */
  DETAIL: 3,
  /** FX objects that should also appear in the planar reflection (rings, cones). Enable in addition to FX. */
  MIRROR: 4,
  /** The cloud sea: drawn before FX, so rings and waterfalls in front of it stay in front. */
  SEA: 5,
};

/** Centre and radius of the ring to fly through next (radius 0 = none): kept clear of motion blur. */
export const nextRing = new THREE.Vector4(0, 0, 0, 0);
/** Centre and reach of the pilot (reach 0 = none), so that nothing meant to show through walls shows through the body. */
export const pilotAt = new THREE.Vector4(0, 0, 0, 0);

/** Uniforms shared by reference with every material in the game (see chunks.js). */
export const G = {
  skTime: { value: 0 },
  skSunDir: { value: new THREE.Vector3(0, 1, 0) },
  skSunColor: { value: new THREE.Color(1, 1, 1) },
  /** density, height falloff, base height, blend from fog colour to sky colour */
  skFog: { value: new THREE.Vector4(0.0006, 0.004, 0, 0.6) },
  skFogColor: { value: new THREE.Color(0.7, 0.8, 0.9) },
  /** maximum opacity, sun glow */
  skFogOpt: { value: new THREE.Vector2(0.97, 0.35) },
  skEnv: { value: null },
  skEnvInt: { value: 1 },
  skNoise: { value: null },
  /** cloud shadows: texture scale, strength, layer height, coverage threshold */
  skCloud: { value: new THREE.Vector4(1 / 900, 0, 900, 0.5) },
  /** wind direction x, z, strength, gustiness */
  skWind: { value: new THREE.Vector4(0.8, 0.6, 1, 0.5) },
  /** 1 while the planar reflection is drawn */
  skReflecting: { value: 0 },
  /** rain wetness 0..1, lightning flash 0..1 */
  skWeather: { value: new THREE.Vector2(0, 0) },
  /** half-resolution scene depth and its size, for soft particles and water foam */
  skDepth: { value: null },
  skCamRange: { value: new THREE.Vector2(0.3, 5000) },
  skRes: { value: new THREE.Vector2(1, 1) },
  /** height of the topmost solid surface, for keeping rain and snow outdoors (cover.js): map, corner and 1 / size in x and z, height of 0 */
  skRoof: { value: null },
  skRoofMap: { value: new THREE.Vector4(0, 0, 0, 0) },
  skRoofBase: { value: 0 },
};

/** GLSL: skRoofed(p) = true below a roof, where neither rain nor snow falls. */
export const SK_ROOF = /* glsl */`
#ifndef SK_ROOF
#define SK_ROOF
uniform highp sampler2D skRoof;
uniform vec4 skRoofMap;
uniform float skRoofBase;
bool skRoofed(vec3 p) {
  vec2 u = (p.xz - skRoofMap.xy) * skRoofMap.zw;
  if (skRoofMap.z == 0.0 || u != clamp(u, 0.0, 1.0)) return false;
  // The highest of four neighbours: closes hairline gaps between a roof and its walls
  vec2 e = 1.0 / vec2(textureSize(skRoof, 0));
  float h = max(max(textureLod(skRoof, u + e, 0.0).r, textureLod(skRoof, u - e, 0.0).r), max(textureLod(skRoof, u + vec2(e.x, -e.y), 0.0).r, textureLod(skRoof, u + vec2(-e.x, e.y), 0.0).r));
  return p.y - skRoofBase < max(h, textureLod(skRoof, u, 0.0).r) - 1.0;
}
#endif`;

/** GLSL declarations + helpers for the shared uniforms. Guarded so it can be included more than once. */
export const SK_COMMON = /* glsl */`
#ifndef SK_COMMON
#define SK_COMMON
uniform float skTime;
uniform vec3 skSunDir;
uniform vec3 skSunColor;
uniform vec4 skFog;
uniform vec3 skFogColor;
uniform vec2 skFogOpt;
uniform float skEnvInt;
uniform highp sampler2D skNoise;
uniform vec4 skCloud;
uniform vec4 skWind;
uniform float skReflecting;
uniform vec2 skWeather;
#ifdef ENVMAP_TYPE_PMREM
  #define SK_ENV envMap
#else
  uniform samplerCube skEnv;
  #define SK_ENV skEnv
#endif
float skHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float skIGN(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 skSky(vec3 d, float lod) { return textureLod(SK_ENV, d, lod).rgb * skEnvInt; }
/* Exponential height fog integrated along the ray. Returns opacity. */
float skFogAmount(vec3 ro, vec3 rd, float dist) {
  float f = max(skFog.y, 1e-5);
  float a0 = skFog.x * exp(clamp(-f * (ro.y - skFog.z), -20.0, 4.0));
  float k = f * rd.y * dist;
  float g = abs(k) < 1e-3 ? 1.0 : (1.0 - exp(-clamp(k, -40.0, 40.0))) / k;
  return (1.0 - exp(-min(a0 * dist * g, 30.0))) * skFogOpt.x;
}
vec3 skFogTint(vec3 rd) {
  vec3 d = normalize(vec3(rd.x, max(rd.y, 0.03), rd.z));
  vec3 c = mix(skFogColor, skSky(d, 4.0), skFog.w);
  float s = max(dot(rd, skSunDir), 0.0);
  c += skSunColor * skFogOpt.y * (0.10 * pow(s, 6.0) + 0.22 * pow(s, 32.0));
  return c * (1.0 + skWeather.y * 1.5);
}
float skCloudShadow(vec3 w) {
  if (skCloud.y <= 0.001) return 1.0;
  vec2 p = w.xz + skSunDir.xz / max(skSunDir.y, 0.15) * (skCloud.z - w.y);
  p = p * skCloud.x + skWind.xy * skTime * 0.004;
  float n = textureLod(skNoise, p, 1.0).r * 0.75 + textureLod(skNoise, p * 3.1 + 0.37, 1.0).g * 0.25;
  return 1.0 - skCloud.y * smoothstep(skCloud.w - 0.06, skCloud.w + 0.14, n);
}
#endif
`;

/** Soft-particle helper for shaders on the FX and ATMO layers. */
export const SK_DEPTH = /* glsl */`
uniform highp sampler2D skDepth;
uniform vec2 skCamRange;
uniform vec2 skRes;
float skLinear(float d) { return skCamRange.x * skCamRange.y / (skCamRange.y - d * (skCamRange.y - skCamRange.x)); }
float skSceneDepth(vec2 uv) { return skLinear(textureLod(skDepth, uv, 0.0).r); }
`;

const tmp = new THREE.Color();
/** Accepts anything a course author might write: Color, hex, css string or [r,g,b] (linear). */
export function toColor(c, out = new THREE.Color()) {
  if (c == null) return out;
  if (Array.isArray(c)) return out.setRGB(c[0], c[1], c[2]);
  if (c.isColor) return out.copy(c);
  return out.copy(tmp.set(c));
}

export const toVec3 = (v, out = new THREE.Vector3()) => (Array.isArray(v) ? out.set(v[0], v[1], v[2]) : out.copy(v));
