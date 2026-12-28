/**
 * Narrow-phase maths for CollisionWorld: a moving sphere against triangles, and distances to simple shapes.
 * Everything works on plain numbers and writes into preallocated objects, so nothing is allocated per step.
 */

/** Earliest contact found so far. `t` is a fraction of the sweep, 0..1. */
export const createHit = () => ({ t: 2, nx: 0, ny: 1, nz: 0, px: 0, py: 0, pz: 0 });

/** Closest point result. */
export const cp = { x: 0, y: 0, z: 0 };

/** Closest point on triangle abc to p, written to `cp`. Returns the squared distance. (Ericson, RTCD 5.1.5) */
export function closestOnTriangle(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  let qx, qy, qz;
  done: {
    if (d1 <= 0 && d2 <= 0) { qx = ax; qy = ay; qz = az; break done; }
    const bpx = px - bx, bpy = py - by, bpz = pz - bz;
    const d3 = abx * bpx + aby * bpy + abz * bpz;
    const d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) { qx = bx; qy = by; qz = bz; break done; }
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) {
      const v = d1 / (d1 - d3 || 1);
      qx = ax + v * abx; qy = ay + v * aby; qz = az + v * abz; break done;
    }
    const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
    const d5 = abx * cpx + aby * cpy + abz * cpz;
    const d6 = acx * cpx + acy * cpy + acz * cpz;
    if (d6 >= 0 && d5 <= d6) { qx = cx; qy = cy; qz = cz; break done; }
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) {
      const w = d2 / (d2 - d6 || 1);
      qx = ax + w * acx; qy = ay + w * acy; qz = az + w * acz; break done;
    }
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      const w = (d4 - d3) / ((d4 - d3) + (d5 - d6) || 1);
      qx = bx + w * (cx - bx); qy = by + w * (cy - by); qz = bz + w * (cz - bz); break done;
    }
    const k = 1 / (va + vb + vc), v = vb * k, w = vc * k;
    qx = ax + abx * v + acx * w; qy = ay + aby * v + acy * w; qz = az + abz * v + acz * w;
  }
  cp.x = qx; cp.y = qy; cp.z = qz;
  const ex = px - qx, ey = py - qy, ez = pz - qz;
  return ex * ex + ey * ey + ez * ez;
}

function setHit(hit, t, qx, qy, qz, sx, sy, sz) {
  let nx = sx - qx, ny = sy - qy, nz = sz - qz;
  const l = Math.hypot(nx, ny, nz);
  if (l < 1e-9) return false;
  hit.t = t; hit.nx = nx / l; hit.ny = ny / l; hit.nz = nz / l; hit.px = qx; hit.py = qy; hit.pz = qz;
  return true;
}

function sweepVertex(ox, oy, oz, dx, dy, dz, dd, r2, ax, ay, az, hit) {
  const mx = ox - ax, my = oy - ay, mz = oz - az;
  const b = mx * dx + my * dy + mz * dz;
  if (b >= 0) return;
  const c = mx * mx + my * my + mz * mz - r2;
  const disc = b * b - dd * c;
  if (disc < 0) return;
  const t = (-b - Math.sqrt(disc)) / dd;
  if (t >= 0 && t <= 1 && t < hit.t) setHit(hit, t, ax, ay, az, ox + dx * t, oy + dy * t, oz + dz * t);
}

function sweepEdge(ox, oy, oz, dx, dy, dz, dd, r2, ax, ay, az, bx, by, bz, hit) {
  const ex = bx - ax, ey = by - ay, ez = bz - az;
  const mx = ox - ax, my = oy - ay, mz = oz - az;
  const ee = ex * ex + ey * ey + ez * ez, ed = ex * dx + ey * dy + ez * dz, em = ex * mx + ey * my + ez * mz;
  const A = ee * dd - ed * ed;
  if (A < 1e-12) return;
  const B = ee * (mx * dx + my * dy + mz * dz) - em * ed;
  const C = ee * (mx * mx + my * my + mz * mz - r2) - em * em;
  const disc = B * B - A * C;
  if (disc < 0) return;
  const t = (-B - Math.sqrt(disc)) / A;
  if (t < 0 || t > 1 || t >= hit.t) return;
  const y = (em + t * ed) / ee;
  if (y < 0 || y > 1) return;
  setHit(hit, t, ax + ex * y, ay + ey * y, az + ez * y, ox + dx * t, oy + dy * t, oz + dz * t);
}

/**
 * Exact test of a sphere of radius r moving from o to o+d against a two-sided triangle.
 * Updates `hit` when this contact is earlier. A sphere that already overlaps and moves inwards hits at t = 0.
 */
export function sweepTriangle(ox, oy, oz, dx, dy, dz, r, ax, ay, az, bx, by, bz, cx, cy, cz, hit) {
  const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const nl = Math.hypot(nx, ny, nz);
  if (nl < 1e-12) return;
  nx /= nl; ny /= nl; nz /= nl;
  let dist = nx * (ox - ax) + ny * (oy - ay) + nz * (oz - az);
  if (dist < 0) { dist = -dist; nx = -nx; ny = -ny; nz = -nz; }
  const dn = nx * dx + ny * dy + nz * dz;
  if (dist > r && dist + dn > r) return;

  if (dist <= r) {
    if (closestOnTriangle(ox, oy, oz, ax, ay, az, bx, by, bz, cx, cy, cz) <= r * r) {
      const qx = cp.x, qy = cp.y, qz = cp.z;
      let hx = ox - qx, hy = oy - qy, hz = oz - qz;
      const hl = Math.hypot(hx, hy, hz);
      if (hl < 1e-7) { hx = nx; hy = ny; hz = nz; } else { hx /= hl; hy /= hl; hz /= hl; }
      if (hx * dx + hy * dy + hz * dz <= 0) {
        // Several overlaps can tie at 0; keep the deepest one so the push-out direction is stable.
        if (hit.t > 0 || (hit.depth ?? 0) < r - hl) {
          hit.t = 0; hit.depth = r - hl;
          hit.nx = hx; hit.ny = hy; hit.nz = hz; hit.px = qx; hit.py = qy; hit.pz = qz;
        }
      }
      return;
    }
  } else if (dn < 0) {
    const t = (r - dist) / dn;
    if (t >= hit.t) return; // nothing on this triangle can be touched sooner than its plane
    const qx = ox + dx * t - nx * r, qy = oy + dy * t - ny * r, qz = oz + dz * t - nz * r;
    if (closestOnTriangle(qx, qy, qz, ax, ay, az, bx, by, bz, cx, cy, cz) < 1e-10) {
      hit.t = t; hit.nx = nx; hit.ny = ny; hit.nz = nz; hit.px = qx; hit.py = qy; hit.pz = qz;
      return;
    }
  }
  const dd = dx * dx + dy * dy + dz * dz, r2 = r * r;
  if (dd < 1e-18) return;
  sweepEdge(ox, oy, oz, dx, dy, dz, dd, r2, ax, ay, az, bx, by, bz, hit);
  sweepEdge(ox, oy, oz, dx, dy, dz, dd, r2, bx, by, bz, cx, cy, cz, hit);
  sweepEdge(ox, oy, oz, dx, dy, dz, dd, r2, cx, cy, cz, ax, ay, az, hit);
  sweepVertex(ox, oy, oz, dx, dy, dz, dd, r2, ax, ay, az, hit);
  sweepVertex(ox, oy, oz, dx, dy, dz, dd, r2, bx, by, bz, hit);
  sweepVertex(ox, oy, oz, dx, dy, dz, dd, r2, cx, cy, cz, hit);
}

/** Gradient of the last `shapeDistance` call (unit, pointing away from the shape). */
export const grd = { x: 0, y: 1, z: 0 };

/**
 * Signed distance from a point (in the shape's own frame) to an analytic shape; negative inside.
 * Shapes: sphere {radius}, box {half:[x,y,z]}, capsule {radius, halfHeight} along Y,
 * compound {parts:[{shape, pos, inv}]} as prepared by `prepareShape`.
 */
export function shapeDistance(shape, x, y, z) {
  switch (shape.type) {
    case 'sphere': return roundTo(x, y, z, shape.radius);
    case 'capsule': {
      const h = shape.halfHeight;
      return roundTo(x, y - Math.max(-h, Math.min(h, y)), z, shape.radius);
    }
    case 'box': {
      const h = shape.half;
      const qx = Math.abs(x) - h[0], qy = Math.abs(y) - h[1], qz = Math.abs(z) - h[2];
      const sx = x < 0 ? -1 : 1, sy = y < 0 ? -1 : 1, sz = z < 0 ? -1 : 1;
      if (qx <= 0 && qy <= 0 && qz <= 0) {
        if (qx >= qy && qx >= qz) { grd.x = sx; grd.y = 0; grd.z = 0; return qx; }
        if (qy >= qz) { grd.x = 0; grd.y = sy; grd.z = 0; return qy; }
        grd.x = 0; grd.y = 0; grd.z = sz; return qz;
      }
      return roundTo(sx * Math.max(qx, 0), sy * Math.max(qy, 0), sz * Math.max(qz, 0), 0);
    }
    case 'compound': {
      let best = Infinity, gx = 0, gy = 1, gz = 0;
      for (const part of shape.parts) {
        const e = part.inv;
        const d = shapeDistance(part.shape,
          e[0] * x + e[4] * y + e[8] * z + e[12],
          e[1] * x + e[5] * y + e[9] * z + e[13],
          e[2] * x + e[6] * y + e[10] * z + e[14]);
        if (d < best) {
          best = d; // rotate the gradient back with the transpose of the inverse rotation
          gx = e[0] * grd.x + e[1] * grd.y + e[2] * grd.z;
          gy = e[4] * grd.x + e[5] * grd.y + e[6] * grd.z;
          gz = e[8] * grd.x + e[9] * grd.y + e[10] * grd.z;
        }
      }
      grd.x = gx; grd.y = gy; grd.z = gz;
      return best;
    }
    default: throw new Error(`Unknown shape type "${shape.type}"`);
  }
}

function roundTo(x, y, z, radius) {
  const l = Math.hypot(x, y, z);
  if (l < 1e-9) { grd.x = 0; grd.y = 1; grd.z = 0; } else { grd.x = x / l; grd.y = y / l; grd.z = z / l; }
  return l - radius;
}

const SKIN = 1e-3;

/** Moving sphere against an analytic shape, both in the shape's frame. Steps by the free distance, so it cannot skip over anything. */
export function sweepShape(shape, ox, oy, oz, dx, dy, dz, r, hit) {
  const len = Math.hypot(dx, dy, dz);
  const ix = len > 0 ? dx / len : 0, iy = len > 0 ? dy / len : 0, iz = len > 0 ? dz / len : 0;
  let s = 0;
  for (let i = 0; i < 160; i++) {
    const x = ox + ix * s, y = oy + iy * s, z = oz + iz * s;
    const d = shapeDistance(shape, x, y, z) - r;
    if (d <= SKIN || i === 159) {
      const separating = grd.x * ix + grd.y * iy + grd.z * iz > 0;
      if (separating) { if (d > 0 || s > 0) s += SKIN * 2; else return; if (s >= len) return; continue; }
      const t = len > 0 ? Math.min(1, s / len) : 0;
      if (t < hit.t) {
        hit.t = t; hit.nx = grd.x; hit.ny = grd.y; hit.nz = grd.z;
        hit.px = x - grd.x * (d + r); hit.py = y - grd.y * (d + r); hit.pz = z - grd.z * (d + r);
      }
      return;
    }
    s += d;
    if (s >= len) return;
  }
}
