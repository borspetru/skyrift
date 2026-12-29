// Puts the real pilot, flight model and camera rig into the render showcase (tests/render.html?hold=1&nopilot).
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FlightModel } from '../src/flight/FlightModel.js';
import { CameraRig } from '../src/flight/CameraRig.js';
import { Pilot } from '../src/flight/Pilot.js';

export async function setup(R, assets, raw) {
  let source = null;
  if (raw) { const gltf = await new GLTFLoader().loadAsync(raw); source = { gltf: () => gltf }; }
  else if ((await assets.manifest()).models.pilot) { await assets.load(['pilot']); source = assets; }
  const pilot = new Pilot({ assets: source, materials: R.materials });
  const rig = new CameraRig(R.camera, { getSettings: () => ({ cameraShake: 0.7 }) });
  const flight = new FlightModel(), ghost = pilot.createGhost();
  R.scene.add(pilot.object3D, ghost.object3D);
  ghost.setVisible(false);
  R.materials.adopt(R.scene);
  await R.warmUp();
  const input = { steerX: 0, steerY: 0, tuck: 0, lookX: 0, lookY: 0 };
  return window.fly = {
    pilot, rig, ghost, flight,
    run(start, seconds, control, o = {}) {
      if ((rig.mode === 'first') !== !!o.first) { rig.toggle(); pilot.setFirstPerson(!!o.first); }
      const { boost, ...held } = control;
      flight.reset({ boost: boost ? 9 : 0, yaw: 0, ...start });
      rig.snap(flight.state);
      Object.assign(input, { steerX: 0, steerY: 0, tuck: 0, lookX: 0, lookY: 0 }, held);
      for (let i = 0; i < seconds * 60; i++) {
        flight.step(1 / 120, input); flight.step(1 / 120, input);
        pilot.update(1 / 60, flight.state); rig.update(1 / 60, flight.state, input);
        ghost.setVisible(!!o.ghost);
        if (o.ghost) ghost.setPose(flight.state.pos.clone().add({ x: -2.5, y: 0.6, z: -7 }), flight.state.quat, 0);
        R.render(1 / 60, flight.state);
      }
    },
  };
}
