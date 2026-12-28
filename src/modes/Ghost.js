import { Quaternion, Vector3 } from 'three';

export const GHOST_HZ = 20;
const MAX_SECONDS = 600;

/** Records a run at 20 Hz into flat arrays. Decoded form: { hz, count, pos, quat, tuck }. */
export class GhostRecorder {
  constructor() {
    this.capacity = GHOST_HZ * 120;
    this.pos = new Float32Array(this.capacity * 3);
    this.quat = new Float32Array(this.capacity * 4);
    this.tuck = new Float32Array(this.capacity);
    this.count = 0;
  }

  reset() { this.count = 0; }

  /** Call every step with run time; stores a sample whenever one is due. */
  record(t, state) {
    if (t < this.count / GHOST_HZ - 1e-6 || this.count >= GHOST_HZ * MAX_SECONDS) return;
    if (this.count === this.capacity) this.#grow();
    const i = this.count++;
    state.pos.toArray(this.pos, i * 3);
    state.quat.toArray(this.quat, i * 4);
    this.tuck[i] = state.tuck;
  }

  #grow() {
    this.capacity *= 2;
    for (const k of ['pos', 'quat', 'tuck']) { const a = new Float32Array(this[k].length * 2); a.set(this[k]); this[k] = a; }
  }

  /** Copy of the recording, safe to keep. */
  data() {
    const n = this.count;
    return { hz: GHOST_HZ, count: n, pos: this.pos.slice(0, n * 3), quat: this.quat.slice(0, n * 4), tuck: this.tuck.slice(0, n) };
  }
}

/** Plays a recording back. `sample(t)` returns a reused { pos, quat, tuck }, or null once the ghost has finished. */
export class GhostPlayer {
  constructor(data) {
    this.data = data;
    this.out = { pos: new Vector3(), quat: new Quaternion(), tuck: 0 };
    this.b = new Quaternion();
  }

  static from(data) {
    const ok = data?.count > 1 && data.pos?.length >= data.count * 3 && data.quat?.length >= data.count * 4;
    return ok ? new GhostPlayer(data) : null;
  }

  get duration() { return (this.data.count - 1) / this.data.hz; }

  sample(t) {
    const { hz, count, pos, quat, tuck } = this.data;
    const f = Math.max(0, t * hz);
    if (f > count - 1) return null;
    const i = Math.min(count - 2, Math.floor(f)), k = f - i, o = this.out;
    const ax = pos[i * 3], ay = pos[i * 3 + 1], az = pos[i * 3 + 2];
    const dx = pos[i * 3 + 3] - ax, dy = pos[i * 3 + 4] - ay, dz = pos[i * 3 + 5] - az;
    // A respawn is a jump, not a very fast flight.
    const jump = dx * dx + dy * dy + dz * dz > (130 / hz) ** 2;
    const u = jump ? (k < 0.5 ? 0 : 1) : k;
    o.pos.set(ax + dx * u, ay + dy * u, az + dz * u);
    o.quat.fromArray(quat, i * 4).slerp(this.b.fromArray(quat, i * 4 + 4), u);
    o.tuck = tuck[i] + (tuck[i + 1] - tuck[i]) * u;
    return o;
  }
}
