import * as THREE from 'three';

/** Fullscreen triangle drawing shared by every post and texture-generation pass. */
const geometry = new THREE.BufferGeometry();
geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
export const fsTriangle = geometry;

const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const mesh = new THREE.Mesh(geometry, null);
mesh.frustumCulled = false;

export const FS_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export function fsMaterial(fragmentShader, uniforms = {}, extra = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: FS_VERT, fragmentShader, uniforms,
    depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending, ...extra,
  });
}

/** Draws a fullscreen material into `target` (null = canvas). Never clears. */
export function drawFS(webgl, material, target) {
  mesh.material = material;
  const autoClear = webgl.autoClear;
  webgl.autoClear = false;
  webgl.setRenderTarget(target);
  webgl.render(mesh, camera);
  webgl.autoClear = autoClear;
}

export function compileFS(webgl, material) {
  mesh.material = material;
  webgl.compile(mesh, camera);
}

export function makeRT(w, h, opts = {}) {
  return new THREE.WebGLRenderTarget(Math.max(1, w | 0), Math.max(1, h | 0), {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, colorSpace: THREE.NoColorSpace,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false, stencilBuffer: false, generateMipmaps: false, ...opts,
  });
}
