# Building a course

A course is one file, `src/courses/defs/<id>.js`, that default-exports a `CourseDef`. `CourseRuntime.js` turns it into
something you can fly. The same code runs in Node (no renderer) and in the browser, and both give the same run to the last bit.

Read `defs/cloud-gardens.js` next to this: it uses most of what is described here.

## Order of work
1. Lay out the route with `buildRoute`. Fly it empty: `node tests/autopilot.mjs <id>`.
2. Add the big shapes that frame each ring. Fly again.
3. Add mechanics, then dressing. Look at it: `node tests/course-shots.mjs <id> --every 200` writes `shots/course-<id>-*.jpg`.
4. Check colliders: the same command with `--collider` (red wireframe).
5. Set medals from `node tests/autopilot.mjs <id> --runs 24` and `... --mode score`. Both print suggestions.
6. `node tests/course-fps.mjs <id>` for frame times, `node tests/course-browser.mjs <id>` for leaks and Node/browser equality.

## Rules that keep it fair
- The guide `path` descends overall. A slope of about 0.16 holds 37 m/s, 0.25 about 45 m/s, 0.32 about 50 m/s. Climbs are paid for.
- Turn radius is about 34 m at 40 m/s and 58 m at 60 m/s. Rings 130-170 m apart feel right.
- Each ring must be visible from the one before it; the autopilot reports any that are not.
- Obstacles must be visible 2 s ahead: 80 m at 40 m/s. Do not hide one just behind a bend or a crest.
- A checkpoint every 3 or 4 rings. A respawn starts at the ring, 36 m/s, facing along the path; keep movers out of the first 60 m.
- Everything that affects a run depends only on `t`, or on triggers. Never `Math.random()`; use `ctx.rng` and `ctx.noise`.
- `t` is run time: 0 at GO, negative during the countdown. Poses must work for negative `t`.
- Keep the top level of the file light. The menus import every def for its name and medals.

## Worked example
```js
import { Mesh } from 'three';
import { buildRoute } from '../route.js';
import { archGeometry } from '../terrain.js';

const { path, rings } = buildRoute([
  [0, 300, 0],                                                       // plain waypoint
  { at: [0, 280, -140], ring: { radius: 10 } },                      // rings face along the path by themselves
  { at: [60, 255, -280], ring: { type: 'boost', checkpoint: true } },
  { at: [120, 230, -420], ring: { alt: { pos: [68, 225, -430], yaw: 0, pitch: -0.2, radius: 6 } } },
  { at: [120, 205, -560], ring: { type: 'finish' } },
  [120, 200, -640],                                                  // some room after the finish
]);

export default {
  id: 'example', name: 'Example', order: 9, blurb: '...', mechanic: 'Updrafts',
  assets: ['grass', 'cliff-layered', 'boulder-round', 'sky-cloud-gardens'], // every model, texture set and sky used
  env: { hdri: 'sky-cloud-gardens', sun: { azimuth: -2.17, elevation: 0.84, color: '#fff1d6', intensity: 3.6 }, fog: { color: '#bcd9ec', density: 0.0004 } },
  start: { pos: [0, 300, 0], yaw: 0, pitch: -0.1, speed: 30 },
  rings, path,
  shortcuts: [{ name: 'The gap', path: [[60, 254, -290], [68, 225, -430], [120, 206, -550]] }], // starts and ends near the path
  medals: { time: { gold: 20, silver: 24, bronze: 40 }, score: { gold: 9000, silver: 5000, bronze: 1500 } },
  build(ctx) {
    const grass = ctx.material('grass', { color: '#6fa544', triplanar: true });
    const rock = ctx.material('cliff-layered', { color: '#a89c8a', triplanar: true, top: 'grass' });

    const isle = ctx.addIsland({ pos: [-60, 270, -140], radius: 40, grass, rock, key: 1 });
    ctx.scatter({ count: 20, area: isle, heightAt: isle.heightAt, clear: 15,
      place: (p) => ctx.addModel('boulder-round', { pos: [p.x, p.y - 0.3, p.z], rot: p.rng() * 6.28, scale: p.rng.range(1, 3) }) });

    const arch = new Mesh(archGeometry({ noise: ctx.noise, span: 44, height: 40, thickness: 6 }), rock);
    arch.position.set(120, 205, -420);
    ctx.addMesh(arch);                                                // drawn, and solid exactly as drawn

    // A swinging boulder
    ctx.addMover({ object: ctx.makeObject('boulder-round', { scale: 4 }), shape: { type: 'sphere', radius: 4.6 },
      bounds: { center: [120, 228, -500], radius: 32 },
      pose: (t, pos, quat) => { pos.set(120 + Math.sin(t * 0.8) * 25, 228, -500); quat.identity(); } });

    // Something that falls when the player gets near
    ctx.addMover({ object: ctx.makeObject('boulder-round', { scale: 2 }), shape: { type: 'sphere', radius: 2.4 },
      trigger: { type: 'sphere', pos: [60, 255, -280], radius: 40 },
      pose: (s, pos, quat) => { const f = Math.max(0, s - 0.6); pos.set(80, 300 - 10 * f * f, -350); quat.identity(); } }); // s = seconds since the trigger, -1 before

    // An updraft
    ctx.addWind({ shape: { type: 'cylinder', pos: [60, 250, -280], radius: 25, height: 120 }, accel: [0, 14, 0], edge: 8 });

    const fall = ctx.fx.createWaterfall({ width: 8, height: 60 });     // added, updated and disposed for you
    fall.object3D.position.set(-25, 269, -140);
  },
};
```

## `ctx`
| Call | What it does |
|---|---|
| `addModel(id, { pos, rot, scale, collide, obstacle, material, maxDistance, castShadow, lodBias })` | Instanced model with LODs and culling. `lodBias` below 1 switches to coarser levels sooner. `rot`: a yaw, `[x, y, z]` or a quaternion. `material`: options for `materials.prepare` |
| `addInstanced(geometry, material, { pos, rot, scale, collide, lod, maxDistance, castShadow })` | The same for your own geometry. Terrain builders bring their own coarser levels; pass `lod: []` to always draw the geometry as it is. Any scale collides correctly |
| `addMesh(mesh, { collide, obstacle })` | A unique mesh or group. Its triangles are the collider: keep it under about 40k. Terrain builders' coarser levels switch by distance by themselves |
| `addCollider(geometry, matrix)` | Invisible collider, for example a water surface |
| `addIsland({ pos, rot, radius, depth, hills, form, wall, irregular, stretch, shape, key, grass, rock, ... })` | Floating island. `form` is the silhouette below (`spike`, `twin`, `slab`, `roots`, `keel`): vary it between neighbours. `wall` = height of the rock band under the rim. Returns `{ pos, radius, heightAt(x, z), rim(angle) }` |
| `addBoulder({ pos, radius, material, key })` | Noise-shaped rock |
| `addMover({ object, shape, pose, bounds, trigger, collide })` | Moving obstacle |
| `addWind({ shape, accel, edge })` | Acceleration in m/s2, `[x, y, z]` or `(pos, t, out)`. The flight model turns a steady push `a` into a drift of about `a / 1.2` m/s |
| `onStep({ step(dt, t, player), reset() })` | Deterministic logic. `reset` runs on restart and on every respawn |
| `onUpdate((dt, t, camera) => {})` | Visuals only; may use frame time |
| `material(textures, { color, triplanar, scale, top, ... })` | Surface material from a texture set, cached. `scale` defaults to the texture's natural size |
| `makeObject(id, { scale, lod })` | A loose object for a mover |
| `scatter({ count, area, heightAt, spacing, clear, maxSlope, place, key })` | Random placements that stay `clear` metres from every guide line |
| `clearance(pos)` | Metres to the nearest guide line |
| `fx.create...(options)` | Any renderer effect. A missing one becomes a harmless stand-in |
| `noise`, `rng` | Seeded by the course id. `rng.fork('name')` keeps one part's randomness apart from the rest |

Mover shapes: `sphere {radius}`, `box {half: [x, y, z]}`, `capsule {radius, halfHeight}` (along Y), `mesh {geometry}` (moves rigidly),
`compound {parts: [{ shape, pos, quat }]}` for blades and gears. Shapes are centred on the pose; so is the object, so offset its mesh if
the model's pivot is at its base. Give `bounds` (a sphere the mover never leaves) to every mover: distant ones then cost nothing.

Zones for triggers and wind: `sphere {pos, radius}`, `box {pos, half, yaw}`, `cylinder {pos (centre), radius, height}`.

Rings: `type` is `normal`, `boost` (large refill and +14 m/s) or `finish`. `alt` is a second ring that counts as the same one, for shortcuts:
the main ring stays visible on the main line while the shortcut has its own.

After the finish the glider follows the rest of `path` by itself, then circles in the emptiest air near its end while the results are up.
Continue the route at least 200 m past the finish through a wide gap; the autopilot flies this for 90 s. `outro: { center, radius, side }`
in the course definition picks the circle by hand (`side` 1 = right-hand).

Dares: `dares: [{ name, path: [[x, y, z], ...] }]` are optional tight lines beside the main one, starting and ending near it. They are not drawn
or scored specially, but scattered objects keep clear of them and the autopilot proves that each is crash-free and earns its near miss.
Keep the obstacle about 13 m or more from the main line and out of the view to the next ring, and compare the crashes of `--runs 24` before and after:
the quick run does not show whether sloppy pilots now hit it.

Triangle budget: `node tests/course-budget.mjs <id>` prints the triangles per frame along the path, shadows included, and what they are spent on.
Aim for a worst case well under 1.2M on High. Things out of reach should have `collide: false, castShadow: false`.

Terrain (`terrain.js`): `islandGeometry`, `archGeometry`, `rockTubeGeometry` (pillars, bridges, roots), `tunnelGeometry` (inside only, or a
block with a hole when `outer` is given), `heightfieldGeometry` (ground, canyon floors), `boulderGeometry`. All take `noise` and `key`
(another key, another shape) and `detail`. They carry vertex colours, which `ctx.material` uses.

Models: one-sided cliffs (`oneSided` in the manifest) must have their open back buried. Tree foliage and plants do not collide; trunks and branches do.
Bounds default to 260 m around the route, 90 m below and 160 m above it; leaving counts as a crash. Override with `bounds: { min, max }`.

## Building blocks for whole landscapes

- `canyon.js` `canyonGeometry({...})`: a winding canyon with river bed, stepped walls and plateau as one surface. Draw `chunks`, collide with `solid`; `heightAt(x, z)` is for scattering. `out` and `dunes` shape the plateau. `profile(rows)` makes eased `(z, column)` tables for its centre and width.
- `cave.js` `caveGeometry({ knots, light, cut })`: a tube that opens into halls, with level floors and light baked into the vertex colours. `caveShape(knots).inside(p)` is the test to pass as `cut` where another passage breaks through; the rim is clipped exactly along it, so cut both tubes with each other.
- `updraft.js` `addUpdraft(ctx, {...})`: a column of rising air with dust and circling debris.
- `icicle.js` `addFallingIcicle(ctx, {...})`: a falling hazard with 1.3 s of warning (glint, snow curtain, landing mark).
- `ctx.own(thing)`: hands something you made (geometry, material) to the course, which disposes it.
- `addMover({ cue: { type, pos, delay, land, landPos } })`: Session emits the cue as `course:cue` on the bus when the mover is triggered, so that it can be heard. `delay` and `land` are seconds after the cue, on the same clock as `mover.time(t)`.
- `collision.raycast(origin, dir, max, t)`: tests movers too if `t` is given; `collision.time` holds the time of the last step.
