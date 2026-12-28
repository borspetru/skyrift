import { BufferAttribute, BufferGeometry, Sphere, Vector3 } from 'three';
import { GuidePath } from './route.js';
import { clamp, mix, smoothstep } from './noise.js';

/** The nominal shape of a cave: its axis, its size at any distance, and a test for points inside it. */
export function caveShape(knots) {
  const axis = new GuidePath(knots.map((n) => n.at)), v = new Vector3(), t = new Vector3(), d = {};
  const marks = knots.map((n) => axis.project(v.set(...n.at)));
  marks[0] = 0; marks[marks.length - 1] = axis.length;
  const size = (s, out = {}) => {
    let i = 1;
    while (i < marks.length - 1 && s > marks[i]) i++;
    const a = knots[i - 1], b = knots[i], u = smoothstep(marks[i - 1], marks[i], s);
    out.wide = mix(a.wide, b.wide, u); out.high = mix(a.high, b.high, u); out.floor = mix(a.floor, b.floor, u);
    return out;
  };
  const reach = Math.max(...knots.map((n) => Math.max(n.wide, n.high))) * 1.2;
  const inside = (p, grow = 1) => {
    const s = axis.project(p);
    if (s <= 0.5 || s >= axis.length - 0.5 || axis.lastDistance > reach) return false;
    axis.pointAt(s, v); axis.tangentAt(s, t); size(s, d);
    const h = Math.hypot(t.x, t.z) || 1, x = ((p.x - v.x) * -t.z + (p.z - v.z) * t.x) / h, y = p.y - v.y;
    return p.y > d.floor - 1 && Math.hypot(x / d.wide, y / (y > 0 ? d.high : Math.max(d.wide * 0.8, (v.y - d.floor) * 1.5))) < grow;
  };
  return { axis, size, inside };
}

/**
 * A cave seen from inside: a tube swept along an axis whose size changes on the way, so that tunnels open into halls.
 * Floors are level across; between two knots with the same `floor` they are level along the way as well.
 *
 * @param {object} o
 * @param {object} o.noise
 * @param {{at:number[], wide:number, high:number, floor:number}[]} o.knots  points of the axis: half width, height of the ceiling
 *   above the axis, and the world height of the floor
 * @param {number} [o.segs]   vertices around; keep it a multiple of 4
 * @param {number} [o.step]   metres between slices
 * @param {number} [o.rough]  depth of the bumps, relative to the size
 * @param {(p:Vector3)=>boolean} [o.cut]  true where the wall is left out, for side passages: usually the `inside` of another cave
 * @param {(p:Vector3, s:number, out:number[], up:number)=>void} [o.light] light baked into the vertex colours: scale out[0..2]
 */
export function caveGeometry({ noise, knots, segs = 64, step = 5, rough = 0.1, cut = null, light = null, key = 0 }) {
  const { axis, size } = caveShape(knots), v = new Vector3(), t = new Vector3(), k = key * 11.7;
  const dims = {};
  /** Point on the wall at distance `s`, angle `a` (PI/2 = ceiling); returns the outward direction in `n` if given. */
  const surface = (s, a, out, n = null) => {
    axis.pointAt(s, out); axis.tangentAt(s, t); size(s, dims);
    const h = Math.hypot(t.x, t.z) || 1, rx = -t.z / h, rz = t.x / h, c = Math.cos(a), q = Math.sin(a);
    const down = Math.max(2, out.y - dims.floor), r = Math.min(dims.wide, dims.high);
    let x = c * dims.wide, y = q > 0 ? q * dims.high : Math.max(-down, q * Math.max(down * 1.5, dims.wide * 0.8));
    const flat = q < 0 ? smoothstep(-down + 2.5, -down + 0.2, y) : 0;
    const wx = out.x + rx * x, wy = out.y + y, wz = out.z + rz * x, f = 1 / clamp(r * 0.55, 6, 24);
    // Bumps only ever dig outwards, so the promised size stays free.
    const bump = (0.5 + noise.fbm(wx * f + k, wy * f, wz * f, 3)) * 1.1 + 0.9 * Math.abs(noise.noise3(wx * f * 2.3, wy * f * 2.3 + k, wz * f * 2.3));
    const d = Math.max(0, bump) * r * rough * (1 - flat * 0.93) + 0.05;
    x += c * d; y += (q < 0 ? -0.15 * flat : 1) * Math.abs(q) * d * (q < 0 ? -1 : 1) * (flat ? 0.2 : 1);
    if (n) n.set(rx * c, q, rz * c).normalize();
    return out.set(out.x + rx * x, out.y + y, out.z + rz * x);
  };

  const rows = Math.max(4, Math.round(axis.length / step)), pos = [], uv = [], col = [], n = new Vector3(), rgb = [1, 1, 1];
  for (let j = 0; j <= rows; j++) for (let i = 0; i < segs; i++) {
    const s = (j / rows) * axis.length;
    surface(s, (i / segs) * Math.PI * 2, v, n);
    pos.push(v.x, v.y, v.z); uv.push(i / 4, s / 5);
    const m = 0.86 + 0.3 * (0.5 + noise.noise3(v.x / 13 + k, v.y / 13, v.z / 13));
    rgb[0] = rgb[1] = rgb[2] = m;
    light?.(v, s, rgb, n.y);
    col.push(...rgb);
  }
  // Openings: triangles on the edge of a cut are clipped exactly along it, so an opening has a clean rim.
  const at = (i, out) => out.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]), seen = [], edges = new Map(), c = new Vector3(), d = new Vector3();
  const gone = (i) => (seen[i] ??= cut(at(i, v)));
  const rim = (a, b) => { // the vertex where edge a-b crosses the cut
    const id = a < b ? `${a},${b}` : `${b},${a}`;
    if (edges.has(id)) return edges.get(id);
    at(a, c); at(b, d);
    let lo = 0, hi = 1;
    for (let q = 0; q < 8; q++) { const m = (lo + hi) / 2; if (cut(v.lerpVectors(c, d, m)) === gone(a)) lo = m; else hi = m; }
    const m = (lo + hi) / 2, i = pos.length / 3;
    for (const [list, n] of [[pos, 3], [uv, 2], [col, 3]]) for (let q = 0; q < n; q++) list.push(mix(list[a * n + q], list[b * n + q], m));
    seen[i] = false; edges.set(id, i);
    return i;
  };
  const face = (a, b, d, list) => {
    if (!cut) { list.push(a, b, d); return; }
    const t3 = [a, b, d], out = t3.map(gone), n = out[0] + out[1] + out[2];
    if (n === 0) list.push(a, b, d);
    if (n === 0 || n === 3) return;
    while (n === 1 ? !out[0] : out[0]) { t3.push(t3.shift()); out.push(out.shift()); } // one corner stands alone: put it first
    const [p0, p1, p2] = t3, e1 = rim(p0, p1), e2 = rim(p0, p2);
    if (n === 2) list.push(p0, e1, e2); else list.push(e1, p1, p2, e1, p2, e2);
  };
  const strips = [];
  for (let j = 0; j < rows; j++) {
    const list = strips[j] = [];
    for (let i = 0; i < segs; i++) {
      const a = j * segs + i, b = j * segs + ((i + 1) % segs), d = a + segs, e = b + segs;
      face(a, b, e, list); face(a, e, d, list);
    }
  }
  const faces = (j0, j1) => strips.slice(j0, j1).flat();
  const position = new BufferAttribute(new Float32Array(pos), 3), count = pos.length / 3;
  const toIndex = (l) => new BufferAttribute(count > 65535 ? new Uint32Array(l) : new Uint16Array(l), 1);
  const solid = new BufferGeometry();
  solid.setAttribute('position', position);
  solid.setIndex(toIndex(faces(0, rows)));
  solid.computeVertexNormals();
  // The seam at i = 0 shares vertices, so the normals are already smooth there.
  const shared = { position, normal: solid.attributes.normal, uv: new BufferAttribute(new Float32Array(uv), 2), color: new BufferAttribute(new Float32Array(col), 3) };
  const chunks = [], per = Math.round(120 / step);
  for (let j = 0; j < rows; j += per) {
    const g = new BufferGeometry(), e = Math.min(rows, j + per), pts = [];
    for (const [name, a] of Object.entries(shared)) g.setAttribute(name, a);
    g.setIndex(toIndex(faces(j, e)));
    for (let q = j; q <= e; q += 4) for (let i = 0; i < segs; i += 8) pts.push(new Vector3().fromBufferAttribute(position, q * segs + i));
    g.boundingSphere = new Sphere().setFromPoints(pts); g.boundingSphere.radius += 10;
    chunks.push(g);
  }
  return { chunks, solid, axis, surface, size };
}
