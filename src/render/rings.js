import * as THREE from 'three';
import { LAYER, SK_COMMON, SK_DEPTH, toColor, nextRing, pilotAt } from './globals.js';
import { FX_BLEND } from './particles.js';

const core = new THREE.TorusGeometry(1, 1, 12, 96); // inflated in the shader: normal = tube direction
const disc = new THREE.PlaneGeometry(2, 2);
const camPos = new THREE.Vector3(), pos = new THREE.Vector3();

/** Warm yellow-gold is used by no sky, rock, neon sign or ice in the game, so "next ring" always reads. */
const PALETTE = {
  normal: { hot: '#ffd23a', edge: '#ff5a00' },
  boost: { hot: '#ff6bf2', edge: '#8a00ff' },
  finish: { hot: '#ffffff', edge: '#19c37d' },
};
const UPCOMING = { hot: '#7fd2ff', edge: '#0b4f9c' };

const RING_GLSL = /* glsl */`
uniform vec4 uRing;   // radius, tube, state blend (1 = next, 0 = upcoming), pass animation 0..1
uniform vec3 uHot, uEdge, uCentre;
uniform float uKind;
varying vec3 vN, vW; varying vec2 vP; varying float vAng, vDist;
`;

const coreVert = /* glsl */`
${RING_GLSL}
void main() {
  vec3 dir = normalize(vec3(position.xy, 0.0) - normal * vec3(1.0, 1.0, 0.0) + 1e-6);
  // Never thinner than ~2.5 pixels, so a ring half a kilometre away is still a crisp hoop
  float d = distance(cameraPosition, uCentre);
  float tube = max(uRing.y, d * 0.0030) * mix(0.62, 1.0, uRing.z) * (1.0 - uRing.w * 0.7);
  float r = uRing.x * (1.0 + uRing.w * 0.55);
  vec4 w = modelMatrix * vec4(dir * r + normal * tube, 1.0);
  vN = normalize(mat3(modelMatrix) * normal); vW = w.xyz; vAng = atan(dir.y, dir.x); vDist = d; vP = dir.xy;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const coreFrag = /* glsl */`
${SK_COMMON}${RING_GLSL}
#ifdef GHOST
${SK_DEPTH}
uniform vec4 uPilotAt;
// The faint outline shows through walls, but never through the pilot: is the surface in front of it the pilot's?
bool onPilot() {
  vec2 uv = gl_FragCoord.xy / skRes, e = 1.5 / skRes;
  float z = min(skSceneDepth(uv), min(min(skSceneDepth(uv + e), skSceneDepth(uv - e)), min(skSceneDepth(uv + vec2(e.x, -e.y)), skSceneDepth(uv + vec2(-e.x, e.y)))));
  vec3 ray = vW - cameraPosition;
  ray /= -dot(ray, vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z));
  return distance(cameraPosition + ray * z, uPilotAt.xyz) < uPilotAt.w;
}
#endif
void main() {
  vec3 V = normalize(cameraPosition - vW);
  float nv = clamp(dot(normalize(vN), V), 0.0, 1.0);
  float seg = atan(vP.y, vP.x) / 6.28318; // per pixel: interpolating the angle smears it where it wraps round
  // Energy packets race around the hoop
  float flow = pow(0.5 + 0.5 * sin((seg * 5.0 - skTime * 0.9) * 6.28318), 4.0) + 0.6 * pow(0.5 + 0.5 * sin((seg * 11.0 + skTime * 1.3) * 6.28318), 8.0);
  float pulse = 0.85 + 0.15 * sin(skTime * 5.0);
  float next = uRing.z;
  vec3 c = mix(uEdge * 0.55, uHot, max(smoothstep(0.28, 0.72, nv), 0.8 * smoothstep(90.0, 200.0, vDist)));
  c = mix(c, vec3(1.0, 0.98, 0.9), smoothstep(0.90, 1.0, nv) * (0.20 + 0.35 * next));
  c *= mix(0.95, 1.9 * pulse, next) * (1.0 + flow * mix(0.2, 0.7, next));
  if (uKind > 1.5) c = mix(c, vec3(0.02), step(0.5, fract(seg * 16.0)) * 0.9 * smoothstep(0.2, 0.4, nv)); // finish: checker
  // A dark saturated outline separates the hoop from bright skies
  c = mix(uEdge * 0.10, c, max(smoothstep(0.10, 0.34, nv), smoothstep(90.0, 200.0, vDist))); // too thin to resolve far away, where it would only break the hoop into dots
  float fog = skFogAmount(cameraPosition, -V, vDist) * mix(0.55, 0.18, next);
  c = mix(c, skFogTint(-V), fog);
  float a = 1.0 - uRing.w;
  #ifdef GHOST
  if (onPilot()) discard;
  a *= next * (0.10 + 0.22 * smoothstep(0.35, 0.65, abs(fract(seg * 24.0 - skTime * 0.6) - 0.5) * 2.0)); gl_FragColor = vec4(uHot * 1.3 * a, a * 0.35);
  #else
  gl_FragColor = vec4(c * a, uRing.w > 0.0 ? a : 0.25);
  #endif
}`;

const haloVert = /* glsl */`
${RING_GLSL}
void main() {
  float d = distance(cameraPosition, uCentre);
  float ext = uRing.x * 1.45 + max(uRing.y * 4.0, d * 0.012);
  vec4 w = modelMatrix * vec4(position.xy * ext, 0.0, 1.0);
  vP = position.xy * ext; vW = w.xyz; vDist = d; vN = vec3(0.0); vAng = 0.0;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const haloFrag = /* glsl */`
${SK_COMMON}${RING_GLSL}
void main() {
  float r = length(vP), R = uRing.x * (1.0 + uRing.w * 0.55), next = uRing.z, live = 1.0 - uRing.w;
  float gw = max(uRing.y * 3.2, vDist * 0.007);
  float x = abs(r - R) / gw;
  float glow = exp(-x * x * 1.4) * 0.55 + 0.10 / (1.0 + x * x * 0.7);
  float a = atan(vP.y, vP.x) / 6.28318;
  // Inner veil: thin swirling light that marks the opening without hiding what is behind it
  float inside = smoothstep(R, R * 0.55, r);
  float swirl = texture2D(skNoise, vec2(a * 2.0 + r / R * 0.35 - skTime * 0.10, r / R * 0.5 - skTime * 0.22)).b
              + texture2D(skNoise, vec2(a * 3.0 - skTime * 0.07, r / R * 0.35 + skTime * 0.10)).g * 0.35;
  float veil = (1.0 - inside) * step(r, R) * swirl;
  // Inward arrows: rings of light that contract towards the hoop
  float wave = fract(r / R * 1.5 + skTime * 0.8), waves = smoothstep(0.86, 0.96, wave) * smoothstep(1.0, 0.97, wave) * step(r, R) * smoothstep(0.25, 0.9, r / R);
  float sa = fract(a * 14.0 + skTime * 0.35), sp = smoothstep(0.10, 0.0, abs(sa - 0.5)) * smoothstep(gw * 0.6, 0.0, abs(r - R - gw * 0.9 * sin(floor(a * 14.0 + skTime * 0.35) * 2.4 + skTime * 3.0)));
  float edge = 1.0 - smoothstep(0.82, 1.0, r / (uRing.x * 1.45 + max(uRing.y * 4.0, vDist * 0.012)));
  float e = (glow * mix(0.35, 1.25, next) + (veil * 0.32 + waves * 0.35 + sp * 1.2) * next) * edge * live;
  e += uRing.w * live * exp(-x * x * 0.5) * 1.5;
  vec3 V = normalize(vW - cameraPosition);
  e *= 1.0 - skFogAmount(cameraPosition, V, vDist) * mix(0.6, 0.25, next);
  if (e < 0.003) discard;
  vec3 c = mix(uEdge, uHot, clamp(glow * 1.2 + sp, 0.0, 1.0));
  gl_FragColor = vec4(c * e * 1.7, clamp(e * 1.15, 0.0, 0.92));
}`;

/**
 * A course ring in the XY plane, flown through along Z. Rotate object3D to aim it.
 * setState('next' | 'upcoming' | 'passed'). Passing plays a short burst, then hides the ring.
 */
export function createRing(ctx, { radius = 6, type = 'normal', tube } = {}) {
  const uniforms = {
    uRing: { value: new THREE.Vector4(radius, tube ?? THREE.MathUtils.clamp(radius * 0.045, 0.2, 0.5), 0, 0) },
    uHot: { value: new THREE.Color() }, uEdge: { value: new THREE.Color() }, uCentre: { value: new THREE.Vector3() },
    uKind: { value: type === 'finish' ? 2 : type === 'boost' ? 1 : 0 },
  };
  const mk = (name, vertexShader, fragmentShader, extra, own = {}) => new THREE.ShaderMaterial({ name, vertexShader, fragmentShader, uniforms: { ...uniforms, ...own }, fog: false, toneMapped: false, ...extra });
  const solid = mk('ring-core', coreVert, coreFrag, { transparent: false });
  const ghost = mk('ring-xray', coreVert, coreFrag, { transparent: true, depthWrite: false, depthFunc: THREE.GreaterDepth, defines: { GHOST: 1 }, ...FX_BLEND }, { uPilotAt: { value: pilotAt } });
  const halo = mk('ring-halo', haloVert, haloFrag, { transparent: true, depthWrite: false, side: THREE.DoubleSide, ...FX_BLEND });
  const group = new THREE.Group();
  group.name = `ring-${type}`;
  const bound = new THREE.Sphere(new THREE.Vector3(), 1e4);
  const meshes = [new THREE.Mesh(core, solid), new THREE.Mesh(core, ghost), new THREE.Mesh(disc, halo)];
  meshes.forEach((m, i) => {
    m.layers.set(LAYER.FX);
    if (i !== 1) m.layers.enable(LAYER.MIRROR);
    m.boundingSphere = bound; m.frustumCulled = false;
    m.renderOrder = [-5, 8, 9][i];
    group.add(m);
  });
  const pal = PALETTE[type] ?? PALETTE.normal;
  const v = uniforms.uRing.value;
  let state = 'upcoming', want = 0, passing = false;
  const cull = new THREE.Sphere(new THREE.Vector3(), radius * 3);
  const paint = () => {
    const quiet = state === 'upcoming' && type === 'normal';
    toColor(quiet ? UPCOMING.hot : pal.hot, uniforms.uHot.value);
    toColor(quiet ? UPCOMING.edge : pal.edge, uniforms.uEdge.value);
  };
  paint();
  return {
    object3D: group, radius, type, cull,
    get state() { return state; },
    setState(s) {
      if (s === state) return;
      const was = state; state = s;
      want = s === 'next' ? 1 : 0;
      passing = false;
      if (s === 'passed') {
        // Only a ring that was actually flown through celebrates; skipped-over ones just disappear
        if (was === 'next' && group.visible) {
          passing = true; v.w = 0.001;
          group.getWorldPosition(pos);
          ctx.fx.burst('ring', pos, camPos.set(0, 0, 1).applyQuaternion(group.quaternion), radius / 5);
        } else group.visible = false;
      } else { v.w = 0; group.visible = true; paint(); }
      solid.transparent = passing; if (passing) { solid.blending = THREE.CustomBlending; Object.assign(solid, FX_BLEND); solid.depthWrite = false; } else { solid.blending = THREE.NormalBlending; solid.depthWrite = true; }
    },
    update(dt, t, camera) {
      uniforms.uCentre.value.setFromMatrixPosition(group.matrixWorld);
      if (passing) {
        v.w = Math.min(1, v.w + dt * 1.9);
        if (v.w >= 1) { passing = false; group.visible = false; }
        return;
      }
      if (!group.visible) return;
      if (state === 'next') { const c = uniforms.uCentre.value; nextRing.set(c.x, c.y, c.z, radius); }
      v.z += (want - v.z) * (1 - Math.exp(-dt * 7));
      meshes[1].visible = v.z > 0.05;
      if (camera) {
        const d = camera.position.distanceTo(uniforms.uCentre.value);
        meshes[2].visible = v.z > 0.05 || d < 700;
      }
    },
    dispose() { solid.dispose(); ghost.dispose(); halo.dispose(); group.removeFromParent(); },
  };
}
