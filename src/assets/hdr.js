import { DataUtils } from 'three';
import { slicer } from './slices.js';

const MAX_HALF = 65504, HALF_ONE = DataUtils.toHalfFloat(1);
let table = null;

/** Half float for every pair of exponent and mantissa byte: 65536 entries once, instead of six million conversions per sky. */
function halves() {
  if (table) return table;
  table = new Uint16Array(65536);
  for (let e = 0; e < 256; e++) {
    const scale = Math.pow(2, e - 128) / 255;
    for (let m = 0; m < 256; m++) table[(e << 8) | m] = DataUtils.toHalfFloat(Math.min(m * scale, MAX_HALF));
  }
  return table;
}

/**
 * Reads a run-length encoded Radiance .hdr picture into half floats, a few scanlines at a time. The numbers are those of
 * three's HDRLoader, but row 0 is the bottom of the picture (as textures want it), so no flipping is needed at upload.
 * @param {ArrayBuffer} buffer
 * @returns {Promise<{width:number, height:number, data:Uint16Array}>}
 */
export async function readHdr(buffer) {
  const src = new Uint8Array(buffer), half = halves(), slice = slicer();
  let pos = 0;
  const line = () => { let s = ''; while (pos < src.length && src[pos] !== 10) s += String.fromCharCode(src[pos++]); pos++; return s; };
  if (!line().startsWith('#?')) throw new Error('not a Radiance picture');
  let size = null;
  while (pos < src.length && !(size = line().match(/^-Y (\d+) \+X (\d+)$/)));
  if (!size) throw new Error('picture size missing');
  const height = Number(size[1]), width = Number(size[2]);
  const data = new Uint16Array(width * height * 4), row = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    if (src[pos] !== 2 || src[pos + 1] !== 2 || ((src[pos + 2] << 8) | src[pos + 3]) !== width) throw new Error('unsupported scanline');
    pos += 4;
    for (let i = 0; i < row.length;) { // one channel after the other: runs of one value, or plain bytes
      let n = src[pos++];
      if (n > 128) { n -= 128; row.fill(src[pos++], i, i + n); } else { row.set(src.subarray(pos, pos + n), i); pos += n; }
      if (n === 0 || (i += n) > row.length) throw new Error('damaged scanline');
    }
    let o = (height - 1 - y) * width * 4;
    for (let x = 0; x < width; x++, o += 4) {
      const e = row[width * 3 + x] << 8;
      data[o] = half[e | row[x]]; data[o + 1] = half[e | row[width + x]]; data[o + 2] = half[e | row[width * 2 + x]]; data[o + 3] = HALF_ONE;
    }
    await slice();
  }
  return { width, height, data };
}
