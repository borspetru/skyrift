import * as THREE from 'three';
import { makeRT } from './fsq.js';
import { G, LAYER } from './globals.js';

const normal = new THREE.Vector3(), point = new THREE.Vector3(), view = new THREE.Vector3();
const look = new THREE.Vector3(), target = new THREE.Vector3(), rot = new THREE.Matrix4();
const plane = new THREE.Plane(), clip = new THREE.Vector4(), q = new THREE.Vector4();
const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), sphere = new THREE.Sphere();

/**
 * One planar reflection shared by every reflective surface. Each frame the most relevant visible surface
 * (nearest to the camera, weighted by size) gets a mirrored render at reduced resolution; the others fall
 * back to the environment map. The mirrored view draws only the world layer, with cheap shading.
 */
export class PlanarReflections {
  constructor(webgl, scene) {
    this.webgl = webgl; this.scene = scene;
    this.surfaces = new Set();
    this.camera = new THREE.PerspectiveCamera();
    this.camera.layers.set(LAYER.WORLD);
    this.camera.layers.enable(LAYER.MIRROR);
    this.matrix = new THREE.Matrix4();
    this.rt = null;
    this.scale = 0.5;
    this.enabled = true;
    this.active = null;
  }

  /** surface: { mesh, uniforms:{skRefl, skReflMat, skReflOpt} }; the mesh's local +Y is the mirror normal. */
  add(surface) { this.surfaces.add(surface); }
  remove(surface) { this.surfaces.delete(surface); if (this.active === surface) this.active = null; }

  resize(w, h) {
    const rw = Math.max(64, Math.round(w * this.scale)), rh = Math.max(36, Math.round(h * this.scale));
    if (!this.rt) this.rt = makeRT(rw, rh, { depthBuffer: true });
    else if (this.rt.width !== rw || this.rt.height !== rh) this.rt.setSize(rw, rh);
  }

  #pick(camera) {
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pv);
    let best = null, bestScore = 0;
    for (const s of this.surfaces) {
      const { mesh } = s;
      if (!mesh.visible || !mesh.parent) continue;
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      sphere.copy(mesh.geometry.boundingSphere).applyMatrix4(mesh.matrixWorld);
      if (!frustum.intersectsSphere(sphere)) continue;
      normal.setFromMatrixColumn(mesh.matrixWorld, 1).normalize();
      point.setFromMatrixPosition(mesh.matrixWorld);
      const above = view.copy(camera.position).sub(point).dot(normal);
      if (above <= 0.05) continue;
      const edge = Math.max(0, camera.position.distanceTo(sphere.center) - sphere.radius);
      const score = (sphere.radius / (sphere.radius + edge * 2 + above * 1.5)) * (s === this.active ? 1.25 : 1);
      if (score > bestScore) { bestScore = score; best = s; }
    }
    return best;
  }

  render(camera) {
    const pick = this.enabled && this.rt ? this.#pick(camera) : null;
    if (pick !== this.active) {
      if (this.active) this.active.uniforms.skReflOpt.value.x = 0;
      this.active = pick;
    }
    if (!pick) return false;
    const { mesh, uniforms } = pick, cam = this.camera;
    normal.setFromMatrixColumn(mesh.matrixWorld, 1).normalize();
    point.setFromMatrixPosition(mesh.matrixWorld);

    view.copy(point).sub(camera.position).reflect(normal).negate().add(point);
    rot.extractRotation(camera.matrixWorld);
    look.set(0, 0, -1).applyMatrix4(rot).add(camera.position);
    target.copy(point).sub(look).reflect(normal).negate().add(point);
    cam.position.copy(view);
    cam.up.set(0, 1, 0).applyMatrix4(rot).reflect(normal);
    cam.lookAt(target);
    cam.near = camera.near; cam.far = camera.far;
    cam.updateMatrixWorld();
    cam.projectionMatrix.copy(camera.projectionMatrix);

    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    uniforms.skReflMat.value.copy(this.matrix);

    // Oblique near plane: anything under the mirror is clipped (Lengyel)
    plane.setFromNormalAndCoplanarPoint(normal, point).applyMatrix4(cam.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant + 0.05);
    const P = cam.projectionMatrix, e = P.elements;
    q.x = (Math.sign(clip.x) + e[8]) / e[0]; q.y = (Math.sign(clip.y) + e[9]) / e[5];
    q.z = -1; q.w = (1 + e[10]) / e[14];
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w;
    cam.projectionMatrixInverse.copy(P).invert();

    const wasVisible = mesh.visible;
    mesh.visible = false;
    G.skReflecting.value = 1;
    this.webgl.setRenderTarget(this.rt);
    this.webgl.clear(true, true, false);
    this.webgl.render(this.scene, cam);
    G.skReflecting.value = 0;
    mesh.visible = wasVisible;
    uniforms.skRefl.value = this.rt.texture;
    uniforms.skReflOpt.value.x = 1;
    return true;
  }

  reset() { this.surfaces.clear(); this.active = null; }
  dispose() { this.rt?.dispose(); this.rt = null; }
}

export const reflectionUniforms = (distortion = 0.03, strength = 1, puddles = 0) => ({
  skRefl: { value: null },
  skReflMat: { value: new THREE.Matrix4() },
  skReflOpt: { value: new THREE.Vector4(0, distortion, strength, puddles) },
});
