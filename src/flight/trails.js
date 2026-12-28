/** Wingtip vapour trails: two camera-facing ribbons in world space, stronger with speed, turning and boost. */
import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Mesh, ShaderMaterial,
} from 'three';

const POINTS = 56;
const INTERVAL = 1 / 60;      // a new point this often, whatever the frame rate

const vertexShader = /* glsl */`
  attribute vec3 tangentDir;
  attribute float side;
  attribute vec2 fade; // strength when emitted, age 0..1
  uniform float uWidth;
  varying float vSide;
  varying float vAlpha;
  void main() {
    vec3 toCamera = cameraPosition - position;
    vec3 across = cross(tangentDir, toCamera);
    float len = length(across);
    across = len > 1e-5 ? across / len : vec3(0.0);
    float distance = length(toCamera);
    // Spreads and thins with age; never thinner than about a pixel, so it does not shimmer.
    float width = max(uWidth * (0.3 + fade.y * 2.6), distance * 0.0011);
    vSide = side;
    // Fades right at the lens and when seen end-on.
    vAlpha = fade.x * (1.0 - fade.y) * (1.0 - fade.y) * smoothstep(0.5, 2.5, distance);
    gl_Position = projectionMatrix * viewMatrix * vec4(position + across * side * width, 1.0);
  }`;
const fragmentShader = /* glsl */`
  uniform vec3 uColor;
  varying float vSide;
  varying float vAlpha;
  void main() {
    float soft = 1.0 - vSide * vSide;
    float a = vAlpha * soft * soft;
    if (a < 0.003) discard;
    gl_FragColor = vec4(uColor * (0.8 + 0.5 * soft), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

class Ribbon {
  constructor(material) {
    this.points = new Float32Array(POINTS * 3);
    this.strength = new Float32Array(POINTS);
    this.position = new BufferAttribute(new Float32Array(POINTS * 6), 3).setUsage(DynamicDrawUsage);
    this.tangent = new BufferAttribute(new Float32Array(POINTS * 6), 3).setUsage(DynamicDrawUsage);
    this.fade = new BufferAttribute(new Float32Array(POINTS * 4), 2).setUsage(DynamicDrawUsage);
    const side = new Float32Array(POINTS * 2), index = [];
    for (let i = 0; i < POINTS; i++) {
      side[i * 2] = -1; side[i * 2 + 1] = 1;
      if (i) { const a = i * 2; index.push(a - 2, a - 1, a, a - 1, a + 1, a); }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', this.position); g.setAttribute('tangentDir', this.tangent);
    g.setAttribute('fade', this.fade); g.setAttribute('side', new BufferAttribute(side, 1));
    g.setIndex(index);
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.fresh = true;
  }

  reset() { this.fresh = true; }

  /**
   * @param steps whole intervals that passed; `phase` 0..1 is the progress towards the next one
   * @param reach furthest the tip can have flown since the last frame; anything more is a respawn
   */
  update(tip, strength, steps, phase, reach) {
    const p = this.points, st = this.strength;
    if (this.fresh || Math.hypot(tip.x - p[0], tip.y - p[1], tip.z - p[2]) > reach) {
      for (let i = 0; i < POINTS; i++) { tip.toArray(p, i * 3); st[i] = 0; }
      this.fresh = false;
    }
    const n = Math.min(steps, POINTS - 1);
    if (n > 0) {
      const x = p[0], y = p[1], z = p[2], s0 = st[0];
      p.copyWithin(n * 3, 0, (POINTS - n) * 3);
      st.copyWithin(n, 0, POINTS - n);
      // After a slow frame, spread the missed points evenly along the gap.
      for (let i = 1; i < n; i++) {
        const k = i / n;
        p[i * 3] = tip.x + (x - tip.x) * k; p[i * 3 + 1] = tip.y + (y - tip.y) * k; p[i * 3 + 2] = tip.z + (z - tip.z) * k;
        st[i] = strength + (s0 - strength) * k;
      }
    }
    tip.toArray(p, 0);
    st[0] = strength;
    const pos = this.position.array, tan = this.tangent.array, fade = this.fade.array;
    for (let i = 0; i < POINTS; i++) {
      const a = Math.max(0, i - 1) * 3, b = Math.min(POINTS - 1, i + 1) * 3;
      let tx = p[a] - p[b], ty = p[a + 1] - p[b + 1], tz = p[a + 2] - p[b + 2];
      const len = Math.hypot(tx, ty, tz) || 1;
      tx /= len; ty /= len; tz /= len;
      const age = i === 0 ? 0 : Math.min(1, (i - 1 + phase) / (POINTS - 2));
      for (let k = 0; k < 2; k++) {
        const o = (i * 2 + k) * 3, f = (i * 2 + k) * 2;
        pos[o] = p[i * 3]; pos[o + 1] = p[i * 3 + 1]; pos[o + 2] = p[i * 3 + 2];
        tan[o] = tx; tan[o + 1] = ty; tan[o + 2] = tz;
        fade[f] = st[i]; fade[f + 1] = age;
      }
    }
    this.position.needsUpdate = this.tangent.needsUpdate = this.fade.needsUpdate = true;
  }
}

export class Trails {
  constructor() {
    this.material = new ShaderMaterial({
      vertexShader, fragmentShader, transparent: true, depthWrite: false, side: 2,
      uniforms: { uColor: { value: new Color('#ffffff') }, uWidth: { value: 0.045 } },
    });
    this.material.name = 'wingtip-trail';
    this.left = new Ribbon(this.material); this.right = new Ribbon(this.material);
    this.clock = 0;
  }

  setColor(color) { this.material.uniforms.uColor.value.set(color).lerp(_white, 0.35); }

  reset() { this.left.reset(); this.right.reset(); }

  /** @param view FlightState; tips are world positions; `turn` is the smoothed steer, + = right */
  update(dt, view, tipL, tipR, turn) {
    if (!(dt > 0)) return;
    this.clock += dt;
    const steps = Math.floor(this.clock / INTERVAL);
    this.clock -= steps * INTERVAL;
    const reach = view.speed * dt * 1.5 + 2;
    const speed = Math.min(1, Math.max(0, (view.speed - 28) / 45));
    const base = speed * 0.28 + (view.boosting ? 0.25 : 0);
    const load = Math.abs(turn) * (0.2 + 0.4 * speed);
    const lift = Math.max(0, view.steerY) * 0.25 * speed;
    // The outside wing works harder, so its trail is the brighter one.
    this.left.update(tipL, Math.min(0.7, base + lift + load * (turn > 0 ? 1 : 0.55)), steps, this.clock / INTERVAL, reach);
    this.right.update(tipR, Math.min(0.7, base + lift + load * (turn < 0 ? 1 : 0.55)), steps, this.clock / INTERVAL, reach);
  }

  dispose() { this.left.mesh.geometry.dispose(); this.right.mesh.geometry.dispose(); this.material.dispose(); }
}
const _white = new Color(1, 1, 1);
