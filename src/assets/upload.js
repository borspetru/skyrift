import { breathe } from './slices.js';

const PIECE = 128 * 2048; // pixels handed over at a time, about 1 MB
const BUDGET = 6;         // ms of copying before the browser gets a turn

/**
 * Sends pictures to the graphics card in thin strips, one texture after the other. Handing over a 2K texture at once blocks both
 * the page and the browser's graphics process, which freezes the loading screen; strips leave room to draw in between.
 */
export class Uploader {
  constructor(renderer) { this.renderer = renderer; this.last = Promise.resolve(); }

  /** Resolves when the texture is complete. It ends up exactly as after renderer.initTexture(). */
  upload(texture) {
    const job = this.last.then(() => this.#send(texture));
    this.last = job.catch(() => {});
    return job;
  }

  async #send(t) {
    const { renderer } = this, { state, properties } = renderer, gl = renderer.getContext();
    const levels = t.mipmaps.length ? t.mipmaps : [t.image], { onUpdate, generateMipmaps } = t;
    // three.js first makes an empty texture with the right format and filters
    t.onUpdate = null; t.source.dataReady = false;
    renderer.initTexture(t);
    t.source.dataReady = true; t.onUpdate = onUpdate;
    const handle = properties.get(t).__webglTexture;
    let start = performance.now();
    for (let level = 0; level < levels.length; level++) {
      const image = levels[level], { width, height } = image, rows = Math.max(1, Math.floor(PIECE / width));
      for (let y = 0; y < height; y += rows) {
        if (performance.now() - start > BUDGET) { await breathe(); start = performance.now(); }
        if (gl.isContextLost() || properties.get(t).__webglTexture !== handle) { t.needsUpdate = true; return; } // three.js will send all of it again
        state.activeTexture(gl.TEXTURE0);
        state.bindTexture(gl.TEXTURE_2D, handle);
        state.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        const n = Math.min(rows, height - y);
        if (image.data) { // half floats of a sky, row 0 at the bottom already
          state.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); state.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.texSubImage2D(gl.TEXTURE_2D, level, 0, y, width, n, gl.RGBA, gl.HALF_FLOAT, image.data, y * width * 4);
        } else {
          state.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
          gl.texSubImage2D(gl.TEXTURE_2D, level, 0, y, width, n, gl.RGBA, gl.UNSIGNED_BYTE, image);
          state.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
        }
      }
    }
    if (generateMipmaps) { state.bindTexture(gl.TEXTURE_2D, handle); gl.generateMipmap(gl.TEXTURE_2D); }
    state.unbindTexture();
    gl.flush();
    onUpdate?.(t);
    await breathe();
  }
}
