import { AdditiveBlending, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, RingGeometry, ShaderMaterial } from 'three';
import { rockTubeGeometry } from './terrain.js';

const glow = (color) => new MeshBasicMaterial({ color, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, vertexColors: true, fog: false });
/** Adds vertex colours that fade the shape out: black is invisible when added. */
function faded(geometry, amount) {
  const p = geometry.attributes.position, c = [];
  for (let i = 0; i < p.count; i++) { const a = amount(p.getX(i), p.getY(i), p.getZ(i)); c.push(a, a, a); }
  return geometry.setAttribute('color', new Float32BufferAttribute(c, 3));
}

/** Snow dust sinking through light: no outline, gone towards the top, with flakes that catch the light on the way down. */
const dust = (height) => new ShaderMaterial({
  transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide,
  uniforms: { uOpacity: { value: 0 }, uTime: { value: 0 }, uHeight: { value: height } },
  vertexShader: /* glsl */`
    varying vec3 vPos; varying vec3 vWorld; varying vec3 vN;
    void main() {
      vPos = position; vN = normalize(vec3(position.x, 0.0, position.z));
      vec4 w = modelMatrix * vec4(position, 1.0);
      vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: /* glsl */`
    uniform float uOpacity, uTime, uHeight;
    varying vec3 vPos; varying vec3 vWorld; varying vec3 vN;
    float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float soft(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y); }
    float flakes(vec2 p, float keep) { vec2 i = floor(p), f = fract(p) - 0.5; float h = hash(i);
      f.x += (hash(i + 7.0) - 0.5) * 0.5;
      return step(keep, h) * smoothstep(0.32, 0.0, length(f)) * (0.45 + 0.55 * sin(uTime * 14.0 + h * 90.0)); }
    void main() {
      float h = vPos.y / uHeight + 0.5;
      vec2 v = normalize(cameraPosition.xz - vWorld.xz);
      float edge = pow(abs(dot(v, vN.xz)), 2.4);                              // thin out towards the outline
      float along = smoothstep(0.0, 0.06, h) * pow(1.0 - smoothstep(0.12, 0.92, h), 1.3);
      vec2 p = vec2(atan(vPos.z, vPos.x) * 2.5465, vPos.y);                    // 16 cells around
      float veil = 0.35 + 0.65 * soft(vec2(p.x * 0.75, p.y * 0.16 + uTime * 0.9));
      float glitter = flakes(vec2(p.x, p.y * 0.8 + uTime * 6.0), 0.72) + 0.8 * flakes(vec2(p.x * 2.0 + 3.0, p.y * 1.5 + uTime * 8.0), 0.8);
      gl_FragColor = vec4(vec3(0.72, 0.90, 1.0) * (veil * 0.34 + max(glitter, 0.0) * 1.7) * edge * along * uOpacity, 1.0);
    }`,
});

const WARNING = 1.3, GRAVITY = 24;

/**
 * An icicle that breaks off when the player comes near. For 1.3 s it cracks, glints and trembles, glittering snow dust marks the way
 * down and a bright ring the spot where it will land; then it drops and
 * stays stuck in the floor as an obstacle. Give a trigger far enough ahead for it to have landed when a fast player arrives.
 *
 * @param {object} ctx
 * @param {{root:number[], floor:number, length?:number, radius?:number, material:object, trigger:object, key?:number, delay?:number}} o
 *        `root` is where it hangs from the ceiling; `trigger` is a zone, see README; `delay` = seconds before the warning starts
 */
export function addFallingIcicle(ctx, { root, floor, length = 16, radius = 2, material, trigger, key = 1, delay = 0 }) {
  const geometry = rockTubeGeometry({ noise: ctx.noise, key, relief: radius * 0.16, chunky: 0.1, detail: 1.3, moss: 0, rockTint: ['#ffffff', '#c4e6f6'],
    path: [[0, 2, 0], [0, -length * 0.5, 0], [0, -length, 0]], radius: (u) => radius * (1.15 - 1.08 * Math.pow(u, 0.8)) });
  const object = new Group();
  object.add(new Mesh(geometry, material));
  ctx.own(geometry); for (const g of geometry.userData.lods ?? []) ctx.own(g);
  // The warning: glint, curtain and landing mark. Only drawing, so it plays no part in the run.
  const [rx, ry, rz] = root, fall = ry - floor;
  const glint = new Mesh(geometry, glow('#d8f6ff'));
  glint.scale.set(1.12, 1.02, 1.12);
  object.add(glint);
  const curtain = new Mesh(new CylinderGeometry(radius * 1.2, radius * 2.3, fall, 24, 1, true), dust(fall));
  curtain.position.set(rx, floor + fall / 2, rz);
  const inner = radius * 1.5, outer = radius * 3.2;
  const mark = new Mesh(faded(new RingGeometry(inner, outer, 32, 2).rotateX(-Math.PI / 2), (px, py, pz) => 1 - Math.abs((Math.hypot(px, pz) - (inner + outer) / 2) / ((outer - inner) / 2))), glow('#ffffff'));
  mark.position.set(rx, floor + 0.35, rz);
  for (const m of [glint, curtain, mark]) { m.visible = false; m.renderOrder = 3; ctx.own(m.material); }
  ctx.own(curtain.geometry); ctx.own(mark.geometry);
  ctx.addMesh(curtain, { collide: false }); ctx.addMesh(mark, { collide: false });
  const [x, y0, z] = root, rest = floor + length - 2.6, drop = Math.sqrt((2 * Math.max(0, y0 - rest)) / GRAVITY), start = delay + WARNING;
  const mover = ctx.addMover({
    object, shape: { type: 'mesh', geometry }, trigger, cue: { type: 'crack', pos: root, delay, land: start + drop, landPos: [x, floor, z] }, kind: 'icicle',
    bounds: { center: [x, (y0 + floor) / 2, z], radius: (y0 - floor) / 2 + 6 },
    pose(s, pos, quat) {
      const shake = s > delay && s < start ? 0.05 + 0.13 * ((s - delay) / WARNING) : 0, f = Math.max(0, s - start);
      pos.set(x + Math.sin(s * 71) * shake, Math.max(rest, y0 - 0.5 * GRAVITY * f * f), z + Math.cos(s * 83) * shake);
      quat.identity();
    },
  });
  let stage = 0, puff = 0;
  ctx.onUpdate((dt, t) => {
    const s = mover.time(t), w = (s - delay) / WARNING, landed = start + drop;
    const on = s >= delay && s < landed;
    glint.visible = curtain.visible = mark.visible = on;
    if (on) {
      const beat = 0.5 + 0.5 * Math.cos((s - delay) * 19), rise = Math.min(1, w * 5);
      glint.material.opacity = s < start ? rise * (0.35 + 0.65 * beat) : 0.35;
      curtain.material.uniforms.uOpacity.value = rise; curtain.material.uniforms.uTime.value = s;
      mark.material.opacity = rise * (0.6 + 0.4 * beat);
    }
    if (s < delay) { stage = 0; puff = 0; return; }
    if (s < start && s >= puff) { // snow and chips shaken loose
      ctx.fx.burst('snow', [x, y0 - 1, z], [0, -1, 0], 1.6);
      if (stage === 0) { stage = 1; ctx.fx.burst('sparks', [x, y0 - length * 0.4, z], [0, -1, 0], 1.2); }
      puff = Math.max(s, delay) + 0.3;
    }
    if (s >= start && stage < 2) { stage = 2; ctx.fx.burst('snow', [x, y0, z], [0, -1, 0], 2.5); }
    if (s >= start + drop && stage < 3) { stage = 3; ctx.fx.burst('debris', [x, floor + 0.5, z], [0, 1, 0], 2); ctx.fx.burst('snow', [x, floor + 0.5, z], [0, 1, 0], 3); }
  });
  return mover;
}
