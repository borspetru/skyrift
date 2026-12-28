const AFTER_EXIT = 400; // ms in which an Esc press still belongs to leaving full screen
const SAME_PRESS = 200; // from the key to ui:back, even on a slow frame

/**
 * Full screen through the browser. It also counts F11, which the page can see but not switch off.
 *
 * Esc is shared with "back" and "pause". Where the browser supports keyboard lock, a tap of Esc goes to the game
 * and holding it leaves full screen. Elsewhere a tap leaves full screen, and `takesEscape` tells the menus to ignore it.
 */
export class Fullscreen {
  constructor(onChange) {
    this.locked = false;
    this.ignoreUntil = 0;
    this.escAt = -Infinity;
    this.wasOn = false;
    this.leaving = false;
    this.media = matchMedia('(display-mode: fullscreen)');
    const changed = () => onChange(this.on);
    this.media.addEventListener('change', changed);
    document.addEventListener('fullscreenchange', () => {
      const on = !!document.fullscreenElement;
      if (this.wasOn && !on) {
        if (!this.leaving) this.ignoreUntil = performance.now() + AFTER_EXIT;
        this.locked = false;
        navigator.keyboard?.unlock?.();
      }
      this.wasOn = on;
      this.leaving = false;
      changed();
    });
    // Runs before the InputManager's own listener, so the time is known when ui:back arrives.
    addEventListener('keydown', (e) => { if (e.code === 'Escape') this.escAt = performance.now(); }, true);
  }

  get on() { return !!document.fullscreenElement || this.media.matches; }

  /** True when the Esc press now being handled belongs to the browser, not the menus. */
  get takesEscape() {
    const now = performance.now();
    if (now - this.escAt > SAME_PRESS) return false;
    return now < this.ignoreUntil || (!!document.fullscreenElement && !this.locked);
  }

  /** @returns {Promise<boolean>} false when the browser refused */
  async set(on) {
    try {
      if (!on) {
        if (!document.fullscreenElement) return !this.on; // started with F11: only F11 can end it
        this.leaving = true;
        await document.exitFullscreen();
        return true;
      }
      // Asking without a recent key press or click would only log an error.
      if (navigator.userActivation && !navigator.userActivation.isActive) return false;
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      await navigator.keyboard?.lock?.(['Escape']).then(() => { this.locked = !!document.fullscreenElement; }, () => {});
      return true;
    } catch {
      this.leaving = false;
      return false;
    }
  }
}
