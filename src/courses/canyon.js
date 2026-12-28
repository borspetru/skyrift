import { BufferAttribute, BufferGeometry, Color, Sphere, Vector3 } from 'three';
import { clamp, createRng, mix, smoothstep } from './noise.js';

/** Eased lookup in a table of [z, value, value, ...] rows, ordered along the flight (falling z). */
export function profile(rows) {
  return (z, i = 1) => {
    if (z >= rows[0][0]) return rows[0][i];
    for (let k = 1; k < rows.length; k++) if (z >= rows[k][0]) return mix(rows[k - 1][i], rows[k][i], smoothstep(rows[k - 1][0], rows[k][0], z));
    return rows.at(-1)[i];
  };
}

/**
 * A canyon that winds towards -Z: river bed, talus, stepped rock walls and the plateau on both sides, as one closed surface.
 * It is a grid of slices across x, so it can never fold over itself; keep the centre line within about 50 degrees of -Z.
 *
 * @param {object} o
 * @param {object} o.noise
 * @param {number} o.from / o.to       z range that gets full detail; `before` / `after` metres of coarse ground follow either end
 * @param {(z:number)=>number} o.center  x of the middle
 * @param {(z:number)=>number} o.half    half width of the floor
 * @param {(z:number)=>number} o.floor   y of the river bed
 * @param {(z:number)=>number} o.rim     y of the plateau
 * @param {number} [o.layers]  steps in the walls
 * @param {number} [o.batter]  metres each wall leans back over its height
 * @param {number} [o.channel] half width of the river channel, and `depth` below the floor
 * @param {string[]} [o.bands] colours of the rock layers, multiplied with the texture
 * @param {number[]} [o.out]  distances from the edge at which the plateau has a vertex
 * @param {(x:number,z:number)=>number} [o.dunes] height added to the plateau; keep it 0 near the edge
 * @returns {{chunks:BufferGeometry[], solid:BufferGeometry, heightAt:(x:number,z:number)=>number|null, plateau:(x:number,z:number)=>number, bed:(x:number,z:number)=>number}}
 */
export function canyonGeometry({ noise, from, to, before = 900, after = 1500, center, half, floor, rim, layers = 8, batter = 22, channel = 9, depth = 5, key = 0, step = 6.5, relief = 5, out = [22, 60, 130, 260, 600, 1500], dunes = null,
  bands = ['#ffffff', '#e2a27e', '#fff0dc', '#c98a70', '#f6cfae', '#d99a80'] }) {
  const rng = createRng(key * 977 + 13), k = key * 17.3;
  const zs = [];
  for (let z = from + before, d = before / 5; z > from + 1; z -= d) zs.push(z);
  for (let z = from; z > to; z -= step) zs.push(z);
  for (let i = 0; i <= 10; i++) zs.push(to - (after * i * i) / 100);

  // Shares of the height and set-back of every layer; the same everywhere, so the beds run through the whole canyon.
  const share = Array.from({ length: layers }, () => rng.range(0.6, 1.5)), total = share.reduce((a, b) => a + b);
  const back = Array.from({ length: layers }, () => rng.range(0.3, 1.7)), backs = back.reduce((a, b) => a + b);
  const plateau = (x, z) => rim(z) + noise.fbm(x / 210 + k, 3, z / 210, 2) * 9 + noise.noise3(x / 45, 9 + k, z / 45) * 1.6 + (dunes ? dunes(x, z) : 0);
  const bed = (x, z) => {
    const u = (x - center(z)) / half(z), d = Math.abs(x - center(z));
    return floor(z) + 9 * Math.pow(Math.min(1, Math.abs(u)), 3) + noise.noise3(x / 14, k, z / 14) * 0.7 * smoothstep(channel, channel + 8, d) - depth * (1 - smoothstep(channel - 2, channel + 5, d));
  };

  const pos = [], uv = [], tone = [];
  const palette = bands.map((c) => new Color(c));
  const color = (x, y, z, band) => {
    const c = palette[((band % palette.length) + palette.length) % palette.length], n = 0.88 + 0.26 * (0.5 + noise.noise3(x / 23, y / 11, z / 23));
    tone.push(c.r * n, c.g * n, c.b * n);
  };
  const put = (x, y, z, band) => { pos.push(x, y, z); uv.push(x / 5, z / 5); color(x, y, z, band); };
  const FLOOR = 10;
  for (const z of zs) {
    const c = center(z), h = half(z);
    const side = (s) => {
      // From the plateau edge down to the talus; the caller reverses it for the other side.
      const list = [], x0 = c + s * h, foot = bed(x0, z);
      const butt = noise.fbm(z / 55 + k, s * 4, 1, 2) * 9 + relief * (noise.ridged(z / 34, s * 9 + k, 2, 2) - 0.5);
      let y = foot, set = -Math.max(-6, butt);
      const at = (off, yy, band, amount) => {
        const r = noise.noise3(z / 11 + k, yy / 9, s * 5) * relief * 0.45 * amount;
        list.push([x0 + s * Math.max(-5, off + r), yy, band]);
      };
      const top = plateau(x0 + s * batter, z), height = Math.max(2, top - foot);
      for (let i = 0; i < layers; i++) {
        const dy = (share[i] / total) * height, bench = (back[i] / backs) * batter * clamp(1 + 1.6 * noise.noise3(z / 27 + k, i * 3.1, s * 6), 0.05, 2.4);
        at(set, y + (i ? 0.12 * dy : 0), i, i ? 1 : 0.4);
        at(set + 0.6, y + 0.55 * dy, i, 1);
        at(set - 0.7, y + 0.96 * dy, i, 1); // hard cap that sticks out a little
        y += dy; set += bench;
      }
      const edge = list.at(-1)[0];
      for (const d of out) { const x = edge + s * d; list.push([x, plateau(x, z), noise.noise3(x / 90, 5, z / 90) > 0.05 ? 0 : 2]); }
      return list;
    };
    for (const [x, y, b] of side(-1).reverse()) put(x, y, z, b);
    for (let i = 1; i < FLOOR; i++) { const u = (i / FLOOR) * 2 - 1, x = c + Math.sign(u) * Math.pow(Math.abs(u), 0.85) * h; put(x, bed(x, z), z, 2); }
    for (const [x, y, b] of side(1)) put(x, y, z, b);
  }
  const rows = zs.length, cols = pos.length / 3 / rows;
  const position = new BufferAttribute(new Float32Array(pos), 3), n = pos.length / 3;
  const quads = (j0, j1, i0, i1, list = []) => {
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) { const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1; list.push(a, b, c, b, d, c); }
    return list;
  };
  const toIndex = (l) => new BufferAttribute(n > 65535 ? new Uint32Array(l) : new Uint16Array(l), 1);
  const solid = new BufferGeometry();
  solid.setAttribute('position', position);
  solid.setIndex(toIndex(quads(0, rows - 1, 0, cols - 1)));
  solid.computeVertexNormals();
  const shared = { position, normal: solid.attributes.normal, uv: new BufferAttribute(new Float32Array(uv), 2), color: new BufferAttribute(new Float32Array(tone), 3) };

  // Drawing is split so that off-screen parts can be skipped: the gorge in pieces along its length, the plateaus in longer ones.
  const chunks = [], wing = out.length - 2;
  const chunk = (j0, j1, i0, i1, near) => {
    const g = new BufferGeometry(), v = new Vector3(), list = quads(j0, j1, i0, i1);
    for (const [name, a] of Object.entries(shared)) g.setAttribute(name, a);
    g.setIndex(toIndex(list));
    const pts = [];
    for (const j of [j0, (j0 + j1) >> 1, j1]) for (let i = i0; i <= i1; i++) pts.push(v.clone().fromBufferAttribute(position, j * cols + i));
    g.boundingSphere = new Sphere().setFromPoints(pts); g.boundingSphere.radius += 12;
    g.userData.near = near;
    chunks.push(g);
  };
  for (let j = 0; j < rows - 1; j += 40) chunk(j, Math.min(rows - 1, j + 40), wing, cols - 1 - wing, true);
  for (let j = 0; j < rows - 1; j += 160) { const e = Math.min(rows - 1, j + 160); chunk(j, e, 0, wing, false); chunk(j, e, cols - 1 - wing, cols - 1, false); }

  return {
    chunks, solid, plateau, bed,
    /** Height of the river bed or the plateau; null on the walls. */
    heightAt(x, z) {
      const d = Math.abs(x - center(z)), h = half(z);
      if (d < h - 3) return bed(x, z);
      return d > h + batter * 1.6 + 14 ? plateau(x, z) : null;
    },
  };
}
