# SKYRIFT architecture and module contracts

3D wingsuit gliding game. Three.js 0.187 (WebGL2 `WebGLRenderer`), `postprocessing`, `n8ao`,
`three-mesh-bvh`, Vite, plain JavaScript ES modules with JSDoc. Runs in Chrome/Edge on Windows.
Reference machine: GTX 1650 4 GB laptop, 4 cores. Target: 60 FPS at 1080p on the High preset.

Everything is original. No Minecraft (or any other game's) names, art, sounds or layouts.

## Conventions
- Metres, seconds, radians. Y up. Heading 0 looks down -Z; positive yaw turns left (three.js convention).
- Simulation: fixed 120 Hz (`FIXED_DT`). Everything affecting a run is a pure function of inputs and
  simulation time `t`: no `Math.random()`, no wall clock, no frame dt. Visual-only code may use frame dt.
- No allocations in per-frame or per-step code. Dispose GPU resources on course change.
- Modules talk through constructor arguments and the event bus (`src/core/events.js`), never globals.
- Edit only files you own. If a contract needs changing, report it to the lead; don't change it silently.

## Ownership
| Area | Files |
|---|---|
| Lead | `src/main.js`, `src/core/*`, `index.html`, `vite.config.js`, `package.json`, `play.bat`, this file |
| Flight | `src/flight/*`, `tests/flight*` |
| Courses | `src/courses/*`, `src/modes/*`, `tests/course*`, `tests/autopilot*` |
| Render | `src/render/*`, `tests/render*` |
| Assets | `src/assets/*`, `public/assets/*`, `tools/assets*`, `CREDITS.md` |
| Online | `src/net/*`, `src/ui/screens/online.js`, `tests/net*` |
| UI | `src/ui/*`, `src/audio/*`, `src/save/*`, `tests/ui*` |

## Core
`src/core/constants.js`, `src/core/events.js` (`bus.on(name, fn) -> off`, `bus.emit(name, data)`).

Frame order in `Game`:
1. `input.update(dt)`
2. while accumulator >= FIXED_DT: `session.step(FIXED_DT, input.state)`; the session calls
   `flight.step`, then course mechanics, collision, rings and scoring
3. interpolate previous/current flight state into `view` (FlightState shape)
4. `pilot.update(dt, view)`, `cameraRig.update(dt, view, input.state)`, `course.update(dt, t, camera)`
5. `audio.update(dt, view)`, `ui.update(hud)`, `renderer.render(dt, view)`

### InputState
`{ steerX, steerY, tuck, lookX, lookY, backflip, twist, focus }` (the last three are held buttons; false or missing = not held). steerX -1..1 (+ = right). steerY -1..1 (+ = nose UP, after
invert option). tuck 0..1 (after the `ltMode` option, which can swap what holding the tuck button does). look -1..1.
Which button does what comes from `settings.bindings` (`src/flight/bindings.js`: actions, defaults, checks, swapping). Menu buttons are fixed.

### FlightState
`{ pos:Vector3, vel:Vector3, quat:Quaternion, yaw, pitch, roll, speed, boost(seconds left), boosting:bool,
tuck:0..1, stalled:bool, steerX, steerY }`

## Flight
- `FlightModel({ tuning? })`: `.state`, `.reset({pos, yaw, pitch=0, speed=CRUISE, boost=0})`,
  `.step(dt, inputState, windAccel:Vector3)`, `.addBoost(seconds)` (rings call it; there is no boost button), `.copyState(out)`. Pure maths, runs in Node.
- `InputManager({ bus, element, getSettings })`: `.state`, `.device` `'xbox'|'keyboard'`, `.connected`,
  `.update(dt)`, `.setContext('game'|'menu')`, `.rumble(strong, weak, ms)`. Gamepad API standard mapping.
- `CameraRig(camera, { getSettings })`: `.update(dt, view, inputState)`, `.snap(view)`, `.toggle()`, `.mode`,
  `.shake(amount)`, `.setCollision(collisionWorld|null)`; owns FOV.
- `Pilot({ assets, materials })`: `.object3D`, `.update(dt, view)`, `.setStyle({suit, trail})`, `.setFirstPerson(bool)`,
  `.createGhost() -> { object3D, setPose(pos, quat, tuck), setVisible }`. Animated skeleton, wing fabric, wingtip trails.
  Limbs are springs (`FLEX`) pushed by the forces the pilot feels: G load, roll and turn rate, speeding up. Display only, never physics.

- `pilot.setTrick(trick|null)`, `cameraRig.setTrick(trick|null)` with `{ id, time, duration, dir }`, every frame before their `update`. The body turns inside
  the pilot; the flight state never does. Motions are in `src/flight/motions/`.

## Tricks and slow time
- `src/modes/Tricks.js` (`session.tricks`): when a trick is possible, how long it lasts, what it pays. Fixed steps, deterministic. Hitting something during a trick is a normal crash.
- `src/modes/Focus.js` (`session.focus`): the slow time meter. `Game` feeds the accumulator less real time (`session.slowTime`); the steps never change, so runs, ghosts and medals stay comparable.
- HudState: `trickReady`, `trick`, `focus` (0..1), `focusOn`. Events: `trick:start {id, dir, duration}`, `trick:land {id, points}`, `trick:cancel {id}`, `trick:denied {id}`, `focus:on`, `focus:off`, `focus:empty`.
- `Session({ bounce: true })` glances off everything instead of crashing. Tests only: in the game every mode crashes.

## Courses and modes
Each course is a module in `src/courses/defs/<id>.js` default-exporting a `CourseDef`:
```
{ id, name, order, blurb, mechanic, assets:[ids],
  env: EnvDef,
  start: { pos:[x,y,z], yaw, speed },
  rings: [{ pos:[x,y,z], yaw, pitch, radius, type:'normal'|'boost'|'finish', checkpoint:bool }],
  build(ctx),            // places geometry, colliders, mechanics
  path: [[x,y,z]...]     // autopilot/guide line through the course, avoids all obstacles
  shortcuts: [{ name, path:[[x,y,z]...] }],
  medals: { time:{gold,silver,bronze}, score:{gold,silver,bronze} } }
```
IDs in order: `cloud-gardens`, `red-canyon`, `neon-city`, `frost-caverns`, `storm-spire`.

`ctx`: `{ group, assets, materials, fx, quality, noise, rng (seeded), }` plus
- `addModel(id, { pos, rot, scale, collide=true })` - instanced and LODed automatically
- `addMesh(mesh, { collide=true })`, `addCollider(geometry, matrix)`
- `addMover({ object, shape:{type:'sphere'|'box'|'capsule',...}, pose(t, outPos, outQuat) })` deterministic movers
- `addWind({ shape, accel(pos, t, out) })`
- `onUpdate(fn(dt, t, camera))` visual only

`loadCourse(id, { assets, materials, fx, quality, onProgress }) -> Course`:
`{ def, group, collision, rings, start, step(dt,t), wind(pos,t,out), update(dt,t,camera), setRingProgress(i), dispose() }`

`CollisionWorld` (three-mesh-bvh for static geometry, analytic shapes for movers):
`.build()`, `.sweep(p0, p1, radius, t) -> {point, normal, kind}|null`, `.distance(pos, maxDist, t) -> number`,
`.raycast(origin, dir, max) -> distance|null`. Colliders must match the visible surface to within ~0.3 m.

`Session({ bus, course, flight, mode:'time'|'score'|'practice', save, getSettings })`: `.step(dt, input)`,
`.restart()`, `.respawn()`, `.state` `'countdown'|'running'|'crashed'|'finished'`, `.t`, `.ringIndex`, `.hud` (HudState), `.ghost`.
Respawn within 1 s of a crash. Ghost recorded at 20 Hz, compact arrays.

HudState: `{ mode, state, countdown, time, ringIndex, ringTotal, speed, altitude, split(null|seconds, negative = ahead),
score, combo, comboTimer(0..1), nextRing:Vector3, stalled }`

Additions agreed after the first build:
- A ring may have `alt`, a second ring that counts as the same one (shortcuts). `session.t` is run time: negative in the countdown, 0 at GO.
- `course.step(dt, t, player)`, `course.reset()`, `.path`, `.bounds`, `.respawns`; `collision.sweep(..., dt)` with `t` at the end of the step; `collision.nearest()`.
- HudState also has `warning: 'bounds'|null`. `run:ring` also has `checkpoint`, `shortcut`. RunResult also has `nearMisses, maxCombo, topSpeed, ringsMissed`.
- `assets.background(id) -> { texture, info }` is the sharp sky; `assets.hdri(id)` is for lighting, without the sun disc (`userData.sun`).
- After the finish `Game` keeps stepping the session, which glides on by itself behind the results.
- Course authoring guide: `src/courses/README.md`.

## Events
`ui:nav {dir}`, `ui:tab {dir: -1|1}` (LB/RB, Q/E), `ui:confirm`, `ui:back`, `input:pause`, `input:restart`, `input:respawn`, `input:camera`, `input:device {device, connected}`,
`run:start`, `run:ring {index, total, type, split}`, `run:nearmiss {distance, points}`, `run:crash {pos, normal, speed}`,
`run:respawn`, `run:finish {result}`, `run:combo {combo}`, `flight:boost {on}`, `flight:stall {on}`,
`cmd:play {courseId, mode}`, `cmd:retry`, `cmd:next`, `cmd:resume`, `cmd:menu`, `cmd:tutorial`, `settings:change {key, value}`, `style:change {suit, trail}`

RunResult: `{ courseId, mode, time, score, medal:null|'bronze'|'silver'|'gold', best:bool, previousBest, splits:[], crashes, unlocked:[] }`

## Online play
A star: the player who opened the room is the host, everybody else has one connection to them, and the host passes everything on. Every PC flies only its own player; nothing is simulated for others and players cannot collide, so runs stay deterministic.
- `src/net/protocol.js`: limits, cleaning of everything that arrives (never trust it), the 46-byte pose, `ranking()`. Raise `PROTOCOL` when messages or courses change in a way that old versions cannot follow.
- `src/net/PeerLink.js`: PeerJS. Two channels per friend: reliable JSON for the room, unordered and lossy for poses. The only file that knows the outside services (0.peerjs.com and Google's STUN server); it loads when a room is opened.
- `src/net/Room.js`: who is there and what stage the room is in (lobby, loading, racing). Knows nothing about the network or the game; tested with made-up links.
- `src/net/Remotes.js`: draws friends 0.12 s in the past, between the poses that arrived. Bodies are reused.
- `src/net/Online.js` (`game.online`): joins the room and the game. During a round the pause menu does not stop the simulation, and slow time and restarts are off (`session.online`).
- Events: `cmd:online {host|join|cancel|leave}`, `net:room`, `net:launch {round, courseId, mode}`, `net:go {round, wait}`, `net:lobby`, `net:joined {name}`, `net:left {name}`, `net:closed {why}`, `input:typing {on}`, `input:text {text|back}`.
- `node tests/net-play.mjs`: two real games through the real server. `node tests/net-load.mjs [course]`: frame times with five friends.

## Render
- `Renderer({ canvas, getSettings, bus })`: `.scene`, `.camera`, `.materials`, `.fx`, `.setCourse(course|null)`,
  `.render(dt, view)`, `.applySettings()`, `.resize()`, `.stats` `{fps, frameMs, renderScale, calls, triangles}`, `.warmUp() -> Promise` (compile shaders).
- `materials.fromTextureSet(textureSet, opts) `, `materials.prepare(material, opts)`; opts:
  `{ scale, triplanar, noise, snow, wet, sss:{color, strength}, wind, tint }`. Every lit material goes through one of these so it gets
  cascaded shadows, fog and noise variation.
- `fx`: `createWater({size|geometry, color, planar})`, `createIceFloor`, `createWetGround`, `createWaterfall({width, height})`,
  `createCloudBank({center, size, density})`, `createLightCone({pos, dir, length, angle, color})`,
  `createParticles({type:'wind'|'snow'|'rain'|'spray'|'debris', ...})`, `burst(type, pos, normal)`, `lightning({from,to})`, `createRing({radius,type}) -> {object3D, setState('next'|'upcoming'|'passed'), update}`.
  Each returns `{ object3D, update(dt, t, camera), dispose() }`.
- EnvDef: `{ hdri, hdriRotation, exposure, sun:{azimuth, elevation, color, intensity}, ambient, fog:{color, density, heightFalloff, base},
  godRays, grade:{temperature, tint, contrast, saturation, lift:[r,g,b], gamma:[r,g,b], gain:[r,g,b]}, bloom, precipitation:null|'snow'|'rain' }`
- Post order: N8AO, volumetric light, motion blur (camera velocity from depth), bloom, tone map, grade, vignette, SMAA.
- Rings, the guide arrow and moving hazards must stay readable: reduced fog, no motion blur smearing them away.

## Assets
- `AssetManager({ renderer })`: `.load(ids, onProgress(0..1)) -> Promise`, `.model(id) -> { lods:[{parts:[{geometry, material}], distance}], collider:BufferGeometry, size:Vector3 }`,
  `.gltf(id)` (rigged/animated, cloned), `.textureSet(id) -> { map, normalMap, armMap }` (AO/rough/metal in R/G/B), `.hdri(id) -> DataTexture`, `.unload(ids)`.
- `public/assets/manifest.json`: `{ models:{id:{file, ...}}, textures:{...}, hdris:{...} }`. Sources: Poly Haven, ambientCG, Quaternius, Kenney only; CC0 only.
- Budget: under 60 MB download and 700 MB GPU memory per course. Static models: LOD0 <= 15k triangles, 2-3 LODs, collider <= 2k.

## Save
`SaveStore()`: `.settings`, `.setSetting(key, value)`, `.getBest(courseId, mode)`, `.submit(result, ghost) -> {best, unlocked}`, `.getGhost(courseId, mode)`,
`.isUnlocked(id)`, `.style`, `.setStyle()`, `.tutorialDone`. localStorage with versioning; survives corrupt data.
A course unlocks with a bronze medal or better, in either mode, on the previous one.

Settings: `{ preset:'low'|'medium'|'high'|'ultra'|'custom', shadows:0..3, ao, reflections, volumetrics, motionBlur, motionBlurStrength:0..1, bloom, sss, particles:0..2,
antialias, autoResolution, maxRenderScale, sensitivity, invertY, rumble:0..1, mouseSteer, cameraShake, master, music, sfx, showFps, bindings }`
The settings screen uses `previewSetting`, `keepSettings` and `undoSettings`: a change shows at once but is saved only when confirmed.

## Testing
- `node tools/browser.mjs` helpers: `launch({exclusive})`, `openPage(browser, url)`. Uses installed Chrome on the real GPU. Launches queue on a
  shared lock, one at a time because memory is tight, so always close the browser, including on errors.
- The lead runs one dev server: http://localhost:5173 (hot reload off). Don't start another or stop it.
- Test pages: `tests/<area>.html`. Screenshots: `shots/<area>-*.jpg`; look at them with the Read tool.
- Keep each check to about a minute. Split long ones and run the parts side by side, except FPS measurements.
- C: is almost full. Write nothing there: temp files go in `D:/Code/skyrift/.cache/tmp` (set TMP and TEMP).

## Launcher
`tools/serve.mjs` opens the game with its own browser profile in `save-data/` (saves live there). Without that, Chrome ignores `--force_high_performance_gpu` when it is already open, and laptops with two graphics chips run the game on the slow one. `play.bat` asks `tools/fresh.mjs` whether `src` is newer than `dist` and rebuilds when it is; if that fails, the old build starts.
