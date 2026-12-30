// The time-sliced sky reader must give exactly the numbers of three's own loader, upside down (row 0 at the bottom).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { readHdr } from '../src/assets/hdr.js';

test('sky picture: same half floats as HDRLoader, bottom row first', async () => {
  const file = readFileSync(new URL('../public/assets/hdri/sky-neon-city.hdr', import.meta.url));
  const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.length);
  const want = new HDRLoader().parse(bytes), got = await readHdr(bytes), row = want.width * 4;
  assert.deepEqual([got.width, got.height], [want.width, want.height]);
  let wrong = 0;
  for (let y = 0; y < want.height; y++) for (let i = 0; i < row; i++) if (want.data[y * row + i] !== got.data[(want.height - 1 - y) * row + i]) wrong++;
  assert.equal(wrong, 0);
});

test('sky picture: a damaged file is refused, not drawn', async () => {
  await assert.rejects(readHdr(new TextEncoder().encode('hello').buffer));
  await assert.rejects(readHdr(new TextEncoder().encode('#?RADIANCE\n\n-Y 2 +X 8\n\x01\x02').buffer));
});
