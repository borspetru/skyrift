// Trees of Cloud Gardens right up close and far away (zoomed in). node tests/render-trees.mjs <tag> [--without]  -> shots/render-trees-<tag>-<view>.jpg
import { launch, openPage } from '../tools/browser.mjs';
const tag = process.argv[2] ?? 'now', browser = await launch({ width: 1280, height: 720 });
try {
  const page = await openPage(browser, 'http://localhost:5173/tests/course.html?course=cloud-gardens&still');
  await page.waitForFunction('window.__ready || window.__failed', { timeout: 100000 });
  if (process.argv.includes('--without')) await page.evaluate(() => { // the same trees without the edge-on fade, for comparison
    for (const b of __view.course.instancer.batches) for (const l of b.lods) for (const { material: m } of l.meshes) {
      if (!m.alphaTest || m.userData.plain) continue;
      const own = m.onBeforeCompile; m.userData.plain = true; m.customProgramCacheKey = () => `plain${m.uuid}`; m.needsUpdate = true;
      m.onBeforeCompile = (s, r) => { own(s, r); s.fragmentShader = s.fragmentShader.replace(/diffuseColor\.a \*= mix\(smoothstep\(0\.10[^;]*;/, ''); };
    }
  });
  for (const [name, dist, up, fov] of [['close', 5, 0.5, 65], ['far', 330, 30, 7], ['far-above', 330, 190, 7]]) {
    await page.evaluate(async ({ dist, up, fov }) => {
      const v = __view, cam = v.renderer.camera, trees = v.course.instancer.batches.filter((b) => b.lods.some((l) => /^tree-gnarled/.test(l.meshes[0].name)));
      const P = cam.position.constructor, all = trees.flatMap((b) => Array.from({ length: b.n }, (_, i) => b.spheres.slice(i * 4, i * 4 + 4)));
      const clear = ([x, y, z, r]) => !v.course.collision.sweep(new P(x + dist * 0.8, y + up, z + dist * 0.6), new P(x + r * 1.3, y + 1 + (up * r * 1.3) / dist, z + r * 1), 0.5, 5);
      const [x, y, z, r] = (dist < 20 ? all : all.filter(clear))[0] ?? all[0];
      cam.fov = fov; cam.updateProjectionMatrix();
      const d = dist < 20 ? r * 0.75 + dist * 0.3 : dist;
      await v.shoot({ eye: [x + d * 0.8, y + up, z + d * 0.6], target: [x, y, z], t: 5 });
    }, { dist, up, fov });
    await page.screenshot({ path: `shots/render-trees-${tag}-${name}.jpg`, type: 'jpeg', quality: 86 });
  }
} finally { await browser.close(); }
