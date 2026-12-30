// Small flyable scene for the pilot, camera and controls. Fly it by hand, or drive it with window.sim from a test.
import * as THREE from 'three';
import { FlightModel, createFlightState, copyFlightState, interpolateFlightState, setOrientation } from '../src/flight/FlightModel.js';
import { InputManager } from '../src/flight/InputManager.js';
import { CameraRig } from '../src/flight/CameraRig.js';
import { Pilot } from '../src/flight/Pilot.js';
import { EventBus } from '../src/core/events.js';
import { FIXED_DT, MAX_FRAME_DT } from '../src/core/constants.js';

const params = new URLSearchParams(location.search);
const manual = params.has('manual');       // the test advances time itself
const settings = { sensitivity: 1, invertY: false, rumble: 1, mouseSteer: true, cameraShake: 0.7 };
const canvas = document.getElementById('view'), hud = document.getElementById('hud');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#8fbce0');
scene.fog = new THREE.Fog('#a9cbe6', 200, 1800);
const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 4000);
camera.layers.enable(1); // LAYER.FX: the wingtip trails
scene.add(new THREE.HemisphereLight('#cfe6ff', '#6d6a55', 1.6));
const sun = new THREE.DirectionalLight('#fff1d8', 3.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 40 });
sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);

// Ground grid and pillars give a sense of speed and height.
const grid = new THREE.GridHelper(12000, 240, '#4c6b52', '#5f8566');
const ground = new THREE.Mesh(new THREE.PlaneGeometry(12000, 12000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#6f9470', roughness: 1 }));
ground.position.y = -0.5;
scene.add(grid, ground);
const pillars = new THREE.InstancedMesh(new THREE.CylinderGeometry(4, 5, 260, 12), new THREE.MeshStandardMaterial({ color: '#b98f6a', roughness: 0.9 }), 260);
const m = new THREE.Matrix4();
for (let i = 0; i < 260; i++) m.makeTranslation(((i * 97) % 40 - 20) * 34 + 17, 130, -((i * 53) % 260) * 24 - 60), pillars.setMatrixAt(i, m);
scene.add(pillars);

let assets = null, materials = null;
if (params.has('assets')) {
  const { AssetManager } = await import(/* @vite-ignore */ new URL('/src/assets/AssetManager.js', location.href).href);
  assets = new AssetManager({ renderer });
  await assets.load(['pilot'], () => {});
}

// ?raw=<url>: try the pilot code on an unprocessed character file.
if (params.has('raw')) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().loadAsync(params.get('raw'));
  assets = { gltf: () => gltf };
}

const bus = new EventBus();
const input = new InputManager({ bus, element: canvas, getSettings: () => settings });
const flight = new FlightModel();
const rig = new CameraRig(camera, { getSettings: () => settings });
const pilot = new Pilot({ assets, materials });
scene.add(pilot.object3D);
const ghost = pilot.createGhost();
ghost.setVisible(false);
scene.add(ghost.object3D);

const events = [];
for (const name of ['input:pause', 'input:restart', 'input:respawn', 'input:camera', 'input:device', 'ui:nav', 'ui:confirm', 'ui:back', 'ui:tab']) {
  bus.on(name, (data) => events.push({ name, data }));
}
const prev = createFlightState(), curr = createFlightState(), view = createFlightState();
let acc = 0, paused = false, override = null, orbit = null, trick = null;
/** Plays a trick as the game would: `sim.trick('backflip')`. Flight time drives it. */
function startTrick(id, dir = 1) { trick = { id, time: 0, duration: { backflip: 1.15, twist: 0.8 }[id], dir }; }

function reset(o = {}) {
  flight.reset({ pos: [0, 900, 0], yaw: 0, ...o });
  flight.copyState(curr); copyFlightState(curr, prev); copyFlightState(curr, view);
  acc = 0;
  rig.snap(view);
}
bus.on('input:restart', () => reset());
bus.on('input:respawn', () => reset());
bus.on('input:camera', () => { rig.toggle(); pilot.setFirstPerson(rig.mode === 'first'); });
bus.on('input:pause', () => { paused = true; input.setContext('menu'); });
const resume = () => { paused = false; input.setContext('game'); };
bus.on('ui:confirm', () => { if (paused && !manual) resume(); });
bus.on('ui:back', () => { if (paused && !manual) resume(); });

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

function tick(dt) {
  input.update(dt);
  const state = override ? { ...input.state, ...override } : input.state;
  if (!paused) {
    acc += dt;
    while (acc >= FIXED_DT - 1e-9) {
      copyFlightState(curr, prev);
      flight.step(FIXED_DT, state);
      flight.copyState(curr);
      acc -= FIXED_DT;
    }
    interpolateFlightState(prev, curr, Math.max(0, acc / FIXED_DT), view);
    if (trick && (trick.time += dt) >= trick.duration) trick = null;
    pilot.setTrick(trick); rig.setTrick?.(trick);
    pilot.update(dt, view);
    rig.update(dt, view, state);
  }
}

function draw() {
  sun.target.position.copy(view.pos);
  sun.position.copy(view.pos).add(new THREE.Vector3(9, 16, 7));
  if (orbit) {
    // Inspection camera, fixed to the pilot: [right, up, back] in metres.
    camera.position.set(...orbit.from).applyQuaternion(view.quat).add(view.pos);
    camera.up.set(0, 1, 0).applyQuaternion(orbit.level ? new THREE.Quaternion() : view.quat);
    camera.lookAt(view.pos.clone().add(new THREE.Vector3(...(orbit.at ?? [0, 0, 0.1])).applyQuaternion(view.quat)));
    camera.fov = orbit.fov ?? 40; camera.updateProjectionMatrix();
  }
  renderer.render(scene, camera);
  hud.textContent = `${Math.round(view.speed)} m/s  ${Math.round(view.pos.y)} m  ${view.boosting ? 'BOOST' : ''}  ${view.stalled ? 'STALL' : ''}\n`
    + `${input.device}${input.connected ? ' (controller connected)' : ''}  camera ${rig.mode}  fov ${camera.fov.toFixed(0)}${paused ? '\nPAUSED: confirm to resume' : ''}`;
}

/** Scripting interface for tests. */
window.sim = {
  THREE, scene, camera, renderer, input, flight, rig, pilot, ghost, view, events, settings, bus, reset, resume, tick, draw,
  set override(v) { override = v; }, set orbit(v) { orbit = v; }, set paused(v) { paused = v; },
  trick: startTrick, cancelTrick() { trick = null; },
  /** A crash as Session plays it: the body stops, spins and drops for 0.8 s; `respawn` puts it back into flight. */
  crash(seconds, fps = 60) {
    pilot.setCrashed(true);
    Object.assign(view, { speed: 0, boosting: false, stalled: false, steerX: 0, steerY: 0 }); view.vel.set(0, 0, 0);
    for (let i = 0; i < Math.round(seconds * fps); i++) {
      view.roll += 7 / fps; view.pitch -= 2 / fps; view.pos.y -= 2 / fps;
      setOrientation(view.quat, view.yaw, view.pitch, view.roll);
      pilot.update(1 / fps, view); rig.update(1 / fps, view, null);
    }
    draw();
  },
  respawn(o) { pilot.setCrashed(false); reset(o); },
  /** Runs `seconds` of game time at `fps`, then draws once. */
  run(seconds, control = null, fps = 60) {
    override = control;
    for (let i = 0; i < Math.round(seconds * fps); i++) tick(1 / fps);
    draw();
  },
};
resize();
reset();
input.setContext('game');
if (!manual) {
  let last = performance.now();
  renderer.setAnimationLoop((now) => { tick(Math.min(MAX_FRAME_DT, (now - last) / 1000)); last = now; draw(); });
}
window.simReady = true;
