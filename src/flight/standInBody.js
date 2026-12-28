/**
 * A procedurally built skydiver with a real skeleton. It is used while the glTF pilot is missing or fails to load,
 * so the game always has a believable person in the suit. Built standing in a T pose, facing +Z.
 */
import {
  Bone, BufferAttribute, BufferGeometry, Color, Group, MeshStandardMaterial, Skeleton, SkinnedMesh, Vector3,
} from 'three';

const JOINTS = {
  hips: [null, 0, 0.95, 0], spine: ['hips', 0, 1.08, -0.01], chest: ['spine', 0, 1.24, -0.015],
  neck: ['chest', 0, 1.5, -0.015], head: ['neck', 0, 1.6, 0.0],
  upperArm: ['chest', 0.185, 1.44, -0.015], foreArm: ['upperArm', 0.475, 1.44, -0.02], hand: ['foreArm', 0.735, 1.44, -0.005],
  thigh: ['hips', 0.095, 0.92, 0], shin: ['thigh', 0.105, 0.5, 0.005], foot: ['shin', 0.105, 0.09, -0.02], toe: ['foot', 0.115, 0.03, 0.12],
};
const SIDED = ['upperArm', 'foreArm', 'hand', 'thigh', 'shin', 'foot', 'toe'];

/** Tubes with elliptical cross sections, weighted to bones ring by ring. */
class Sculptor {
  position = []; index = []; skinIndex = []; skinWeight = []; uv = [];

  /**
   * @param rings [centre, radius along u, radius along v, weights [[bone, weight], ...], squareness?]
   */
  loft(rings, u, v, segments = 18) {
    const base = this.position.length / 3, tris = [];
    const p = new Vector3();
    rings.forEach(([c, ru, rv, weights, power = 2], r) => {
      for (let i = 0; i < segments; i++) {
        const a = (i / segments) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        const x = Math.sign(ca) * Math.abs(ca) ** (2 / power), y = Math.sign(sa) * Math.abs(sa) ** (2 / power);
        p.set(...c).addScaledVector(u, x * ru).addScaledVector(v, y * rv);
        this.position.push(p.x, p.y, p.z);
        this.uv.push(i / segments, r / (rings.length - 1));
        const total = weights.reduce((s, w) => s + w[1], 0);
        for (let k = 0; k < 4; k++) { this.skinIndex.push(weights[k]?.[0] ?? 0); this.skinWeight.push((weights[k]?.[1] ?? 0) / total); }
        if (r > 0) {
          const j = (i + 1) % segments, a0 = base + (r - 1) * segments, a1 = base + r * segments;
          tris.push(a0 + i, a0 + j, a1 + i, a0 + j, a1 + j, a1 + i);
        }
      }
    });
    const last = base + (rings.length - 1) * segments;
    for (let i = 1; i < segments - 1; i++) tris.push(base, base + i + 1, base + i, last, last + i, last + i + 1);
    // Orient outwards whatever the axes were.
    let volume = 0;
    const P = (i) => new Vector3().fromArray(this.position, i * 3);
    for (let i = 0; i < tris.length; i += 3) volume += P(tris[i]).dot(P(tris[i + 1]).cross(P(tris[i + 2])));
    if (volume < 0) for (let i = 0; i < tris.length; i += 3) [tris[i + 1], tris[i + 2]] = [tris[i + 2], tris[i + 1]];
    this.index.push(...tris);
  }

  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(this.skinIndex), 4));
    g.setAttribute('skinWeight', new BufferAttribute(new Float32Array(this.skinWeight), 4));
    g.setIndex(this.index);
    g.computeVertexNormals();
    return g;
  }
}

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);

const SUIT_LOOK = {
  suit_main: { color: '#d8dde3', roughness: 0.72 },
  gear: { color: '#1b1f26', roughness: 0.62 },
  helmet: { color: '#e9edf0', roughness: 0.28 },
  visor: { color: '#0b1220', roughness: 0.08, metalness: 0.6 },
};
function suitMaterial(name) {
  const { color, roughness, metalness = 0 } = SUIT_LOOK[name];
  const m = new MeshStandardMaterial({ color: new Color(color), roughness, metalness });
  m.name = name;
  return m;
}

/** Full-face helmet with a chin bar and a visor, plus the parachute container, in the stand-in's rest pose. */
function sculptGear(shell, glass, pack, head, spine, chest) {
  pack.loft([
    [[0, 1.0, -0.13], 0.09, 0.03, [[spine, 1]], 4],
    [[0, 1.03, -0.15], 0.135, 0.06, [[spine, 1]], 4],
    [[0, 1.2, -0.165], 0.145, 0.075, [[chest, 1]], 4],
    [[0, 1.38, -0.16], 0.14, 0.07, [[chest, 1]], 4],
    [[0, 1.44, -0.145], 0.115, 0.045, [[chest, 1]], 4],
    [[0, 1.46, -0.13], 0.08, 0.02, [[chest, 1]], 4],
  ], X, Z, 24);
  const h = [[head, 1]];
  shell.loft([
    [[0, 1.535, 0.012], 0.06, 0.07, h], [[0, 1.55, 0.025], 0.088, 0.108, h], [[0, 1.6, 0.03], 0.108, 0.138, h],
    [[0, 1.66, 0.018], 0.119, 0.146, h], [[0, 1.72, 0.008], 0.121, 0.146, h], [[0, 1.77, 0.0], 0.112, 0.134, h],
    [[0, 1.81, -0.006], 0.09, 0.108, h], [[0, 1.84, -0.01], 0.055, 0.066, h], [[0, 1.852, -0.012], 0.018, 0.02, h],
  ], X, Z, 28);
  glass.loft([
    [[0, 1.632, 0.09], 0.05, 0.05, h], [[0, 1.636, 0.062], 0.098, 0.108, h], [[0, 1.66, 0.048], 0.112, 0.124, h],
    [[0, 1.7, 0.042], 0.116, 0.126, h], [[0, 1.735, 0.04], 0.109, 0.117, h], [[0, 1.752, 0.045], 0.09, 0.095, h], [[0, 1.756, 0.06], 0.04, 0.05, h],
  ], X, Z, 28);
}

/** One boot: a shaft around the shin and a shoe on the foot. `s` is +1 for the left side. */
function sculptBoot(shaft, shoe, s, sh, fo, to) {
  shaft.loft([
    [[s * 0.105, 0.24, -0.016], 0.056, 0.06, [[sh, 1]]],
    [[s * 0.105, 0.15, -0.018], 0.052, 0.056, [[sh, 1]]],
    [[s * 0.105, 0.09, -0.012], 0.046, 0.06, [[sh, 0.4], [fo, 0.6]]],
    [[s * 0.106, 0.05, -0.002], 0.044, 0.075, [[fo, 1]]],
    [[s * 0.107, 0.012, 0.0], 0.04, 0.07, [[fo, 1]]],
  ], X, Z, 16);
  shoe.loft([
    [[s * 0.105, 0.045, -0.075], 0.022, 0.022, [[fo, 1]]],
    [[s * 0.106, 0.05, -0.05], 0.042, 0.045, [[fo, 1]], 2.6],
    [[s * 0.108, 0.05, 0.03], 0.043, 0.046, [[fo, 1]], 2.6],
    [[s * 0.113, 0.038, 0.11], 0.049, 0.034, [[fo, 0.6], [to, 0.4]], 2.6],
    [[s * 0.116, 0.032, 0.165], 0.044, 0.027, [[to, 1]], 2.6],
    [[s * 0.117, 0.028, 0.2], 0.02, 0.014, [[to, 1]]],
  ], X, Y, 16);
}

export function buildStandIn() {
  const root = new Group();
  root.name = 'pilot-stand-in';
  const bones = {}, list = [];
  const add = (key, parentKey, x, y, z) => {
    const b = new Bone();
    b.name = key;
    b.userData.at = new Vector3(x, y, z);
    const parent = parentKey ? bones[parentKey] : null;
    b.position.copy(b.userData.at);
    if (parent) b.position.sub(parent.userData.at);
    (parent ?? root).add(b);
    bones[key] = b;
    list.push(b);
  };
  for (const key of ['hips', 'spine', 'chest', 'neck', 'head']) add(key, ...JOINTS[key]);
  for (const side of ['L', 'R']) {
    for (const key of SIDED) {
      const [parent, x, y, z] = JOINTS[key];
      add(key + side, SIDED.includes(parent) ? parent + side : parent, side === 'L' ? x : -x, y, z);
    }
  }
  const id = (key) => list.indexOf(bones[key]);
  const [hips, spine, chest, neck, head] = ['hips', 'spine', 'chest', 'neck', 'head'].map(id);

  const suit = new Sculptor(), dark = new Sculptor(), shell = new Sculptor(), glass = new Sculptor();

  // Torso, slightly bulky like a padded suit.
  suit.loft([
    [[0, 0.84, 0.0], 0.06, 0.05, [[hips, 1]]],
    [[0, 0.87, 0.0], 0.14, 0.105, [[hips, 1]]],
    [[0, 0.95, 0.0], 0.178, 0.125, [[hips, 1]]],
    [[0, 1.03, 0.0], 0.168, 0.118, [[hips, 0.6], [spine, 0.4]]],
    [[0, 1.12, 0.0], 0.162, 0.115, [[spine, 0.8], [chest, 0.2]]],
    [[0, 1.22, -0.005], 0.178, 0.125, [[spine, 0.35], [chest, 0.65]]],
    [[0, 1.33, -0.01], 0.198, 0.132, [[chest, 1]]],
    [[0, 1.42, -0.015], 0.2, 0.118, [[chest, 1]]],
    [[0, 1.48, -0.018], 0.145, 0.092, [[chest, 1]]],
    [[0, 1.52, -0.016], 0.085, 0.076, [[chest, 0.5], [neck, 0.5]]],
    [[0, 1.6, -0.005], 0.066, 0.07, [[neck, 0.6], [head, 0.4]]],
  ], X, Z, 28);

  for (const side of ['L', 'R']) {
    const s = side === 'L' ? 1 : -1;
    const [ua, fa, ha, th, sh, fo, to] = SIDED.map((k) => id(k + side));
    suit.loft([
      [[s * 0.1, 1.42, -0.015], 0.05, 0.05, [[chest, 1]]],
      [[s * 0.15, 1.432, -0.015], 0.078, 0.08, [[chest, 0.7], [ua, 0.3]]],
      [[s * 0.2, 1.44, -0.015], 0.08, 0.08, [[chest, 0.3], [ua, 0.7]]],
      [[s * 0.28, 1.44, -0.015], 0.067, 0.068, [[ua, 1]]],
      [[s * 0.4, 1.44, -0.018], 0.057, 0.06, [[ua, 1]]],
      [[s * 0.475, 1.44, -0.02], 0.051, 0.053, [[ua, 0.5], [fa, 0.5]]],
      [[s * 0.55, 1.44, -0.018], 0.052, 0.052, [[fa, 1]]],
      [[s * 0.68, 1.44, -0.008], 0.038, 0.041, [[fa, 1]]],
      [[s * 0.735, 1.44, -0.005], 0.034, 0.038, [[fa, 0.6], [ha, 0.4]]],
    ], Y, Z, 16);
    // Glove: a cuff, a flat palm and grouped fingers, with a separate thumb.
    dark.loft([
      [[s * 0.7, 1.44, -0.006], 0.041, 0.045, [[fa, 0.7], [ha, 0.3]]],
      [[s * 0.74, 1.44, -0.005], 0.036, 0.042, [[ha, 1]]],
      [[s * 0.79, 1.438, 0.0], 0.026, 0.05, [[ha, 1]], 2.6],
      [[s * 0.84, 1.436, 0.0], 0.022, 0.049, [[ha, 1]], 2.8],
      [[s * 0.89, 1.43, 0.0], 0.018, 0.044, [[ha, 1]], 2.8],
      [[s * 0.93, 1.422, 0.0], 0.013, 0.034, [[ha, 1]], 2.6],
      [[s * 0.945, 1.418, 0.0], 0.004, 0.015, [[ha, 1]]],
    ], Y, Z, 14);
    dark.loft([
      [[s * 0.765, 1.436, 0.03], 0.016, 0.016, [[ha, 1]]],
      [[s * 0.8, 1.43, 0.066], 0.015, 0.015, [[ha, 1]]],
      [[s * 0.838, 1.424, 0.083], 0.011, 0.011, [[ha, 1]]],
      [[s * 0.852, 1.42, 0.086], 0.003, 0.003, [[ha, 1]]],
    ], Y, new Vector3(-s * 0.6, 0, 0.8), 10);

    suit.loft([
      [[s * 0.06, 0.96, 0], 0.06, 0.07, [[hips, 1]]],
      [[s * 0.085, 0.9, 0], 0.095, 0.112, [[hips, 0.6], [th, 0.4]]],
      [[s * 0.095, 0.8, 0.004], 0.092, 0.102, [[th, 1]]],
      [[s * 0.1, 0.66, 0.008], 0.078, 0.086, [[th, 1]]],
      [[s * 0.105, 0.55, 0.01], 0.064, 0.07, [[th, 0.8], [sh, 0.2]]],
      [[s * 0.105, 0.5, 0.01], 0.061, 0.067, [[th, 0.5], [sh, 0.5]]],
      [[s * 0.105, 0.44, 0.002], 0.058, 0.064, [[th, 0.1], [sh, 0.9]]],
      [[s * 0.105, 0.34, -0.012], 0.058, 0.066, [[sh, 1]]],
      [[s * 0.105, 0.2, -0.016], 0.045, 0.05, [[sh, 1]]],
      [[s * 0.105, 0.14, -0.018], 0.042, 0.045, [[sh, 1]]],
    ], X, Z, 18);
    sculptBoot(dark, dark, s, sh, fo, to);
  }

  sculptGear(shell, glass, dark, head, spine, chest);

  const parts = [
    ['suit', suit, suitMaterial('suit_main')],
    ['gear', dark, suitMaterial('gear')],
    ['helmet', shell, suitMaterial('helmet')],
    ['visor', glass, suitMaterial('visor')],
  ];
  root.updateMatrixWorld(true);
  const skeleton = new Skeleton(list);
  for (const [name, sculptor, mat] of parts) {
    const mesh = new SkinnedMesh(sculptor.geometry(), mat);
    mesh.name = name;
    root.add(mesh);
    mesh.bind(skeleton, mesh.matrixWorld);
  }
  return root;
}
