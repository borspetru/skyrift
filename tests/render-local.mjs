// Textures glued to moving things (space: 'local') must compile on their own and be lit exactly like world-space ones.
import { launch, openPage } from '../tools/browser.mjs';
const browser = await launch({ width: 640, height: 360 });
try {
  const page = await openPage(browser, 'http://localhost:5173/tests/render.html?hold=1&env=canyon&stage=1&cam=stage&nopilot=1');
  await page.waitForFunction('window.ready === true', { timeout: 110000 });
  const r = await page.evaluate(async () => {
    const Three = THREE3, scene = R.scene, M = R.materials, cam = R.camera;
    let mesh0; scene.traverse((o) => { if (!mesh0 && o.isMesh && o.material.isMeshStandardMaterial) mesh0 = o; });
    const geo = new Three.BoxGeometry(6, 6, 6, 1, 1, 1), out = {}, cv = document.createElement('canvas'); cv.width = 64; cv.height = 36; const c = cv.getContext('2d', { willReadFrequently: true });
    for (const [name, space, inst] of [['world', undefined, false], ['local', 'local', false], ['local instanced', 'local', true]]) {
      const mat = M.fromTextureSet({}, { triplanar: true, space, noise: 0, color: '#999999', roughness: 0.7, metalness: 0, cache: name });
      const pose = new Three.Matrix4().makeRotationFromEuler(new Three.Euler(0.7, 0.9, 0.3));
      let m; if (inst) { m = new Three.InstancedMesh(geo, mat, 1); m.setMatrixAt(0, pose); } else { m = new Three.Mesh(geo, mat); m.quaternion.setFromRotationMatrix(pose); }
      m.position.copy(cam.position).add(new Three.Vector3(0, -0.3, -11)); m.frustumCulled = false; scene.add(m);
      R.render(0, view); R.render(0, view); c.drawImage(R.canvas, 0, 0, 64, 36); out[name] = Array.from(c.getImageData(22, 8, 20, 20).data); m.removeFromParent();
    }
    const diff = (a, b) => out[a].reduce((n, x, i) => n + Math.abs(x - out[b][i]), 0) / out[a].length;
    return { local: diff('world', 'local'), instanced: diff('world', 'local instanced'), sum: out.world.reduce((a, b) => a + b) / out.world.length };
  });
  const errs = page.problems.filter((x) => !/favicon|404 \(Not/.test(x));
  console.log(JSON.stringify(r), errs.length ? errs[0].slice(0, 1200) : 'no shader errors'); process.exitCode = errs.length || r.local > 1.5 || r.instanced > 1.5 ? 1 : 0;
} finally { await browser.close(); }
