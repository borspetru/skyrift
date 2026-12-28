import { DynamicDrawUsage, IcosahedronGeometry, InstancedMesh, Matrix4, Quaternion, Vector3, Euler } from 'three';
import { createRng } from './noise.js';

/**
 * A column of rising air the player can see and use: dust climbing inside it and debris circling round it.
 * `lift` is the upward acceleration in m/s2; the glider settles at a climb of about lift / 1.2 on top of its own sink.
 *
 * @param {object} ctx  the build context of the course
 * @param {{pos:number[], radius:number, height:number, lift?:number, color?:string, debris?:{material, geometry?, count?:number, size?:number}, dust?:number, edge?:number}} o
 *        `pos` is the foot of the column; `dust` scales the number of dust puffs
 */
export function addUpdraft(ctx, { pos, radius, height, lift = 26, color = '#f1d3b4', debris = null, dust = 1, edge = 10 }) {
  ctx.addWind({ shape: { type: 'cylinder', pos: [pos[0], pos[1] + height / 2, pos[2]], radius, height }, accel: [0, lift, 0], edge });
  const rise = 16;
  ctx.fx.createParticles({ type: 'spray', pos, count: Math.round(46 * dust), life: height / rise, up: rise, gravity: 0, spread: radius * 0.8, out: 0.6, size: 3 + radius * 0.06, color });
  ctx.fx.createParticles({ type: 'spray', pos, count: Math.round(320 * dust), life: height / (rise * 1.7), up: rise * 1.7, gravity: 0, spread: radius * 0.92, out: 0.3, size: 0.2, color: '#f0c9a0' });
  if (!debris) return;
  const { material, geometry = new IcosahedronGeometry(0.6, 0).scale(1, 0.6, 1.3), count = 44, size = 1 } = debris, rng = createRng(Math.round(pos[0] * 3 + pos[2] * 7) >>> 0);
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.name = 'updraft-debris'; mesh.frustumCulled = false; mesh.castShadow = false;
  const bits = Array.from({ length: count }, () => ({ a: rng() * 6.28, r: radius * rng.range(0.45, 0.95), u: rng(), w: rng.range(0.7, 1.5), v: rng.range(0.05, 0.11), s: size * rng.range(0.4, 1.3), spin: rng.range(-3, 3) }));
  ctx.own?.(geometry);
  ctx.group.add(mesh);
  const m = new Matrix4(), p = new Vector3(), q = new Quaternion(), e = new Euler(), sc = new Vector3();
  ctx.onUpdate((dt, t, camera) => {
    mesh.visible = !camera || Math.hypot(camera.position.x - pos[0], camera.position.z - pos[2]) < 700;
    if (!mesh.visible) return;
    bits.forEach((b, i) => {
      const u = (((b.u + t * b.v) % 1) + 1) % 1, a = b.a + t * b.w, r = b.r * (0.75 + 0.35 * u);
      p.set(pos[0] + Math.cos(a) * r, pos[1] + u * height, pos[2] + Math.sin(a) * r);
      q.setFromEuler(e.set(t * b.spin, t * b.spin * 0.7, b.a));
      m.compose(p, q, sc.setScalar(b.s * Math.min(1, u * 12, (1 - u) * 8)));
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return mesh;
}
