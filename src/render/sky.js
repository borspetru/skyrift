import * as THREE from 'three';
import { fsMaterial, fsTriangle, drawFS, makeRT } from './fsq.js';
import { G, SK_COMMON, toColor } from './globals.js';
import { GEN_NOISE } from './noise.js';

const EQ = /* glsl */`
#define SK_PI 3.14159265359
vec3 eqDir(vec2 uv) { float p = (uv.x - 0.5) * 2.0 * SK_PI, t = (uv.y - 0.5) * SK_PI; return vec3(cos(t) * cos(p), sin(t), cos(t) * sin(p)); }
vec2 eqUv(vec3 d) { return vec2(atan(d.z, d.x) / (2.0 * SK_PI) + 0.5, asin(clamp(d.y, -1.0, 1.0)) / SK_PI + 0.5); }
`;

/** azimuth: heading of the sun (0 = -Z, positive = left, like yaw); elevation above the horizon. Radians. */
export function sunVector(azimuth, elevation, out = new THREE.Vector3()) {
  return out.set(-Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation));
}

/**
 * The sky: takes an HDRI (or paints a stand-in), finds its sun, turns it so that sun sits at the azimuth
 * the course asked for, builds the reflection/ambient environment, and draws the moving background.
 */
export class Sky {
  constructor(webgl, scene) {
    this.webgl = webgl;
    this.pmrem = new THREE.PMREMGenerator(webgl);
    this.sunDir = new THREE.Vector3(0, 1, 0);
    this.envRT = null;
    this.procRT = null;
    this.cleanRT = makeRT(1024, 512, { wrapS: THREE.RepeatWrapping });
    this.uniforms = {
      tSky: { value: null }, uRot: { value: 0 }, uGain: { value: 1 }, uPeak: { value: 60 }, uFlow: { value: 1 },
      uCloud: { value: new THREE.Vector4(0.45, 0.35, 0.012, 0.5) }, uSunCos: { value: 0.99996 }, uSunDisc: { value: 0 },
    };
    this.material = new THREE.ShaderMaterial({
      name: 'sky', uniforms: this.uniforms, depthWrite: false, depthFunc: THREE.LessEqualDepth, toneMapped: false, fog: false,
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() {
          vec2 p = position.xy;
          vec3 v = vec3((p.x + projectionMatrix[2][0]) / projectionMatrix[0][0], (p.y + projectionMatrix[2][1]) / projectionMatrix[1][1], -1.0);
          vDir = v * mat3(viewMatrix);
          gl_Position = vec4(p, 1.0, 1.0);
        }`,
      fragmentShader: /* glsl */`
        ${SK_COMMON}${EQ}
        uniform highp sampler2D tSky; uniform float uRot, uGain, uFlow, uSunCos, uSunDisc, uPeak; uniform vec4 uCloud;
        varying vec3 vDir;
        vec3 sky(vec3 d) { vec2 uv = eqUv(d); return textureLod(tSky, vec2(uv.x + uRot, uv.y), 0.0).rgb; }
        void main() {
          vec3 d = normalize(vDir);
          // Drift the photographed clouds with a two-phase flow map; keep the sun itself still.
          float still = smoothstep(0.90, 0.985, dot(d, skSunDir));
          vec3 flow = vec3(skWind.x, 0.0, skWind.y) * (0.035 * uFlow * (1.0 - still) * smoothstep(0.0, 0.2, d.y));
          float t = skTime * 0.02, p0 = fract(t), p1 = fract(t + 0.5);
          vec3 c = mix(sky(normalize(d - flow * p0)), sky(normalize(d - flow * p1)), abs(p0 * 2.0 - 1.0));
          // An 8-bit sky clips near the sun: extend those highlights so they glow and bloom like the real thing
          float top = max(c.r, max(c.g, c.b)) / uPeak;
          c = min(c * uGain * (1.0 + 0.9 * smoothstep(0.90, 1.0, top)), vec3(60.0));
          // Thin procedural layer that visibly moves
          if (d.y > 0.02 && uCloud.y > 0.0) {
            vec2 q = d.xz / (d.y + 0.12) * uCloud.w + skWind.xy * skTime * uCloud.z;
            float n = texture2D(skNoise, q * 0.21).r * 0.65 + texture2D(skNoise, q * 0.63 + 0.3).g * 0.25 + texture2D(skNoise, q * 1.7).g * 0.1;
            float a = smoothstep(uCloud.x, uCloud.x + 0.28, n) * uCloud.y * smoothstep(0.02, 0.25, d.y);
            float s = max(dot(d, skSunDir), 0.0);
            vec3 lit = skSky(vec3(0.0, 1.0, 0.0), 5.0) * 1.3 + skSunColor * (0.10 + 0.55 * pow(s, 12.0));
            c = mix(c, lit, a * (1.0 - still * 0.6));
          }
          float sd = max(dot(d, skSunDir), 0.0);
          c += skSunColor * uSunDisc * (14.0 * smoothstep(uSunCos, uSunCos + 0.00002, sd) + 0.35 * pow(sd, 900.0));
          c *= 1.0 + skWeather.y * 2.5 * smoothstep(-0.1, 0.5, d.y);
          // Below the horizon there is only haze, whatever the photograph shows
          vec3 haze = skFogTint(d);
          c = mix(haze, c, smoothstep(-0.10, 0.03, d.y));
          c = mix(c, haze, max(skFogAmount(cameraPosition, d, 2600.0) * (1.0 - smoothstep(0.02, 0.45, d.y) * 0.75), exp(-max(d.y, 0.0) * 15.0) * 0.92));
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(fsTriangle, this.material);
    this.mesh.name = 'sky';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10000; // after the other opaque objects, so only visible pixels are shaded
    scene.add(this.mesh);

    this.cleanMat = fsMaterial(/* glsl */`${EQ}
      uniform highp sampler2D tSky; uniform float uRot, uGain; uniform vec3 uGround; varying vec2 vUv;
      void main() {
        vec3 c = min(textureLod(tSky, vec2(vUv.x + uRot, vUv.y), 0.0).rgb * uGain, vec3(12.0));
        float y = eqDir(vUv).y;
        gl_FragColor = vec4(mix(uGround, c, smoothstep(-0.12, 0.04, y)), 1.0);
      }`, { tSky: { value: null }, uRot: { value: 0 }, uGain: { value: 1 }, uGround: { value: new THREE.Color() } });
    this.scanRT = makeRT(256, 128, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.scanMat = fsMaterial(/* glsl */`uniform highp sampler2D tSky; varying vec2 vUv;
      void main() {
        vec3 s = vec3(0.0); float m = 0.0; vec2 px = vec2(1.0 / 256.0, 1.0 / 128.0);
        for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) {
          vec3 c = textureLod(tSky, vUv + (vec2(x, y) - 3.5) / 8.0 * px, 0.0).rgb; s += c; m = max(m, dot(c, vec3(0.2126, 0.7152, 0.0722)));
        }
        s /= 64.0; gl_FragColor = vec4(min(s, vec3(6e4)), min(m, 6e4));
      }`, { tSky: { value: null } });
  }

  /** Sun direction in the picture's own space, brightness statistics of the upper half. */
  #scan(texture) {
    this.scanMat.uniforms.tSky.value = texture;
    drawFS(this.webgl, this.scanMat, this.scanRT);
    const W = 256, H = 128, px = new Float32Array(W * H * 4);
    this.webgl.readRenderTargetPixels(this.scanRT, 0, 0, W, H, px);
    let peak = 0, pi = 0, sum = 0, weight = 0;
    for (let y = H / 2; y < H; y++) {
      const w = Math.cos(((y + 0.5) / H - 0.5) * Math.PI);
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        sum += Math.min(0.2126 * px[o] + 0.7152 * px[o + 1] + 0.0722 * px[o + 2], 4) * w; weight += w;
        if (px[o + 3] > peak) { peak = px[o + 3]; pi = y * W + x; }
      }
    }
    const mean = sum / weight;
    const dir = new THREE.Vector3(), d = new THREE.Vector3(), at = (i) => {
      const p = (((i % W) + 0.5) / W - 0.5) * 2 * Math.PI, t = ((Math.floor(i / W) + 0.5) / H - 0.5) * Math.PI;
      return d.set(Math.cos(t) * Math.cos(p), Math.sin(t), Math.cos(t) * Math.sin(p));
    };
    const c0 = at(pi).clone();
    for (let i = (W * H) / 2; i < W * H; i++) if (px[i * 4 + 3] > peak * 0.4 && at(i).dot(c0) > 0.97) dir.addScaledVector(d, px[i * 4 + 3]);
    return { dir: dir.normalize(), mean: Number.isFinite(mean) && mean > 0 ? mean : 1, hasSun: peak > mean * 25 };
  }

  #paint(env) {
    this.procRT ??= makeRT(2048, 1024, { wrapS: THREE.RepeatWrapping });
    const el = env.sun?.elevation ?? 0.6, night = el < 0.02 || env.night;
    const sky = env.sky ?? {};
    const low = THREE.MathUtils.clamp(1 - el / 0.5, 0, 1);
    const zenith = toColor(sky.zenith ?? (night ? [0.010, 0.014, 0.035] : [0.10 + low * 0.05, 0.24 - low * 0.06, 0.62 - low * 0.22]));
    const horizon = toColor(sky.horizon ?? env.fog?.color ?? [0.65, 0.78, 0.92]);
    const m = fsMaterial(`${GEN_NOISE}${EQ}
      uniform vec3 uZ, uH, uS, uSun; uniform float uCover; varying vec2 vUv;
      float f3(vec2 p) { return nFbm(p / 64.0, 64.0, 6) + 0.5; }
      void main() {
        vec3 d = eqDir(vUv); float y = max(d.y, 0.0), s = max(dot(d, uSun), 0.0);
        vec3 c = mix(uH, uZ, pow(y, 0.45));
        c += uS * (0.05 * pow(s, 5.0) + 0.25 * pow(s, 60.0));
        vec2 q = d.xz / (y + 0.18) * 1.6;
        float n = f3(q + 20.0) * 0.7 + f3(q * 2.7 + 9.0) * 0.3, a = smoothstep(1.0 - uCover, 1.32 - uCover, n) * smoothstep(0.0, 0.18, d.y);
        float shade = smoothstep(0.35, 0.9, f3(q + 20.0 + uSun.xz * 0.5));
        c = mix(c, uH * 1.15 + uS * (0.16 + 0.8 * pow(s, 10.0)) * (1.0 - shade * 0.7), a * 0.92);
        c += uS * 90.0 * smoothstep(0.99985, 0.99993, dot(d, uSun)) * (1.0 - a);
        gl_FragColor = vec4(c, 1.0);
      }`, {
      uZ: { value: zenith }, uH: { value: horizon }, uCover: { value: sky.cover ?? 0.52 },
      uS: { value: toColor(env.sun?.color ?? '#ffffff').multiplyScalar(night ? 0.15 : 1) },
      uSun: { value: sunVector(0, Math.max(el, 0.05)) },
    });
    drawFS(this.webgl, m, this.procRT);
    m.dispose();
    return this.procRT.texture;
  }

  /**
   * @param {object} env EnvDef
   * @param {THREE.Texture|null} hdri lighting map; userData.sun = { dir, ... } when its sun was measured (and removed)
   * @param {{texture: THREE.Texture, info: {bgScale: number}}|null} background sharp picture of the same sky
   * @returns {THREE.Vector3} sun direction
   */
  setEnv(env, hdri, background = null) {
    const tex = hdri ?? this.#paint(env);
    if (hdri && hdri.wrapS !== THREE.RepeatWrapping) { hdri.wrapS = THREE.RepeatWrapping; hdri.needsUpdate = true; }
    const scan = this.#scan(tex);
    const measured = hdri?.userData?.sun;
    if (measured?.dir) { scan.dir.fromArray(measured.dir).normalize(); scan.hasSun = true; }
    const az = env.sun?.azimuth ?? 0, el = env.sun?.elevation ?? 0.7;
    sunVector(az, el, this.sunDir);
    let rot = (env.hdriRotation ?? 0) / (2 * Math.PI);
    this.matched = scan.hasSun && env.sun?.matchSky !== false && scan.dir.y > 0.02;
    if (this.matched) {
      rot = (Math.atan2(scan.dir.z, scan.dir.x) - Math.atan2(this.sunDir.z, this.sunDir.x)) / (2 * Math.PI);
      sunVector(az, Math.asin(scan.dir.y), this.sunDir);
    }
    // Skies differ wildly in absolute brightness; bring them all to one level so EnvDef values transfer.
    const gain = (0.5 / scan.mean) * (env.skyBrightness ?? 1);
    this.info = { matched: this.matched, elevation: Math.asin(this.sunDir.y), gain, mean: scan.mean, hdri: !!hdri };
    const u = this.uniforms;
    const bg = background?.texture;
    u.tSky.value = bg ?? tex; u.uRot.value = rot; u.uGain.value = gain * (bg ? background.info.bgScale : 1);
    u.uPeak.value = bg ? 1 : 1e6;
    u.uSunDisc.value = measured && this.matched ? 1 : 0;
    const cl = env.clouds ?? {};
    u.uCloud.value.set(cl.threshold ?? 0.5, cl.opacity ?? 0.3, cl.speed ?? 0.006, cl.scale ?? 1);
    u.uFlow.value = cl.flow ?? 1;
    const c = this.cleanMat.uniforms;
    c.tSky.value = tex; c.uRot.value = rot; c.uGain.value = gain;
    toColor(env.ground ?? env.fog?.color ?? [0.5, 0.55, 0.6], c.uGround.value).multiplyScalar(env.ground ? 1 : 0.45);
    drawFS(this.webgl, this.cleanMat, this.cleanRT);
    this.cleanRT.texture.mapping = THREE.EquirectangularReflectionMapping;
    this.envRT?.dispose();
    this.envRT = this.pmrem.fromEquirectangular(this.cleanRT.texture);
    G.skEnv.value = this.envRT.texture;
    return this.sunDir;
  }

  /** After a lost graphics context: the old objects are gone already, so start afresh instead of freeing them. */
  restore() { this.pmrem = new THREE.PMREMGenerator(this.webgl); this.envRT = null; }

  dispose() {
    this.envRT?.dispose(); this.procRT?.dispose(); this.cleanRT.dispose(); this.scanRT.dispose(); this.pmrem.dispose(); this.material.dispose();
  }
}
