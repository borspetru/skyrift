import * as THREE from 'three';
import { loadCourse } from '../src/courses/CourseRuntime.js';
import { GuidePath, yawOf, pitchOf } from '../src/courses/route.js';
import { createFlightState } from '../src/flight/FlightModel.js';

const q = new URLSearchParams(location.search);
const canvas = document.getElementById('view'), info = document.getElementById('info');
const settings = { preset: q.get('preset') ?? 'high', shadows: 2, ao: true, reflections: true, volumetrics: true, motionBlur: false, motionBlurStrength: 0, bloom: true, sss: true, particles: 1, antialias: true, autoResolution: false, maxRenderScale: 1 };

/** Modules that may not exist yet; hidden from Vite so a missing one does not break this page. */
const optional = (url) => import(/* @vite-ignore */ url);

/** Enough of a renderer to look at geometry when the real one is missing. */
function basicRenderer() {
  const webgl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  webgl.toneMapping = THREE.ACESFilmicToneMapping;
  webgl.shadowMap.enabled = true;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, 1, 0.1, 6000);
  scene.background = new THREE.Color('#9cc8ea');
  scene.fog = new THREE.FogExp2('#b5d5ea', 0.00045);
  const sun = new THREE.DirectionalLight('#fff0d8', 3.2), sky = new THREE.HemisphereLight('#cfe6ff', '#8a9a70', 1.5);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -160, right: 160, top: 160, bottom: -160, far: 900 }); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.6;
  scene.add(sun, sun.target, sky);
  const resize = () => { webgl.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  resize();
  return {
    scene, camera, webgl, basic: true, stats: {}, resize, setCourse(c) { if (c) scene.add(c.group); }, async warmUp() {},
    render() { sun.target.position.copy(camera.position); sun.position.copy(camera.position).add(new THREE.Vector3(240, 380, 160)); webgl.render(scene, camera); this.stats.calls = webgl.info.render.calls; this.stats.triangles = webgl.info.render.triangles; },
  };
}

async function boot() {
  let renderer = null, assets = null;
  if (!q.has('basic')) {
    try {
      const { Renderer } = await optional('../src/render/Renderer.js');
      const { EventBus } = await import('../src/core/events.js');
      renderer = new Renderer({ canvas, getSettings: () => settings, bus: new EventBus() });
    } catch (err) { console.info('Using the basic renderer:', err.message); }
  }
  renderer ??= basicRenderer();
  try {
    const { AssetManager } = await optional('../src/assets/AssetManager.js');
    assets = new AssetManager({ renderer: renderer.webgl ?? renderer.renderer });
  } catch (err) { console.info('No asset manager yet:', err.message); }

  const t0 = performance.now();
  const course = await loadCourse(q.get('course') ?? 'cloud-gardens', {
    assets, materials: renderer.materials ?? null, fx: renderer.fx ?? null, quality: settings, onProgress: (p) => { info.textContent = `Loading ${(p * 100).toFixed(0)}%`; },
  });
  renderer.setCourse(course);
  await renderer.warmUp?.();
  const loadMs = performance.now() - t0;
  const line = q.has('shortcut') && course.shortcuts.length ? GuidePath.withShortcut(course.def.path, course.def.shortcuts[0].path) : course.path;

  let overlay = null;
  const showColliders = (on) => {
    if (on && !overlay) {
      overlay = new THREE.Group();
      const m = new THREE.MeshBasicMaterial({ color: '#ff2020', wireframe: true, transparent: true, opacity: 0.55, depthTest: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      for (const s of course.collision.statics) { const o = new THREE.Mesh(s.bvh.geometry, m); o.matrixAutoUpdate = false; o.matrix.copy(s.matrix); o.matrixWorldNeedsUpdate = true; overlay.add(o); }
      renderer.scene.add(overlay);
    }
    if (overlay) overlay.visible = on;
  };
  showColliders(q.get('collider') === '1');

  const { camera } = renderer, view = createFlightState();
  const state = { s: Number(q.get('s') ?? 0), t: 0, paused: q.has('still'), mode: q.get('cam') ?? 'path', yaw: course.start.yaw, pitch: -0.1 };
  const tan = new THREE.Vector3(), look = new THREE.Vector3(), keys = new Set();
  if (state.mode === 'free') camera.position.copy(course.start.pos).add(new THREE.Vector3(0, 4, 14));

  /** Roughly where the chase camera would be for a pilot at distance s. */
  const placeOnPath = (s) => {
    line.pointAt(s, view.pos); line.tangentAt(s, tan);
    view.vel.copy(tan).multiplyScalar(40); view.speed = 40; view.yaw = yawOf(tan); view.pitch = pitchOf(tan);
    view.quat.setFromEuler(new THREE.Euler(view.pitch, view.yaw, 0, 'YXZ'));
    camera.position.copy(view.pos).addScaledVector(tan, -8); camera.position.y += 2.6;
    line.pointAt(Math.min(line.length, s + 35), look);
    camera.lookAt(look);
    let i = 0; while (i < course.rings.length && line.project(course.rings[i].center) < s) i++;
    course.setRingProgress(i);
  };
  const draw = (dt) => { camera.updateMatrixWorld(); course.update(dt, state.t, camera); renderer.render(dt, view); };

  addEventListener('resize', () => renderer.resize?.());
  addEventListener('keydown', (e) => { keys.add(e.code); if (e.code === 'KeyC') showColliders(!overlay?.visible); if (e.code === 'Space') state.paused = !state.paused; });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('mousemove', (e) => { if (e.buttons && state.mode === 'free') { state.yaw -= e.movementX * 0.003; state.pitch -= e.movementY * 0.003; } });

  let last = performance.now(), manual = false;
  const times = [];
  const frame = (now) => {
    requestAnimationFrame(frame);
    if (manual) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    times.push(dt); if (times.length > 90) times.shift();
    if (!state.paused) state.t += dt;
    if (state.mode === 'free') {
      camera.rotation.set(state.pitch, state.yaw, 0, 'YXZ');
      const v = (keys.has('ShiftLeft') ? 180 : 45) * dt, k = (a, b) => (keys.has(a) ? 1 : 0) - (keys.has(b) ? 1 : 0);
      camera.position.add(new THREE.Vector3(k('KeyD', 'KeyA'), k('KeyE', 'KeyQ'), k('KeyS', 'KeyW')).applyQuaternion(camera.quaternion).multiplyScalar(v));
      view.pos.copy(camera.position);
    } else { if (!state.paused) state.s = (state.s + 40 * dt) % (line.length - 5); placeOnPath(state.s); }
    draw(dt);
    info.textContent = `${course.def.name}  s=${state.s.toFixed(0)}/${line.length.toFixed(0)}  ${(times.length / times.reduce((a, b) => a + b, 0)).toFixed(0)} fps\ncalls ${renderer.stats.calls}  tris ${((renderer.stats.triangles ?? 0) / 1e6).toFixed(2)}M  instances ${course.instancer.stats.drawn}/${course.instancer.stats.instances}`;
  };
  requestAnimationFrame(frame);

  // For the screenshot script.
  window.__view = {
    course, renderer, loadMs, showColliders, length: line.length,
    /** Draws one frame at s; returns the CPU milliseconds spent in course.update. */
    drawTimed(s) {
      placeOnPath(s); state.t += 1 / 60; camera.updateMatrixWorld();
      const t0 = performance.now(); course.update(1 / 60, state.t, camera); const cpu = performance.now() - t0;
      renderer.render(1 / 60, view);
      return cpu;
    },
    /** Flies along the line from s0 to s1 with the course logic running, so triggers fire; stays on the last frame. */
    async fly({ s0, s1, v = 45 }) {
      manual = true; info.style.display = 'none';
      if (s0 !== null) { state.s = s0; state.t = 0; course.reset?.(); }
      for (; state.s < s1; state.s += v / 60) {
        placeOnPath(state.s);
        for (let i = 0; i < 2; i++) { state.t += 1 / 120; course.step(1 / 120, state.t, view); }
        draw(1 / 60); await new Promise((r) => requestAnimationFrame(r));
      }
    },
    async shoot({ s = null, eye = null, target = null, t = 5 }) {
      manual = true; state.t = t; info.style.display = 'none';
      if (s !== null) placeOnPath(s);
      if (eye) { camera.position.set(...eye); camera.lookAt(...target); view.pos.set(...target); }
      for (let i = 0; i < 8; i++) { draw(1 / 60); await new Promise((r) => requestAnimationFrame(r)); }
      return { calls: renderer.stats.calls, triangles: renderer.stats.triangles, drawn: course.instancer.stats.drawn };
    },
  };
  window.__ready = true;
}
boot().catch((err) => { console.error(err); info.textContent = String(err.stack ?? err); window.__failed = String(err.stack ?? err); });
