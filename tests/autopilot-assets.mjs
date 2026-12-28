// An AssetManager look-alike for Node: collision geometry only, read from the same files the browser uses.
import { loadCollider, modelInfo, modelSize } from '../src/assets/node-colliders.mjs';

/** Unknown ids throw, exactly like the real manager, so the course falls back to its stand-ins. */
export async function headlessAssets() {
  const models = new Map(), missing = new Set();
  return {
    missing,
    async load() {},
    model(id) {
      if (!models.has(id)) {
        try { modelInfo(id); } catch (err) { missing.add(id); throw err; }
        models.set(id, { lods: [], collider: loadCollider(id), size: modelSize(id) });
      }
      return models.get(id);
    },
    textureSet() { return null; },
    unload() {},
  };
}
