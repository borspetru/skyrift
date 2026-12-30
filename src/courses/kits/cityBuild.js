import { Color, Group, Matrix4, Mesh, ShaderMaterial, TorusGeometry, Vector3 } from 'three';
import { GuidePath } from '../route.js';
import { FX_BLEND } from '../../render/particles.js';
import { LAYER, SK_COMMON } from '../../render/globals.js';
import { addQuads, addShadowProxy, emblem, facadeMaterial, FACADES, footprint, glyph, GlowLights, grow, neonMaterial, PALETTE, Quads, screenMaterial, shift, Solid } from './cityKit.js';

export const PITCH = 84; // metres from street to street
export const rgb = (c) => { const k = new Color(c); return [k.r, k.g, k.b]; };
const NEAR_FACADES = ['facade-brown-lit', 'facade-dark-lit', 'facade-glass', 'facade-office', 'facade-stone-lit'];

/**
 * A city that shapes itself around the flying line: every lot is cut back until the line has its avenue, and towers
 * grow taller or shorter with the height at which the player passes. Meshes are merged by district.
 */
const GLOWING = new Set(['neon', 'screen', 'track']);

export class City {
  constructor(ctx, { path, lines = [], districts = 6 }) {
    this.ctx = ctx;
    this.rng = ctx.rng.fork('city');
    this.glow = new GlowLights(ctx, { street: 2.3, height: 150, colors: ['#e0489a', '#3a8cff', '#ff8a4a'] });
    const g = this.glow.options();
    this.mats = Object.fromEntries(Object.keys(FACADES).map((id) => [id, facadeMaterial(ctx, id, this.glow)]));
    this.mats.concrete = ctx.material('concrete', { color: '#8d929c', triplanar: true, noise: 0.35, wet: 0.7, ...g });
    this.mats.metal = ctx.material('metal-panels', { color: '#a9b0ba', triplanar: true, noise: 0.5, wet: 0.5, metalness: 0.7, roughness: 0.7, ...g });
    this.mats.metalLocal = ctx.material('metal-panels', { color: '#a9b0ba', triplanar: true, space: 'local', noise: 0.3, metalness: 0.6, roughness: 0.6, sharp: true, fogScale: 0.5, ...g });
    this.mats.neon = neonMaterial(ctx);
    this.mats.track = neonMaterial(ctx, { power: 1.6 });
    this.mats.neonSharp = neonMaterial(ctx, { power: 7, sharp: true });
    this.mats.screen = screenMaterial(ctx);
    this.mats.screenSharp = screenMaterial(ctx, { sharp: true });
    this.solid = new Solid(ctx);

    this.main = new GuidePath(path, 6);
    this.samples = [this.main, ...lines.map((l) => new GuidePath(l, 6))].flatMap((l) => l.points.map((p) => ({ x: p.x, y: p.y, z: p.z, clear: 27 })));
    this.buildings = [];
    this.chunks = Array.from({ length: districts }, () => ({}));
    this.far = {};
    this.chunk = this.chunks[0];
  }

  /** Nearest main-path sample in plan view. */
  nearest(x, z) {
    let best = Infinity, at = null, k = 0;
    this.main.points.forEach((p, i) => { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < best) { best = d; at = p; k = i; } });
    return { d: Math.sqrt(best), p: at, u: k / this.main.points.length };
  }
  /** Following geometry goes to the district nearest to this place. */
  use(x, z) { this.chunk = this.chunks[Math.min(this.chunks.length - 1, Math.floor(this.nearest(x, z).u * this.chunks.length))]; return this; }
  q(name) { return (this.chunk[name] ??= new Quads()); }
  /** Solid box: drawn with a material and collided with. */
  box(name, at, half, o) { this.q(name).box(at, half, o); this.solid.hit.box(at, half, o); return this; }
  beam(name, a, b, r, o) { this.q(name).beam(a, b, r, o); this.solid.hit.beam(a, b, r); return this; }

  // ------------------------------------------------------------------------------------------------ towers

  /**
   * One tower. `rect` = [x0, x1, z0, z1]. `detail` 2 = next to the line, 1 = in reach, 0 = backdrop.
   * Returns its tiers ({ y0, y1, poly, hw, hd }) for hanging signs on.
   */
  tower({ rect, h, y0 = 0, facade, kind = 'rect', tiers = 1, detail = 1, crown = 'flat', neon = null, seed = this.rng() }) {
    const { rng } = this, [x0, x1, z0, z1] = rect, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
    const f = FACADES[facade], cell = [...f.bay, ...f.cells], out = [];
    const v = 0.75 + rng() * 0.4, tint = [v * (0.94 + rng() * 0.12), v, v * (0.96 + rng() * 0.14)], a = Math.round(seed * 250 + 2) / 255;
    const walls = this.q(facade), conc = this.q('concrete'), glow = this.q('neon'), hit = this.solid.hit;
    let y = y0, k = 1;
    const base = footprint(kind, w, d);
    for (let i = 0; i < tiers; i++) {
      const last = i === tiers - 1, top = last ? y0 + h : y + (y0 + h - y) * rng.range(0.42, 0.68);
      const poly = shift(base, cx, cz, k), hw = (w / 2) * k, hd = (d / 2) * k;
      walls.walls(poly, y, top, { cell, uOff: Math.floor(rng() * 6), col: tint, alpha: a });
      hit.walls(poly, y, top);
      const rim = grow(poly, detail ? 0.7 : 0.4), ledge = detail ? 2.2 : 1.6;
      conc.prism(rim, top - 0.4, top + ledge, { col: [v * 0.9, v * 0.9, v * 0.92], floor: detail > 0 });
      hit.prism(rim, top - 0.4, top + ledge, { floor: true });
      if (detail) { // belts every few storeys, so that a tall wall has a scale
        const step = f.bay[1] * (detail > 1 ? 9 : 15), off = grow(poly, 0.28);
        for (let b = y + step; b < top - step * 0.5; b += step) conc.prism(off, b - 0.5, b + 0.5, { col: [v * 0.8, v * 0.8, v * 0.84], floor: true });
      }
      if (neon && detail && (last || rng() < 0.4)) {
        const c = rgb(neon), line = grow(poly, 0.72);
        for (let j = 0; j < line.length; j++) { const p = line[j], q = line[(j + 1) % line.length]; glow.beam([p[0], top + ledge - 0.4, p[1]], [q[0], top + ledge - 0.4, q[1]], 0.22, { col: c }); }
        if (kind !== 'round' && kind !== 'notch' && rng() < 0.55) for (const p of grow(poly, 0.12)) glow.beam([p[0], Math.max(y, top - 90), p[1]], [p[0], top - 0.5, p[1]], 0.2, { col: c, alpha: rng() < 0.4 ? 0.25 : 1 });
      }
      out.push({ y0: y, y1: top + ledge, poly, hw, hd, cx, cz });
      y = top; k *= rng.range(0.7, 0.86);
    }
    const t = out.at(-1), roof = t.y1;
    if (crown === 'spire') {
      const s = Math.min(t.hw, t.hd) * 0.8, p = shift(footprint('chamfer', s, s), cx, cz), tip = shift(footprint('chamfer', 1.2, 1.2), cx, cz), H = 26 + h * 0.07;
      this.q('metal').walls(p, roof, roof + H, { top: tip }); hit.walls(p, roof, roof + H, { top: tip });
      if (detail) glow.beam([cx, roof + H - 1, cz], [cx, roof + H + 9, cz], 0.3, { col: rgb('#ff3030'), alpha: 0.5 });
      hit.beam([cx, roof + H - 1, cz], [cx, roof + H + 9, cz], 0.3);
    } else if (crown === 'taper') {
      const s = t.hw / (w / 2), p = shift(base, cx, cz, s * 0.94), tip = shift(base, cx, cz, s * 0.42), H = 14 + h * 0.05;
      walls.walls(p, roof, roof + H, { top: tip, cell, col: tint, alpha: a }); conc.cap(tip, roof + H); hit.prism(p, roof, roof + H, { top: tip });
    } else if (crown === 'lit') { // a glowing storey under a lid
      const p = shift(base, cx, cz, (t.hw / (w / 2)) * 0.8), H = 7;
      glow.walls(p, roof, roof + H, { col: rgb(neon ?? '#9fc4ff').map((c) => c * 0.22) }); conc.prism(grow(p, 1), roof + H, roof + H + 1.4, { floor: true });
      hit.walls(p, roof, roof + H); hit.prism(grow(p, 1), roof + H, roof + H + 1.4, { floor: true });
    }
    return out;
  }

  /** Machine rooms, ducts, tanks and masts on a roof. */
  roofGear(t, n, clear) {
    const { ctx, rng } = this, y = t.y1;
    for (let i = 0; i < n; i++) {
      const x = t.cx + rng.range(-0.72, 0.72) * t.hw, z = t.cz + rng.range(-0.72, 0.72) * t.hd, yaw = rng.int(0, 3) * Math.PI / 2, r = rng();
      if (ctx.clearance([x, y + 5, z]) < clear) continue;
      if (r < 0.28) { const s = [rng.range(2, 5), rng.range(1.6, 3.2), rng.range(2, 5)]; this.box('metal', [x, y + s[1], z], s, { col: [0.8, 0.82, 0.86] }); }
      else if (r < 0.52) for (let k = 0; k < 3; k++) ctx.addModel('ac-unit', { pos: [x + k * 2.1, y, z], rot: yaw, scale: 2.2, maxDistance: 200, castShadow: false });
      else if (r < 0.66) ctx.addModel('duct-straight', { pos: [x, y + 0.4, z], rot: yaw, scale: 1.8, maxDistance: 220, castShadow: false });
      else if (r < 0.8) ctx.addModel('water-tower', { pos: [x, y, z], rot: yaw, scale: 1.1, maxDistance: 300, castShadow: false });
      else if (r < 0.92) ctx.addModel('vent-fan', { pos: [x, y + 1.2, z], rot: [-Math.PI / 2, 0, 0], scale: 1.6, maxDistance: 200, castShadow: false });
      else if (ctx.clearance([x, y + 25, z]) > clear + 6) ctx.addModel('lattice-mast', { pos: [x, y, z], rot: yaw, scale: 0.9, maxDistance: 700, castShadow: false });
    }
  }

  // ------------------------------------------------------------------------------------------------ signs

  /** Strokes [x0, y0, x1, y1] drawn as tubes on a plane at `o` with unit axes ax (right, [x, z]) and +Y. */
  strokes(list, o, ax, size, r, col, alpha = 1, n = this.q('neon')) {
    for (const [x0, y0, x1, y1] of list) n.beam([o[0] + ax[0] * x0 * size, o[1] + y0 * size, o[2] + ax[1] * x0 * size], [o[0] + ax[0] * x1 * size, o[1] + y1 * size, o[2] + ax[1] * x1 * size], r, { col, alpha });
  }

  /** Upright sign standing out from a wall. `n` = the wall's outward normal [x, z]. */
  blade(at, n, { w = 5, count = 5, col, col2 = col, gap = 0.8, alpha = 1 }) {
    const c = rgb(col), c2 = rgb(col2), size = w * 0.72, step = size * 1.62, h = count * step + 1.6, yaw = Math.atan2(n[0], n[1]);
    const mid = [at[0] + n[0] * (gap + w / 2), at[1] + h / 2, at[2] + n[1] * (gap + w / 2)];
    this.box('metal', mid, [0.45, h / 2, w / 2], { yaw, col: [0.25, 0.26, 0.3] });
    for (const y of [0.12, 0.88]) this.beam('metal', [at[0], at[1] + h * y, at[2]], [mid[0], at[1] + h * y, mid[2]], 0.25);
    for (const s of [1, -1]) {
      const side = [n[1] * s, -n[0] * s], ax = [n[0] * -s, n[1] * -s]; // reading direction as seen from that side
      const o = [mid[0] + side[0] * 0.6 - ax[0] * size / 2, 0, mid[2] + side[1] * 0.6 - ax[1] * size / 2];
      const g = this.rng.fork(`glyph:${at.map(Math.round)}`);
      for (let i = 0; i < count; i++) this.strokes(glyph(g), [o[0], at[1] + h - 1 - (i + 1) * step + size * 0.1, o[2]], ax, size, size * 0.05, i % 2 ? c2 : c, alpha);
      const e = w / 2 - 0.15, P = (k, y) => [mid[0] + side[0] * 0.55 + ax[0] * e * k, at[1] + y, mid[2] + side[1] * 0.55 + ax[1] * e * k];
      for (const [p, q] of [[P(-1, 0.3), P(-1, h - 0.3)], [P(1, 0.3), P(1, h - 0.3)], [P(-1, 0.3), P(1, 0.3)], [P(-1, h - 0.3), P(1, h - 0.3)]]) this.q('neon').beam(p, q, 0.12, { col: c2 });
    }
    this.glow.add([mid[0] + n[0] * 3, mid[1], mid[2] + n[1] * 3], col, 30 + h, 1.5);
  }

  /** An emblem or a line of characters mounted flat on a wall. */
  wallSign(at, n, { size = 14, kind = 0, col, text = 0, alpha = 1 }) {
    const ax = [n[1], -n[0]], c = rgb(col), o = (dx) => [at[0] + n[0] * 0.45 + ax[0] * dx, at[1], at[2] + n[1] * 0.45 + ax[1] * dx];
    if (text) for (let i = 0; i < text; i++) this.strokes(glyph(this.rng), o((i - text / 2) * size * 1.2), ax, size, size * 0.045, c, alpha);
    else this.strokes(emblem(kind), o(-size / 2), ax, size, Math.max(0.16, size * 0.016), c, alpha);
    this.glow.add([at[0] + n[0] * 6, at[1] + size / 2, at[2] + n[1] * 6], col, 30 + size * 1.6, 1.4);
  }

  /** Video wall: w x h metres, standing `gap` in front of a wall. */
  screen(at, n, w, h, { col, show = this.rng(), gap = 0.9, back = false } = {}) {
    const yaw = Math.atan2(n[0], n[1]), c = [at[0] + n[0] * gap, at[1], at[2] + n[1] * gap], ax = [n[1], -n[0]];
    this.box('metal', c, [w / 2 + 0.5, h / 2 + 0.5, 0.35], { yaw, col: [0.3, 0.31, 0.35] });
    const P = (x, y, s) => [c[0] + n[0] * 0.42 * s + ax[0] * x, c[1] + y, c[2] + n[1] * 0.42 * s + ax[1] * x], X = w / 2, Y = h / 2;
    this.q('screen').quad(P(-X, -Y, 1), P(X, -Y, 1), P(X, Y, 1), P(-X, Y, 1), [0, 0, w, h], rgb(col), show);
    if (back) this.q('screen').quad(P(X, -Y, -1), P(-X, -Y, -1), P(-X, Y, -1), P(X, Y, -1), [0, 0, w, h], rgb(col), show);
    this.glow.add([c[0] + n[0] * 9, c[1], c[2] + n[1] * 9], col, 34 + Math.max(w, h), 2.2);
  }

  /** Big characters on a frame along the edge of a roof. */
  roofSign(t, n, { size = 8, count = 4, col }) {
    const ax = [n[1], -n[0]], e = Math.abs(n[0]) > 0.5 ? t.hw : t.hd, w = count * size * 1.2, y = t.y1;
    const at = (x, dy, dn) => [t.cx + n[0] * (e - 1.4 + dn) + ax[0] * x, y + dy, t.cz + n[1] * (e - 1.4 + dn) + ax[1] * x], o = { col: [0.4, 0.4, 0.44] };
    for (const dy of [2, 2 + size * 0.7, 2 + size * 1.4]) this.beam('metal', at(-w / 2, dy, 0), at(w / 2, dy, 0), 0.14, o);
    for (let i = 0; i <= count; i++) { const x = (i / count - 0.5) * w; this.beam('metal', at(x, 0, 0), at(x, 2 + size * 1.4, 0), 0.18, o); this.beam('metal', at(x, 0, -4), at(x, 1 + size, 0), 0.14, o); }
    for (let i = 0; i < count; i++) this.strokes(glyph(this.rng), at((i - count / 2) * size * 1.2 + size * 0.1, 2, 0.3), ax, size, size * 0.05, rgb(col));
    this.glow.add(at(0, size, 6), col, 40, 1.6);
  }

  /** Dresses the wall that looks onto the line. */
  dress(b) {
    const { rng } = this, { p } = b.near, [x0, x1, z0, z1] = b.rect;
    const n = [[[-1, 0], x0 - p.x], [[1, 0], p.x - x1], [[0, -1], z0 - p.z], [[0, 1], p.z - z1]].sort((a, c) => c[1] - a[1])[0][0];
    const ax = [n[1], -n[0]], tier = (y) => b.tiers.find((t) => y > t.y0 + 2 && y < t.y1 - 3);
    const face = (t, off = 0) => { const e = Math.abs(n[0]) ? t.hw : t.hd, s = Math.abs(n[0]) ? t.hd : t.hw; return [t.cx + n[0] * e + ax[0] * s * off, t.cz + n[1] * e + ax[1] * s * off, s]; };
    const pick = () => rng.pick(PALETTE), flat = b.kind !== 'notch' && b.kind !== 'round';
    for (let tries = 0; tries < 3; tries++) {
      const y = p.y + rng.range(-62, 22), t = tier(y);
      if (!t || t !== tier(y + 34)) continue;
      const r = rng(), off = flat ? rng.range(-0.55, 0.55) : 0, [x, z, s] = face(t, off), c = face(t);
      if (r < 0.46) this.blade([x, y, z], n, { w: rng.range(3.6, 5), count: rng.int(3, 6), col: pick(), col2: rng() < 0.4 ? '#e9f2ff' : undefined, alpha: rng() < 0.15 ? 0.5 : 1 });
      else if (r < 0.72) this.screen([c[0], y + 14, c[1]], n, Math.min(s * 1.1, rng.range(14, 24)), rng.range(12, 30), { col: pick() });
      else if (flat && rng() < 0.5) this.wallSign([c[0], y, c[1]], n, { size: Math.min(s * 1.2, rng.range(12, 20)), kind: rng.int(0, 4), col: pick() });
      else if (flat) this.wallSign([c[0], y, c[1]], n, { size: Math.min(7, s * 0.4), text: 4, col: pick() });
      break;
    }
    const top = b.tiers.at(-1);
    if (top.y1 < p.y - 14 && top.y1 > p.y - 90 && rng() < 0.6 && Math.min(top.hw, top.hd) > 9) this.roofSign(top, n, { size: rng.range(5, 8), count: 3, col: pick() });
  }

  // ------------------------------------------------------------------------------------------------ layout

  /** Cuts a rectangle back until every sample keeps its distance. Null when too little would be left. */
  #fit(rect, extra) {
    let r = [...rect];
    for (let pass = 0; pass < 3; pass++) {
      const hits = [...this.samples, ...extra].filter((s) => Math.hypot(Math.max(r[0] - s.x, 0, s.x - r[1]), Math.max(r[2] - s.z, 0, s.z - r[3])) < s.clear - 0.01);
      if (!hits.length) return r[1] - r[0] >= 17 && r[3] - r[2] >= 17 ? r : null;
      let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
      for (const s of hits) { a = Math.min(a, s.x - s.clear); b = Math.max(b, s.x + s.clear); c = Math.min(c, s.z - s.clear); d = Math.max(d, s.z + s.clear); }
      const options = [[r[0], Math.min(r[1], a), r[2], r[3]], [Math.max(r[0], b), r[1], r[2], r[3]], [r[0], r[1], r[2], Math.min(r[3], c)], [r[0], r[1], Math.max(r[2], d), r[3]]];
      const area = (o) => Math.max(0, o[1] - o[0]) * Math.max(0, o[3] - o[2]);
      r = options.reduce((x, y) => (area(y) > area(x) ? y : x));
      if (area(r) < 280) return null;
    }
    return null;
  }

  /**
   * Fills the grid. `skip(x, z)` leaves lots empty; `fixed` = [{ lot: [x, z], ...tower options }] sets some by hand.
   * `strips` are extra samples ({ x, z, clear }) such as a viaduct. A generator, like a course's build().
   */
  *layout({ min, max, skip = () => false, fixed = [], strips = [] }) {
    const { rng } = this, byLot = new Map(fixed.map((f) => [`${f.lot}`, f]));
    for (let gx = Math.floor(min[0] / PITCH); gx <= max[0] / PITCH; gx++) for (let gz = Math.floor(min[1] / PITCH); gz <= max[1] / PITCH; gz++) {
      const x = gx * PITCH + PITCH / 2, z = gz * PITCH + PITCH / 2, set = byLot.get(`${[x, z]}`);
      if (skip(x, z) && !set) continue;
      yield;
      const near = this.nearest(x, z), py = near.p.y;
      const m = rng.range(27, 34), m2 = rng.range(27, 34), full = [x - m, x + m, z - m2, z + m2];
      let rect = set?.rect ?? this.#fit(full, strips), h, d = near.d;
      if (!rect) { // the line passes overhead: a low block, or nothing
        h = Math.min(...this.samples.filter((s) => Math.abs(s.x - x) < 62 && Math.abs(s.z - z) < 62).map((s) => s.y)) - rng.range(38, 90);
        if (!(h > 14 && h < 660) || strips.some((s) => Math.abs(s.x - x) < 45 && Math.abs(s.z - z) < 45)) continue;
        rect = full;
      } else {
        d = Math.hypot(Math.max(rect[0] - near.p.x, 0, near.p.x - rect[1]), Math.max(rect[2] - near.p.z, 0, near.p.z - rect[3]));
        if (d < 60) h = rng() < 0.27 ? Math.max(24, py - rng.range(25, 90)) : py + rng.range(25, 165);
        else if (z < -2950) h = rng.range(50, 130) + 170 * Math.max(0, 1 - Math.abs(x) / 500) * rng(); // the far shore
        else h = Math.max(rng.range(24, 60), (py + 70) * rng.range(0.32, 1.08) * Math.exp(-(d - 60) / 750));
      }
      h = Math.min(set?.h ?? h, 660);
      const w = Math.min(rect[1] - rect[0], rect[3] - rect[2]), detail = d < 60 ? 2 : d < 190 ? 1 : 0, reach = d < 330;
      const facade = set?.facade ?? (reach ? NEAR_FACADES[(Math.floor(near.u * this.chunks.length) * 2 + rng.pick([0, 0, 1, 3])) % 5] : rng.pick(['facade-night', 'facade-dark-lit', 'facade-night']));
      const kind = set?.kind ?? (w < 24 ? 'rect' : rng.pick(['rect', 'rect', 'chamfer', 'notch', w > 40 ? 'round' : 'chamfer']));
      const tiers = set?.tiers ?? (h < 70 ? 1 : h < 220 ? rng.int(1, 3) : rng.int(2, 4));
      if (reach) this.use(x, z); else this.chunk = (this.far[`${x > 420}${z > -1000}${z < -2000}`] ??= {});
      const b = { rect, h, kind, near, d, detail, reach, lot: [x, z] };
      b.tiers = this.tower({ rect, h, facade, kind, tiers, detail, neon: rng() < 0.6 ? rng.pick(PALETTE) : null, crown: set?.crown ?? (h > 170 ? rng.pick(['spire', 'taper', 'lit', 'flat', 'flat']) : 'flat') });
      this.solid.flush(reach);
      if (detail === 2) {
        if (!set?.plain) this.dress(b);
        const t = b.tiers.at(-1);
        if (t.y1 < py + 40) this.roofGear(t, 7, 21); else if (b.tiers.length > 1) this.roofGear(b.tiers[0], 3, 21);
        this.solid.flush();
      }
      this.buildings.push(b);
    }
  }

  // ------------------------------------------------------------------------------------------------ street level

  /** Traffic and street lamps: one sheet of light just above the ground. */
  streets({ min, max, skip = () => false }) {
    const q = new Quads(), rng = this.rng.fork('streets');
    const run = (a, b, wide) => { // street from a to b, cut into pieces where it is allowed
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / len, dz = (b[1] - a[1]) / len, seed = rng();
      for (let s = 0; s < len; s += PITCH) {
        const e = Math.min(len, s + PITCH), mx = a[0] + dx * (s + e) / 2, mz = a[1] + dz * (s + e) / 2;
        if (skip(mx, mz)) continue;
        const P = (t, o) => [a[0] + dx * t - dz * o, 0.4, a[1] + dz * t + dx * o];
        const i = q.p.length / 3, col = rgb(rng.pick(['#ffb27a', '#9fd0ff', '#ff86b8', '#ffd9b0']));
        for (const [t, o] of [[s, wide], [s, -wide], [e, -wide], [e, wide]]) q.vert(...P(t, o), 0, 1, 0, o, t, col, seed);
        q.i.push(i, i + 2, i + 1, i, i + 3, i + 2);
      }
    };
    for (let x = Math.ceil(min[0] / PITCH); x <= max[0] / PITCH; x++) run([x * PITCH, max[1]], [x * PITCH, min[1]], 15);
    for (let z = Math.ceil(min[1] / PITCH); z <= max[1] / PITCH; z++) run([min[0], z * PITCH], [max[0], z * PITCH], 15);
    const mat = this.ctx.own(new ShaderMaterial({
      name: 'traffic', transparent: true, depthWrite: false, side: 2, fog: false, ...FX_BLEND,
      vertexShader: 'attribute vec4 color; varying vec2 vU; varying vec4 vC; varying vec3 vW; void main() { vU = uv; vC = color; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */`
        ${SK_COMMON}
        varying vec2 vU; varying vec4 vC; varying vec3 vW;
        void main() {
          float across = vU.x, along = vU.y, dir = across < 0.0 ? -1.0 : 1.0, lane = floor(abs(across) / 3.2);
          vec3 c = vec3(0.0); float fw = fwidth(along), fa = fwidth(across);
          if (abs(across) < 6.4) {
            float v = 11.0 + 6.0 * skHash(vec2(lane, vC.a * 99.0)), s = along - dir * skTime * v, cell = floor(s / 13.0), h = skHash(vec2(cell, lane + dir * 7.0 + vC.a * 311.0));
            float dens = 0.35 + 0.4 * skHash(vec2(vC.a * 57.0, floor(along / 168.0))), size = max(1.1, fw * 0.9), sa = max(0.55, fa * 0.6);
            float dl = (fract(s / 13.0) - 0.5) * 13.0 + (h - 0.5) * 5.0, da = abs(abs(abs(across) - (lane + 0.5) * 3.2) - 0.75);
            float on = step(h, dens), beam = exp(-dl * dl / (size * size)) * exp(-da * da / (sa * sa)) * min(1.0, 0.8 / size + 0.1) * on;
            c += (dir > 0.0 ? vec3(1.0, 0.86, 0.66) * 5.0 : vec3(1.0, 0.09, 0.05) * 4.0) * beam;
            if (dir > 0.0) c += vec3(1.0, 0.86, 0.66) * 0.16 * on * smoothstep(0.0, 2.0, dl) * exp(-max(dl, 0.0) / 5.0);
          }
          vec2 l = vec2((fract(along / 28.0) - 0.5) * 28.0, abs(across) - 7.6); float d2 = dot(l, l);
          c += vC.rgb * (0.34 / (1.0 + d2 * 0.05) + 5.0 * exp(-d2 / max(0.5, fw * fw * 0.6)) * min(1.0, 0.8 / max(fw, 0.4)));
          c *= smoothstep(15.0, 6.0, abs(across));
          vec3 d = vW - cameraPosition; float dist = length(d);
          gl_FragColor = vec4(c * 0.9 * (1.0 - skFogAmount(cameraPosition, d / dist, dist) * 0.85), 0.0);
        }`,
    }));
    const mesh = new Mesh(q.geometry(), mat);
    mesh.name = 'traffic'; mesh.renderOrder = 4; mesh.userData.castShadow = false;
    this.ctx.addMesh(mesh, { collide: false });
    mesh.layers.set(LAYER.FX);
    return mesh;
  }

  /** Turns everything collected into meshes. */
  *finish() {
    this.solid.flush();
    for (const c of [...this.chunks, ...Object.values(this.far)]) for (const [name, q] of Object.entries(c)) {
      yield;
      addQuads(this.ctx, q, this.mats[name], { cast: false, name: `city:${name}` });
    }
    for (const c of this.chunks) { yield; addShadowProxy(this.ctx, Object.entries(c).filter(([name]) => !GLOWING.has(name)).map(([, q]) => q), this.mats.concrete); }
  }
}

// ---------------------------------------------------------------------------------------------------- moving things

/** Collects quads per material into one Group that can be moved, plus the exact collision geometry. */
export class Loose {
  /** `own` = ctx.own: movers do not dispose of their geometry, so the course has to. */
  constructor(mats, own = null) { this.mats = mats; this.own = own; this.sets = {}; this.hit = new Quads(); }
  q(name) { return (this.sets[name] ??= new Quads()); }
  box(name, ...a) { this.q(name).box(...a); this.hit.box(...a); return this; }
  beam(name, ...a) { this.q(name).beam(...a); this.hit.beam(...a); return this; }
  build() {
    const g = new Group();
    this.meshes ??= Object.entries(this.sets).map(([name, q]) => { const geometry = q.geometry(); this.own?.(geometry); return [geometry, this.mats[name]]; });
    for (const [geometry, material] of this.meshes) g.add(new Mesh(geometry, material));
    this.geometry ??= this.hit.geometry({ bare: true });
    return g;
  }
}

/** Lights on a moving thing cast no shadow. Call after addMover, which switches shadows on for every part. */
export const noGlowShadows = (city, object) => object.traverse((o) => { if (o.isMesh && o.material !== city.mats.metalLocal) o.castShadow = false; });

/** Materials for things that move: textures stay glued on and motion blur leaves them alone. */
export const movingMats = (city) => ({ metal: city.mats.metalLocal, neon: city.mats.neonSharp, screen: city.mats.screenSharp });

/** A patrol drone: body, four ducted rotors, bright warning lights. About 5 m across. */
function droneParts(city, col) {
  const l = new Loose(movingMats(city), city.ctx.own), m = new Matrix4(), c = rgb(col), dark = { col: [0.45, 0.47, 0.52] };
  const hi = new TorusGeometry(1.15, 0.17, 6, 18).rotateX(Math.PI / 2), lo = new TorusGeometry(1.15, 0.2, 4, 10).rotateX(Math.PI / 2);
  l.box('metal', [0, 0, 0], [0.75, 0.42, 1.25], { col: [0.5, 0.52, 0.58] }).box('metal', [0, 0.5, -0.1], [0.45, 0.14, 0.8], dark);
  const n = l.q('neon');
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    m.makeTranslation(sx * 1.75, 0.1, sz * 1.65);
    l.q('metal').add(hi, m, dark); l.hit.add(lo, m);
    l.beam('metal', [sx * 0.5, 0, sz * 0.6], [sx * 1.75, 0.1, sz * 1.65], 0.14, dark);
    n.box([sx * 1.75, 0.1, sz * 1.65], [0.95, 0.03, 0.1], { col: [0.05, 0.06, 0.08] });
    n.box([sx * 1.75, 0.34, sz * 1.65], [0.16, 0.08, 0.16], { col: c });
  }
  for (const s of [-1, 1]) { n.box([0, 0, s * 1.3], [0.55, 0.14, 0.06], { col: c }); n.box([s * 0.78, 0.05, 0], [0.05, 0.1, 1.0], { col: c }); }
  n.box([0, -0.46, 0], [0.3, 0.08, 0.3], { col: [1, 0.9, 0.85] });
  return l;
}

/** Dashed line of light that shows where a drone will go. */
export function trackLine(city, points, col, r = 0.09) {
  const q = city.q('track'), c = rgb(col), curve = new GuidePath(points, 1.6);
  for (let i = 0; i + 1 < curve.points.length; i += 2) q.beam(curve.points[i].toArray(), curve.points[i + 1].toArray(), r, { col: c });
}

const at = new Vector3();
/** `pos(t, out)` is where it is; bounds a sphere it never leaves. */
export function addDrone(city, { pos, col = '#ff3d2e', bounds }) {
  const parts = (city.drones ??= {})[col] ??= droneParts(city, col), object = parts.build();
  const light = city.glow.add(bounds.center, col, 26, 1.1), eps = 0.05, next = new Vector3();
  const pose = (t, p, q) => { // leans into its own motion
    pos(t, p); pos(t + eps, next); next.sub(p).divideScalar(eps);
    q.set(next.z * 0.018, 0, -next.x * 0.018, 1).normalize();
  };
  city.ctx.addMover({ object, shape: { type: 'mesh', geometry: parts.geometry }, bounds, pose });
  noGlowShadows(city, object);
  city.ctx.onUpdate((dt, t) => { pos(t, at); light.x = at.x; light.y = at.y; light.z = at.z; });
}
