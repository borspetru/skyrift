import * as THREE from 'three';
import { G } from './globals.js';

/**
 * Where it is dry. One look straight down on everything solid, taken when a course with rain or snow loads: the texture holds the
 * height of the topmost surface at each place, and weather below that height is hidden. Reading it costs one texture fetch per
 * drop. Moving machinery is left out, and what stands under an overhang stays dry however far below it is.
 */
const MAX_TEXELS = 4 << 20, MAX_SIDE = 4096, MARGIN = 90, BASE_DROP = 200;
const open = new THREE.DataTexture(new Uint8Array(4), 1, 1); open.needsUpdate = true;
G.skRoof.value = open;

export class Cover {
  constructor(webgl) {
    this.webgl = webgl; this.target = null; this.camera = new THREE.OrthographicCamera();
    this.material = new THREE.ShaderMaterial({
      name: 'cover', side: THREE.DoubleSide, depthTest: false, depthWrite: false, fog: false,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uMap: { value: G.skRoofMap.value }, uBase: G.skRoofBase },
      vertexShader: 'uniform vec4 uMap; uniform float uBase; varying float vH; void main() { vec3 w = (modelMatrix * vec4(position, 1.0)).xyz; vH = w.y - uBase; gl_Position = vec4((w.xz - uMap.xy) * uMap.zw * 2.0 - 1.0, 0.0, 1.0); }',
      fragmentShader: 'varying float vH; void main() { gl_FragColor = vec4(max(vH, 0.0)); }',
    });
  }

  /** @param {object|null} course CourseRuntime; null (or a course without colliders) means open sky everywhere */
  build(course) {
    this.clear();
    const statics = course?.collision?.statics, lines = [course?.path, ...(course?.shortcuts ?? []).map((s) => s.line), ...(course?.dares ?? []).map((s) => s.line)].filter((l) => l?.points?.length);
    if (!statics?.length || !lines.length) return;
    const box = new THREE.Box3();
    for (const l of lines) for (const p of l.points) box.expandByPoint(p);
    box.min.x -= MARGIN; box.min.z -= MARGIN; box.max.x += MARGIN; box.max.z += MARGIN;
    const w = box.max.x - box.min.x, h = box.max.z - box.min.z, texel = Math.max(0.5, Math.sqrt((w * h) / MAX_TEXELS), w / MAX_SIDE, h / MAX_SIDE);
    G.skRoofMap.value.set(box.min.x, box.min.z, 1 / w, 1 / h); G.skRoofBase.value = box.min.y - BASE_DROP;
    const t = this.target = new THREE.WebGLRenderTarget(Math.min(MAX_SIDE, Math.ceil(w / texel / 8) * 8), Math.min(MAX_SIDE, Math.ceil(h / texel)), { type: THREE.HalfFloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false });

    // Own buffers for the same arrays, so freeing them leaves geometry that is also drawn alone
    const scene = new THREE.Scene(), copies = new Map();
    scene.matrixWorldAutoUpdate = false;
    for (const s of statics) {
      if (s.box.max.x < box.min.x || s.box.min.x > box.max.x || s.box.max.z < box.min.z || s.box.min.z > box.max.z) continue;
      const g = s.bvh.geometry; let c = copies.get(g);
      if (!c) {
        const p = g.attributes.position; c = new THREE.BufferGeometry();
        c.setAttribute('position', p.isInterleavedBufferAttribute ? p.clone() : new THREE.BufferAttribute(p.array, p.itemSize, p.normalized));
        if (g.index) c.setIndex(new THREE.BufferAttribute(g.index.array, 1));
        copies.set(g, c);
      }
      const m = new THREE.Mesh(c, this.material); m.frustumCulled = false; m.matrixAutoUpdate = false; m.matrixWorld.copy(s.matrix); scene.add(m);
    }
    const { webgl } = this, before = webgl.getRenderTarget();
    webgl.setRenderTarget(t); webgl.clear(true, false, false); webgl.render(scene, this.camera); webgl.setRenderTarget(before);
    for (const c of copies.values()) c.dispose();
    webgl.renderLists.dispose();
    G.skRoof.value = t.texture;
    this.texel = texel;
  }

  clear() { this.target?.dispose(); this.target = null; G.skRoof.value = open; G.skRoofMap.value.set(0, 0, 0, 0); }
  dispose() { this.clear(); this.material.dispose(); }
}
