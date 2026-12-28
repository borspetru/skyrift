import { Color, Group, Mesh, MeshBasicMaterial, TorusGeometry, Vector3 } from 'three';
import { directionOf } from './route.js';

/** Extra metres around a ring that still count, so a wingtip through the edge is not a miss. */
export const RING_MARGIN = 1.2;

/**
 * Where along a move p0 -> p1 the ring's disc was crossed, 0..1, or -1 if it was not. Works in either direction.
 * @param {{center:Vector3, normal:Vector3, radius:number}} ring
 */
export function ringCrossing(ring, p0, p1) {
  const { center: c, normal: n } = ring;
  const d0 = (p0.x - c.x) * n.x + (p0.y - c.y) * n.y + (p0.z - c.z) * n.z;
  const d1 = (p1.x - c.x) * n.x + (p1.y - c.y) * n.y + (p1.z - c.z) * n.z;
  if (d0 === d1 || (d0 > 0 && d1 > 0) || (d0 < 0 && d1 < 0)) return -1;
  if (d1 === 0) return -1; // counted by the next step, so a stop exactly on the disc is not counted twice
  const k = d0 / (d0 - d1);
  const x = p0.x + (p1.x - p0.x) * k - c.x, y = p0.y + (p1.y - p0.y) * k - c.y, z = p0.z + (p1.z - p0.z) * k - c.z;
  const r = ring.radius + RING_MARGIN;
  return x * x + y * y + z * z <= r * r ? k : -1;
}

export const passesRing = (ring, p0, p1) => ringCrossing(ring, p0, p1) >= 0;

const prepare = (r, index) => ({
  ...r, index, type: r.type ?? 'normal', checkpoint: !!r.checkpoint, yaw: r.yaw ?? 0, pitch: r.pitch ?? 0,
  center: new Vector3(...r.pos), normal: directionOf(r.yaw ?? 0, r.pitch ?? 0),
});

/**
 * Runtime rings: the def's data plus vectors ready for the pass test. A ring may have an `alt`: a second ring,
 * normally inside a shortcut, that counts as the same one.
 */
export function prepareRings(defs) {
  return defs.map((r, index) => {
    const ring = prepare(r, index);
    ring.alt = r.alt ? prepare({ radius: r.radius, type: r.type, ...r.alt, alternate: true }, index) : null;
    return ring;
  });
}

const COLORS = { normal: '#ffd23f', boost: '#36e2ff', finish: '#ff5d8f' };

/** Plain ring, used until the renderer's own `fx.createRing` exists and in the test page. */
function simpleRing({ radius, type }) {
  const material = new MeshBasicMaterial({ color: COLORS[type] ?? COLORS.normal, transparent: true, fog: false });
  const mesh = new Mesh(new TorusGeometry(radius, 0.35, 10, 64), material);
  const base = new Color(COLORS[type] ?? COLORS.normal);
  return {
    object3D: mesh,
    setState(s) { material.opacity = s === 'passed' ? 0.12 : 1; material.color.copy(base).multiplyScalar(s === 'next' ? 1.6 : 0.7); },
    update() {},
    dispose() { mesh.geometry.dispose(); material.dispose(); },
  };
}

const SHOWN_AHEAD = 5; // further rings are clutter, and not free to draw

/** Draws the rings of a course and shows which one is next. */
export class RingField {
  constructor(rings, fx) {
    this.group = new Group();
    this.group.name = 'rings';
    this.progress = -1;
    this.items = rings.flatMap((r) => (r.alt ? [r, r.alt] : [r])).map((r) => {
      const v = fx?.createRing?.({ radius: r.radius, type: r.type, checkpoint: r.checkpoint }) ?? simpleRing(r);
      v.object3D.position.copy(r.center);
      v.object3D.rotation.set(r.pitch, r.yaw, 0, 'YXZ');
      // The ring hides and shows itself; an outer group lets the course do the same without getting in its way.
      const holder = new Group();
      holder.add(v.object3D);
      this.group.add(holder);
      return { ring: v, holder, index: r.index };
    });
    this.setProgress(0);
  }

  setProgress(next) {
    if (next === this.progress) return;
    this.progress = next;
    for (const { ring, holder, index } of this.items) {
      ring.setState(index < next ? 'passed' : index === next ? 'next' : 'upcoming');
      holder.visible = index >= next - 1 && index <= next + SHOWN_AHEAD;
    }
  }

  update(dt, t, camera) { for (const { ring, holder } of this.items) if (holder.visible) ring.update?.(dt, t, camera); }

  dispose() { for (const { ring } of this.items) ring.dispose?.(); this.group.removeFromParent(); }
}
