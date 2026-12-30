const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
/** How much sideways distance counts against a candidate. */
const SIDEWAYS = 3;

/** Attaches behaviour to an element and makes it focusable. */
export function focusable(el, nav) {
  el.dataset.focus = nav.key ?? '';
  el.nav = nav;
  return el;
}

/**
 * Spatial focus for menus, driven by ui:nav/confirm and by the mouse.
 * nav options: { key, confirm(), adjust(dir) -> handled, focus(), disabled }.
 * Elements inside [data-group] are entered through the group's [data-entry] element when it has one.
 */
export class FocusNav {
  constructor({ sound }) {
    this.sound = sound;
    this.root = null;
    this.el = null;
    /** True while something else has the player's attention: the focus stays where it is. */
    this.locked = false;
    this.pointer = { x: -1, y: -1 };
    this.onMove = this.onMove.bind(this);
    this.onClick = this.onClick.bind(this);
  }

  setRoot(root) {
    if (this.root) {
      this.root.removeEventListener('pointermove', this.onMove);
      this.root.removeEventListener('click', this.onClick);
    }
    this.root = root;
    this.el = null;
    this.locked = false;
    if (!root) return;
    root.addEventListener('pointermove', this.onMove);
    root.addEventListener('click', this.onClick);
  }

  all() { return this.root ? [...this.root.querySelectorAll('[data-focus]')].filter((e) => e.getClientRects().length) : []; }

  byKey(key) { return key == null ? null : this.all().find((e) => e.dataset.focus === key) ?? null; }

  focus(el, { silent = false } = {}) {
    if (!el || el === this.el) return;
    this.el?.classList.remove('is-focus');
    this.el = el;
    el.classList.add('is-focus');
    const group = el.closest('[data-group]');
    if (group?.dataset.group === 'remember') {
      group.querySelector('[data-entry]')?.removeAttribute('data-entry');
      el.setAttribute('data-entry', '');
    }
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (!silent) this.sound('move');
    el.nav.focus?.();
  }

  // Only real movement counts, so a resting mouse cannot steal focus from a controller.
  onMove(e) {
    if (e.clientX === this.pointer.x && e.clientY === this.pointer.y) return;
    const first = this.pointer.x < 0;
    this.pointer.x = e.clientX; this.pointer.y = e.clientY;
    const el = e.target.closest?.('[data-focus]');
    if (el && !first && !this.locked) this.focus(el);
  }

  onClick(e) {
    const el = e.target.closest?.('[data-focus]');
    if (!el || e.target.closest('[data-own-click]')) return;
    this.focus(el, { silent: true });
    this.confirm();
  }

  confirm() {
    const nav = this.el?.nav;
    if (!nav || this.locked) return;
    if (nav.confirm) nav.confirm();
  }

  move(dir) {
    if (!DIRS[dir] || this.locked) return;
    if (!this.el || !this.root?.contains(this.el)) { this.focus(this.all()[0]); return; }
    if (this.el.nav.adjust?.(dir)) return;
    const next = this.find(dir);
    if (next) this.focus(next);
  }

  find(dir) {
    const [dx, dy] = DIRS[dir];
    const from = this.el.getBoundingClientRect();
    const others = this.all().filter((e) => e !== this.el);
    let best = null, bestScore = Infinity, wrap = null, wrapScore = Infinity;
    for (const el of others) {
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2 - (from.left + from.width / 2);
      const cy = r.top + r.height / 2 - (from.top + from.height / 2);
      const ahead = cx * dx + cy * dy;
      const overlap = dx
        ? Math.min(from.bottom, r.bottom) - Math.max(from.top, r.top)
        : Math.min(from.right, r.right) - Math.max(from.left, r.left);
      const side = Math.max(0, -overlap);
      const clear = dx ? (dx > 0 ? r.left >= from.right - 2 : r.right <= from.left + 2)
        : (dy > 0 ? r.top >= from.bottom - 2 : r.bottom <= from.top + 2);
      if (clear && ahead > 0) {
        // Off to the side is only acceptable when moving up or down.
        if (dx && side > 0) continue;
        const score = ahead + side * SIDEWAYS + (dx ? Math.abs(cy) : Math.abs(cx)) * 0.2;
        if (score < bestScore) { bestScore = score; best = el; }
      } else if (ahead < 0 && overlap > 0) {
        const score = ahead * 10 + (dx ? Math.abs(cy) : Math.abs(cx));
        if (score < wrapScore) { wrapScore = score; wrap = el; }
      }
    }
    const next = best ?? wrap;
    if (!next) return null;
    const group = next.closest('[data-group]');
    if (group && !group.contains(this.el)) return group.querySelector('[data-entry][data-focus]') ?? next;
    return next;
  }
}
