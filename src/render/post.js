import * as THREE from 'three';
import { N8AOPostPass } from 'n8ao';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { fsMaterial, drawFS, makeRT } from './fsq.js';
import { G, LAYER, SK_COMMON, nextRing, pilotAt, toColor } from './globals.js';

const DEPTH_GLSL = /* glsl */`
uniform vec2 skCamRange;
float skLinear(float d) { return skCamRange.x * skCamRange.y / (skCamRange.y - d * (skCamRange.y - skCamRange.x)); }
`;

/** N8AO computes and denoises occlusion; its own full-screen composite is skipped because ours also handles fog. */
const clamp01 = (x) => Math.min(1, Math.max(0, x));

class OcclusionPass extends N8AOPostPass {
  constructor(scene, camera) {
    super(scene, camera, 64, 64);
    this.configuration.gammaCorrection = false;
    this.configuration.transparencyAware = false;
    this.outputTargetInternal.dispose();
    this.outputTargetInternal = makeRT(1, 1);
    this.outputTargetInternal.setSize = () => {};
    this.effectCompositerQuad.render = () => {};
    this.copyQuad.render = () => {};
  }
  get texture() { return this.writeTargetInternal.texture; }
  configureDenoisePass(...args) {
    super.configureDenoisePass(...args);
    // Plain lookups inside the sample loop need gradients there; these maps have a single level anyway
    const m = this.standardDenoiseMaterial;
    m.fragmentShader = m.fragmentShader.replace(/texture2D\((tDiffuse|sceneDepth), uv \+ offset\)/g, 'textureLod($1, uv + offset, 0.0)');
  }
}

/**
 * Everything after the lit scene: occlusion, volumetric light, clouds, motion blur, bloom, tone mapping,
 * grading, vignette and antialiasing. The last five of those share one full-screen shader plus SMAA.
 */
export class Post {
  constructor({ webgl, scene, camera, shadows, timer }) {
    Object.assign(this, { webgl, scene, camera, shadows, timer });
    this.boostBlur = 0;
    this.slow = 0;
    this.base = { wb: new THREE.Vector3(1, 1, 1), vignette: 0.32, saturation: 1 }; // the course's own grade
    this.stillness = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? { matches: false };
    this.opts = { ao: true, aoHalf: true, volumetrics: true, volSteps: 12, motionBlur: true, mbStrength: 0.5, mbTaps: 8, bloom: true, antialias: true };
    this.w = this.h = 0;
    this.prevVP = new THREE.Matrix4(); this.vp = new THREE.Matrix4(); this.reproj = new THREE.Matrix4();
    this.prevPos = new THREE.Vector3(); this.hasPrev = false;
    this.pilot = new THREE.Vector3(); this.flow = new THREE.Vector3();
    this.bloomRTs = [];
    this.#materials();
  }

  #materials() {
    const v = (value) => ({ value });
    this.depthMat = fsMaterial(/* glsl */`
      uniform highp sampler2D tDepth;
      void main() { // farthest of four: a background pixel can then never pick up the atmosphere of something in front of it
        ivec2 p = ivec2(gl_FragCoord.xy), b = p * 2; ivec2 m = textureSize(tDepth, 0) - 1;
        float a0 = texelFetch(tDepth, min(b, m), 0).r, a1 = texelFetch(tDepth, min(b + ivec2(1, 0), m), 0).r,
              a2 = texelFetch(tDepth, min(b + ivec2(0, 1), m), 0).r, a3 = texelFetch(tDepth, min(b + 1, m), 0).r;
        gl_FragColor = vec4(max(max(a0, a1), max(a2, a3)), 0.0, 0.0, 1.0);
      }`, { tDepth: v(null) });

    // Adds the sea's surface to the shared depth, so rings, waterfalls and cloud banks fade into it softly
    this.seaDepthMat = fsMaterial(/* glsl */`
      ${DEPTH_GLSL} uniform highp sampler2D skDepth, tSeaDepth; varying vec2 vUv;
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy); float d = texelFetch(skDepth, p, 0).r, z = texelFetch(tSeaDepth, p, 0).r, n = skCamRange.x, f = skCamRange.y;
        gl_FragColor = vec4(z > 0.0 ? min(d, clamp((f - n * f / z) / (f - n), 0.0, 0.999999)) : d, 0.0, 0.0, 1.0);
      }`, { skDepth: v(null), tSeaDepth: v(null) });

    this.aoMat = fsMaterial(/* glsl */`
      ${SK_COMMON}${DEPTH_GLSL}
      uniform highp sampler2D tDepth, tAO, tAODepth, tSea, skDepth; uniform mat4 uInvVP; uniform vec3 uCam; uniform float uPower, uFloor; varying vec2 vUv;
      void main() {
        float d = textureLod(tDepth, vUv, 0.0).r, ao = 1.0, z = skLinear(d);
        vec4 sea = vec4(0.0);
        #ifdef SEA
        {
          ivec2 sz = textureSize(tSea, 0); vec2 p = vUv * vec2(sz) - 0.5; ivec2 b = ivec2(floor(p)); vec2 f = fract(p); float ws = 0.0;
          for (int i = 0; i < 4; i++) {
            ivec2 o = ivec2(i & 1, i >> 1), q = clamp(b + o, ivec2(0), sz - 1);
            float e = abs(skLinear(texelFetch(skDepth, q, 0).r) - z) / (z * 0.04 + 0.15);
            float k = ((o.x == 0 ? 1.0 - f.x : f.x) * (o.y == 0 ? 1.0 - f.y : f.y) + 0.01) / (0.001 + min(e * e, 1e4) + step(e, 1.0));
            sea += texelFetch(tSea, q, 0) * k; ws += k;
          }
          sea /= ws;
        }
        #endif
        #ifdef AO
        if (d < 1.0) {
        vec4 w = uInvVP * vec4(vec3(vUv, d) * 2.0 - 1.0, 1.0); vec3 rd = w.xyz / w.w - uCam; float dist = length(rd);
        ivec2 sz = textureSize(tAO, 0); vec2 p = vUv * vec2(sz) - 0.5; ivec2 b = ivec2(floor(p)); vec2 f = fract(p);
        float s = 0.0, ws = 1e-5;
        for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) {
          ivec2 q = clamp(b + ivec2(x, y), ivec2(0), sz - 1);
          float zz = skLinear(texelFetch(tAODepth, min(q * textureSize(tAODepth, 0) / sz, textureSize(tAODepth, 0) - 1), 0).r);
          float k = (x == 0 ? 1.0 - f.x : f.x) * (y == 0 ? 1.0 - f.y : f.y) + 0.02;
          k *= exp(-abs(zz - z) / (z * 0.02 + 0.05)); s += k * texelFetch(tAO, q, 0).r; ws += k;
        }
        ao = pow(clamp(ws > 1e-4 ? s / ws : 1.0, 0.0, 1.0), uPower);
        float fade = max(skFogAmount(uCam, rd / dist, dist), smoothstep(180.0, 450.0, dist));
        ao = mix(uFloor, 1.0, mix(ao, 1.0, fade));
        }
        #endif
        gl_FragColor = vec4(sea.rgb, ao * (1.0 - sea.a));
      }`, { tDepth: v(null), tAO: v(null), tAODepth: v(null), uInvVP: v(new THREE.Matrix4()), uCam: v(new THREE.Vector3()), uFloor: v(0.06), uPower: v(1.6), tSea: v(null), skDepth: G.skDepth },
    { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });

    this.volMat = fsMaterial(/* glsl */`
      ${SK_COMMON}${DEPTH_GLSL}
      uniform highp sampler2D skDepth; uniform mat4 uInvVP; uniform vec3 uCam; uniform vec3 uVol; // strength, max distance, steps
      #if CASCADES > 0
        uniform highp sampler2DShadow uMap0; uniform mat4 uM0;
      #endif
      #if CASCADES > 1
        uniform highp sampler2DShadow uMap1; uniform mat4 uM1;
      #endif
      #if CASCADES > 2
        uniform highp sampler2DShadow uMap2; uniform mat4 uM2;
      #endif
      varying vec2 vUv;
      bool inside(vec3 c) { return all(greaterThan(c, vec3(0.01, 0.01, 0.0))) && all(lessThan(c, vec3(0.99, 0.99, 1.0))); }
      float lit(vec3 w) {
        float r = 1.0;
        #if CASCADES > 0
          vec3 c = (uM0 * vec4(w, 1.0)).xyz;
          if (inside(c)) r = textureLod(uMap0, vec3(c.xy, c.z - 0.0006), 0.0);
          #if CASCADES > 1
          else {
            c = (uM1 * vec4(w, 1.0)).xyz;
            if (inside(c)) r = textureLod(uMap1, vec3(c.xy, c.z - 0.0008), 0.0);
            #if CASCADES > 2
            else { c = (uM2 * vec4(w, 1.0)).xyz; if (inside(c)) r = textureLod(uMap2, vec3(c.xy, c.z - 0.001), 0.0); }
            #endif
          }
          #endif
        #endif
        return r;
      }
      void main() {
        float d = textureLod(skDepth, vUv, 0.0).r;
        vec4 w = uInvVP * vec4(vec3(vUv, min(d, 0.99999)) * 2.0 - 1.0, 1.0);
        vec3 rd = w.xyz / w.w - uCam; float dist = min(length(rd), uVol.y); rd = normalize(rd);
        float mu = dot(rd, skSunDir), g = 0.68;
        // Shafts converge on the sun because a view ray stays in one plane through it. So the pattern is chosen by that
        // plane (as if the beams stood 45 m away), and the shadow maps decide how much of the ray is lit.
        vec3 sx = normalize(cross(vec3(0.0, 1.0, 0.0), skSunDir)), sy = cross(skSunDir, sx);
        vec2 dS = vec2(dot(rd, sx), dot(rd, sy)); float off = length(dS);
        vec2 q = vec2(dot(uCam, sx), dot(uCam, sy)) + dS / max(off, 0.02) * 45.0;
        float n = textureLod(skNoise, q * 0.0105 + skTime * 0.0015, 0.0).r * 0.68 + textureLod(skNoise, q * 0.036 + 0.4, 0.0).g * 0.32;
        float beam = mix(0.5, smoothstep(0.40, 0.68, n) * 1.25, smoothstep(0.02, 0.25, off));
        float phase = 0.72 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5) * 0.24 + 0.16;
        float j = skIGN(gl_FragCoord.xy), sum = 0.0, dark = 0.0, total = 1e-3, prev = 0.0;
        int N = int(uVol.z);
        for (int i = 0; i < 32; i++) {
          if (i >= N) break;
          float k = (float(i) + 1.0) / uVol.z, t1 = dist * k * sqrt(k), t = mix(prev, t1, j);
          vec3 p = uCam + rd * t;
          float dens = exp(-clamp((p.y - skFog.z) * skFog.y, -1.0, 8.0));
          float l = lit(p), w = max(dens, 0.35) * exp(-t * 0.011) * (t1 - prev);
          sum += l * skCloudShadow(p) * w; dark += (1.0 - l) * w; total += w;
          prev = t1;
        }
        // Faint in open air (the distance fog already covers that), strong where something nearby casts a shadow
        float near = mix(0.13, 3.3, smoothstep(0.02, 0.32, dark / total));
        vec3 c = skSunColor * phase * sum * beam * near * uVol.x * 0.022;
        c /= 1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)) * 3.2;   // towards the sun they must not hide what lies ahead
        gl_FragColor = vec4(c / (1.0 + max(c.r, max(c.g, c.b)) * 0.35), exp(-dark * uVol.x * 0.012)); // soft limit: shafts, not a white-out
      }`, { skDepth: G.skDepth, uInvVP: v(new THREE.Matrix4()), uCam: v(new THREE.Vector3()), uVol: v(new THREE.Vector3(1, 260, 12)),
      uMap0: v(null), uMap1: v(null), uMap2: v(null), uM0: v(null), uM1: v(null), uM2: v(null) }, { defines: { CASCADES: 0 } });

    this.volBlur = fsMaterial(/* glsl */`
      ${DEPTH_GLSL} uniform sampler2D tMap; uniform highp sampler2D skDepth; uniform vec2 uDir; varying vec2 vUv;
      void main() {
        float z = skLinear(textureLod(skDepth, vUv, 0.0).r), ws = 0.0; vec4 s = vec4(0.0);
        for (int i = -3; i <= 3; i++) {
          vec2 q = vUv + uDir * float(i) * 1.34; float zz = skLinear(textureLod(skDepth, q, 0.0).r);
          float k = exp(-float(i * i) * 0.16) * exp(-abs(zz - z) / (z * 0.05 + 0.5));
          s += k * textureLod(tMap, q, 0.0); ws += k;
        }
        gl_FragColor = s / ws;
      }`, { tMap: v(null), skDepth: G.skDepth, uDir: v(new THREE.Vector2()) });

    this.clearAtmo = fsMaterial('void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }');

    this.bloomPre = fsMaterial(/* glsl */`
      uniform sampler2D tMap, tAtmo; uniform vec2 uPx; uniform float uExposure, uThreshold; varying vec2 vUv;
      vec3 S(vec2 o) { vec4 h = textureLod(tMap, vUv + o * uPx, 0.0), a = textureLod(tAtmo, vUv + o * uPx, 0.0);
        vec3 c = max(h.rgb, 0.0) * mix(1.0, a.a, step(0.5, h.a) * 0.6 + 0.4) + a.rgb; return min(c * uExposure, vec3(60.0)); }
      float W(vec3 c) { return 1.0 / (1.0 + max(c.r, max(c.g, c.b))); }
      void main() { // weighted by inverse brightness so single hot pixels do not flicker
        vec3 a = S(vec2(-1.0, -1.0)), b = S(vec2(1.0, -1.0)), c = S(vec2(-1.0, 1.0)), d = S(vec2(1.0, 1.0));
        float wa = W(a), wb = W(b), wc = W(c), wd = W(d);
        vec3 s = (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
        float l = max(s.r, max(s.g, s.b));
        gl_FragColor = vec4(s * smoothstep(uThreshold * 0.6, uThreshold * 2.4, l), 1.0);
      }`, { tMap: v(null), tAtmo: v(null), uPx: v(new THREE.Vector2()), uExposure: v(1), uThreshold: v(1) });
    this.bloomDown = fsMaterial(/* glsl */`
      uniform sampler2D tMap; uniform vec2 uPx; varying vec2 vUv;
      void main() {
        vec3 s = texture2D(tMap, vUv).rgb * 4.0;
        s += texture2D(tMap, vUv + uPx * vec2(1.0, 1.0)).rgb + texture2D(tMap, vUv + uPx * vec2(-1.0, 1.0)).rgb
           + texture2D(tMap, vUv + uPx * vec2(1.0, -1.0)).rgb + texture2D(tMap, vUv + uPx * vec2(-1.0, -1.0)).rgb;
        gl_FragColor = vec4(s / 8.0, 1.0);
      }`, { tMap: v(null), uPx: v(new THREE.Vector2()) });
    this.bloomUp = fsMaterial(/* glsl */`
      uniform sampler2D tMap; uniform vec2 uPx; uniform float uK; varying vec2 vUv;
      void main() {
        vec3 s = texture2D(tMap, vUv + uPx * vec2(-1.0, 0.0)).rgb + texture2D(tMap, vUv + uPx * vec2(1.0, 0.0)).rgb
               + texture2D(tMap, vUv + uPx * vec2(0.0, -1.0)).rgb + texture2D(tMap, vUv + uPx * vec2(0.0, 1.0)).rgb;
        s += 2.0 * (texture2D(tMap, vUv + uPx * vec2(-0.5, 0.5)).rgb + texture2D(tMap, vUv + uPx * vec2(0.5, 0.5)).rgb
               + texture2D(tMap, vUv + uPx * vec2(0.5, -0.5)).rgb + texture2D(tMap, vUv + uPx * vec2(-0.5, -0.5)).rgb);
        gl_FragColor = vec4(s / 12.0 * uK, 1.0);
      }`, { tMap: v(null), uPx: v(new THREE.Vector2()), uK: v(1) }, { blending: THREE.AdditiveBlending, transparent: true });

    this.finalMat = fsMaterial(/* glsl */`
      ${DEPTH_GLSL}
      uniform highp sampler2D tMap, tDepth, tAtmo, skDepth; uniform sampler2D tBloom;
      uniform mat4 uReproj; uniform vec4 uMB;      // strength, max length, taps, aspect
      uniform vec3 uRush;                           // vanishing point, strength
      uniform vec4 uPilot;                          // screen xy, radius (in heights), view distance
      uniform vec3 uRing;                           // next ring: screen xy, radius (in heights)
      uniform float uNearLen;                       // longest blur on geometry right beside the camera
      uniform float uExposure, uBloom, uVignette, uTime, uBoost;
      uniform vec3 uWB, uLift, uGamma, uGain; uniform vec2 uCS; // contrast, saturation
      varying vec2 vUv;
      float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
      // AgX (Troy Sobotka), polynomial fit by Benjamin Wrensch
      vec3 agxCurve(vec3 x) { vec3 x2 = x * x, x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232; }
      vec3 tone(vec3 c) {
        const mat3 A = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
        const mat3 B = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
        c = A * max(c, 1e-10); c = clamp((log2(c) + 12.47393) / 16.5, 0.0, 1.0);
        c = agxCurve(c);
        // "Punchy" look: AgX is deliberately flat, so put contrast and colour back before leaving its space
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = pow(max(c, 0.0), vec3(1.42)); l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = l + uCS.y * 1.26 * (c - l);
        return clamp(B * c, 0.0, 1.0);          // display-encoded (about gamma 2.2)
      }
      #ifdef MOTION_BLUR
      bool isPilot(vec2 uv) {
        vec2 o = (uv - uPilot.xy) * vec2(uMB.w, 1.0);
        return dot(o, o) < uPilot.z * uPilot.z && skLinear(textureLod(tDepth, uv, 0.0).r) < uPilot.w;
      }
      #endif
      void main() {
        vec2 uv = vUv;
        float d = textureLod(tDepth, uv, 0.0).r;
        vec4 h = textureLod(tMap, uv, 0.0);
        float mask = clamp(h.a, 0.0, 1.0);
        #ifdef MOTION_BLUR
        {
          vec4 q = uReproj * vec4(vec3(uv, d) * 2.0 - 1.0, 1.0);
          vec2 vel = q.w > 0.0 ? (uv - (q.xy / q.w * 0.5 + 0.5)) * uMB.x : vec2(0.0);
          vec2 out_ = uv - uRush.xy; float edge = length(out_ * vec2(uMB.w, 1.0));
          vel *= mix(0.2, 1.0, smoothstep(0.14, 0.68, edge));    // where the player is heading stays clear
          vel += out_ * uRush.z * smoothstep(0.28, 0.95, edge);
          // so do the surroundings of the pilot and of the next ring
          float dp = length((uv - uPilot.xy) * vec2(uMB.w, 1.0)), dr = length((uv - uRing.xy) * vec2(uMB.w, 1.0));
          vel *= mix(0.25, 1.0, smoothstep(uPilot.z * 0.9, uPilot.z * 2.0 + 0.06, dp));
          if (uRing.z > 0.0) vel *= mix(0.2, 1.0, smoothstep(uRing.z * 1.1, uRing.z * 1.7 + 0.12, dr));
          if (isPilot(uv)) vel = vec2(0.0);
          vel *= mask;
          float len = length(vel * vec2(uMB.w, 1.0));
          vel *= min(1.0, mix(uNearLen, uMB.y, smoothstep(10.0, 70.0, skLinear(d))) / max(len, 1e-6)); // rock close by stays readable
          len = length(vel * vec2(uMB.w, 1.0));
          if (len > 0.0012) {
            float j = ign(gl_FragCoord.xy) - 0.5; vec4 s = vec4(h.rgb, 1.0);
            for (int i = 0; i < MB_TAPS; i++) {
              vec2 p = uv + vel * ((float(i) + 0.5 + j) / float(MB_TAPS) - 0.5);
              vec4 c = textureLod(tMap, p, 0.0);
              float k = mix(0.12, 1.0, step(0.6, c.a)) * (isPilot(p) ? 0.0 : 1.0); // the pilot and rings never smear outwards
              s += vec4(min(c.rgb, vec3(24.0)), 1.0) * k;
            }
            h.rgb = s.rgb / s.a;
          }
        }
        #endif
        vec3 c = max(h.rgb, 0.0);
        #ifdef ATMO
        {
          // Depth-aware upsample: bilinear weights, minus texels that belong to another surface
          float z = skLinear(d); ivec2 sz = textureSize(tAtmo, 0); vec2 p = uv * vec2(sz) - 0.5; ivec2 b = ivec2(floor(p)); vec2 f = fract(p);
          vec4 a = vec4(0.0); float ws = 0.0;
          for (int i = 0; i < 4; i++) {
            ivec2 o = ivec2(i & 1, i >> 1), q = clamp(b + o, ivec2(0), sz - 1);
            float e = abs(skLinear(texelFetch(skDepth, q, 0).r) - z) / (z * 0.04 + 0.15);
            float k = ((o.x == 0 ? 1.0 - f.x : f.x) * (o.y == 0 ? 1.0 - f.y : f.y) + 0.01) / (0.001 + min(e * e, 1e4) + step(e, 1.0));
            a += texelFetch(tAtmo, q, 0) * k; ws += k;
          }
          a /= ws;
          c = c * mix(mix(1.0, a.a, 0.45), a.a, smoothstep(0.3, 0.9, mask)) + a.rgb * mix(0.45, 1.0, smoothstep(0.3, 0.9, mask)); // rings shine through cloud
        }
        #endif
        c *= uExposure * 1.75;
        #ifdef BLOOM
          c += texture2D(tBloom, uv).rgb * uBloom;
        #endif
        c = min(c * uWB, vec3(500.0));
        vec2 v = (uv - 0.5) * vec2(min(uMB.w / 1.6, 1.3), 1.0);
        c *= 1.0 - uVignette * smoothstep(0.18, 0.95, dot(v, v) * 1.9);
        c = tone(c);
        c = pow(max(c * uGain + uLift * (1.0 - c), 0.0), 1.0 / uGamma);
        c = clamp((c - 0.46) * uCS.x + 0.46, 0.0, 1.0);
        c = mix(c, c * c * (3.0 - 2.0 * c), 0.42);
        float n = ign(gl_FragCoord.xy + fract(uTime) * 61.0) + ign(gl_FragCoord.yx + 31.7) - 1.0; // triangular dither
        gl_FragColor = vec4(c + n / 255.0, 1.0);
      }`, {
      tMap: v(null), tDepth: v(null), tAtmo: v(null), skDepth: G.skDepth, tBloom: v(null), uReproj: v(this.reproj), uMB: v(new THREE.Vector4(0, 0.05, 8, 1.78)), uRush: v(new THREE.Vector3(0.5, 0.5, 0)),
      uPilot: v(new THREE.Vector4(0.5, 0.5, 0, 0)), uRing: v(new THREE.Vector3(0.5, 0.5, 0)), uNearLen: v(0.02), uExposure: v(1), uBloom: v(0.5), uVignette: v(0.35), uTime: G.skTime, uBoost: v(0),
      uWB: v(new THREE.Vector3(1, 1, 1)), uLift: v(new THREE.Vector3()), uGamma: v(new THREE.Vector3(1, 1, 1)), uGain: v(new THREE.Vector3(1, 1, 1)), uCS: v(new THREE.Vector2(1, 1)),
    }, { defines: { MB_TAPS: 8 } });

    this.upscaleMat = fsMaterial(/* glsl */`
      uniform sampler2D tMap; uniform vec2 uPx; uniform float uSharp; varying vec2 vUv;
      void main() { // contrast-limited sharpening while scaling to the display size
        vec3 c = texture2D(tMap, vUv).rgb, n = texture2D(tMap, vUv + vec2(0.0, uPx.y)).rgb, s = texture2D(tMap, vUv - vec2(0.0, uPx.y)).rgb,
             e = texture2D(tMap, vUv + vec2(uPx.x, 0.0)).rgb, w = texture2D(tMap, vUv - vec2(uPx.x, 0.0)).rgb;
        vec3 lo = min(c, min(min(n, s), min(e, w))), hi = max(c, max(max(n, s), max(e, w)));
        gl_FragColor = vec4(clamp(c + (4.0 * c - n - s - e - w) * uSharp, lo, hi), 1.0);
      }`, { tMap: v(null), uPx: v(new THREE.Vector2()), uSharp: v(0.18) });
    for (const m of [this.depthMat, this.seaDepthMat, this.aoMat, this.volMat, this.volBlur, this.finalMat]) { m.uniforms.skCamRange = G.skCamRange; Object.assign(m.uniforms, { ...G, ...m.uniforms }); }
  }

  /** env: EnvDef grade, exposure and bloom. */
  setGrade(env = {}) {
    const g = env.grade ?? {}, u = this.finalMat.uniforms;
    this.exposure = env.exposure ?? 1;
    this.bloomAmount = env.bloom ?? 0.5;
    u.uExposure.value = this.exposure;
    u.uVignette.value = env.vignette ?? 0.32;
    // temperature and tint: about -1..1, warm and magenta positive
    const t = g.temperature ?? 0, k = g.tint ?? 0;
    u.uWB.value.set(1 + 0.18 * t + 0.05 * k, 1 - 0.09 * k, 1 - 0.20 * t + 0.05 * k);
    const arr = (a, d) => (Array.isArray(a) ? a : a == null ? [d, d, d] : [a, a, a]);
    u.uLift.value.fromArray(arr(g.lift, 0)); u.uGamma.value.fromArray(arr(g.gamma, 1)); u.uGain.value.fromArray(arr(g.gain, 1));
    u.uCS.value.set(g.contrast ?? 1, g.saturation ?? 1);
    this.base.wb.copy(u.uWB.value); this.base.vignette = u.uVignette.value; this.base.saturation = u.uCS.value.y;
    this.setSlow(this.slow);
    this.godRays = env.godRays === true ? 1 : env.godRays === false ? 0 : env.godRays ?? 0.7;
  }

  /** Slow time, 0..1: cooler, paler and darker at the edges. Only moves values the last pass uses anyway, so it costs nothing. */
  setSlow(k) {
    const u = this.finalMat.uniforms, { wb, vignette, saturation } = this.base;
    this.slow = k;
    u.uWB.value.set(wb.x * (1 - 0.24 * k), wb.y * (1 + 0.01 * k), wb.z * (1 + 0.28 * k));
    u.uVignette.value = vignette + 0.5 * k;
    u.uCS.value.y = saturation * (1 - 0.28 * k);
  }

  setOptions(o) {
    const p = this.opts;
    Object.assign(p, o);
    const f = this.finalMat, d = f.defines;
    const flag = (k, on) => { if (!!d[k] !== !!on) { if (on) d[k] = 1; else delete d[k]; f.needsUpdate = true; } };
    flag('MOTION_BLUR', p.motionBlur && p.mbStrength > 0);
    flag('BLOOM', p.bloom); flag('ATMO', true);
    if (d.MB_TAPS !== p.mbTaps) { d.MB_TAPS = p.mbTaps; f.needsUpdate = true; }
    if (p.ao && !this.ao) {
      this.ao = new OcclusionPass(this.scene, this.camera);
      const c = this.ao.configuration;
      c.aoRadius = 3.2; c.distanceFalloff = 0.7; c.intensity = 1; c.halfRes = true;
      if (this.w) this.#sizeAO();
    }
    if (this.ao) {
      const c = this.ao.configuration;
      if (c.halfRes !== p.aoHalf) { c.halfRes = p.aoHalf; if (this.w) this.#sizeAO(); }
      const [n, dn] = p.aoSamples ?? [8, 4];
      if (c.aoSamples !== n) c.aoSamples = n;
      if (c.denoiseSamples !== dn) c.denoiseSamples = dn;
      if (c.denoiseRadius !== 12) c.denoiseRadius = 12;
    }
    this.volBlurOn = true;
  }

  #sizeAO() { this.ao.setSize(this.w, this.h); this.ao.setDepthTexture(this.hdr.depthTexture); }

  setSize(w, h, outW, outH) {
    this.outW = outW; this.outH = outH;
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    if (!this.hdr) {
      this.hdr = makeRT(w, h, { depthBuffer: true });
      this.hdr.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      this.hdr.depthTexture.minFilter = this.hdr.depthTexture.magFilter = THREE.NearestFilter;
      // Same colour texture without the depth attachment, so occlusion can read depth while blending into it
      this.hdrColor = makeRT(w, h); this.hdrColor.texture.dispose(); this.hdrColor.texture = this.hdr.texture;
      this.halfDepth = makeRT(hw, hh, { format: THREE.RedFormat, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      this.halfDepth2 = this.halfDepth.clone(); this.sea = makeRT(hw, hh, { count: 2 });
      this.sea.textures[1].minFilter = this.sea.textures[1].magFilter = THREE.NearestFilter;
      this.atmo = makeRT(hw, hh); this.atmo2 = makeRT(hw, hh);
      const ldr = { type: THREE.UnsignedByteType };
      this.ldr = makeRT(w, h, ldr); this.ldr2 = makeRT(w, h, ldr);
      this.smaa = new SMAAPass(w, h);
      this.smaa.renderToScreen = false;
      // three's port passes a zero mip bias inside loops, which the D3D compiler warns about; the maps have no mips
      const weights = this.smaa._materialWeights;
      weights.fragmentShader = weights.fragmentShader.replace(/texture2D\( (\w+), (.+?), 0\.0 \)/g, 'textureLod( $1, $2, 0.0 )');
      const packed = { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type };
      for (let i = 0; i < 6; i++) this.bloomRTs.push(makeRT(1, 1, packed));
    } else {
      this.hdr.setSize(w, h); this.hdrColor.setSize(w, h);
      this.halfDepth.setSize(hw, hh); this.halfDepth2.setSize(hw, hh); this.sea.setSize(hw, hh); this.atmo.setSize(hw, hh); this.atmo2.setSize(hw, hh);
      this.ldr.setSize(w, h); this.ldr2.setSize(w, h);
    }
    this.smaa.setSize(w, h);
    this.bloomRTs.forEach((rt, i) => rt.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
    // Create both framebuffers now: setting up the second one re-specifies the shared colour texture
    this.webgl.initRenderTarget(this.hdr); this.webgl.initRenderTarget(this.hdrColor);
    G.skDepth.value = this.halfDepth.texture;
    G.skRes.value.set(w, h);
    if (this.ao) this.#sizeAO();
  }

  /** view may be null. boostGlow and speed drive the blur. */
  render(dt, view, skipHistory = false) {
    const { webgl, scene, camera, opts, timer } = this;
    const gl = webgl, H = this.hdr;
    camera.updateMatrixWorld();
    this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const invVP = this.aoMat.uniforms.uInvVP.value.copy(this.vp).invert();
    G.skCamRange.value.set(camera.near, camera.far);
    if (view) pilotAt.set(view.pos.x, view.pos.y, view.pos.z, 2); else pilotAt.w = 0;

    // 1. Lit world
    timer.begin('scene');
    gl.setRenderTarget(H);
    gl.clear(true, true, false);
    camera.layers.set(LAYER.WORLD); camera.layers.enable(LAYER.DETAIL);
    gl.render(scene, camera);
    timer.end();

    // 2. Half-resolution depth for everything soft
    timer.begin('depth');
    this.depthMat.uniforms.tDepth.value = H.depthTexture;
    drawFS(gl, this.depthMat, this.halfDepth);
    timer.end();

    // 3. Cloud sea at half resolution; from here on the shared depth includes its surface
    G.skDepth.value = this.halfDepth.texture;
    const sea = this.hasSea?.() ?? false;
    if (sea) {
      timer.begin('sea');
      gl.setRenderTarget(this.sea);
      gl.setClearColor(0x000000, 0); gl.clear(true, false, false); gl.setClearColor(0x000000, 1);
      camera.layers.set(LAYER.SEA);
      G.skRes.value.set(this.sea.width, this.sea.height);
      gl.render(scene, camera);
      G.skRes.value.set(this.w, this.h);
      const u = this.seaDepthMat.uniforms;
      u.skDepth.value = this.halfDepth.texture; u.tSeaDepth.value = this.sea.textures[1];
      drawFS(gl, this.seaDepthMat, this.halfDepth2);
      timer.end();
    }

    // 4. Ambient occlusion and the cloud sea go into the picture together, before effects are drawn over them
    if (opts.ao || sea) {
      timer.begin('ao');
      const m = this.aoMat, u = m.uniforms, d = m.defines ??= {};
      if (!!d.AO !== !!opts.ao || !!d.SEA !== sea) { if (opts.ao) d.AO = 1; else delete d.AO; if (sea) d.SEA = 1; else delete d.SEA; m.needsUpdate = true; }
      if (opts.ao) {
        this.ao.render(gl, H, this.hdrColor);
        u.tAO.value = this.ao.texture;
        u.tAODepth.value = opts.aoHalf ? this.ao.depthDownsampleTarget.textures[0] : H.depthTexture;
      }
      u.tDepth.value = H.depthTexture; u.tSea.value = this.sea.textures[0];
      u.uCam.value.copy(camera.position);
      drawFS(gl, m, this.hdrColor);
      timer.end();
    }
    if (sea) G.skDepth.value = this.halfDepth2.texture;

    // 5. Full-resolution effects: water, rings, particles, beams
    timer.begin('fx');
    gl.setRenderTarget(H);
    camera.layers.set(LAYER.FX);
    gl.render(scene, camera);
    timer.end();

    // 6. Volumetric sunlight, then soft clouds, in the half-resolution atmosphere buffer
    timer.begin('volumetric');
    if (opts.volumetrics && this.godRays > 0) {
      const u = this.volMat.uniforms, n = this.shadows.cfg ? this.shadows.cfg.splits.length : 0;
      const ready = this.shadows.lights.slice(0, n).every((l) => l.shadow.map);
      const casc = ready ? n : 0;
      if (this.volMat.defines.CASCADES !== casc) { this.volMat.defines.CASCADES = casc; this.volMat.needsUpdate = true; }
      for (let i = 0; i < casc; i++) { const s = this.shadows.lights[i].shadow; u[`uMap${i}`].value = s.map.depthTexture; u[`uM${i}`].value = s.matrix; }
      u.uInvVP.value.copy(invVP); u.uCam.value.copy(camera.position);
      u.uVol.value.set(this.godRays, 260, opts.volSteps);
      drawFS(gl, this.volMat, this.atmo);
      const b = this.volBlur.uniforms;
      b.tMap.value = this.atmo.texture; b.uDir.value.set(1 / this.atmo.width, 0); drawFS(gl, this.volBlur, this.atmo2);
      b.tMap.value = this.atmo2.texture; b.uDir.value.set(0, 1 / this.atmo.height); drawFS(gl, this.volBlur, this.atmo);
    } else drawFS(gl, this.clearAtmo, this.atmo);
    timer.end();
    timer.begin('clouds');
    gl.setRenderTarget(this.atmo);
    camera.layers.set(LAYER.ATMO);
    G.skRes.value.set(this.atmo.width, this.atmo.height); // gl_FragCoord is in this buffer's pixels
    gl.render(scene, camera);
    G.skRes.value.set(this.w, this.h);
    camera.layers.set(LAYER.WORLD);
    timer.end();

    // 7. Bloom chain (from the unblurred image: indistinguishable, and saves a full-screen pass)
    if (opts.bloom) {
      timer.begin('bloom');
      const p = this.bloomPre.uniforms;
      p.tMap.value = H.texture; p.tAtmo.value = this.atmo.texture; p.uPx.value.set(1 / this.w, 1 / this.h);
      p.uExposure.value = this.exposure;
      drawFS(gl, this.bloomPre, this.bloomRTs[0]);
      const N = this.bloomRTs.length;
      for (let i = 1; i < N; i++) {
        const src = this.bloomRTs[i - 1];
        this.bloomDown.uniforms.tMap.value = src.texture; this.bloomDown.uniforms.uPx.value.set(1 / src.width, 1 / src.height);
        drawFS(gl, this.bloomDown, this.bloomRTs[i]);
      }
      for (let i = N - 1; i > 0; i--) {
        const src = this.bloomRTs[i];
        this.bloomUp.uniforms.tMap.value = src.texture; this.bloomUp.uniforms.uPx.value.set(1 / src.width, 1 / src.height);
        this.bloomUp.uniforms.uK.value = 0.95;
        drawFS(gl, this.bloomUp, this.bloomRTs[i - 1]);
      }
      timer.end();
    }

    // 8. Motion blur, atmosphere, bloom, tone mapping, grade, vignette, dither
    timer.begin('final');
    const f = this.finalMat.uniforms;
    f.tMap.value = H.texture; f.tDepth.value = H.depthTexture; f.tAtmo.value = this.atmo.texture;
    f.tBloom.value = this.bloomRTs[0].texture; f.uBloom.value = this.bloomAmount * 0.16;
    const jumped = camera.position.distanceToSquared(this.prevPos) > 15 * 15;
    if (!this.hasPrev || jumped || skipHistory) this.prevVP.copy(this.vp);
    this.reproj.multiplyMatrices(this.prevVP, invVP);
    const aspect = this.w / this.h;
    const speed = view?.speed ?? 0;
    // Hardly any blur up to 45 m/s, all of it from 70 m/s; boosting brings it in earlier (eased, so it doesn't pop)
    this.boostBlur += ((view?.boosting ? 1 : 0) - this.boostBlur) * (1 - Math.exp(-dt * 6));
    const rush = Math.max(THREE.MathUtils.smoothstep(speed, 45, 70), 0.65 * this.boostBlur * THREE.MathUtils.smoothstep(speed, 25, 50)), grow = 0.3 + 2.05 * rush;
    // Exposure time is fixed (half of 1/60 s per unit strength), so blur looks the same at any frame rate
    const shutter = dt > 0 ? Math.min((1 / 60) / Math.max(dt, 1 / 240), 2.5) : 0;
    f.uMB.value.set(opts.motionBlur ? opts.mbStrength * 1.5 * grow * shutter : 0, 0.075, opts.mbTaps, aspect);
    f.uNearLen.value = 0.014 + 0.036 * rush;
    f.uRush.value.z = 0;
    if (opts.motionBlur && dt > 0 && speed > 8 && view.vel) {
      this.flow.copy(view.vel).normalize().multiplyScalar(500).add(camera.position).applyMatrix4(camera.matrixWorldInverse);
      if (this.flow.z < -50) { this.flow.applyMatrix4(camera.projectionMatrix); f.uRush.value.set(clamp01(this.flow.x * 0.5 + 0.5), clamp01(this.flow.y * 0.5 + 0.5), opts.mbStrength * (0.17 * rush + 0.05 * this.boostBlur + (this.stillness.matches ? 0 : 0.07 * this.slow))); }
    }
    if (view) {
      const dist = camera.position.distanceTo(view.pos);
      this.pilot.copy(view.pos).applyMatrix4(camera.matrixWorldInverse);
      const z = -this.pilot.z;
      this.pilot.applyMatrix4(camera.projectionMatrix);
      if (z > 0.5) f.uPilot.value.set(this.pilot.x * 0.5 + 0.5, this.pilot.y * 0.5 + 0.5, (1.9 * camera.projectionMatrix.elements[5] * 0.5) / z, z + 1.8);
      else f.uPilot.value.set(0.5, 0, dist < 2 ? 0.45 : 0, 1.6);
    } else f.uPilot.value.z = 0;
    f.uRing.value.z = 0;
    if (nextRing.w > 0) {
      const p = this.pilot.copy(nextRing).applyMatrix4(camera.matrixWorldInverse), z = -p.z;
      if (z > 1) { p.applyMatrix4(camera.projectionMatrix); f.uRing.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5, Math.min(0.5, (nextRing.w * camera.projectionMatrix.elements[5] * 0.5) / z)); }
    }
    const scaled = this.w !== this.outW || this.h !== this.outH;
    const direct = !opts.antialias && !scaled;
    drawFS(gl, this.finalMat, direct ? null : this.ldr);
    timer.end();
    this.prevVP.copy(this.vp); this.prevPos.copy(camera.position); this.hasPrev = true;
    if (direct) return;

    // 9. SMAA, then sharpened upscale when rendering below display size
    timer.begin('smaa');
    let out = this.ldr;
    if (opts.antialias) {
      const autoClear = gl.autoClear; gl.autoClear = false;
      this.smaa.renderToScreen = !scaled;
      this.smaa.render(gl, this.ldr2, this.ldr);
      gl.autoClear = autoClear;
      out = this.ldr2;
    }
    if (scaled) {
      this.upscaleMat.uniforms.tMap.value = out.texture; this.upscaleMat.uniforms.uPx.value.set(1 / this.w, 1 / this.h);
      drawFS(gl, this.upscaleMat, null);
    }
    timer.end();
  }

  resetHistory() { this.hasPrev = false; }

  dispose() {
    for (const rt of [this.hdr, this.hdrColor, this.halfDepth, this.halfDepth2, this.sea, this.atmo, this.atmo2, this.ldr, this.ldr2, ...this.bloomRTs]) rt?.dispose();
    this.smaa?.dispose(); this.ao?.dispose();
  }
}
