import { CatmullRomCurve3, Vector3 } from 'three';

/** Heading and pitch of a direction, in the game's convention (yaw 0 looks down -Z, + is left). */
export const yawOf = (d) => Math.atan2(-d.x, -d.z);
export const pitchOf = (d) => Math.asin(Math.max(-1, Math.min(1, d.y / (Math.hypot(d.x, d.y, d.z) || 1))));

/** Unit vector for a yaw and pitch. */
export function directionOf(yaw, pitch, out = new Vector3()) {
  const c = Math.cos(pitch);
  return out.set(-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c);
}

/** A smooth line through points, resampled evenly so it can be followed by distance. */
export class GuidePath {
  /** @param {number[][]} points */
  constructor(points, spacing = 3) {
    const curve = new CatmullRomCurve3(points.map((p) => new Vector3(...p)), false, 'centripetal');
    curve.arcLengthDivisions = Math.max(200, points.length * 40);
    this.length = curve.getLength();
    const n = Math.max(2, Math.ceil(this.length / spacing));
    this.points = curve.getSpacedPoints(n);
    this.step = this.length / n;
    this.count = n + 1;
  }

  pointAt(s, out) {
    const f = Math.max(0, Math.min(this.count - 1.000001, s / this.step)), i = Math.floor(f);
    return out.lerpVectors(this.points[i], this.points[i + 1], f - i);
  }

  tangentAt(s, out) {
    const i = Math.max(0, Math.min(this.count - 2, Math.floor(s / this.step)));
    return out.subVectors(this.points[i + 1], this.points[i]).normalize();
  }

  /** Distance along the path of the point nearest to `pos`. Give a `hint` to search only near it. */
  project(pos, hint = null, window = 60) {
    let from = 0, to = this.count - 1;
    if (hint !== null) {
      from = Math.max(0, Math.floor((hint - window) / this.step));
      to = Math.min(this.count - 1, Math.ceil((hint + window) / this.step));
    }
    let best = Infinity, at = from;
    for (let i = from; i < to; i++) {
      const a = this.points[i], b = this.points[i + 1];
      const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
      const k = Math.max(0, Math.min(1, ((pos.x - a.x) * abx + (pos.y - a.y) * aby + (pos.z - a.z) * abz) /
        (abx * abx + aby * aby + abz * abz || 1)));
      const d = (a.x + abx * k - pos.x) ** 2 + (a.y + aby * k - pos.y) ** 2 + (a.z + abz * k - pos.z) ** 2;
      if (d < best) { best = d; at = i + k; }
    }
    this.lastDistance = Math.sqrt(best);
    return at * this.step;
  }

  distanceTo(pos) { this.project(pos); return this.lastDistance; }

  /** The main line with detours (shortcuts, dares) spliced in where each leaves and rejoins. They must not overlap. */
  static withDetours(path, detours, spacing = 25) {
    const main = new GuidePath(path), v = new Vector3(), out = [];
    const list = detours.map((d) => ({ d, a: main.project(v.set(...d[0])), b: main.project(v.set(...d.at(-1))) })).sort((x, y) => x.a - y.a);
    let s = 0;
    for (const { d, a, b } of list) {
      for (; s < a - spacing * 0.6; s += spacing) out.push(main.pointAt(s, v).toArray());
      out.push(...d);
      s = b + spacing;
    }
    for (; s < main.length - 1; s += spacing) out.push(main.pointAt(s, v).toArray());
    out.push(main.points.at(-1).toArray());
    return new GuidePath(out);
  }

  static withShortcut(path, shortcut) { return GuidePath.withDetours(path, [shortcut]); }
}

/**
 * Turns one list of waypoints into a CourseDef's `path` and `rings`. Rings always sit on the path and face along it.
 *
 *   buildRoute([
 *     [0, 500, 0],                                             // plain waypoint
 *     { at: [0, 480, -150], ring: { radius: 9 } },             // ring
 *     { at: [40, 460, -300], ring: { type: 'boost' } },
 *     { at: [0, 430, -450], ring: { checkpoint: true } },
 *   ])
 */
export function buildRoute(waypoints) {
  const list = waypoints.map((w) => (Array.isArray(w) ? { at: w } : w));
  const path = list.map((w) => w.at);
  const curve = new CatmullRomCurve3(path.map((p) => new Vector3(...p)), false, 'centripetal');
  const rings = [];
  list.forEach((w, i) => {
    if (!w.ring) return;
    const d = curve.getTangent(i / (list.length - 1));
    rings.push({
      pos: [...w.at], yaw: w.ring.yaw ?? yawOf(d), pitch: w.ring.pitch ?? pitchOf(d),
      radius: w.ring.radius ?? 9, type: w.ring.type ?? 'normal', checkpoint: !!w.ring.checkpoint, ...(w.ring.alt && { alt: w.ring.alt }),
    });
  });
  return { path, rings };
}
