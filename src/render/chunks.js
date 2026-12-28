// Global shader patch. Replacing three.js chunks here (before any material compiles) means every built-in
// material, prepared or not, gets cascaded shadows, cloud shadows, height fog and the shared uniforms.
import * as THREE from 'three';
import { G, SK_COMMON } from './globals.js';

const C = THREE.ShaderChunk;

let patched = false;
export function patchChunks() {
  if (patched) return;
  patched = true;

  // ---- fog: exponential height fog tinted by the sky in the view direction
  C.fog_pars_vertex = /* glsl */`
#ifdef USE_FOG
  varying vec3 vSkWorld;
#endif`;
  C.fog_vertex = /* glsl */`
#ifdef USE_FOG
  vSkWorld = cameraPosition + mvPosition.xyz * mat3(viewMatrix);
#endif`;
  C.fog_pars_fragment = /* glsl */`
${SK_COMMON}
#ifdef USE_FOG
  varying vec3 vSkWorld;
#endif
#ifndef SK_FOG_SCALE
  #define SK_FOG_SCALE 1.0
#endif
float skSunShadow = 1.0;
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  float skCascadeShadow();
#endif`;
  C.fog_fragment = /* glsl */`
#ifdef USE_FOG
{
  vec3 skD = vSkWorld - cameraPosition;
  float skL = length(skD);
  skD /= max(skL, 1e-4);
  float skF = skFogAmount(cameraPosition, skD, skL) * SK_FOG_SCALE;
  gl_FragColor.rgb = mix(min(gl_FragColor.rgb, vec3(400.0)), skFogTint(skD), skF);
}
#endif
#ifdef SK_ALPHA_MASK
  gl_FragColor.a = SK_ALPHA_MASK;
#endif`;

  // ---- sun: directional lights with shadows are the cascades of one sun, so shade only once
  C.shadowmap_pars_fragment += /* glsl */`
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
// 5x5 tent filter from nine hardware PCF taps (Castano). Stable: no per-pixel noise.
float skPCF5(sampler2DShadow m, vec2 size, vec3 c) {
  vec2 t = 1.0 / size, uv = c.xy * size, b = floor(uv + 0.5);
  float s = uv.x + 0.5 - b.x, q = uv.y + 0.5 - b.y;
  b = (b - 0.5) * t;
  float uw0 = 4.0 - 3.0 * s, uw1 = 7.0, uw2 = 1.0 + 3.0 * s;
  float u0 = (3.0 - 2.0 * s) / uw0 - 2.0, u1 = (3.0 + s) / uw1, u2 = s / uw2 + 2.0;
  float vw0 = 4.0 - 3.0 * q, vw1 = 7.0, vw2 = 1.0 + 3.0 * q;
  float v0 = (3.0 - 2.0 * q) / vw0 - 2.0, v1 = (3.0 + q) / vw1, v2 = q / vw2 + 2.0;
  float r = uw0 * vw0 * texture(m, vec3(b + vec2(u0, v0) * t, c.z));
  r += uw1 * vw0 * texture(m, vec3(b + vec2(u1, v0) * t, c.z));
  r += uw2 * vw0 * texture(m, vec3(b + vec2(u2, v0) * t, c.z));
  r += uw0 * vw1 * texture(m, vec3(b + vec2(u0, v1) * t, c.z));
  r += uw1 * vw1 * texture(m, vec3(b + vec2(u1, v1) * t, c.z));
  r += uw2 * vw1 * texture(m, vec3(b + vec2(u2, v1) * t, c.z));
  r += uw0 * vw2 * texture(m, vec3(b + vec2(u0, v2) * t, c.z));
  r += uw1 * vw2 * texture(m, vec3(b + vec2(u1, v2) * t, c.z));
  r += uw2 * vw2 * texture(m, vec3(b + vec2(u2, v2) * t, c.z));
  return r / 144.0;
}
float skPCF3(sampler2DShadow m, vec2 size, vec3 c) {
  vec2 t = 0.5 / size;
  return 0.25 * (texture(m, vec3(c.xy + t * vec2(-1.0, -1.0), c.z)) + texture(m, vec3(c.xy + t * vec2(1.0, -1.0), c.z))
    + texture(m, vec3(c.xy + t * vec2(-1.0, 1.0), c.z)) + texture(m, vec3(c.xy + t * vec2(1.0, 1.0), c.z)));
}
float skEdge(vec3 c) {
  vec2 e = abs(c.xy - 0.5) * 2.0;
  return (1.0 - smoothstep(0.86, 0.98, max(e.x, e.y))) * step(c.z, 1.0) * step(0.0, c.z);
}
// Picks the sharpest cascade containing the point and cross-fades into the next one near its border.
float skCascadeShadow() {
  float rest = 1.0, s = 0.0;
  vec3 c = vDirectionalShadowCoord[0].xyz;
  float w = skEdge(c);
  if (w > 0.0) {
    c.z += directionalLightShadows[0].shadowBias;
    s += w * (skReflecting > 0.5 ? skPCF3(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, c)
                                 : skPCF5(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, c));
  }
  rest -= w;
  #if NUM_DIR_LIGHT_SHADOWS > 1
  if (rest > 0.001) {
    c = vDirectionalShadowCoord[1].xyz; w = skEdge(c) * rest;
    if (w > 0.0) { c.z += directionalLightShadows[1].shadowBias; s += w * skPCF5(directionalShadowMap[1], directionalLightShadows[1].shadowMapSize, c); }
    rest -= w;
  }
  #endif
  #if NUM_DIR_LIGHT_SHADOWS > 2
  if (rest > 0.001) {
    c = vDirectionalShadowCoord[2].xyz; w = skEdge(c) * rest;
    if (w > 0.0) { c.z += directionalLightShadows[2].shadowBias; s += w * skPCF3(directionalShadowMap[2], directionalLightShadows[2].shadowMapSize, c); }
    rest -= w;
  }
  #endif
  return s + rest;
}
#endif`;

  // ---- directional light loop
  const L = C.lights_fragment_begin;
  const a = L.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  const b = L.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  if (a < 0 || b < 0) throw new Error('SKYRIFT: lights_fragment_begin changed, patch needs updating');
  C.lights_fragment_begin = L.slice(0, a) + /* glsl */`
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
  DirectionalLight directionalLight = directionalLights[ 0 ];
  getDirectionalLightInfo( directionalLight, directLight );
  vec3 skSunRaw = directLight.color;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    skSunShadow = receiveShadow ? skCascadeShadow() : 1.0;
  #endif
  #ifdef USE_FOG
    skSunShadow *= skCloudShadow( vSkWorld );
  #endif
  directLight.color *= skSunShadow;
  RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  #ifdef SK_SSS
  {
    // Subsurface approximation: wrapped diffuse for soft terminators, plus view-dependent
    // transmission of light that enters from behind, both attenuated by thickness.
    vec3 sL = directLight.direction;
    float nl = dot( geometryNormal, sL );
    float thin = 1.0 - skThickness;
    float wrap = max( ( nl + 0.6 ) / 2.56, 0.0 ) - max( nl, 0.0 ) * 0.39;
    float back = pow( saturate( dot( geometryViewDir, -normalize( sL + geometryNormal * 0.3 ) ) ), 3.0 );
    float through = saturate( -nl ) * 0.55 + back * 1.4;
    float sh = mix( skSunShadow, 1.0, 0.25 );
    reflectedLight.directDiffuse += skSunRaw * sh * skSss.rgb * ( 0.10 + diffuseColor.rgb * 1.6 ) * skSss.a * ( max( wrap, 0.0 ) * 0.6 + through * thin ) * RECIPROCAL_PI * 1.2;
  }
  #endif
  // Any further directional light that is not a cascade
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
    #if ( UNROLLED_LOOP_INDEX > 0 ) && ( UNROLLED_LOOP_INDEX >= NUM_DIR_LIGHT_SHADOWS )
      directionalLight = directionalLights[ i ];
      getDirectionalLightInfo( directionalLight, directLight );
      RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    #endif
  }
  #pragma unroll_loop_end
#endif

` + L.slice(b);

  // Every material receives the shared uniforms by reference. Materials with their own onBeforeCompile
  // must call shareUniforms(shader); materials.prepare() and Renderer.setCourse() take care of that.
  THREE.Material.prototype.onBeforeCompile = function skShare(shader) { shareUniforms(shader); };
}

export function shareUniforms(shader) { Object.assign(shader.uniforms, G); }
