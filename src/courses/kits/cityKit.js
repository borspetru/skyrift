import { BufferAttribute, BufferGeometry, Color, Mesh, MeshStandardMaterial, Vector3, Vector4 } from 'three';

/**
 * Building blocks for Neon City (the glow lights and the mesh builder are also used by Storm Spire).
 * Everything here is plain geometry collected into a few big meshes, so a whole city costs tens of draw calls.
 */

const color = new Color();
const rgb = (c) => { color.set(c); return [color.r, color.g, color.b]; };
const WHITE = [1, 1, 1];

/** Growing triangle soup with position, normal, uv and rgba colour. */
export class Quads {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; }
  get empty() { return !this.i.length; }

  vert(x, y, z, nx, ny, nz, u, v, c, a) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.u.push(u, v); this.c.push(c[0], c[1], c[2], a);
    return this.p.length / 3 - 1;
  }

  /** Four corners, counter-clockwise from outside. uv = [u0, v0, u1, v1]; corner a gets (u0, v0) and c gets (u1, v1). */
  quad(a, b, c, d, uv = [0, 0, 1, 1], col = WHITE, alpha = 1) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const i = this.vert(...a, nx, ny, nz, uv[0], uv[1], col, alpha);
    this.vert(...b, nx, ny, nz, uv[2], uv[1], col, alpha);
    this.vert(...c, nx, ny, nz, uv[2], uv[3], col, alpha);
    this.vert(...d, nx, ny, nz, uv[0], uv[3], col, alpha);
    this.i.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /** Oriented box. `half` = [x, y, z]; yaw turns it about Y; `at` is the centre. Faces: which sides to draw. */
  box(at, half, { yaw = 0, pitch = 0, col = WHITE, alpha = 1, bottom = true } = {}) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), [hx, hy, hz] = half;
    const P = (x, y, z) => { // pitch about X, then yaw about Y
      const X = x * hx, Y0 = y * hy, Z0 = z * hz, Y = Y0 * cp - Z0 * sp, Z = Y0 * sp + Z0 * cp;
      return [at[0] + X * cy + Z * sy, at[1] + Y, at[2] - X * sy + Z * cy];
    };
    const a = P(-1, -1, 1), b = P(1, -1, 1), c = P(1, 1, 1), d = P(-1, 1, 1), e = P(-1, -1, -1), f = P(1, -1, -1), g = P(1, 1, -1), h = P(-1, 1, -1);
    const uvx = [0, 0, hx * 2, hy * 2], uvz = [0, 0, hz * 2, hy * 2], uvy = [0, 0, hx * 2, hz * 2];
    this.quad(a, b, c, d, uvx, col, alpha); this.quad(f, e, h, g, uvx, col, alpha);
    this.quad(b, f, g, c, uvz, col, alpha); this.quad(e, a, d, h, uvz, col, alpha);
    this.quad(d, c, g, h, uvy, col, alpha); if (bottom) this.quad(e, f, b, a, uvy, col, alpha);
  }

  /** A beam between two points with a square section. */
  beam(a, b, r, { col = WHITE, alpha = 1 } = {}) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], len = Math.hypot(dx, dy, dz);
    this.box([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [r, r, len / 2], { yaw: Math.atan2(dx, dz), pitch: -Math.asin(dy / (len || 1)), col, alpha });
  }

  /**
   * Walls of a polygon [[x, z], ...] from y0 to y1, tapering to `top` when given. `cell` = [width, height, cells per
   * texture across, down] fits a whole number of windows onto every wall.
   */
  walls(poly, y0, y1, { top = poly, cell = null, uOff = 0, col = WHITE, alpha = 1 } = {}) {
    let u = uOff;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length], P = top[i], Q = top[(i + 1) % poly.length];
      const w = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const du = cell ? Math.max(1, Math.round(w / cell[0])) / cell[2] : w;
      const v0 = cell ? y0 / cell[1] / cell[3] : y0, v1 = cell ? y1 / cell[1] / cell[3] : y1;
      this.quad([q[0], y0, q[1]], [p[0], y0, p[1]], [P[0], y1, P[1]], [Q[0], y1, Q[1]], [u, v0, u + du, v1], col, alpha);
      u += Math.ceil(du);
    }
  }

  /** Flat lid (or floor, with up = -1) over a polygon that is star-shaped around its middle. */
  cap(poly, y, { up = 1, col = WHITE, alpha = 1 } = {}) {
    let cx = 0, cz = 0;
    for (const p of poly) { cx += p[0] / poly.length; cz += p[1] / poly.length; }
    const c = this.vert(cx, y, cz, 0, up, 0, cx, cz, col, alpha), s = this.p.length / 3;
    for (const p of poly) this.vert(p[0], y, p[1], 0, up, 0, p[0], p[1], col, alpha);
    for (let i = 0; i < poly.length; i++) { const a = s + i, b = s + ((i + 1) % poly.length); if (up > 0) this.i.push(c, b, a); else this.i.push(c, a, b); }
  }

  prism(poly, y0, y1, o = {}) { this.walls(poly, y0, y1, o); this.cap(o.top ?? poly, y1, o); if (o.floor) this.cap(poly, y0, { ...o, up: -1 }); }

  /** Another list of triangles: copies a BufferGeometry in, moved by a matrix. */
  add(geometry, matrix = null, { col = WHITE, alpha = 1 } = {}) {
    const P = geometry.attributes.position, N = geometry.attributes.normal, U = geometry.attributes.uv, v = new Vector3(), n = new Vector3(), base = this.p.length / 3;
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i); n.fromBufferAttribute(N, i);
      if (matrix) { v.applyMatrix4(matrix); n.transformDirection(matrix); }
      this.vert(v.x, v.y, v.z, n.x, n.y, n.z, U ? U.getX(i) : 0, U ? U.getY(i) : 0, col, alpha);
    }
    if (geometry.index) for (let i = 0; i < geometry.index.count; i++) this.i.push(base + geometry.index.getX(i));
    else for (let i = 0; i < P.count; i++) this.i.push(base + i);
  }

  geometry({ bare = false } = {}) {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.p), 3));
    if (!bare) {
      g.setAttribute('normal', new BufferAttribute(new Float32Array(this.n), 3));
      g.setAttribute('uv', new BufferAttribute(new Float32Array(this.u), 2));
      g.setAttribute('color', new BufferAttribute(new Float32Array(this.c), 4));
    }
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}

/** Feeds solid shapes to a drawn mesh and to a collider at once, so the two cannot differ. */
export class Solid {
  constructor(ctx) { this.ctx = ctx; this.hit = new Quads(); }
  /** Everything built since the last call becomes one obstacle. */
  flush(collide = true) {
    if (collide && !this.hit.empty) this.ctx.addCollider(this.hit.geometry({ bare: true }));
    this.hit = new Quads();
  }
}

// ---------------------------------------------------------------------------------------------------- glow lights

const LIGHTS = 8;

/**
 * Coloured light from signs and lamps on nearby walls, cheap enough for a whole city: shaders see only the eight
 * lights that matter most to the camera, and each fades out before it drops off the list. On top of that comes light
 * from the streets below, in slow patches of colour.
 */
export class GlowLights {
  constructor(ctx, { street = 0, base = 0, height = 60, colors = ['#ff3f8f', '#2fc8ff', '#ff9a4a'] } = {}) {
    this.list = [];
    this.p = Array.from({ length: LIGHTS }, () => new Vector4(0, -1e5, 0, 1));
    this.c = Array.from({ length: LIGHTS }, () => new Vector3());
    this.near = new Float32Array(LIGHTS + 1); this.at = new Int32Array(LIGHTS + 1);
    this.uniforms = {
      cgP: { value: this.p }, cgC: { value: this.c }, cgS: { value: new Vector4(street, base, height, 0) }, cgF: { value: new Vector3(0, 1e4, 0) },
      cgA: { value: new Vector3(...rgb(colors[0])) }, cgB: { value: new Vector3(...rgb(colors[1])) }, cgD: { value: new Vector3(...rgb(colors[2])) },
    };
    // Course materials are cached by their options as JSON; keep that short.
    Object.defineProperty(this.uniforms, 'toJSON', { value: () => 'glow', enumerable: false });
    ctx.onUpdate((dt, t, camera) => this.update(camera));
  }

  /** `range` in metres; `power` 1 lights a wall about 10 m away nicely. Returns the light so that it can move or dim. */
  add(pos, col, range = 45, power = 1) {
    const l = { x: pos[0], y: pos[1], z: pos[2], col: new Vector3(...rgb(col)), range, power };
    this.list.push(l);
    return l;
  }

  update(camera) {
    const { near, at, list } = this, c = camera.position;
    near.fill(1e9); at.fill(-1);
    for (let i = 0; i < list.length; i++) {
      const l = list[i], d = Math.hypot(l.x - c.x, l.y - c.y, l.z - c.z) - l.range;
      if (l.power <= 0 || d >= near[LIGHTS]) continue;
      let k = LIGHTS;
      while (k > 0 && near[k - 1] > d) { near[k] = near[k - 1]; at[k] = at[k - 1]; k--; }
      near[k] = d; at[k] = i;
    }
    const limit = Math.min(near[LIGHTS], 420);
    for (let k = 0; k < LIGHTS; k++) {
      const l = list[at[k]];
      if (!l) { this.p[k].set(0, -1e5, 0, 1); continue; }
      const f = Math.max(0, Math.min(1, (limit - near[k]) / 40));
      this.p[k].set(l.x, l.y, l.z, l.range);
      this.c[k].copy(l.col).multiplyScalar(l.power * f);
    }
  }

  /** Lightning: a flash of strength 0..1 that lights every surface from the direction of `pos`. */
  flash(strength, pos = null) { this.uniforms.cgS.value.w = strength; if (pos) this.uniforms.cgF.value.set(...pos); }

  /** Options for ctx.material / materials.prepare that make a surface receive this light. `extra` GLSL runs first. */
  options({ extra = '', pars = '', key = '', uniforms = null } = {}) {
    const u = uniforms ? { ...this.uniforms, ...uniforms } : this.uniforms;
    if (uniforms) Object.defineProperty(u, 'toJSON', { value: () => `glow:${key}`, enumerable: false });
    return { uniforms: u, waterCode: GLOW_PARS + pars, afterLight: extra + GLOW_CODE, programKey: `glow:${key}` };
  }
}

const GLOW_PARS = /* glsl */`
uniform vec4 cgP[${LIGHTS}]; uniform vec3 cgC[${LIGHTS}]; uniform vec4 cgS; uniform vec3 cgA, cgB, cgD, cgF;
#ifdef SK_LOCAL
  uniform mat3 normalMatrix; // needed by the framework's own code for textures glued to moving things
#endif
`;
const GLOW_CODE = /* glsl */`
{
#ifdef SK_LOCAL
  vec3 gP = vSkWorld, gN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
#else
  vec3 gP = vSkPos, gN = skNw;
#endif
  vec3 gV = normalize(cameraPosition - gP), gD = vec3(0.0), gS = vec3(0.0);
  float gloss = 1.0 - clamp(skArm.g, 0.0, 1.0), gE = mix(10.0, 160.0, gloss * gloss);
  for (int i = 0; i < ${LIGHTS}; i++) {
    vec3 L = cgP[i].xyz - gP; float d2 = dot(L, L), at = 1.0 - d2 / (cgP[i].w * cgP[i].w);
    if (at <= 0.0) continue;
    L *= inversesqrt(d2 + 1e-4); at = at * at * 3.0 / (1.0 + d2 * 0.012);
    float nl = clamp(dot(gN, L) * 0.75 + 0.25, 0.0, 1.0);
    gD += cgC[i] * at * nl;
    gS += cgC[i] * at * nl * pow(max(dot(gN, normalize(L + gV)), 0.0), gE) * (0.05 + gloss) * 1.4;
  }
  if (cgS.w > 0.0) gD += vec3(0.72, 0.84, 1.0) * cgS.w * (0.25 + 0.75 * clamp(dot(gN, normalize(cgF - gP)), 0.0, 1.0));
  if (cgS.x > 0.0) {
    float low = exp(-max(gP.y - cgS.y, 0.0) / cgS.z);
    float h1 = textureLod(skNoise, gP.xz * 0.0023 + 0.17, 0.0).r, h2 = textureLod(skNoise, gP.zx * 0.0031 + 0.61, 0.0).g;
    vec3 pal = mix(mix(cgA, cgB, smoothstep(0.42, 0.58, h1)), cgD, smoothstep(0.52, 0.66, h2));
    gD += pal * low * cgS.x * (0.62 - 0.38 * gN.y);
  }
  reflectedLight.indirectDiffuse += diffuseColor.rgb * gD * skArm.r;
  reflectedLight.directSpecular += gS;
}
`;

// ------------------------------------------------------------------------------------------------------ materials

/** Windows per texture tile (across, down) and the size of one window bay in metres. */
export const FACADES = {
  'facade-brown-lit': { cells: [12, 12], bay: [3.0, 3.3], gain: 2.4, tint: '#b9a99c' },
  'facade-dark-lit': { cells: [8, 12], bay: [4.4, 3.3], gain: 2.4, tint: '#9fb0c4' },
  'facade-glass': { cells: [4, 8], bay: [7.0, 3.6], gain: 2.6, tint: '#a8c0d6', gloss: true },
  'facade-office': { cells: [6, 6], bay: [3.6, 3.6], gain: 1.7, tint: '#8f8893', shift: 0.5 },
  'facade-stone-lit': { cells: [18, 12], bay: [2.5, 3.3], gain: 2.3, tint: '#a9a8b4' },
  'facade-night': { cells: [12, 12], bay: [3.0, 3.3], gain: 1.5, tint: '#777788' },
};

const WINDOW_CODE = /* glsl */`
#ifdef USE_EMISSIVEMAP
{
  vec2 wc = vEmissiveMapUv * cwCells.xy + vec2(cwCells.z, 0.0), id = floor(wc), fw = fwidth(wc);
  float seed = floor(vColor.a * 255.0 + 0.5);
  float h = skHash(id + seed * 7.31), fl = skHash(vec2(id.y, seed * 3.17)), tall = skHash(vec2(floor(id.x / 3.0), floor(id.y / 5.0)) + seed * 1.7);
  float dens = mix(0.10, 0.62, skHash(vec2(seed, 5.0)));
  dens = mix(dens, tall > 0.6 ? 0.92 : dens * 0.45, 0.6);
  dens = fl < 0.16 ? 0.03 : fl > 0.95 ? 1.0 : dens;
  float on = mix(step(h, dens), dens, smoothstep(0.35, 1.1, max(fw.x, fw.y)));
  float cool = step(0.62, skHash(vec2(seed, 9.0)) * 0.55 + skHash(vec2(id.y, seed)) * 0.45);
  vec3 tone = mix(vec3(1.0, 0.66, 0.36), vec3(0.66, 0.85, 1.0), cool);
  totalEmissiveRadiance *= on * tone * (0.35 + 1.1 * skHash(id * 1.37 + seed)) * cwCells.w;
}
#endif
`;

/** The facade materials: the asset's windows, switched on and off at random per building, storey and bay. */
export function facadeMaterial(ctx, id, glow) {
  const f = FACADES[id];
  let set = null;
  try { set = ctx.assets?.textureSet(id) ?? null; } catch { set = null; }
  const m = new MeshStandardMaterial({ color: f.tint, vertexColors: true, roughness: f.gloss ? 0.75 : 1, metalness: f.gloss ? 0.6 : 1 });
  if (set) Object.assign(m, { map: set.map, normalMap: set.normalMap, aoMap: set.armMap, roughnessMap: set.armMap, metalnessMap: set.armMap, emissiveMap: set.emissiveMap ?? null });
  if (set?.emissiveMap) m.emissive.set('#ffffff');
  const o = glow.options({ key: 'facade', pars: 'uniform vec4 cwCells;\n', extra: WINDOW_CODE, uniforms: { cwCells: { value: new Vector4(...f.cells, f.shift ?? 0, f.gain) } } });
  ctx.own(m);
  return ctx.materials?.prepare?.(m, { noise: 0.5, ...o }) ?? m;
}

/** Glowing tubes. Vertex colour = light colour, alpha: 1 steady, 0.5 dims smoothly now and then, 0.25 runs in a chase. */
export function neonMaterial(ctx, { power = 5, sharp = false } = {}) {
  const m = new MeshStandardMaterial({ color: '#000000', roughness: 0.6, vertexColors: true });
  ctx.own(m);
  return ctx.materials?.prepare?.(m, {
    noise: 0, fogScale: 0.65, ...(sharp && { sharp: true }), programKey: `neon${power}`,
    afterLight: /* glsl */`{
      float k = 1.0;
      if (vColor.a < 0.3) k = 0.25 + 0.75 * smoothstep(0.55, 0.9, sin((vSkPos.x + vSkPos.y + vSkPos.z) * 0.35 - skTime * 4.0) * 0.5 + 0.5);
      else if (vColor.a < 0.6) { float q = skTime * 0.7, e = sin(3.14159 * fract(q)); k = 1.0 - 0.75 * e * e * step(0.85, skHash(vec2(floor(q), floor(vSkPos.x * 0.02 + vSkPos.z * 0.03)))); }
      totalEmissiveRadiance = (vColor.rgb + 0.10 * dot(vColor.rgb, vec3(0.33))) * k * ${power.toFixed(2)};
    }`,
  }) ?? m;
}

/** Video walls: abstract moving pictures made in the shader. uv in metres; colour = main hue, alpha = which programme. */
export function screenMaterial(ctx, { power = 1.5, sharp = false } = {}) {
  const m = new MeshStandardMaterial({ color: '#050507', roughness: 0.35, vertexColors: true });
  m.defines.USE_UV = '';
  ctx.own(m);
  return ctx.materials?.prepare?.(m, {
    noise: 0, fogScale: 0.7, programKey: `screen${power}${sharp}`, ...(sharp && { sharp: true }),
    waterCode: 'float scBox(vec2 p, vec2 b) { vec2 d = abs(p) - b; return max(d.x, d.y); }\n',
    afterLight: /* glsl */`{
      vec2 p = vScreenUv, px = floor(p * 5.0) / 5.0; float s = vColor.a * 10.0, T = skTime;
      vec3 c1 = vColor.rgb, c2 = vColor.brg * vec3(0.8, 0.9, 1.0) + vec3(0.05, 0.0, 0.12); vec3 c = c1 * 0.10;
      if (s < 2.5) { float w = sin(px.y * 0.7 + sin(px.x * 0.33 + T * 0.7) * 2.2 - T * 1.1); c += c1 * smoothstep(0.1, 0.75, w) + c2 * smoothstep(0.75, 0.97, sin(px.y * 0.45 + sin(px.x * 0.21 - T * 0.5) * 3.0)); }
      else if (s < 5.0) { vec2 q = mod(px + vec2(0.0, T * 1.4), 9.0) - 4.5; float r = length(q); c += c1 * step(abs(r - 3.0), 0.55) + c2 * step(r, 1.3) + c1 * 0.35 * step(abs(abs(q.x) - abs(q.y)), 0.25); }
      else if (s < 7.5) { vec2 g = floor(vec2(px.x / 1.4, px.y / 1.8 + floor(T * 2.0 + skHash(vec2(floor(px.x / 1.4), 3.0)) * 6.0))); vec2 f = fract(vec2(px.x / 1.4, px.y / 1.8)) - 0.5; float h = skHash(g); float b = min(min(abs(f.x + 0.25 - floor(h * 3.0) * 0.25), abs(f.y - 0.3 + floor(h * 7.0) * 0.1)), abs(abs(f.x) - 0.3) + step(h, 0.5)); c += mix(c1, c2, step(0.8, h)) * step(b, 0.09) * step(max(abs(f.x), abs(f.y)), 0.38) * 1.2; }
      else { float a = px.x * 0.5 + px.y * 0.28 - T * 1.6; float k = fract(a * 0.35); c += mix(c1, c2, k) * (0.25 + 0.9 * step(0.5, fract(a * 0.35 + floor(px.y / 3.0) * 0.5))); }
      vec2 led = fract(p * 5.0) - 0.5; float fine = 1.0 - smoothstep(0.15, 0.6, fwidth(p.x) * 5.0);
      c *= mix(0.62, smoothstep(0.55, 0.25, length(led)) * 1.15, fine);
      totalEmissiveRadiance = c * ${power.toFixed(2)};
    }`.replaceAll('vScreenUv', 'vUv'),
  }) ?? m;
}

// ------------------------------------------------------------------------------------------------------- outlines

export const PALETTE = ['#ff2a78', '#1fd8ff', '#8b52ff', '#2dffb0', '#ff3d2e', '#3f74ff', '#e9f2ff'];

/** Footprints, counter-clockwise in (x, z), around the origin. */
export function footprint(kind, w, d, cut = 0.2) {
  const x = w / 2, z = d / 2;
  if (kind === 'round') return Array.from({ length: 20 }, (_, i) => [Math.cos(i * Math.PI / 10) * x, Math.sin(i * Math.PI / 10) * z]);
  const c = Math.min(w, d) * cut;
  if (kind === 'chamfer') return [[-x + c, -z], [x - c, -z], [x, -z + c], [x, z - c], [x - c, z], [-x + c, z], [-x, z - c], [-x, -z + c]];
  if (kind === 'notch') return [[-x + c, -z], [x - c, -z], [x - c, -z + c], [x, -z + c], [x, z - c], [x - c, z - c], [x - c, z], [-x + c, z], [-x + c, z - c], [-x, z - c], [-x, -z + c], [-x + c, -z + c]];
  return [[-x, -z], [x, -z], [x, z], [-x, z]];
}
export const shift = (poly, x, z, k = 1) => poly.map((p) => [p[0] * k + x, p[1] * k + z]);
/** Moves every wall outwards by m metres (good enough for the footprints above). */
export function grow(poly, m) {
  const n = poly.length;
  return poly.map((p, i) => {
    const a = poly[(i + n - 1) % n], b = poly[(i + 1) % n];
    const e1 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1, e2 = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
    const n1 = [(p[1] - a[1]) / e1, -(p[0] - a[0]) / e1], n2 = [(b[1] - p[1]) / e2, -(b[0] - p[0]) / e2], k = m / (1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k];
  });
}

/** Strokes of one made-up character on a 1 x 1.4 field: [x0, y0, x1, y1]. */
export function glyph(rng) {
  const X = [0.08, 0.5, 0.92], Y = [0.08, 0.5, 0.92, 1.32], out = [], used = new Set();
  const put = (a, b, c, d) => { const k = [a, b, c, d].join(); if (!used.has(k)) { used.add(k); out.push([X[a], Y[b], X[c], Y[d]]); } };
  const spine = rng.int(0, 2);
  put(spine, 0, spine, 3);
  if (rng() < 0.55) put(0, 3, 2, 3);
  for (let i = rng.int(2, 3); i > 0; i--) {
    const k = rng(), y = rng.int(0, 3), y2 = Math.min(3, y + 1);
    if (k < 0.45) put(0, y, 2, y); else if (k < 0.65) put(0, Math.min(2, y), 2, y2 === y ? y - 1 : y2); else if (k < 0.85) put(spine === 0 ? 2 : 0, Math.min(2, y), spine === 0 ? 2 : 0, Math.min(3, Math.min(2, y) + 1)); else put(1, Math.min(2, y), 2, Math.min(3, Math.min(2, y) + 1));
  }
  rng(); // keeps the sequence, and with it the city, as it was
  const x = 0.5, y = rng.pick([0.5, 0.71, 0.92]); // a big ring or diamond across the middle keeps it clear of every real script
  if (rng() < 0.55) for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3, b = a + Math.PI / 3; out.push([x + Math.cos(a) * 0.27, y + Math.sin(a) * 0.27, x + Math.cos(b) * 0.27, y + Math.sin(b) * 0.27]); }
  else out.push([x - 0.3, y, x, y - 0.3], [x, y - 0.3, x + 0.3, y], [x + 0.3, y, x, y + 0.3], [x, y + 0.3, x - 0.3, y]);
  return out;
}

/** Abstract emblems on a unit field, as strokes. */
export function emblem(kind) {
  const out = [], ring = (r, n = 20, from = 0, to = 1, cx = 0.5, cy = 0.5) => { for (let i = 0; i < n; i++) { const a = (from + (to - from) * i / n) * Math.PI * 2, b = (from + (to - from) * (i + 1) / n) * Math.PI * 2; out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, cx + Math.cos(b) * r, cy + Math.sin(b) * r]); } };
  if (kind === 0) { ring(0.46, 24); ring(0.3, 12, 0.05, 0.6); ring(0.14, 8); }
  else if (kind === 1) for (let k = 0; k < 4; k++) for (let i = 0; i < 10; i++) out.push([i / 10, 0.2 + k * 0.2 + 0.07 * Math.sin(i * 1.25 + k), (i + 1) / 10, 0.2 + k * 0.2 + 0.07 * Math.sin((i + 1) * 1.25 + k)]);
  else if (kind === 2) for (const s of [0.48, 0.32, 0.16]) for (let i = 0; i < 3; i++) { const a = Math.PI / 2 + i * 2.0944, b = a + 2.0944; out.push([0.5 + Math.cos(a) * s, 0.45 + Math.sin(a) * s, 0.5 + Math.cos(b) * s, 0.45 + Math.sin(b) * s]); }
  else if (kind === 3) { for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; out.push([0.5 + Math.cos(a) * 0.28, 0.5 + Math.sin(a) * 0.28, 0.5 + Math.cos(a) * (i % 2 ? 0.38 : 0.48), 0.5 + Math.sin(a) * (i % 2 ? 0.38 : 0.48)]); } ring(0.2, 14); }
  else { for (let i = 0; i < 4; i++) { const y = 0.1 + i * 0.22; out.push([0.1, y, 0.5, y + 0.2], [0.5, y + 0.2, 0.9, y]); } }
  return out;
}

/**
 * One shadow caster for many meshes: an invisible copy of their triangles that is only submitted while a shadow map is
 * drawn. Saves most of the shadow draw calls of a merged city.
 */
export function addShadowProxy(ctx, quads, material) {
  const all = new Quads();
  for (const q of quads) { const base = all.p.length / 3; for (const v of q.p) all.p.push(v); for (const i of q.i) all.i.push(base + i); }
  if (all.empty) return;
  const g = all.geometry({ bare: true }), mesh = new Mesh(g, material);
  mesh.name = 'shadow-proxy';
  g.setDrawRange(0, 0);
  mesh.onBeforeShadow = () => { g.drawRange.count = Infinity; };
  mesh.onAfterShadow = () => { g.drawRange.count = 0; };
  ctx.addMesh(mesh, { collide: false });
}

/** Turns a Quads into a mesh of the course; empty ones are skipped. */
export function addQuads(ctx, quads, material, { cast = true, layer = null, name = '' } = {}) {
  if (quads.empty) return null;
  const mesh = new Mesh(quads.geometry(), material);
  mesh.name = name; mesh.userData.castShadow = cast;
  ctx.addMesh(mesh, { collide: false });
  if (layer !== null) mesh.layers.set(layer);
  return mesh;
}
