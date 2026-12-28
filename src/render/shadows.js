import * as THREE from 'three';

/** Per level: view distance covered by each cascade, map size, and how many frames between updates. */
const LEVELS = {
  0: null,
  1: { splits: [30, 170], size: 1024, period: [1, 2] },
  2: { splits: [24, 95, 420], size: 2048, period: [1, 2, 4] },
  3: { splits: [28, 120, 600], size: 3072, period: [1, 1, 2] },
};
const PULL_BACK = 450; // casters this far towards the sun still throw shadows into view

const right = new THREE.Vector3(), up = new THREE.Vector3(), dir = new THREE.Vector3();
const centre = new THREE.Vector3(), forward = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Cascaded shadow maps for the sun. Each cascade is a DirectionalLight whose map is fitted to a bounding
 * sphere of its frustum slice and snapped to whole texels, so edges do not crawl while flying. Distant
 * cascades refresh less often; lookups always use the matrix the map was drawn with, so that is invisible.
 */
export class SunShadows {
  constructor(scene) {
    this.sunDir = new THREE.Vector3(0.3, 0.8, 0.4).normalize();
    this.frame = 0;
    this.level = -1;
    this.lights = [0, 1, 2].map((i) => {
      const light = new THREE.DirectionalLight(0xffffff, 1);
      light.name = `sun${i}`;
      light.shadow.autoUpdate = false;
      light.shadow.radius = 1;
      light.layers.enableAll();
      scene.add(light, light.target);
      return light;
    });
  }

  setLevel(level) {
    if (level === this.level) return;
    this.level = level;
    const cfg = this.cfg = LEVELS[level];
    this.lights.forEach((light, i) => {
      const on = !!cfg && i < cfg.splits.length;
      light.castShadow = on;
      light.visible = on || i === 0;
      if (light.shadow.map) { light.shadow.map.depthTexture?.dispose(); light.shadow.map.dispose(); light.shadow.map = null; }
      if (on) light.shadow.mapSize.set(cfg.size, cfg.size);
      light.shadow.fresh = true;
    });
  }

  setSun(direction, color, intensity) {
    this.sunDir.copy(direction).normalize();
    if (this.sunDir.y > 0.996) { this.sunDir.x += 0.08; this.sunDir.normalize(); } // keep the light's up axis defined
    for (const light of this.lights) {
      light.color.copy(color);
      light.intensity = intensity;
      light.shadow.fresh = true;
      light.position.copy(this.sunDir).multiplyScalar(1000);
      light.target.position.set(0, 0, 0);
      light.updateMatrixWorld(); light.target.updateMatrixWorld();
    }
  }

  /** Forces every cascade to be redrawn (after teleports and course changes). */
  invalidate() { for (const l of this.lights) l.shadow.fresh = true; }

  /** Fits the cascades that are due this frame. Call before the main render. Returns true if any will draw. */
  update(camera) {
    const cfg = this.cfg;
    if (!cfg) return false;
    this.frame++;
    dir.copy(this.sunDir);
    right.crossVectors(UP, dir).normalize();
    up.crossVectors(dir, right).normalize();
    camera.getWorldDirection(forward);
    // Quantised so that speed-dependent FOV changes do not rescale the maps every frame.
    const tanV = Math.tan(THREE.MathUtils.degToRad(Math.ceil(camera.fov / 10) * 10) / 2);
    const k2 = tanV * tanV * (1 + camera.aspect * camera.aspect);
    let any = false;
    for (let i = 0; i < cfg.splits.length; i++) {
      const light = this.lights[i], shadow = light.shadow;
      if (!shadow.fresh && (this.frame + i) % cfg.period[i] !== 0) continue;
      const near = i === 0 ? 0 : cfg.splits[i - 1] * 0.75, far = cfg.splits[i];
      // Smallest sphere around the frustum slice
      const zc = Math.min(far, 0.5 * (near + far) * (1 + k2));
      const radius = Math.ceil(Math.sqrt((far - zc) ** 2 + far * far * k2));
      centre.copy(camera.position).addScaledVector(forward, zc);
      const texel = (2 * radius) / cfg.size;
      const x = Math.round(centre.dot(right) / texel) * texel;
      const y = Math.round(centre.dot(up) / texel) * texel;
      const z = Math.round(centre.dot(dir) / 4) * 4;
      centre.set(0, 0, 0).addScaledVector(right, x).addScaledVector(up, y).addScaledVector(dir, z);
      light.target.position.copy(centre);
      light.position.copy(centre).addScaledVector(dir, radius + PULL_BACK);
      light.updateMatrixWorld(); light.target.updateMatrixWorld();
      const cam = shadow.camera;
      if (cam.right !== radius || cam.far !== 2 * radius + PULL_BACK) {
        cam.left = cam.bottom = -radius; cam.right = cam.top = radius;
        cam.near = 0; cam.far = 2 * radius + PULL_BACK;
        cam.updateProjectionMatrix();
      }
      shadow.normalBias = texel * 1.6;
      shadow.bias = -(texel * 1.2) / cam.far;
      shadow.needsUpdate = true;
      shadow.fresh = false;
      any = true;
    }
    return any;
  }
}
