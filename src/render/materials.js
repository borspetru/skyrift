import * as THREE from 'three';
import { G, SK_COMMON, toColor, toVec3 } from './globals.js';
import { shareUniforms } from './chunks.js';

const VERT_PARS = /* glsl */`
varying vec3 vSkPos;
varying vec3 vSkNrm;
#ifdef SK_LOCAL
varying mat3 vSkToView; // object space to view space; three.js only declares normalMatrix in vertex shaders
#endif
#ifdef SK_WIND
uniform float skTime;
uniform vec4 skWind;
uniform vec3 skSunDir;
uniform vec3 skSway;
#endif
`;

// World-space sway: trunk bend grows with height above the instance origin, plus a fast leaf flutter.
const VERT_WIND = /* glsl */`
#ifdef SK_WIND
{
  mat4 skM = modelMatrix;
  #ifdef USE_INSTANCING
    skM = modelMatrix * instanceMatrix;
  #endif
  vec3 skO = skM[3].xyz;
  vec3 skW = mat3(skM) * transformed;
  float skH = clamp(abs(skW.y) * 0.16, 0.0, 2.5);
  float skPh = dot(skO.xz, vec2(0.13, 0.17));
  float gust = 0.6 + 0.4 * sin(skTime * 0.7 + skPh * 0.6) * skWind.w + 0.25 * sin(skTime * 2.1 + skPh);
  vec3 d = vec3(skWind.x, 0.0, skWind.y) * (skH * skH * skSway.x * gust);
  vec3 q = skW + skO;
  d += vec3(sin(skTime * 5.3 + q.x * 1.9 + q.y), sin(skTime * 6.7 + q.z * 2.3) * 0.7, sin(skTime * 4.9 + q.z * 1.7 + q.y)) * (skSway.y * min(skH, 1.0) * (0.4 + skWind.z * 0.6));
  d *= skWind.z;
  transformed += transpose(mat3(skM)) * d / max(dot(skM[1].xyz, skM[1].xyz), 1e-6);
}
#endif
`;

// Leaf cards look up their shadow a little towards the sun: far crowns are three big cards, which would otherwise throw hard,
// straight-edged shadows on each other.
const VERT_SHADOW = /* glsl */`
#if defined(SK_LEAF) && defined(USE_SHADOWMAP)
  vec3 skLift = skSunDir * clamp(length(mvPosition.xyz) * 0.045, 0.3, 4.5);
  worldPosition.xyz += skLift;
#endif
#include <shadowmap_vertex>
#if defined(SK_LEAF) && defined(USE_SHADOWMAP)
  worldPosition.xyz -= skLift;
#endif
`;

const VERT_OUT = /* glsl */`
{
  vec4 skWp = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
    skWp = batchingMatrix * skWp;
  #endif
  #ifdef USE_INSTANCING
    skWp = instanceMatrix * skWp;
  #endif
  #ifdef SK_LOCAL
    vec3 skS = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
    vSkPos = position * skS;
    vSkNrm = normal;
    vSkToView = normalMatrix;
    #ifdef USE_INSTANCING
      vSkToView = normalMatrix * mat3(instanceMatrix);
    #endif
  #else
    vSkPos = (modelMatrix * skWp).xyz;
    vSkNrm = transformedNormal * mat3(viewMatrix);
  #endif
}
`;

const FRAG_PARS = /* glsl */`
varying vec3 vSkPos;
varying vec3 vSkNrm;
#ifdef SK_LOCAL
varying mat3 vSkToView;
#endif
uniform float skScale;
uniform float skNoiseAmt;
uniform vec3 skTint;
#ifdef SK_TRIPLANAR
  uniform sampler2D skMap, skNor, skArmMap;
  uniform float skNorScale;
#endif
#ifdef SK_TOP
  uniform sampler2D skTopMap, skTopNor, skTopArm;
  uniform vec4 skTop; // scale, slope start, slope end, noise
  uniform vec3 skTopTint;
#endif
#ifdef SK_COVER
  uniform vec4 skSnow; // amount, slope threshold, minimum height, height blend
  uniform vec4 skMoss;
  uniform vec3 skMossColor;
#endif
#ifdef SK_STRATA
  uniform vec3 skStrataCol[4];
  uniform vec3 skStrata; // bands per metre, strength, warp
#endif
#ifdef SK_WET
  uniform float skWetAmt;
#endif
#ifdef SK_SSS
  uniform vec4 skSss;
  uniform float skThick;
  float skThickness;
#endif
#ifdef SK_ICE
  uniform vec3 skIceDeep;
#endif
#ifdef SK_PLANAR
  uniform sampler2D skRefl;
  uniform mat4 skReflMat;
  uniform vec4 skReflOpt; // on, distortion, strength, puddle amount
#endif
vec3 skArm = vec3(1.0, 1.0, 1.0);
vec3 skNw;        // shading normal in material space
#ifdef SK_EMI
  uniform sampler2D skEmiMap;
#endif
vec3 skEmi = vec3(1.0);
float skCover = 0.0, skWetMask = 0.0, skN1, skN2, skDist;
vec3 skTri(sampler2D t, vec3 p, vec3 w, vec3 dx, vec3 dy) {
  vec3 c = vec3(0.0);
  if (w.x > 0.0) c += w.x * textureGrad(t, p.zy, dx.zy, dy.zy).rgb;
  if (w.y > 0.0) c += w.y * textureGrad(t, p.xz, dx.xz, dy.xz).rgb;
  if (w.z > 0.0) c += w.z * textureGrad(t, p.xy, dx.xy, dy.xy).rgb;
  return c;
}
`;

// Runs where three.js would sample the colour map; also prepares roughness, metalness, AO and normal.
const FRAG_SURFACE = /* glsl */`
#include <map_fragment>
vec3 skNg = normalize(vSkNrm);
#ifdef DOUBLE_SIDED
  if (!gl_FrontFacing) skNg = -skNg;
#endif
skNw = skNg;
skDist = length(vViewPosition);
skN1 = texture2D(skNoise, vSkPos.xz * 0.011 + vSkPos.y * vec2(0.007, -0.005)).r;
{ // seen along the main axis of the surface, so it is never stretched
  vec3 q = vSkPos * 0.047, w = skNg * skNg; w *= w; w /= w.x + w.y + w.z;
  skN2 = dot(w, vec3(texture2D(skNoise, q.zy).g, texture2D(skNoise, q.xz + 0.37).g, texture2D(skNoise, q.xy + 0.71).g));
}
#ifdef SK_TRIPLANAR
{
  vec3 p = vSkPos * skScale, dx = dFdx(p), dy = dFdy(p);
  vec3 w = pow(abs(skNg), vec3(6.0));
  w = max(w / (w.x + w.y + w.z) - 0.12, 0.0); w /= w.x + w.y + w.z;
  float far = smoothstep(25.0, 140.0, skDist) * 0.75;
  vec3 alb = skTri(skMap, p, w, dx, dy);
  #ifdef SK_EMI
    skEmi = skTri(skEmiMap, p, w, dx, dy);   // lit windows: a facade must keep its own scale at any distance
  #else
  vec3 big = skTri(skMap, p * 0.23 + 0.31, w, dx * 0.23, dy * 0.23);
  alb = mix(alb, big, far);
  // The texture's own light and dark patches, enlarged: keeps the ground readable once fine detail has blurred away
  alb *= mix(1.0, clamp(pow(dot(big, vec3(0.33)) / max(dot(textureLod(skMap, p.xz, 9.0).rgb, vec3(0.33)), 0.01), 1.7), 0.45, 1.9), 0.65);
  #endif
  if (skReflecting < 0.5) {
    skArm = skTri(skArmMap, p, w, dx, dy);
    vec3 n = vec3(0.0), t;
    float s = skNorScale;
    if (w.x > 0.0) { t = textureGrad(skNor, p.zy, dx.zy, dy.zy).xyz * 2.0 - 1.0; t = vec3(t.xy * s + skNg.zy, abs(t.z) * skNg.x); n += w.x * t.zyx; }
    if (w.y > 0.0) { t = textureGrad(skNor, p.xz, dx.xz, dy.xz).xyz * 2.0 - 1.0; t = vec3(t.xy * s + skNg.xz, abs(t.z) * skNg.y); n += w.y * t.xzy; }
    if (w.z > 0.0) { t = textureGrad(skNor, p.xy, dx.xy, dy.xy).xyz * 2.0 - 1.0; t = vec3(t.xy * s + skNg.xy, abs(t.z) * skNg.z); n += w.z * t.xyz; }
    skNw = normalize(n);
  } else skArm = vec3(1.0, 0.8, 0.0);
  #ifdef SK_STRATA
  {
    float y = vSkPos.y * skStrata.x + (skN1 - 0.5) * skStrata.z + (skN2 - 0.5) * skStrata.z * 0.25;
    float band = fract(y * 0.25) * 4.0, k = smoothstep(0.55, 0.95, fract(band));
    int i = int(band);
    vec3 col = mix(skStrataCol[i], skStrataCol[(i + 1) & 3], k);
    float thin = texture2D(skNoise, vec2(vSkPos.y * skStrata.x * 0.9, skN1 * 0.2)).g;
    float side = 1.0 - smoothstep(0.55, 0.9, abs(skNg.y));
    float lum = dot(alb, vec3(0.3, 0.55, 0.15));
    alb = mix(alb, col * (0.35 + lum * 1.9) * (0.72 + thin * 0.56), skStrata.y * mix(0.45, 1.0, side));
  }
  #endif
  #ifdef SK_TOP
  {
    float k = skNg.y + (skN2 - 0.5) * skTop.w + (skArm.r - 0.7) * 0.25;
    float a = smoothstep(skTop.y, skTop.z, k);
    if (a > 0.003) {
      vec2 q = vSkPos.xz * skTop.x, qx = dFdx(q), qy = dFdy(q);
      vec3 c = textureGrad(skTopMap, q, qx, qy).rgb;
      vec3 bigT = textureGrad(skTopMap, q * 0.19 + 0.4, qx * 0.19, qy * 0.19).rgb;
      c = mix(c, bigT, max(far, 0.25));
      c *= mix(1.0, clamp(pow(dot(bigT, vec3(0.33)) / max(dot(textureLod(skTopMap, q, 9.0).rgb, vec3(0.33)), 0.01), 1.7), 0.45, 1.9), 0.65);
      // A band of bare soil where the turf gives way to rock
      alb = mix(alb, vec3(0.135, 0.105, 0.075) * (0.5 + skN2), smoothstep(0.0, 0.25, a) * 0.85);
      alb = mix(alb, c * skTopTint, smoothstep(0.35, 0.8, a));
      if (skReflecting < 0.5) {
        skArm = mix(skArm, textureGrad(skTopArm, q, qx, qy).rgb, a);
        vec3 t = textureGrad(skTopNor, q, qx, qy).xyz * 2.0 - 1.0;
        skNw = normalize(mix(skNw, vec3(t.x + skNg.x, abs(t.z) * skNg.y, t.y + skNg.z), a));
      }
      skCover = a;
    }
  }
  #endif
  diffuseColor.rgb *= alb;
}
#else
  #ifdef USE_ROUGHNESSMAP
    skArm = texture2D(roughnessMap, vRoughnessMapUv).rgb;
  #endif
#endif
diffuseColor.rgb *= skTint;
#if defined(SK_NOISE) && defined(SK_TRIPLANAR)
{
  // Turf: photographs of grass are far greener than a meadow seen from the air. Dull it, then vary it from
  // deep green hollows to dry, sunburnt patches, and let soil show where the ground falls away.
  vec3 c = diffuseColor.rgb; float veg = saturate((c.g - max(c.r, c.b)) * 5.0 / max(c.g, 0.01));
  if (veg > 0.01) {
    float l = dot(c, vec3(0.25, 0.65, 0.10));
    vec3 t = mix(c, l * vec3(0.92, 1.0, 0.50), 0.50);
    float dry = smoothstep(0.38, 0.66, skN1 * 0.65 + skN2 * 0.4);
    t *= mix(vec3(0.46, 0.66, 0.52), vec3(1.14, 1.04, 0.66), dry);
    float bare = smoothstep(0.93, 0.70, skNg.y + (skN2 - 0.5) * 0.30) + smoothstep(0.70, 0.86, skN2 * 0.8 + skN1 * 0.3) * 0.6;
    t = mix(t, vec3(0.165, 0.128, 0.088) * (0.45 + l * 3.0), saturate(bare) * 0.8);
    diffuseColor.rgb = mix(c, t, veg);
  }
}
#endif
#ifdef SK_NOISE
{
  // Break up tiling: broad value and hue drift, then dirt that gathers in cavities
  float v = (skN1 - 0.5) * 1.5 + (skN2 - 0.5) * 0.9;
  diffuseColor.rgb *= max(1.0 + v * skNoiseAmt, 0.2);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.22, 0.98, 0.72), saturate((skN2 - 0.40) * 1.6 + (skN1 - 0.5) * 2.2) * skNoiseAmt * 0.8);
  float dirt = saturate((0.86 - skArm.r) * 1.8 + (skN2 - 0.55) * 1.2) * skNoiseAmt;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.58, 0.52, 0.46), dirt * 0.65);
  skArm.g = saturate(skArm.g + (skN2 - 0.5) * 0.35 * skNoiseAmt);
}
#endif
#ifdef SK_COVER
{
  float up = (vec4(skNg, 0.0)).y;
  float rough = (skN2 - 0.5) * 0.7 + (skN1 - 0.5) * 0.5;
  float m = smoothstep(skMoss.y - 0.12, skMoss.y + 0.22, up + rough + (0.8 - skArm.r) * 0.5) * skMoss.x;
  m *= smoothstep(0.0, max(skMoss.w, 0.01), vSkPos.y - skMoss.z + rough * skMoss.w);
  diffuseColor.rgb = mix(diffuseColor.rgb, skMossColor * (0.55 + skN2 * 0.9) * (0.7 + 0.3 * skArm.r), m * 0.9);
  skArm.g = mix(skArm.g, 0.95, m);
  float s = smoothstep(skSnow.y - 0.10, skSnow.y + 0.14, up + rough * 0.8 + (skArm.r - 0.75) * 0.25) * skSnow.x;
  s *= smoothstep(0.0, max(skSnow.w, 0.01), vSkPos.y - skSnow.z + rough * skSnow.w);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.90, 0.96) * (0.90 + skN2 * 0.16), s);
  skArm = mix(skArm, vec3(1.0, 0.55 + skN2 * 0.3, 0.0), s);
  skNw = normalize(mix(skNw, skNg, max(s * 0.75, m * 0.4)));
  skCover = max(skCover, s);
}
#endif
#if defined(SK_WET)
{
  float flat_ = smoothstep(0.75, 0.97, skNg.y);
  float w = saturate(max(skWetAmt, skWeather.x));
  float puddle = smoothstep(0.62 - w * 0.34, 0.70 - w * 0.26, skN1 * 0.7 + skN2 * 0.35 + (0.9 - skArm.r) * 0.3) * flat_;
  skWetMask = saturate(w * 0.55 + puddle * w);
  diffuseColor.rgb *= mix(1.0, 0.52, skWetMask * (1.0 - skArm.b));
  skArm.g = mix(skArm.g, mix(skArm.g * 0.45, 0.045, puddle), w);
  skNw = normalize(mix(skNw, skNg, puddle * w * 0.95));
}
#endif
#ifdef SK_ICE
{
  // Parallax layers of cracks and cloudy depth inside the ice
  vec3 V = normalize(cameraPosition - vSkPos);
  vec3 an = abs(skNg);
  vec2 p, o;
  if (an.y > max(an.x, an.z)) { p = vSkPos.xz; o = V.xz / max(abs(V.y), 0.35); }
  else if (an.x > an.z) { p = vSkPos.zy; o = V.zy / max(abs(V.x), 0.35); }
  else { p = vSkPos.xy; o = V.xy / max(abs(V.z), 0.35); }
  // Cracks come in clusters with clear ice between them, never an even net
  float c1 = texture2D(skNoise, (p - o * 0.25) * 0.045).b * smoothstep(0.46, 0.66, skN1 * 0.6 + skN2 * 0.5);
  float c2 = texture2D(skNoise, (p - o * 1.1) * 0.027 + 0.4).b * smoothstep(0.40, 0.62, skN2);
  float cloudy = texture2D(skNoise, (p - o * 0.7) * 0.021 + 0.2).a;
  float fr = pow(1.0 - saturate(abs(dot(V, skNg))), 2.0);
  vec3 deep = mix(skIceDeep, diffuseColor.rgb, 0.25 + 0.55 * cloudy);
  diffuseColor.rgb = mix(deep, vec3(0.85, 0.95, 1.0), saturate(c1 * 0.27 + c2 * 0.15 + fr * 0.25) * (1.0 - skCover)) * (1.0 - skCover) + diffuseColor.rgb * skCover;
  // White, frosted sheets between clear blue ones, tens of metres across
  float frost = smoothstep(0.40, 0.68, texture2D(skNoise, p * 0.0065 + 0.13).r * 0.65 + skN2 * 0.35) * (1.0 - skCover);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.70, 0.80, 0.86) * (0.8 + 0.4 * skN2), frost * 0.62);
  skArm.g = mix(skArm.g, 0.16 + skN2 * 0.22 + c1 * 0.25 + frost * 0.35, 0.8 * (1.0 - skCover));
}
#endif
#if defined(SK_WIND) && defined(USE_ALPHATEST)
{
  // Leaf cards vanish as they turn edge-on, where their picture would smear into streaks. The flat card that fills far crowns
  // from above goes sooner: from the side it makes a tree look like a mushroom. Cards right at the lens go too.
  vec3 cN = normalize(cross(dFdx(vSkPos), dFdy(vSkPos)));
  float facing = abs(dot(cN, normalize(cameraPosition - vSkPos))), flat_ = smoothstep(0.80, 0.96, abs(cN.y));
  diffuseColor.a *= mix(smoothstep(0.10, 0.34, facing), smoothstep(0.22, 0.55, facing), flat_) * smoothstep(0.5, 1.8, skDist);
}
#endif
#ifdef SK_SSS
  skThickness = saturate(skThick + (skN2 - 0.5) * 0.35 + skCover * 0.3);
#endif
`;

const FRAG_ROUGH = /* glsl */`
float roughnessFactor = roughness * skArm.g;
`;
const FRAG_METAL = /* glsl */`
float metalnessFactor = metalness;
#if defined(SK_TRIPLANAR) || defined(USE_METALNESSMAP)
  metalnessFactor *= skArm.b;
#endif
`;
const FRAG_NORMAL = /* glsl */`
#include <normal_fragment_maps>
#ifdef SK_TRIPLANAR
  #ifdef SK_LOCAL
    normal = normalize(vSkToView * skNw);
  #else
    normal = normalize((viewMatrix * vec4(skNw, 0.0)).xyz);
  #endif
#elif defined(SK_COVER) || defined(SK_WET)
  normal = normalize(mix(normal, nonPerturbedNormal, max(skCover * 0.75, skWetMask * 0.6)));
#endif
#ifdef SK_WATER
  normal = normalize((viewMatrix * vec4(skWaterNormal(vSkWorld, skDist), 0.0)).xyz);
#endif
`;
const FRAG_AO = /* glsl */`
#include <aomap_fragment>
#ifdef SK_TRIPLANAR
  reflectedLight.indirectDiffuse *= skArm.r;
  reflectedLight.indirectSpecular *= computeSpecularOcclusion(saturate(dot(geometryNormal, geometryViewDir)), skArm.r, material.roughness);
  reflectedLight.directDiffuse *= 0.55 + 0.45 * skArm.r;
#endif
#ifdef SK_SSS
  // Light bleeding through from the bright side of the sky
  reflectedLight.indirectDiffuse += skSky(-(vec4(geometryNormal, 0.0) * viewMatrix).xyz, 5.0) * skSss.rgb * (0.05 + diffuseColor.rgb) * skSss.a * (1.0 - skThickness) * 0.45;
#endif
#ifdef SK_PLANAR
  if (skReflecting < 0.5 && skReflOpt.x > 0.5) {
    vec4 rp = skReflMat * vec4(vSkWorld, 1.0);
    vec3 wn = (vec4(geometryNormal, 0.0) * viewMatrix).xyz;
    vec2 ruv = rp.xy / rp.w + wn.xz * skReflOpt.y * vec2(1.0, 1.6) / (1.0 + skDist * 0.012);
    vec2 blur = vec2(material.roughness * 0.030) * vec2(0.5, 1.0);
    vec3 rc = texture2D(skRefl, ruv).rgb;
    if (material.roughness > 0.10) {
      rc = rc * 0.28 + 0.18 * (texture2D(skRefl, ruv + blur * vec2(1.0, 0.4)).rgb + texture2D(skRefl, ruv + blur * vec2(-1.0, -0.4)).rgb
         + texture2D(skRefl, ruv + blur * vec2(0.3, 1.0)).rgb + texture2D(skRefl, ruv + blur * vec2(-0.3, -1.0)).rgb);
    }
    float nv = saturate(dot(geometryNormal, geometryViewDir));
    float f0 = mix(0.028, 0.6, metalnessFactor);
    float fr = f0 + (1.0 - f0) * pow(1.0 - nv, 5.0);
    #ifdef SK_WATER
      fr = 0.05 + 0.95 * pow(1.0 - nv, 3.4); // a little more mirror than real water at steep angles
    #endif
    float sharp = 1.0 - smoothstep(0.18, 0.55, material.roughness);
    vec3 planar = min(rc, vec3(30.0)) * fr * skReflOpt.z;
    reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, planar, sharp * step(0.0, rp.w));
  }
#endif
`;

const SK_KEYS = ['SK_TRIPLANAR', 'SK_TOP', 'SK_COVER', 'SK_STRATA', 'SK_WET', 'SK_SSS', 'SK_ICE', 'SK_WIND', 'SK_NOISE', 'SK_LOCAL', 'SK_PLANAR', 'SK_WATER', 'SK_ALPHA_MASK', 'SK_FOG_SCALE', 'SK_EMI', 'SK_LEAF'];
const blank = (() => {
  const make = (r, g, b) => {
    const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
    t.needsUpdate = true;
    return t;
  };
  return { map: make(255, 255, 255), normal: make(128, 128, 255), arm: make(255, 200, 0) };
})();

const amount = (v, defaults) => {
  if (v === undefined || v === null || v === false || v === 0) return null;
  if (v === true) return { ...defaults };
  return typeof v === 'number' ? { ...defaults, amount: v } : { ...defaults, ...v };
};

/**
 * Creates and upgrades materials so that everything lit in the game shares cascaded shadows, height fog,
 * procedural variation and the optional features below. Every option can be combined.
 *
 * opts:
 *  scale      triplanar: texture repeats per metre (default: 1 / the set's `tile`). UV-mapped: repeat multiplier.
 *  triplanar  true = project by world position (no UVs needed). space:'local' keeps it glued to moving objects.
 *  noise      0..1 large-scale colour/roughness variation, dirt and wear (default 0.5)
 *  tint       colour multiplier
 *  top        { set, scale, slope:[a,b], noise, tint } second texture set on upward faces (grass on rock)
 *  snow       0..1 or { amount, slope (0..1 up-facing threshold), minY, blend }
 *  moss       same as snow, plus color
 *  strata     { colors:[4], bands (per metre), strength, warp } sedimentary layers for cliffs
 *  wet        0..1 wetness: darkens, polishes, forms puddles on flat ground
 *  sss        true or { color, strength, thickness 0..1 } subsurface scattering
 *  ice        true or { deep: colour } internal cracks and depth
 *  wind       true or { bend, flutter } foliage sway
 *  roughness, metalness, normalScale, side, alphaTest, emissive... are passed to the material
 *  sharp      true = never motion-blurred (rings, pilot, moving hazards)
 *  fogScale   0..1 reduces fog, for things that must stay readable
 */
export class Materials {
  constructor() {
    this.live = new Set();
    this.info = new WeakMap();
    this.clones = new Map();
    this.sssEnabled = true;
  }

  /** A MeshStandardMaterial (or Physical when opts.physical) built from AssetManager textures. */
  fromTextureSet(set, opts = {}) {
    const Type = opts.physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    const mat = new Type({ roughness: opts.roughness ?? 1, metalness: opts.metalness ?? 1 });
    for (const k of ['color', 'emissive', 'emissiveIntensity', 'side', 'alphaTest', 'transparent', 'opacity', 'envMapIntensity', 'flatShading', 'vertexColors', 'name']) {
      if (opts[k] === undefined) continue;
      if (mat[k]?.isColor) toColor(opts[k], mat[k]); else mat[k] = opts[k];
    }
    if (!opts.triplanar && set) {
      const repeat = opts.scale ?? 1;
      const pick = (t) => {
        if (!t || repeat === 1) return t ?? null;
        const c = t.clone(); // shares the image and GPU upload, separate transform
        c.repeat.setScalar(repeat); c.wrapS = c.wrapT = THREE.RepeatWrapping;
        return c;
      };
      mat.emissiveMap = pick(set.emissiveMap);
      mat.map = pick(set.map); mat.normalMap = pick(set.normalMap);
      const arm = pick(set.armMap);
      mat.aoMap = arm; mat.roughnessMap = arm; mat.metalnessMap = arm;
      if (opts.normalScale) mat.normalScale.setScalar(opts.normalScale);
    }
    if (set?.emissiveMap && opts.emissive === undefined) mat.emissive.set(0xffffff); // set.emissiveMap: lit windows and signs; brightness = emissiveIntensity
    return this.prepare(mat, { ...opts, set });
  }

  /**
   * Upgrades a standard/physical material and returns the one to use. Your own materials are changed in place
   * (safe to repeat with new options). Materials from AssetManager are shared, so those are cloned first; the
   * same material with the same options always gives the same clone, freed together with the asset.
   */
  prepare(mat, opts = {}) {
    if (Array.isArray(mat)) return mat.map((m) => this.prepare(m, opts));
    if (!mat || mat.isShaderMaterial) return mat;
    if (mat.userData.asset && !this.info.has(mat)) {
      let set = this.clones.get(mat);
      if (!set) {
        this.clones.set(mat, set = new Map());
        mat.addEventListener('dispose', () => { for (const c of set.values()) c.dispose(); this.clones.delete(mat); });
      }
      const key = JSON.stringify(opts, (k, v) => (v?.isTexture || v?.isMaterial ? v.uuid : v));
      if (!set.has(key)) {
        const c = mat.clone();
        c.userData = { foliage: mat.userData.foliage };
        set.set(key, this.prepare(c, mat.userData.foliage ? { wind: true, sss: { color: '#a9cf4a', strength: 0.8, thickness: 0.25 }, ...opts } : opts));
      }
      return set.get(key);
    }
    const u = {};
    const d = {};
    const V4 = (...v) => ({ value: new THREE.Vector4(...v) });
    u.skScale = { value: opts.scale ?? (opts.set?.tile ? 1 / opts.set.tile : 0.25) };
    u.skTint = { value: toColor(opts.tint ?? 0xffffff) };
    const noise = opts.noise === true ? 0.5 : opts.noise ?? 0.5;
    u.skNoiseAmt = { value: noise };
    if (noise > 0) d.SK_NOISE = 1;
    if (opts.space === 'local') d.SK_LOCAL = 1;
    if (opts.triplanar && opts.set) {
      d.SK_TRIPLANAR = 1;
      u.skMap = { value: repeat(opts.set.map) ?? blank.map };
      u.skNor = { value: repeat(opts.set.normalMap) ?? blank.normal };
      u.skArmMap = { value: repeat(opts.set.armMap) ?? blank.arm };
      if (opts.set.emissiveMap) { d.SK_EMI = 1; u.skEmiMap = { value: repeat(opts.set.emissiveMap) }; }
      u.skNorScale = { value: opts.normalScale ?? 1 };
      if (opts.top) {
        const t = opts.top, s = t.set ?? t;
        d.SK_TOP = 1;
        u.skTopMap = { value: repeat(s.map) ?? blank.map };
        u.skTopNor = { value: repeat(s.normalMap) ?? blank.normal };
        u.skTopArm = { value: repeat(s.armMap) ?? blank.arm };
        u.skTop = V4(t.scale ?? (s.tile ? 1 / s.tile : 0.3), t.slope?.[0] ?? 0.55, t.slope?.[1] ?? 0.78, t.noise ?? 0.5);
        u.skTopTint = { value: toColor(t.tint ?? 0xffffff) };
      }
      const st = amount(opts.strata, { bands: 0.12, strength: 0.7, warp: 1.6, colors: ['#8f4a2b', '#c98a57', '#a65a35', '#e0b183'] });
      if (st) {
        d.SK_STRATA = 1;
        u.skStrataCol = { value: [0, 1, 2, 3].map((i) => toColor(st.colors[i % st.colors.length])) };
        u.skStrata = { value: new THREE.Vector3(st.bands, st.strength, st.warp) };
      }
    }
    const snow = amount(opts.snow, { amount: 1, slope: 0.6, minY: -1e5, blend: 20 });
    const moss = amount(opts.moss, { amount: 0.7, slope: 0.55, minY: -1e5, blend: 10, color: '#4a5f22' });
    if (snow || moss) {
      d.SK_COVER = 1;
      u.skSnow = snow ? V4(snow.amount, snow.slope, snow.minY, snow.blend) : V4(0, 1, 0, 1);
      u.skMoss = moss ? V4(moss.amount, moss.slope, moss.minY, moss.blend) : V4(0, 1, 0, 1);
      u.skMossColor = { value: toColor(moss?.color ?? 0) };
    }
    if (opts.wet !== undefined && opts.wet !== false) { d.SK_WET = 1; u.skWetAmt = { value: opts.wet === true ? 0.8 : opts.wet }; }
    const sss = amount(opts.sss, { color: '#ffffff', strength: 1, thickness: 0.35 });
    if (sss) {
      if (this.sssEnabled) d.SK_SSS = 1;
      const c = toColor(sss.color);
      u.skSss = V4(c.r, c.g, c.b, sss.strength ?? sss.amount ?? 1);
      u.skThick = { value: sss.thickness };
    }
    const ice = amount(opts.ice, { deep: '#0b4f78' });
    if (ice) { d.SK_ICE = 1; u.skIceDeep = { value: toColor(ice.deep) }; }
    const wind = amount(opts.wind, { bend: 0.22, flutter: 0.05 });
    if (wind) {
      d.SK_WIND = 1;
      if (mat.alphaTest > 0) d.SK_LEAF = 1;
      u.skSway = { value: new THREE.Vector3(wind.bend * (wind.amount ?? 1), wind.flutter * (wind.amount ?? 1), 0) };
    }
    if (opts.sharp) d.SK_ALPHA_MASK = '0.25';
    if (opts.fogScale !== undefined) d.SK_FOG_SCALE = Number(opts.fogScale).toFixed(3);
    Object.assign(u, opts.uniforms ?? {});
    Object.assign(d, opts.defines ?? {});

    const old = this.info.get(mat);
    mat.defines = { ...(mat.defines ?? {}) };
    if (old) for (const k of SK_KEYS) delete mat.defines[k];
    Object.assign(mat.defines, d);
    const userHook = old ? old.userHook : (Object.prototype.hasOwnProperty.call(mat, 'onBeforeCompile') ? mat.onBeforeCompile : null);
    this.info.set(mat, { uniforms: u, opts, hasSss: !!sss, userHook });
    const water = opts.waterCode ?? '';
    mat.onBeforeCompile = (shader, renderer) => {
      userHook?.(shader, renderer);
      shareUniforms(shader);
      Object.assign(shader.uniforms, u);
      if (!shader.fragmentShader.includes('#include <map_fragment>') || !shader.fragmentShader.includes('#include <roughnessmap_fragment>')) return;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
        .replace('#include <displacementmap_vertex>', `#include <displacementmap_vertex>\n${VERT_WIND}`)
        .replace('#include <shadowmap_vertex>', VERT_SHADOW)
        .replace('#include <fog_vertex>', `#include <fog_vertex>\n${VERT_OUT}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${FRAG_PARS}${water}`)
        .replace('#include <map_fragment>', FRAG_SURFACE)
        .replace('#include <roughnessmap_fragment>', FRAG_ROUGH)
        .replace('#include <metalnessmap_fragment>', FRAG_METAL)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= skEmi;')
        .replace('#include <normal_fragment_maps>', FRAG_NORMAL)
        .replace('#include <aomap_fragment>', FRAG_AO + (opts.afterLight ?? ''));
    };
    const key = `sk|${userHook ? userHook.toString() : ''}|${opts.programKey ?? ''}`;
    mat.customProgramCacheKey = () => key;
    mat.needsUpdate = true;
    if (!old) {
      this.live.add(mat);
      mat.addEventListener('dispose', () => this.live.delete(mat));
    }
    return mat;
  }

  /** Uniform objects of a prepared material, for animating it (e.g. `uniforms(m).skTint.value`). */
  uniforms(mat) { return this.info.get(mat)?.uniforms; }

  /** Catches materials that never went through prepare(): wires shared uniforms and shadow flags. */
  adopt(root) {
    root.traverse((o) => {
      if (!o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (this.info.has(m)) {
          if (m.defines?.SK_WIND && !o.customDepthMaterial) o.customDepthMaterial = this.windDepth(m);
          continue;
        }
        if (m.isMeshStandardMaterial) { this.prepare(m, { noise: 0.25 }); continue; }
        if (Object.prototype.hasOwnProperty.call(m, 'onBeforeCompile') && !m.userData.skShared) {
          const own = m.onBeforeCompile;
          m.onBeforeCompile = (s, r) => { own(s, r); shareUniforms(s); };
          m.userData.skShared = true;
        }
      }
    });
  }

  /** Depth material that sways exactly like its colour material, so shadows move with the leaves. */
  windDepth(mat) {
    const info = this.info.get(mat);
    if (info.depth) return info.depth;
    const depth = info.depth = new THREE.MeshDepthMaterial({ map: mat.map, alphaMap: mat.alphaMap, alphaTest: mat.alphaTest, side: mat.side });
    depth.defines = { SK_WIND: 1 };
    depth.onBeforeCompile = (shader) => {
      shareUniforms(shader);
      shader.uniforms.skSway = info.uniforms.skSway;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float skTime; uniform vec4 skWind; uniform vec3 skSway;')
        .replace('#include <displacementmap_vertex>', `#include <displacementmap_vertex>\n${VERT_WIND}`);
    };
    depth.customProgramCacheKey = () => 'sk-wind-depth';
    mat.addEventListener('dispose', () => depth.dispose());
    return depth;
  }

  setSss(on) {
    if (on === this.sssEnabled) return;
    this.sssEnabled = on;
    for (const m of this.live) {
      if (!this.info.get(m)?.hasSss) continue;
      if (on) m.defines.SK_SSS = 1; else delete m.defines.SK_SSS;
      m.needsUpdate = true;
    }
  }
}

function repeat(tex) {
  if (!tex) return null;
  if (tex.wrapS !== THREE.RepeatWrapping || tex.wrapT !== THREE.RepeatWrapping) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    if (tex.image || tex.mipmaps?.length) tex.needsUpdate = true;
  }
  if (tex.anisotropy < 4) tex.anisotropy = 4;
  return tex;
}
