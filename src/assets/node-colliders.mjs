// Collider access for Node (headless autopilot). Reads the same files as the browser, so both see identical geometry.
import fs from 'node:fs';
import * as THREE from 'three';

const DIR = new URL('../../public/assets/', import.meta.url);
let manifest = null;
const entry = (id) => {
  manifest ??= JSON.parse(fs.readFileSync(new URL('manifest.json', DIR), 'utf8'));
  const e = manifest.models[id];
  if (!e) throw new Error(`Unknown model: ${id}`);
  return e;
};

/** @returns {THREE.BufferGeometry|null} indexed collider in model space; null for models without one (plants). */
export function loadCollider(id) {
  const e = entry(id);
  if (!e.collider) return null;
  const f = fs.readFileSync(new URL(e.collider, DIR)); const b = f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength);
  const [nv, ni] = new Uint32Array(b, 0, 2); const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(b.slice(8, 8 + nv * 12)), 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(b.slice(8 + nv * 12, 8 + nv * 12 + ni * 4)), 1));
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

/** @returns {THREE.Vector3} size in metres at scale 1. */
export const modelSize = (id) => new THREE.Vector3(...entry(id).size);
/** Full manifest record (min, max, pivot, lodDistances, oneSided...). */
export const modelInfo = (id) => entry(id);
