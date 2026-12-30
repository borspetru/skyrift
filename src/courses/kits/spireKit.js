import { BufferAttribute, Color, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshStandardMaterial, PlaneGeometry, Quaternion, ShaderMaterial, TorusGeometry, Vector3 } from 'three';
import { FX_BLEND } from '../../render/particles.js';
import { LAYER, SK_COMMON } from '../../render/globals.js';
import { smoothstep } from '../noise.js';
import { addQuads, addShadowProxy, GlowLights, neonMaterial, Quads, Solid } from './cityKit.js';
import { Loose, rgb } from './cityBuild.js';

const TAU = Math.PI * 2;
/** Safety colours. Ring gold and ring blue stay reserved for the rings. */
export const RED = '#ff3a26', FURNACE = '#ff5a1c', LAMP = '#cfe2ff';

/** Shared state while the Spire is being built: materials, merged meshes, colliders and lights. */
export class Works {
  constructor(ctx) {
    this.ctx = ctx;
    this.glow = new GlowLights(ctx, {});
    const g = this.glow.options(), rough = { triplanar: true, noise: 0.5, wet: 0.6, ...g }, moving = { triplanar: true, space: 'local', noise: 0.4, sharp: true, fogScale: 0.6, ...g };
    this.mats = {
      stone: ctx.material('stone-wall', { color: new Color(1.5, 1.45, 1.36), tint: '#aab2bd', scale: 0.1, ...rough }),
      rock: ctx.material('storm-rock', { color: new Color(1.25, 1.34, 1.45), tint: '#c9d2dd', scale: 0.045, ...rough }),
      plate: ctx.material('riveted-plate', { color: '#b0a798', scale: 0.16, metalness: 0.35, roughness: 1.15, ...rough }),
      rust: ctx.material('rust', { color: '#b0a093', tint: '#b9aca2', scale: 0.2, metalness: 0.35, ...rough }),
      paint: ctx.material('rusty-paint', { color: '#8f8a80', scale: 0.2, metalness: 0.6, ...moving }),
      machine: ctx.material('rust', { color: '#b3917a', scale: 0.2, metalness: 0.6, ...moving }),
      hazard: ctx.material('yellow-hazard', { color: '#c9a227', scale: 0.3, metalness: 0.3, ...moving }),
      lamp: neonMaterial(ctx, { power: 5 }),
      hot: neonMaterial(ctx, { power: 6, sharp: true }),
    };
    this.solid = new Solid(ctx);
    this.sets = {};
    this.part = 'a';
  }

  /** Geometry added from now on is merged with others of the same part (used for culling). */
  use(part) { this.part = part; return this; }
  q(name) { return ((this.sets[this.part] ??= {})[name] ??= new Quads()); }
  box(name, at, half, o) { this.q(name).box(at, half, o); this.solid.hit.box(at, half, o); return this; }
  beam(name, a, b, r, o) { this.q(name).beam(a, b, r, o); this.solid.hit.beam(a, b, r); return this; }
  prism(name, poly, y0, y1, o) { this.q(name).prism(poly, y0, y1, o); this.solid.hit.prism(poly, y0, y1, o); return this; }
  /** Something from three.js: drawn and solid alike. */
  put(name, geometry, matrix = null, o) { this.q(name).add(geometry, matrix, o); this.solid.hit.add(geometry, matrix); return this; }
  done() { this.solid.flush(); return this; }
  loose() { return new Loose({ paint: this.mats.paint, machine: this.mats.machine, hazard: this.mats.hazard, hot: this.mats.hot }, this.ctx.own); }

  /** A red warning lamp with its light. */
  lamp(at, { col = RED, size = 0.5, range = 26, power = 1, blink = true } = {}) {
    this.q('lamp').box(at, [size, size, size], { col: rgb(col), alpha: blink ? 1 : 1 });
    return this.glow.add(at, col, range, power);
  }

  *finish() {
    this.done();
    for (const c of Object.values(this.sets)) {
      for (const [name, q] of Object.entries(c)) { yield; addQuads(this.ctx, q, this.mats[name], { cast: false, name: `spire:${name}` }); }
      yield;
      addShadowProxy(this.ctx, Object.entries(c).filter(([n]) => n !== 'lamp').map(([, q]) => q), this.mats.stone);
    }
  }

  // ------------------------------------------------------------------------------------------------ masonry

  /**
   * Round wall about the point (x, z), built from flat blocks. `outer(y, a)` and `inner(y, a)` are radii (no inner = solid
   * core, skin only), `open(x, y, z)` leaves blocks out: the hole gets proper reveals. `pick(x, y, z)` names the material.
   */
  shell({ x = 0, z = 0, y0, y1, step = 5, n = 96, outer, inner = null, open = () => false, pick, tint = () => 1 }) {
    const rows = Math.max(1, Math.round((y1 - y0) / step)), H = (y1 - y0) / rows, hit = this.solid.hit;
    const out = [], inn = [], gap = [];
    for (let j = 0; j <= rows; j++) for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU, y = y0 + j * H, r = outer(y, a), c = Math.cos(a), s = Math.sin(a);
      out.push([x + c * r, y, z + s * r]);
      if (inner) { const k = inner(y, a); inn.push([x + c * k, y, z + s * k]); }
    }
    const P = (l, i, j) => l[j * n + (((i % n) + n) % n)];
    const mid = (i, j) => { const a = ((i + 0.5) / n) * TAU, y = y0 + (j + 0.5) * H, r = inner ? (outer(y, a) + inner(y, a)) / 2 : outer(y, a); return [x + Math.cos(a) * r, y, z + Math.sin(a) * r]; };
    if (inner) for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) gap.push(open(...mid(i, j)));
    const hole = (i, j) => (j < 0 || j >= rows ? false : gap[j * n + (((i % n) + n) % n)]);
    for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) {
      const m = mid(i, j);
      if (inner && hole(i, j)) continue;
      const v = tint(...m), col = [v, v, v], q = this.q(pick(...m));
      const face = (a, b, c, d) => { q.quad(a, b, c, d, undefined, col); hit.quad(a, b, c, d); };
      face(P(out, i + 1, j), P(out, i, j), P(out, i, j + 1), P(out, i + 1, j + 1));
      if (!inner) continue;
      face(P(inn, i, j), P(inn, i + 1, j), P(inn, i + 1, j + 1), P(inn, i, j + 1));
      if (hole(i + 1, j)) face(P(out, i + 1, j), P(out, i + 1, j + 1), P(inn, i + 1, j + 1), P(inn, i + 1, j));
      if (hole(i - 1, j)) face(P(out, i, j), P(inn, i, j), P(inn, i, j + 1), P(out, i, j + 1));
      if (hole(i, j + 1)) face(P(out, i, j + 1), P(inn, i, j + 1), P(inn, i + 1, j + 1), P(out, i + 1, j + 1));
      if (hole(i, j - 1)) face(P(out, i, j), P(out, i + 1, j), P(inn, i + 1, j), P(inn, i, j));
    }
  }

  /** Round slab. */
  disc(name, y, r, { x = 0, z = 0, up = 1, n = 48, col } = {}) {
    const poly = circle(n, r, x, z);
    this.q(name).cap(poly, y, { up, col }); this.solid.hit.cap(poly, y, { up });
  }

  /** Iron hoop with warning lamps, standing round a passage; `dir` is the way through. */
  hoop(name, at, dir, R, tube, { lamps = 10, col = RED } = {}) {
    const g = new TorusGeometry(R, tube, 6, 40), q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(...dir).normalize());
    g.applyQuaternion(q).translate(...at);
    this.put(name, g);
    for (let i = 0; i < lamps; i++) {
      const v = new Vector3(Math.cos((i / lamps) * TAU) * (R - tube), Math.sin((i / lamps) * TAU) * (R - tube), 0).applyQuaternion(q);
      this.q('lamp').box([at[0] + v.x, at[1] + v.y, at[2] + v.z], [0.45, 0.45, 0.45], { col: rgb(col) });
    }
    this.glow.add(at, col, R * 2.4, 1.6);
  }
}

export const circle = (n, r, x = 0, z = 0, turn = 0) => Array.from({ length: n }, (_, i) => [x + Math.cos((i / n) * TAU + turn) * r, z + Math.sin((i / n) * TAU + turn) * r]);

// --------------------------------------------------------------------------------------------------------- machinery

/** Adds a gear to a Loose: axis along Z, centre at (0, 0, dz). `spokes` 0 leaves the middle open. */
export function gear(l, R, { teeth = 24, depth = R * 0.1, thick = 3, rim = R * 0.2, spokes = 6, dz = 0, name = 'paint', lamps = 0 } = {}) {
  const out = [], root = R - depth, bore = root - rim, h = thick / 2;
  for (let i = 0; i < teeth; i++) for (const [f, r] of [[0, root], [0.22, root], [0.32, R], [0.68, R], [0.78, root]]) { const a = ((i + f) / teeth) * TAU; out.push([Math.cos(a) * r, Math.sin(a) * r, Math.cos(a) * bore, Math.sin(a) * bore]); }
  const sets = [l.q(name), l.hit], N = out.length;
  for (let i = 0; i < N; i++) {
    const p = out[i], q = out[(i + 1) % N], A = (v, z) => [v[0], v[1], dz + z], B = (v, z) => [v[2], v[3], dz + z];
    for (const s of sets) {
      s.quad(B(p, h), A(p, h), A(q, h), B(q, h)); s.quad(A(p, -h), B(p, -h), B(q, -h), A(q, -h));
      s.quad(A(p, -h), A(q, -h), A(q, h), A(p, h)); s.quad(B(q, -h), B(p, -h), B(p, h), B(q, h));
    }
  }
  if (spokes) {
    const hub = R * 0.17;
    for (const s of sets) for (let i = 0; i < 10; i++) { // hub, a ten-sided drum that sticks out a little
      const a = (i / 10) * TAU, b = ((i + 1) / 10) * TAU, H = h * 1.7, p = [Math.cos(a) * hub, Math.sin(a) * hub], q = [Math.cos(b) * hub, Math.sin(b) * hub];
      s.quad([p[0], p[1], dz - H], [q[0], q[1], dz - H], [q[0], q[1], dz + H], [p[0], p[1], dz + H]);
      s.quad([0, 0, dz + H], [0, 0, dz + H], [p[0], p[1], dz + H], [q[0], q[1], dz + H]);
      s.quad([0, 0, dz - H], [0, 0, dz - H], [q[0], q[1], dz - H], [p[0], p[1], dz - H]);
    }
    for (let i = 0; i < spokes; i++) { const a = (i / spokes) * TAU, c = Math.cos(a), s = Math.sin(a); l.beam(name, [c * hub * 0.9, s * hub * 0.9, dz], [c * (bore + 0.5), s * (bore + 0.5), dz], h * 0.62); }
  }
  for (let i = 0; i < lamps; i++) { const a = ((i + 0.5) / lamps) * TAU, r = (root + bore) / 2; for (const s of [-1, 1]) l.q('hot').box([Math.cos(a) * r, Math.sin(a) * r, dz + s * (h + 0.05)], [0.45, 0.45, 0.12], { col: rgb(RED) }); }
  return l;
}

/** A turning thing: `axis` is the direction its local Z points in, `speed` rad/s. */
export function addSpinner(works, l, { at, axis = [0, 0, 1], speed, phase = 0, radius }) {
  const object = l.build(), base = new Quaternion().setFromUnitVectors(Z, new Vector3(...axis).normalize()), spin = new Quaternion();
  works.ctx.addMover({
    object, shape: { type: 'mesh', geometry: l.geometry }, bounds: { center: at, radius },
    pose: (t, p, q) => { p.set(...at); q.copy(base).multiply(spin.setFromAxisAngle(Z, t * speed + phase)); },
  });
  quiet(works, object);
  return object;
}
const Z = new Vector3(0, 0, 1);
/** Lamps on moving parts cast no shadows. */
export const quiet = (works, object) => object.traverse((o) => { if (o.isMesh && o.material === works.mats.hot) o.castShadow = false; });

// -------------------------------------------------------------------------------------------------------------- wind

/**
 * A gust that comes and goes with a steady beat. `strength(t)` is 0..1. Everything visible runs `LEAD` seconds ahead of
 * the push, so a player who watches the rain and the flags always knows first.
 */
const LEAD = 1.3;
export const beat = ({ period = 7, on = 2.8, phase = 0 }) => (t) => { const s = (((t + phase) % period) + period) % period; return smoothstep(0, 0.8, s) * (1 - smoothstep(on - 0.8, on, s)); };

export function addGust(works, { pos, half, yaw = 0, push, period, on, phase, count = 420 }) {
  const { ctx } = works, power = beat({ period, on, phase }), dir = new Vector3(...push), force = dir.length();
  dir.normalize();
  ctx.addWind({ shape: { type: 'box', pos, half, yaw }, edge: 14, accel: (p, t, out) => out.copy(dir).multiplyScalar(force * power(t)) });

  const g = new InstancedBufferGeometry(), seeds = new Float32Array(count * 4), r = works.ctx.rng.fork(`gust:${pos}`);
  for (let i = 0; i < seeds.length; i++) seeds[i] = r();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('aS', new InstancedBufferAttribute(seeds, 4)); g.instanceCount = count;
  const reach = Math.hypot(...half), u = { uK: { value: 0 }, uT: { value: 0 }, uAt: { value: new Vector3(...pos) }, uDir: { value: dir.clone() }, uHalf: { value: new Vector3(...half) }, uYaw: { value: yaw } };
  const m = new ShaderMaterial({
    name: 'gust', transparent: true, depthWrite: false, side: 2, fog: false, ...FX_BLEND, uniforms: u,
    vertexShader: /* glsl */`
      attribute vec4 aS; uniform float uT, uYaw; uniform vec3 uAt, uDir, uHalf; varying vec2 vP; varying float vA, vDark;
      void main() {
        vec3 l = (aS.xyz * 2.0 - 1.0) * uHalf; float c = cos(uYaw), s = sin(uYaw);
        vec3 p = vec3(c * l.x + s * l.z, l.y, -s * l.x + c * l.z);
        float R = length(uHalf) * 0.8, travel = mod(aS.w * R * 2.0 + uT * (46.0 + 26.0 * aS.x), R * 2.0) - R;
        p += uDir * (travel - dot(p, uDir)); p.y += sin(uT * 3.0 + aS.w * 40.0) * 1.2;
        p += uAt; vDark = step(0.93, aS.y);
        float len = mix(4.5, 0.55, vDark), wid = mix(0.045, 0.34, vDark);
        vec3 V = normalize(cameraPosition - p), side = normalize(cross(uDir, V)); float d = distance(cameraPosition, p);
        if (vDark > 0.5) { float a = uT * 9.0 * (aS.x + 0.4) + aS.z * 6.0; side = normalize(side * cos(a) + V * sin(a)); }
        wid = max(wid, d * 0.0011);
        p += uDir * position.x * len + side * position.y * wid;
        vP = position.xy; vA = smoothstep(4.0, 12.0, d) * smoothstep(260.0, 120.0, d) * (1.0 - pow(abs(travel) / R, 4.0));
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */`
      ${SK_COMMON}
      uniform float uK; varying vec2 vP; varying float vA, vDark;
      void main() {
        float a = uK * vA; if (a < 0.004) discard;
        if (vDark > 0.5) { gl_FragColor = vec4(vec3(0.030, 0.026, 0.022) * a, a); return; }
        a *= (1.0 - vP.x * vP.x) * (1.0 - vP.y * vP.y) * 0.55;
        gl_FragColor = vec4(vec3(0.62, 0.74, 0.86) * a * 0.8, a * 0.35);
      }`,
  });
  ctx.own(m);
  const mesh = new Mesh(g, m);
  mesh.frustumCulled = false; mesh.renderOrder = 12; mesh.name = 'gust';
  g.boundingSphere = null;
  ctx.addMesh(mesh, { collide: false });
  mesh.castShadow = false; mesh.layers.set(LAYER.FX);
  ctx.onUpdate((dt, t, camera) => {
    u.uK.value = Math.max(power(t + LEAD), power(t)); u.uT.value = t;
    mesh.visible = u.uK.value > 0.01 && Math.hypot(camera.position.x - pos[0], camera.position.y - pos[1], camera.position.z - pos[2]) < reach + 260;
  });
  return { lead: (t) => Math.max(power(t + LEAD * 0.8), power(t)), dir };
}

/** Long torn flags on poles. They hang limp and stream out when their gust is about to hit. */
export function addBanners(works, gust, places, { length = 13, width = 3.2, col = '#a5281f' } = {}) {
  const { ctx } = works, u = { uK: { value: 0 }, uDir: { value: gust.dir.clone() } };
  const base = new PlaneGeometry(1, 1, 14, 3).translate(0.5, -0.5, 0), q = new Quads(), P = base.attributes.position;
  places.forEach(([x, y, z], k) => {
    const s = q.p.length / 3; // position = pole top; uv = along, down; colour alpha = which flag
    for (let i = 0; i < P.count; i++) q.vert(x, y, z, 0, 0, 1, P.getX(i), -P.getY(i), [1, 1, 1], ((k * 37) % 100) / 100 + 0.004);
    for (let i = 0; i < base.index.count; i++) q.i.push(s + base.index.getX(i));
    works.beam('rust', [x, y - 16, z], [x, y + 0.8, z], 0.22).done();
    works.q('lamp').box([x, y + 1.1, z], [0.4, 0.4, 0.4], { col: rgb(RED) });
  });
  base.dispose();
  const m = new MeshStandardMaterial({ color: col, roughness: 0.9, side: 2, vertexColors: true });
  m.defines.USE_UV = '';
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uK; uniform vec3 uDir;').replace('#include <begin_vertex>', /* glsl */`
      vec3 transformed = position;
      { float s = uv.x, w = color.a * 40.0, k = uK, droop = mix(1.35, 0.12, k);
        float wave = sin(s * 9.0 - skTime * mix(2.0, 13.0, k) + w) * s * mix(0.25, 0.9, k) + sin(s * 17.0 - skTime * mix(3.0, 21.0, k) + w * 2.0) * s * 0.25 * k;
        vec3 side = normalize(vec3(-uDir.z, 0.0, uDir.x)), d = normalize(vec3(uDir.x, 0.0, uDir.z) + 1e-4);
        transformed += (d * cos(droop) - vec3(0.0, sin(droop), 0.0)) * s * ${length.toFixed(1)} + side * wave * 1.6 - vec3(0.0, 1.0, 0.0) * uv.y * ${width.toFixed(1)} * (1.0 - s * 0.35) * mix(0.5, 1.0, cos(droop)) - d * uv.y * ${width.toFixed(1)} * sin(droop); }`)
      .replace('#include <common>', '#include <common>\n#ifndef SK_COMMON\nuniform float skTime;\n#endif');
  };
  ctx.own(m);
  const mat = ctx.materials?.prepare?.(m, { noise: 0.5, fogScale: 0.6, programKey: 'banner', waterCode: '', afterLight: `{ totalEmissiveRadiance += diffuseColor.rgb * 0.10; if (vUv.x > 0.8 + 0.2 * skHash(vec2(floor(vUv.y * 7.0), floor(vColor.a * 99.0)))) discard; }` }) ?? m;
  const mesh = new Mesh(q.geometry(), mat);
  mesh.name = 'banners'; mesh.userData.castShadow = false;
  ctx.addMesh(mesh, { collide: false });
  mesh.frustumCulled = false;
  ctx.onUpdate((dt, t) => { u.uK.value = gust.lead(t); });
}

// --------------------------------------------------------------------------------------------------------- lightning

/**
 * Bolts at fixed run times, at least five seconds apart. Each has exactly one soft flash (up in 0.12 s, gone in 0.9 s), made
 * here: a glow in the clouds and a cool light on every surface. fx.lightning only draws the bolt (intensity 0), so that a strike
 * never flashes twice. `strikes` = [{ from, to }], used in turn.
 */
export function addLightning(works, strikes, { first = 2.5, every = 6.5, power = 0.55 } = {}) {
  const u = { uK: { value: 0 } }, mid = new Vector3(), end = new Vector3();
  const glow = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
    name: 'bolt-glow', transparent: true, depthWrite: false, fog: false, ...FX_BLEND, uniforms: u,
    vertexShader: 'varying vec2 vP; void main() { vP = position.xy; vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); c.xy += position.xy * vec2(1100.0, 850.0); gl_Position = projectionMatrix * c; }',
    fragmentShader: 'uniform float uK; varying vec2 vP; void main() { float a = max(0.0, 1.0 - length(vP)); gl_FragColor = vec4(vec3(0.55, 0.68, 1.0) * a * a * uK, 0.0); }',
  }));
  works.ctx.own(glow.material);
  glow.name = 'bolt-glow'; glow.frustumCulled = false; glow.renderOrder = 13; glow.visible = false;
  works.ctx.addMesh(glow, { collide: false });
  glow.castShadow = false; glow.layers.set(LAYER.FX);
  let last = null;
  works.ctx.onUpdate((dt, t) => {
    const n = Math.floor((t - first) / every), at = first + n * every + (((n % 5) + 5) % 5) * 0.3, s = strikes[((n % strikes.length) + strikes.length) % strikes.length], age = t - at;
    if (age >= 0 && age < 0.3 && last !== n) {
      last = n;
      works.ctx.fx.lightning({ from: s.from, to: s.to, duration: 0.7, width: s.width ?? 2.2, intensity: 0, seed: 11 + Math.abs(n) * 17 });
      works.ctx.cue({ type: 'thunder', pos: s.to });
      glow.position.copy(mid.set(...s.from).lerp(end.set(...s.to), 0.6)); glow.updateMatrix(); glow.updateMatrixWorld(true); // course meshes are frozen otherwise
    } else if (age < 0 && age > -0.2) last = null; // time was set back: a new run
    const k = age < 0 || age > 0.9 ? 0 : smoothstep(0, 0.12, age) * (1 - smoothstep(0.12, 0.9, age));
    glow.visible = k > 0.002; u.uK.value = k * power * 0.55;
    works.glow.flash(k * power * 2.4, s.to);
  });
}
