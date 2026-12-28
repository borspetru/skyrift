import * as THREE from 'three';
import { fsMaterial, drawFS, makeRT } from './fsq.js';

/** Tileable gradient and cell noise used only while generating textures. */
export const GEN_NOISE = /* glsl */`
vec2 nHash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float nGrad(vec2 p, float period) {
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  #define NG(o) dot(normalize(nHash2(mod(i + o, period) + period * 7.0) * 2.0 - 1.0 + 1e-4), f - o)
  return mix(mix(NG(vec2(0, 0)), NG(vec2(1, 0)), u.x), mix(NG(vec2(0, 1)), NG(vec2(1, 1)), u.x), u.y);
}
float nFbm(vec2 uv, float freq, int oct) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 8; i++) { if (i >= oct) break; s += a * nGrad(uv * freq + float(i) * 0.0, freq); freq *= 2.0; a *= 0.5; }
  return s;
}
vec2 nCell(vec2 p, float period) {
  vec2 i = floor(p), f = fract(p); vec2 d = vec2(8.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y), r = o + nHash2(mod(i + o, period) + period * 3.0) - f; float q = dot(r, r);
    if (q < d.x) d = vec2(q, d.x); else if (q < d.y) d.y = q;
  }
  return sqrt(d);
}`;

/**
 * Procedural tiling textures, generated once on the GPU:
 * `noise`  R broad fbm, G fine fbm, B cracks/caustics, A billowy cloud noise
 * `waves`  RG wave normal, B height, A foam pattern
 * `puffs`  2x2 atlas of cloud puffs: RG lighting normal, B thickness, A density
 */
export class NoiseTextures {
  constructor(webgl) {
    this.webgl = webgl;
    const tile = {
      type: THREE.UnsignedByteType, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
      generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 4,
    };
    this.noiseRT = makeRT(512, 512, tile);
    this.waveRT = makeRT(512, 512, tile);
    this.puffRT = makeRT(1024, 1024, { type: THREE.UnsignedByteType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.generate();
  }

  get noise() { return this.noiseRT.texture; }
  get waves() { return this.waveRT.texture; }
  get puffs() { return this.puffRT.texture; }

  generate() {
    const run = (frag, rt) => { const m = fsMaterial(GEN_NOISE + frag); drawFS(this.webgl, m, rt); m.dispose(); };
    run(/* glsl */`varying vec2 vUv; void main() {
      float broad = nFbm(vUv, 4.0, 6) * 0.95 + 0.5;
      float fine = nFbm(vUv + 0.13, 18.0, 5) * 1.0 + 0.5;
      vec2 warp = vec2(nFbm(vUv, 6.0, 3), nFbm(vUv + 0.5, 6.0, 3)) * 0.10;
      vec2 c1 = nCell((vUv + warp) * 7.0, 7.0), c2 = nCell((vUv + warp) * 16.0, 16.0);
      float cracks = max(1.0 - smoothstep(0.0, 0.10, c1.y - c1.x), 0.55 * (1.0 - smoothstep(0.0, 0.10, c2.y - c2.x)));
      float cell = 1.0 - nCell(vUv * 6.0, 6.0).x * 0.62 - nCell(vUv * 13.0, 13.0).x * 0.25 - nCell(vUv * 27.0, 27.0).x * 0.12;
      gl_FragColor = clamp(vec4(broad, fine, cracks, cell * 0.75 + broad * 0.35), 0.0, 1.0);
    }`, this.noiseRT);
    run(/* glsl */`varying vec2 vUv;
    float h(vec2 p) {
      vec2 w = vec2(nFbm(p, 3.0, 3), nFbm(p + 0.41, 3.0, 3)) * 0.05;
      return nFbm(p + w, 5.0, 5) * 0.9 + (1.0 - abs(nFbm(p - w, 9.0, 4)) * 3.0) * 0.10;
    }
    void main() {
      float e = 1.0 / 512.0, c = h(vUv);
      vec2 g = vec2(h(vUv + vec2(e, 0)) - c, h(vUv + vec2(0, e)) - c) / e;
      vec3 n = normalize(vec3(-g * 0.16, 1.0));
      vec2 cl = nCell(vUv * 12.0 + vec2(nFbm(vUv, 8.0, 3), nFbm(vUv + 0.3, 8.0, 3)) * 1.4, 12.0);
      float foam = smoothstep(0.35, 0.0, cl.y - cl.x) * 0.7 + nFbm(vUv, 24.0, 4) * 0.7 + 0.2;
      gl_FragColor = clamp(vec4(n.xy * 0.5 + 0.5, c + 0.5, foam), 0.0, 1.0);
    }`, this.waveRT);
    run(/* glsl */`varying vec2 vUv;
    float dens(vec2 p, vec2 seed) {
      float r = length(p);
      vec2 q = p * 0.5 + seed;
      float lumps = 0.0, a = 0.58, f = 3.4;
      for (int i = 0; i < 4; i++) { lumps += a * (1.0 - nCell(q * f + float(i) * 3.7, 512.0).x * 1.25); f *= 2.17; a *= 0.42; }
      float body = 1.0 - smoothstep(0.0, 0.88, r - (lumps - 0.40) * 0.62);
      return clamp(body * (0.55 + lumps * 0.8), 0.0, 1.0) * smoothstep(0.98, 0.70, r);
    }
    void main() {
      vec2 cell = floor(vUv * 2.0), p = fract(vUv * 2.0) * 2.0 - 1.0, seed = cell * 5.3 + 2.1;
      float e = 0.12, d = dens(p, seed);
      vec2 g = vec2(dens(p + vec2(e, 0), seed) - dens(p - vec2(e, 0), seed), dens(p + vec2(0, e), seed) - dens(p - vec2(0, e), seed)) / (2.0 * e);
      vec2 n = -g * 0.20 + p * 0.65;
      n /= max(1.0, length(n));
      gl_FragColor = vec4(n * 0.5 + 0.5, d * d, smoothstep(0.02, 0.85, d));
    }`, this.puffRT);
  }

  dispose() { this.noiseRT.dispose(); this.waveRT.dispose(); this.puffRT.dispose(); }
}
