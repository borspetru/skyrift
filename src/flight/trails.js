/** Wingtip vapour trails: two thin soft tubes in world space, brighter with speed, turning and boost. */
import {
  Color, CustomBlending, DynamicDrawUsage, FrontSide, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute,
  Float32BufferAttribute, Mesh, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, Vector3, ZeroFactor,
} from 'three';
import { LAYER } from '../render/globals.js';

const LIFE = 0.95;            // seconds until a puff of vapour is gone
const INTERVAL = 1 / 60;      // a new point about this often, whatever the frame rate
const POINTS = 84;            // enough for LIFE at any frame rate, so the end always has time to fade
const CALM = 24;              // 1/s: how closely the vapour follows quick moves of the hand
const BEND = 0.2;             // seconds of trail that bend over to meet the wingtip
const SIDES = 6;
const STRIDE = 11;            // numbers per point: position 3, strength, normal 3, age, axis 3

/**
 * A tube and not a flat ribbon that faces the camera: a ribbon has to swap its sides wherever the path points at the lens or bends
 * back on the screen, and pinches to nothing there. A tube looks the same from everywhere. Its edges are shaded away to be soft.
 */
const vertexShader = /* glsl */`
  attribute vec4 p0, p1;     // position, strength when emitted
  attribute vec4 n0, n1;     // across the path, age 0..1
  attribute vec3 a0, a1;     // along the path
  uniform float uWidth;
  varying vec3 vAxis, vNormal, vToCamera;
  varying float vAlpha;
  void main() {
    vec4 p = mix(p0, p1, position.z), n = mix(n0, n1, position.z);
    vec3 axis = mix(a0, a1, position.z), toCamera = cameraPosition - p.xyz;
    vec3 out3 = n.xyz * position.x + cross(axis, n.xyz) * position.y;
    float distance = length(toCamera);
    // Spreads with age; never thinner than a couple of pixels, so it neither shimmers nor breaks up into dots.
    float radius = max(uWidth * (0.5 + n.w * 3.4), distance * 0.0018);
    vAxis = axis; vNormal = out3; vToCamera = toCamera - out3 * radius;
    // Thins out only towards the end, and right at the lens.
    vAlpha = p.w * (1.0 - smoothstep(0.1, 1.0, n.w)) * smoothstep(0.5, 2.5, distance);
    gl_Position = projectionMatrix * viewMatrix * vec4(p.xyz + out3 * radius, 1.0);
  }`;
const fragmentShader = /* glsl */`
  uniform vec3 uColor;
  varying vec3 vAxis, vNormal, vToCamera;
  varying float vAlpha;
  void main() {
    // How far towards the viewer this side of the tube faces, not counting how steeply the tube runs away.
    vec3 axis = normalize(vAxis), view = vToCamera - axis * dot(vToCamera, axis);
    float facing = max(0.0, dot(normalize(vNormal), normalize(view + vNormal * 1e-4)));
    // A bright core in a faint cool shadow: the shadow is what still shows a white trail in front of a white cloud.
    float soft = facing * facing, core = max(0.0, 1.0 - (1.0 - soft) * 2.4);
    core *= core;
    float shade = 0.8 * soft * (1.0 - core), a = vAlpha * (core + shade);
    if (a < 0.002) discard;
    gl_FragColor = vec4(vAlpha * uColor * (core * 1.3 + shade * vec3(0.16, 0.25, 0.38)), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** One piece of tube, repeated between every two neighbouring points. x, y: place on the circle; z: which of the two points. */
function pieceGeometry() {
  const position = [], index = [];
  for (let i = 0; i < SIDES; i++) {
    const a = (i / SIDES) * Math.PI * 2;
    position.push(Math.cos(a), Math.sin(a), 0, Math.cos(a), Math.sin(a), 1);
    const j = (i + 1) % SIDES;
    index.push(i * 2 + 1, j * 2 + 1, j * 2, i * 2 + 1, j * 2, i * 2);
  }
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(position, 3));
  g.setIndex(index);
  return g;
}

class Trail {
  constructor(material) {
    /**
     * Points from the wingtip backwards. The first one moves with it; the others stay where they are. They follow a calmed copy of
     * the wingtip: arms that snap in for a trick move faster than the picture is drawn, which would leave corners in the air.
     */
    this.points = new Float32Array(POINTS * 3);
    this.strength = new Float32Array(POINTS);
    this.born = new Float64Array(POINTS);
    this.tip = new Vector3(); this.miss = new Vector3(); // the real wingtip, and how far the calmed one is from it
    this.half = new Vector3(); this.calm = new Vector3(); // the wingtip seen from the body, calmed once and twice
    this.data = new InstancedInterleavedBuffer(new Float32Array(POINTS * STRIDE), STRIDE).setUsage(DynamicDrawUsage);
    const g = pieceGeometry(), attribute = (name, size, offset) => g.setAttribute(name, new InterleavedBufferAttribute(this.data, size, offset));
    for (let end = 0; end < 2; end++) {
      attribute(`p${end}`, 4, end * STRIDE); attribute(`n${end}`, 4, end * STRIDE + 4); attribute(`a${end}`, 3, end * STRIDE + 8);
    }
    g.instanceCount = POINTS - 1;
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    // Drawn with the other effects. In the world pass the cloud sea, which is added afterwards, painted over it and left gaps.
    this.mesh.layers.set(LAYER.FX);
    this.level = 0;
    this.fresh = true;
  }

  reset() { this.fresh = true; }

  #shift(n) {
    this.points.copyWithin(n * 3, 0, (POINTS - n) * 3);
    this.strength.copyWithin(n, 0, POINTS - n);
    this.born.copyWithin(n, 0, POINTS - n);
  }

  /**
   * @param body where the body is, which itself always moves smoothly
   * @param target strength it is heading for; it gets there gradually, so no edge or hole appears in the trail
   * @param reach furthest the tip can have flown since the last frame; anything more is a respawn
   */
  update(dt, now, tip, body, target, reach) {
    const p = this.points, st = this.strength, born = this.born;
    if (this.fresh || this.tip.distanceTo(tip) > reach) {
      this.half.subVectors(tip, body); this.calm.copy(this.half);
      for (let i = 0; i < POINTS; i++) { tip.toArray(p, i * 3); st[i] = 0; born[i] = now; }
      this.level = 0;
      this.fresh = false;
    }
    this.tip.copy(tip);
    const ease = 1 - Math.exp(-dt * CALM);
    this.half.lerp(_v.subVectors(tip, body), ease); this.calm.lerp(this.half, ease);
    const head = _v.addVectors(body, this.calm);
    this.miss.subVectors(tip, head);
    // Builds up quickly and lets go slowly.
    this.level += (target - this.level) * (1 - Math.exp(-dt * (target > this.level ? 7 : 2.2)));

    if (born[0] - born[1] >= INTERVAL * 0.9 || (born[0] > born[1] && now - born[1] > INTERVAL * 1.5)) {
      // The wingtip of the last frame becomes a fixed point. After a slow frame a curve that carries on smoothly fills the rest.
      const n = dt > INTERVAL * 1.5 ? Math.min(12, Math.ceil(dt / INTERVAL)) : 1;
      const x = p[0], y = p[1], z = p[2], s0 = st[0], t0 = born[0];
      const k = (now - t0) / (t0 - born[1]);
      let vx = (x - p[3]) * k, vy = (y - p[4]) * k, vz = (z - p[5]) * k;
      const dx = head.x - x, dy = head.y - y, dz = head.z - z;
      if (Math.hypot(dx - vx, dy - vy, dz - vz) > 0.5 * Math.hypot(dx, dy, dz)) { vx = dx; vy = dy; vz = dz; }
      this.#shift(n);
      for (let i = 1; i < n; i++) {
        const u = 1 - i / n, v = u * u;
        p[i * 3] = x + vx * u + (dx - vx) * v; p[i * 3 + 1] = y + vy * u + (dy - vy) * v; p[i * 3 + 2] = z + vz * u + (dz - vz) * v;
        st[i] = s0 + (this.level - s0) * u;
        born[i] = t0 + (now - t0) * u;
      }
    }
    head.toArray(p, 0);
    st[0] = this.level;
    born[0] = now;
    this.#write(now);
  }

  /**
   * Fills the vertex data. The start of the trail bends over to the real wingtip. The direction across the path is carried
   * along from point to point, so the tube never twists.
   */
  #write(now) {
    const p = drawn, d = this.data.array, m = this.miss;
    p.set(this.points);
    for (let i = 0, k; i < POINTS && (k = 1 - (now - this.born[i]) / BEND) > 0; i++) {
      k *= k;
      p[i * 3] += m.x * k; p[i * 3 + 1] += m.y * k; p[i * 3 + 2] += m.z * k;
    }
    let ax = 0, ay = 0, az = -1, nx = 0, ny = 1, nz = 0;
    for (let i = 0; i < POINTS; i++) {
      const o = i * STRIDE, c = i * 3;
      // The wingtip sits right in front of the point before it: too close to tell a direction, so it looks one further back.
      const a = Math.max(0, i - 1) * 3, b = Math.min(POINTS - 1, i < 1 ? 2 : i + 1) * 3;
      const tx = p[a] - p[b], ty = p[a + 1] - p[b + 1], tz = p[a + 2] - p[b + 2], len = Math.sqrt(tx * tx + ty * ty + tz * tz);
      if (len > 1e-4) { ax = tx / len; ay = ty / len; az = tz / len; }
      let k = nx * ax + ny * ay + nz * az;
      if (Math.abs(k) > 0.99) { // the path turned into the old direction; any other one will do
        if (Math.abs(ay) < 0.9) { nx = 0; ny = 1; nz = 0; } else { nx = 1; ny = 0; nz = 0; }
        k = nx * ax + ny * ay + nz * az;
      }
      nx -= ax * k; ny -= ay * k; nz -= az * k;
      const l = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= l; ny *= l; nz *= l;
      d[o] = p[c]; d[o + 1] = p[c + 1]; d[o + 2] = p[c + 2]; d[o + 3] = this.strength[i];
      d[o + 4] = nx; d[o + 5] = ny; d[o + 6] = nz; d[o + 7] = Math.min(1, (now - this.born[i]) / LIFE);
      d[o + 8] = ax; d[o + 9] = ay; d[o + 10] = az;
    }
    this.data.needsUpdate = true;
  }
}

export class Trails {
  constructor() {
    this.material = new ShaderMaterial({
      vertexShader, fragmentShader, transparent: true, depthWrite: false, side: FrontSide,
      blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
      uniforms: { uColor: { value: new Color('#ffffff') }, uWidth: { value: 0.045 } },
    });
    this.material.name = 'wingtip-trail';
    this.left = new Trail(this.material); this.right = new Trail(this.material);
    this.clock = 0;
    this.lastSpeed = 0;
  }

  setColor(color) { this.material.uniforms.uColor.value.set(color).lerp(_white, 0.35); }

  reset() { this.left.reset(); this.right.reset(); }

  /** @param view FlightState; tips are world positions; `turn` is the smoothed steer, + = right */
  update(dt, view, tipL, tipR, turn) {
    if (!(dt > 0)) return;
    this.clock += dt;
    // A crash stops the pilot within a frame, so what counts is the faster of the two speeds.
    const reach = Math.max(view.speed, this.lastSpeed) * dt * 1.5 + 2;
    this.lastSpeed = view.speed;
    const speed = smooth(28, 73, view.speed);
    // Always there in flight, however calm: a trail that comes and goes looks broken.
    const base = smooth(12, 26, view.speed) * (0.32 + 0.16 * speed) + (view.boosting ? 0.2 : 0);
    const load = Math.abs(turn) * (0.2 + 0.3 * speed);
    const lift = Math.max(0, view.steerY) * 0.25 * speed;
    // The outside wing works harder, so its trail is the brighter one.
    this.left.update(dt, this.clock, tipL, view.pos, Math.min(0.75, base + lift + load * (turn > 0 ? 1 : 0.55)), reach);
    this.right.update(dt, this.clock, tipR, view.pos, Math.min(0.75, base + lift + load * (turn < 0 ? 1 : 0.55)), reach);
  }

  dispose() { this.left.mesh.geometry.dispose(); this.right.mesh.geometry.dispose(); this.material.dispose(); }
}
const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const _white = new Color(1, 1, 1), _v = new Vector3(), drawn = new Float32Array(POINTS * 3);
