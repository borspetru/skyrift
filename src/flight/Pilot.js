/**
 * The wingsuit pilot: a rigged glTF humanoid posed procedurally, fabric wings, wingtip trails and the ghost.
 *
 * `object3D` stays at the world origin; `update()` moves the body inside it and leaves the trails in world space.
 */
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Mesh, MeshBasicMaterial, NormalBlending,
  Quaternion, ShaderMaterial, Vector3,
} from 'three';
import { PilotRig } from './pilotRig.js';
import { buildStandIn } from './standInBody.js';
import { Wingsuit } from './wingsuit.js';
import { Trails } from './trails.js';
import { TrickMotion } from './motions/TrickMotion.js';
import { DEG, clamp, lerp, limb, thumb } from './motions/limbs.js';

const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const _ice = new Color(0.55, 0.88, 1);
const DEFAULT_STYLE = { suit: '#e2572b', trail: '#ffd23f' };

/**
 * Loose parts of the body: name, spring frequency (rad/s) and damping (1 = no overshoot). They are pushed by the forces the
 * pilot really feels, so limbs give, swing past and settle, the light arms sooner than the heavy legs.
 */
const FLEX = [['armL', 17, 0.42], ['armR', 17, 0.42], ['sweep', 14, 0.5], ['legs', 10, 0.38], ['trail', 8, 0.36], ['back', 11, 0.55], ['nod', 13, 0.5]];
const G = 20;
const FLEX_STEP = 1 / 120;

/** Everything the pose depends on. Angles are derived from these in `applyPose`. */
const makePose = () => ({ time: 0, tuck: 0, turn: 0, look: 0, pull: 0, wind: 0.3, stall: 0, crash: 0, daze: 0, seed: 0, gather: 0, air: 0, ...Object.fromEntries(FLEX.map(([k]) => [k, 0])) });

const _loose = new Vector3();
const _dir = new Vector3(), _side = new Vector3(), _twist = new Vector3();

/** Buffeting: fast and small, growing with speed; slow and large when stalled. */
function buzz(pose, seed) {
  const { time, wind, stall } = pose, shiver = 0.006 + 0.022 * wind * wind;
  return Math.sin(time * 53 + seed) * 0.6 * shiver + Math.sin(time * 31 + seed * 2.7) * shiver
    + stall * 0.16 * Math.sin(time * 9 + seed * 1.9) + 0.015 * Math.sin(time * 1.7 + seed);
}

/** Limp swing after a crash, about -1..1: two unrelated rhythms per joint, so no two limbs move together. */
function swing(pose, n) {
  const t = pose.daze, k = pose.seed + n * 2.39;
  return Math.sin(t * (9.5 + (n % 3) * 1.7) + k) * 0.7 + Math.sin(t * (15.3 - (n % 4) * 1.3) + k * 1.7) * 0.3;
}

/** Blends a limb direction towards its limp one. */
function slacken(pose, s, angle, lift, dir) {
  return pose.crash > 0.001 ? dir.lerp(limb(s, angle, lift, _loose), pose.crash).normalize() : dir;
}

/** Part of the spine; `k` runs from the hips (0) to the neck (1). */
function poseTorso(rig, drive, k, arch, lean, turn) {
  const pitch = lerp(-arch * 0.7, arch, k), yaw = lerp(-lean * 0.6, lean, k);
  _dir.set(Math.sin(yaw), Math.sin(pitch), -Math.cos(pitch) * Math.cos(yaw));
  _side.set(turn * 0.08 * k, -Math.cos(pitch), -Math.sin(pitch));
  rig.aim(drive, _dir, _side);
}

function poseHead(rig, drive, amount, tilt, arch, look) {
  const up = tilt * amount + arch * 0.5;
  _dir.set(Math.sin(look * 0.35 * amount), Math.sin(up), -Math.cos(up));
  _side.set(Math.sin(look * amount), -Math.cos(up), -Math.sin(up));
  rig.aim(drive, _dir, _side);
}

/** Turns the pose parameters into limb directions. Pilot frame: head -Z, belly -Y, right +X. `motion`: a trick on top. */
function applyPose(rig, pose, motion = null) {
  const { tuck, turn, pull, crash } = pose;
  const d = rig.drives, spread = 1 - tuck;

  // Torso: gentle arch, deeper when pulling up, flat when tucked or pushing down. Leans into the turn.
  const arch = 0.1 * spread + pose.back + 0.24 * Math.max(0, pull) - 0.1 * Math.max(0, -pull) + 0.02 * buzz(pose, 1) + crash * (0.38 * swing(pose, 1) - 0.18);
  const lean = turn * 0.13 * (1 - 0.4 * tuck) - pose.trail * 0.35 + crash * 0.3 * swing(pose, 2);
  poseTorso(rig, d.hips, 0, arch, lean, turn);
  for (let i = 0; i < d.spine.length; i++) poseTorso(rig, d.spine[i], (i + 1) / d.spine.length, arch, lean, turn);

  // Head: chin up, looking along the flight path and into the turn.
  const tilt = lerp(0.95 - 0.35 * tuck + 0.22 * pull - pose.nod, 0.15 + 0.5 * swing(pose, 3), crash);
  // People look where they want to go before the body follows, and glance about on a quiet stretch.
  const look = pose.look * 0.62 + (1 - Math.abs(pose.look)) * 0.07 * (Math.sin(pose.time * 0.43) + Math.sin(pose.time * 0.71 + 2)) + crash * 0.5 * swing(pose, 4);
  poseHead(rig, d.neck, 0.5, tilt, arch, look);
  poseHead(rig, d.head, 1, tilt, arch, look);

  for (let i = 0; i < 2; i++) {
    const side = i ? 'R' : 'L', s = i ? 1 : -1;
    const into = turn * s;                                   // + on the inside of the turn
    const w = buzz(pose, 3 + s);

    // Arms: angle measured from straight back. Tucking sweeps them to the hips; the inside arm drops and draws in.
    let back = lerp(74 * DEG, 17 * DEG, tuck);
    back += (-into * 0.24 - 0.05 * Math.abs(turn)) * lerp(1, 0.3, tuck) + 0.16 * pull * spread + w * 0.5 - pose.sweep;
    const rise = lerp(0.1, 0.02, tuck) - into * 0.2 * spread - 0.12 * Math.max(0, pull) * spread + w + (i ? pose.armR : pose.armL) * lerp(1, 0.35, tuck);
    const bent = lerp(0.1, 0.04, tuck) + Math.max(0, into) * 0.16 * spread;
    // Limp, every joint swings by itself, but elbows and knees still only fold the way they can.
    const j = 5 + i * 6;
    const armOut = 1.5 + 0.55 * swing(pose, j), armUp = 0.15 + 0.7 * swing(pose, j + 1), elbow = 0.65 + 0.5 * swing(pose, j + 2);
    rig.aim(d[`upperArm${side}`], slacken(pose, s, armOut, armUp, limb(s, back + bent * 0.5, rise, _dir)), thumb(back, 0.45, _twist));
    rig.aim(d[`foreArm${side}`], slacken(pose, s, armOut + elbow, armUp - elbow * 0.6, limb(s, back - bent, rise - 0.03, _dir)), thumb(back, 0.8, _twist));
    rig.aim(d[`hand${side}`], slacken(pose, s, armOut + elbow * 1.3, armUp - elbow * 0.6 - 0.4, limb(s, back - bent * 1.4, rise - 0.08 + w * 0.6, _dir)), thumb(back, 1, _twist));

    // Legs: apart to stretch the leg wing, together when tucked. The outside leg kicks out in a turn.
    const l = buzz(pose, 7 + s);
    const open = lerp(19 * DEG, 3.5 * DEG, tuck) - into * 0.09 * spread + l * 0.3 + s * pose.trail * lerp(1, 0.6, tuck);
    const drop = -0.04 + 0.2 * Math.max(0, pull) * spread - into * 0.1 * spread + l * 0.5 + pose.legs;
    _side.set(s * 0.12, -1, 0);
    const legOut = 0.38 + 0.22 * swing(pose, j + 3), legUp = -0.35 + 0.6 * swing(pose, j + 4), knee = 0.75 + 0.55 * swing(pose, j + 5);
    rig.aim(d[`thigh${side}`], slacken(pose, s, legOut, legUp, limb(s, open, drop, _dir)), _side);
    rig.aim(d[`shin${side}`], slacken(pose, s, legOut * 0.7, legUp + knee, limb(s, open * 0.85, drop + lerp(0.13, 0.03, tuck) + Math.max(0, into) * 0.12 + pose.legs * 0.8, _dir)), _side);
    // Toes pointed; the instep faces the ground.
    slacken(pose, s, legOut * 0.5, legUp + knee - 0.7, limb(s, open * 0.6, -0.22, _dir));
    rig.aim(d[`foot${side}`], _dir, _side);
  }

  rig.hipsTarget.set(0, -0.02 - 0.03 * pull, 0.22);
  motion?.pose();
  rig.solve();
}

/** Worn by the whole body in first person: nothing to see, but the shadow stays. */
const unseen = new MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: DoubleSide });
unseen.name = 'pilot-unseen';

export class Pilot {
  #assets; #materials;
  #pose = makePose();
  #quat = new Quaternion();
  #tipL = new Vector3(); #tipR = new Vector3();
  #calmL = new Vector3(); #calmR = new Vector3();          // wing tips in plain flight, body frame
  #lastPos = new Vector3();
  #style = { ...DEFAULT_STYLE };
  #ghosts = [];
  #firstPerson = false;
  #crashed = false;
  #shadow = true;
  #slots = new Map();
  #worn = new Map();                                       // mesh -> its visible material
  #motion;
  #flexRate = Object.fromEntries(FLEX.map(([k]) => [k, 0]));
  #flexGoal = Object.fromEntries(FLEX.map(([k]) => [k, 0]));
  #vel = new Vector3(); #accel = new Vector3(); #axis = new Vector3();
  #rollRate = 0; #lastRoll = 0; #turnRate = 0; #lastYaw = 0;

  constructor({ assets, materials } = {}) {
    this.#assets = assets; this.#materials = materials;
    this.object3D = new Group();
    this.object3D.name = 'pilot';
    this.body = new Group();
    this.object3D.add(this.body);

    this.#loadModel();
    this.wingsuit = new Wingsuit(materials);
    for (const p of this.wingsuit.panels) this.body.add(p.mesh);
    this.trails = new Trails();
    this.object3D.add(this.trails.left.mesh, this.trails.right.mesh);
    this.setStyle(DEFAULT_STYLE);

    this.model.traverse((o) => { if (o.isMesh) this.#worn.set(o, o.material); });
    for (const p of this.wingsuit.panels) this.#worn.set(p.mesh, p.mesh.material);

    const plain = makePose();
    this.#motion = new TrickMotion(this.rig, () => applyPose(this.rig, plain));
    applyPose(this.rig, this.#pose);
    this.wingsuit.update(this.rig, this.#pose);
  }

  #loadModel() {
    /** 'gltf' or 'stand-in' */
    this.source = 'gltf';
    try {
      const gltf = this.#assets?.gltf?.('pilot');
      if (!gltf) throw new Error('no pilot model available');
      this.#adoptModel(gltf.scene ?? gltf);
    } catch (err) {
      if (this.#assets) console.warn(`Using the built-in pilot body: ${err.message}`);
      this.source = 'stand-in';
      this.#adoptModel(buildStandIn());
    }
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false;          // bounds of a posed skeleton are not worth tracking for one character
      o.castShadow = o.receiveShadow = true;
      o.material = Array.isArray(o.material) ? o.material.map((m) => this.#prepare(m)) : this.#prepare(o.material);
    });
  }

  /** Loaded models share their materials, so each slot is cloned once before it is recoloured. */
  #prepare(source) {
    let m = this.#slots.get(source.name);
    if (!m) {
      m = source.clone();
      // No world-space noise: it would swim over a moving body.
      m = this.#materials?.prepare?.(m, { noise: 0, sharp: true }) ?? m;
      this.#slots.set(source.name, m);
    }
    return m;
  }

  #adoptModel(root) {
    root.removeFromParent();
    const holder = new Group();
    holder.add(root);
    const rig = new PilotRig(holder);
    holder.scale.setScalar(rig.scale);
    this.rig = rig;
    this.model = holder;
    this.body.add(holder);
  }

  /** Colours for the suit fabric and the wingtip trails; any CSS colour or number. */
  setStyle({ suit, trail } = {}) {
    const css = (c) => (typeof c === 'number' ? `#${c.toString(16).padStart(6, '0')}` : c);
    if (suit != null) this.#style.suit = css(suit);
    if (trail != null) this.#style.trail = css(trail);
    this.wingsuit.setStyle(this.#style.suit, this.#style.trail);
    // The body is a shade darker than the wings, so the figure stands out against its own fabric.
    this.#slots.get('suit_main')?.color.set(this.#style.suit).multiplyScalar(0.6);
    this.#slots.get('suit_accent')?.color.set(this.#style.trail);
    this.#slots.get('suit_trim')?.color.set(this.#style.suit).multiplyScalar(0.18);
    this.trails.setColor(this.#style.trail);
    for (const g of this.#ghosts) g.tint(this.#style.trail);
  }

  /** The camera sits in the helmet: body and wings become invisible, whatever they do, and only throw their shadow. */
  setFirstPerson(on) {
    this.#firstPerson = !!on;
    for (const [mesh, material] of this.#worn) mesh.material = on ? unseen : material;
  }

  /** Far away nobody sees the shadow, but it still costs drawing the whole body again. */
  setShadow(on) {
    if (on === this.#shadow) return;
    this.#shadow = on;
    for (const mesh of this.#worn.keys()) mesh.castShadow = on;
  }

  /** What the body is doing, every frame before `update`: null, or { id: 'backflip'|'twist', time, duration, dir }. */
  setTrick(trick) { this.#motion.set(trick); }

  /** Goes limp after a crash: loose limbs, collapsed fabric. `false` blends back into the flying pose. */
  setCrashed(on) {
    on = !!on;
    if (on && !this.#crashed) { this.#pose.daze = 0; this.#pose.seed += 2.1; } // a different tumble each time
    this.#crashed = on;
  }

  /** Lets the body give way to what it feels: G in turns and pull-outs, the shove of a boost, air on a rolling wing. */
  #flex(dt, view) {
    if (!(dt > 0)) return;
    const p = this.#pose, goal = this.#flexGoal, axis = this.#axis;
    axis.subVectors(view.vel, this.#vel); this.#vel.copy(view.vel);
    // A jump in speed is a respawn, a bounce or a crash, not something to brace against.
    const real = axis.length() < 6 + 90 * dt && !this.#crashed;
    const roll = clamp((view.roll - this.#lastRoll) / dt, -8, 8), yaw = clamp((view.yaw - this.#lastYaw) / dt, -3, 3);
    this.#lastRoll = view.roll; this.#lastYaw = view.yaw;
    if (real) axis.multiplyScalar(1 / dt); else axis.set(0, 0, 0);
    this.#accel.lerp(axis, ease(12, dt));
    this.#rollRate += ((real ? roll : 0) - this.#rollRate) * ease(18, dt);
    this.#turnRate += ((real ? yaw : 0) - this.#turnRate) * ease(10, dt);
    axis.set(0, 1, 0).applyQuaternion(view.quat);
    const load = clamp((this.#accel.dot(axis) + G * axis.y) / G - 1, -1.6, 3);
    axis.set(0, 0, -1).applyQuaternion(view.quat);
    const surge = clamp((this.#accel.dot(axis) + G * axis.y) / G, -1.5, 1.5);

    goal.armL = load * 0.1 + this.#rollRate * 0.045;
    goal.armR = load * 0.1 - this.#rollRate * 0.045;
    goal.sweep = surge * 0.13 + Math.max(0, load) * 0.03;
    goal.legs = -load * 0.085 + surge * 0.05;
    goal.trail = clamp(this.#turnRate * 0.16 + this.#rollRate * 0.02, -0.3, 0.3);
    goal.back = load * 0.045;
    goal.nod = load * 0.09;
    this.#throw(goal);
    for (let left = Math.min(dt, 0.1); left > 1e-6; left -= FLEX_STEP) {
      const h = Math.min(left, FLEX_STEP);
      for (const [k, w, damping] of FLEX) {
        this.#flexRate[k] += (w * w * (goal[k] - p[k]) - 2 * damping * w * this.#flexRate[k]) * h;
        p[k] = clamp(p[k] + this.#flexRate[k] * h, -0.5, 0.5);
      }
    }
  }

  /** A trick throws the limbs about: they lag when the turn starts and swing on when it stops. */
  #throw(goal) {
    const m = this.#motion;
    if (!m.active) return;
    if (m.id === 'backflip') {
      const jolt = clamp(m.accel * 0.0028, -0.25, 0.25);
      goal.legs += jolt; goal.back -= jolt * 0.35; goal.nod += jolt * 0.5;
      const caught = Math.max(0, -jolt);                   // spread arms catch the air and are pressed back
      goal.armL += caught; goal.armR += caught; goal.sweep -= caught * 0.4;
    } else {
      const jolt = clamp(m.accel * 0.002, -0.28, 0.28) * m.dir;
      goal.armL += jolt; goal.armR -= jolt; goal.trail += jolt * 0.4;
    }
  }

  update(dt, view) {
    const p = this.#pose, motion = this.#motion;
    // A jump is a new start somewhere else, not something to finish a trick across.
    if (this.#lastPos.distanceTo(view.pos) > view.speed * dt * 2 + 3) motion.reset();
    this.#lastPos.copy(view.pos);
    motion.update(dt);
    p.gather = motion.gather; p.air = motion.air;
    this.#flex(dt, view);
    p.look += (clamp(view.steerX, -1, 1) - p.look) * ease(14, dt);
    p.time += dt;
    p.turn += (clamp(view.steerX, -1, 1) - p.turn) * ease(6, dt);
    p.pull += (clamp(view.steerY, -1, 1) - p.pull) * ease(7, dt);
    p.tuck += (clamp(view.tuck, 0, 1) - p.tuck) * ease(16, dt);
    p.wind += (clamp((view.speed - 12) / 78, 0, 1) + (view.boosting ? 0.15 : 0) - p.wind) * ease(5, dt);
    p.stall += ((view.stalled ? 1 : 0) - p.stall) * ease(5, dt);
    p.crash += ((this.#crashed ? 1 : 0) - p.crash) * ease(this.#crashed ? 22 : 9, dt);
    // Violent at first, then the swinging tires.
    p.daze += dt * (0.45 + 0.75 * Math.exp(-p.daze * 2));
    applyPose(this.rig, p, motion);
    this.wingsuit.update(this.rig, p);

    // The body leads the bank slightly and rides the bumps at speed.
    const shake = 0.004 + 0.012 * p.wind * p.wind;
    // Nobody holds perfectly still in moving air: slow, uneven wobbles that the pilot keeps correcting.
    const t = p.time, sway = (0.008 + 0.012 * p.wind) * (1 - 0.4 * p.tuck);
    const wobble = (a, b, c) => Math.sin(t * a + c) * 0.6 + Math.sin(t * b + c * 1.9) * 0.4;
    this.#quat.set(Math.sin(t * 23) * shake * 0.5 + wobble(1.9, 3.1, 0) * sway * 0.7, wobble(1.3, 2.3, 2) * sway * 0.6, Math.sin(t * 17 + 1) * shake - p.turn * 0.05 + wobble(1.7, 2.9, 4) * sway, 1).normalize();
    const base = this.#quat.premultiply(view.quat);
    this.body.position.copy(motion.offset).applyQuaternion(base).add(view.pos);
    this.body.quaternion.copy(base).multiply(motion.turn);

    if (!motion.active) { this.#calmL.copy(this.wingsuit.tipL); this.#calmR.copy(this.wingsuit.tipR); }
    if (this.#firstPerson) { // a trail whirling round the lens would be all one sees
      this.#tipL.copy(this.#calmL).applyQuaternion(base).add(view.pos);
      this.#tipR.copy(this.#calmR).applyQuaternion(base).add(view.pos);
    } else {
      this.#tipL.copy(this.wingsuit.tipL).applyQuaternion(this.body.quaternion).add(this.body.position);
      this.#tipR.copy(this.wingsuit.tipR).applyQuaternion(this.body.quaternion).add(this.body.position);
    }
    this.trails.update(dt, view, this.#tipL, this.#tipR, p.turn);
  }

  // --- Ghost -------------------------------------------------------------------------------------------------------

  /** Bakes the posed body and fabric into two static shapes (spread and tucked) that the ghost blends between. */
  #bake(tuck) {
    const pose = { ...makePose(), tuck, wind: 0.4 };
    applyPose(this.rig, pose);
    this.wingsuit.update(this.rig, pose);
    this.model.updateMatrixWorld(true);
    const toBody = this.body.matrixWorld.clone().invert();
    const position = [], index = [];
    const v = new Vector3();
    this.model.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      const base = position.length / 3, g = o.geometry, count = g.attributes.position.count;
      if (o.isSkinnedMesh) o.skeleton.update();
      for (let i = 0; i < count; i++) {
        o.getVertexPosition(i, v);        // includes skinning
        v.applyMatrix4(o.matrixWorld).applyMatrix4(toBody);
        position.push(v.x, v.y, v.z);
      }
      if (g.index) for (let i = 0; i < g.index.count; i++) index.push(base + g.index.getX(i));
      else for (let i = 0; i < count; i++) index.push(base + i);
    });
    for (const panel of this.wingsuit.panels) {
      const base = position.length / 3;
      for (const x of panel.position) position.push(x);
      for (const i of panel.geometry.index.array) index.push(base + i);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  }

  /** A translucent rival: one draw call, no lighting, no shadows. */
  createGhost() {
    const first = this.#firstPerson;
    this.setFirstPerson(false);
    this.object3D.updateMatrixWorld(true);
    const geometry = this.#bake(0), tucked = this.#bake(1);
    geometry.setAttribute('tuckedPosition', tucked.attributes.position);
    geometry.setAttribute('tuckedNormal', tucked.attributes.normal);
    this.setFirstPerson(first);
    applyPose(this.rig, this.#pose, this.#motion);
    this.wingsuit.update(this.rig, this.#pose);

    const material = new ShaderMaterial({
      transparent: true, depthWrite: false, blending: NormalBlending,
      uniforms: { uColor: { value: new Color() }, uTuck: { value: 0 } },
      vertexShader: /* glsl */`
        attribute vec3 tuckedPosition;
        attribute vec3 tuckedNormal;
        uniform float uTuck;
        varying vec3 vNormal;
        varying vec3 vView;
        varying float vDepth;
        void main() {
          vec4 p = modelViewMatrix * vec4(mix(position, tuckedPosition, uTuck), 1.0);
          vNormal = normalMatrix * mix(normal, tuckedNormal, uTuck);
          vView = -p.xyz;
          vDepth = -p.z;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uColor;
        varying vec3 vNormal;
        varying vec3 vView;
        varying float vDepth;
        void main() {
          float facing = abs(dot(normalize(vNormal), normalize(vView)));
          float rim = pow(1.0 - facing, 1.8);
          // Clears when it is right in front of the camera, so it never hides a ring.
          float near = smoothstep(2.0, 12.0, vDepth);
          gl_FragColor = vec4(uColor * (0.9 + 1.1 * rim), (0.2 + 0.7 * rim) * mix(0.25, 1.0, near));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    material.name = 'ghost';
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    mesh.name = 'ghost';
    const ghost = {
      object3D: mesh,
      setPose(pos, quat, tuck = 0) { mesh.position.copy(pos); mesh.quaternion.copy(quat); material.uniforms.uTuck.value = clamp(tuck, 0, 1); },
      setVisible(on) { mesh.visible = !!on; },
      tint(color) { material.uniforms.uColor.value.set(color).lerp(_ice, 0.8); },
      dispose() { geometry.dispose(); material.dispose(); },
    };
    ghost.tint(this.#style.trail);
    this.#ghosts.push(ghost);
    return ghost;
  }

  /** Starts the trails afresh, e.g. when the pilot is moved a short distance. Long jumps are detected. */
  resetTrails() { this.trails.reset(); }

  dispose() {
    this.wingsuit.dispose();
    this.trails.dispose();
    for (const g of this.#ghosts) g.dispose();
    // Geometry and textures of the loaded model belong to the AssetManager.
    this.model.traverse((o) => { if (o.isMesh && this.source === 'stand-in') o.geometry.dispose(); });
    for (const m of this.#slots.values()) m.dispose();
  }
}
