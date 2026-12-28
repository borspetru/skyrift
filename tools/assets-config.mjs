// What goes into the game. Ids are ours; src is the id at the source.
const all = ['cloud-gardens', 'red-canyon', 'neon-city', 'frost-caverns', 'storm-spire'];
const [CG, RC, NC, FC, SS] = all;

export const HDRIS = {
  'sky-cloud-gardens': { src: 'kloofendal_48d_partly_cloudy_puresky', below: 1, courses: [CG] },
  'sky-red-canyon': { src: 'rocky_ridge_puresky', below: 0.8, courses: [RC] },
  'sky-neon-city': { src: 'qwantani_moonrise_puresky', below: 0.6, whitePercentile: 0.985, courses: [NC] },
  'sky-frost-caverns': { src: 'passendorf_snow', below: 1, courses: [FC] },
  'sky-storm-spire': { src: 'overcast_soil_puresky', below: 0.7, courses: [SS] },
};

// tile = size in metres that one repeat covers on real surfaces.
export const TEXTURES = {
  grass: { acg: 'Grass005', tile: 3, courses: [CG], use: 'lush grass on island tops' },
  'grass-rocky': { ph: 'rocky_terrain_02', tile: 12, size: 1024, courses: [CG], use: 'macro ground with stones, blend with grass' },
  'cliff-layered': { acg: 'Rock051', tile: 6, courses: [CG], use: 'island cliffs, layered with lichen' },
  'cliff-mossy': { acg: 'Rock063', normalSize: 1024, tile: 6, courses: [CG], use: 'mossy cliff near water and grass edges' },
  'mossy-blocks': { acg: 'Rock064', tile: 4, size: 1024, courses: [CG], use: 'mossy stone blocks: ruins, arches, pillars' },
  soil: { ph: 'forest_ground_04', tile: 4, size: 1024, courses: [CG], use: 'bare earth, island undersides' },
  'red-strata': { ph: 'cliff_side', tile: 10, courses: [RC], use: 'canyon walls with horizontal strata' },
  'red-rock': { ph: 'rock_face', tile: 5, courses: [RC], use: 'solid red rock, arches and pillars' },
  sandstone: { acg: 'Rock029', tile: 5, courses: [RC], use: 'orange broken sandstone' },
  'red-ground': { ph: 'red_mud_stones', tile: 4, size: 1024, courses: [RC], use: 'canyon floor' },
  'red-sand': { ph: 'red_sand', tile: 3, size: 1024, courses: [RC], use: 'drifts and ledges' },
  'facade-stone-lit': { acg: 'Facade021B', tile: 24, normalSize: 1024, courses: [NC], use: 'tower facade, pale stone ribs, lit windows' },
  'facade-brown-lit': { acg: 'Facade022B', tile: 24, normalSize: 1024, courses: [NC], use: 'tower facade, brown ribs, lit windows' },
  'facade-dark-lit': { acg: 'Facade024B', tile: 24, normalSize: 1024, courses: [NC], use: 'tower facade, dark panels, lit windows' },
  'facade-glass': { acg: 'Facade023C', tile: 20, normalSize: 1024, courses: [NC], use: 'glass curtain wall, few lit windows' },
  'facade-office': { acg: 'Facade020B', tile: 15, normalSize: 1024, courses: [NC], use: 'office block with large lit windows' },
  'facade-night': { acg: 'Facade017', tile: 30, size: 1024, courses: [NC], use: 'distant towers, warm windows' },
  concrete: { ph: 'concrete_wall_006', tile: 4, size: 1024, courses: [NC, SS], use: 'walls, roofs, ledges' },
  asphalt: { ph: 'asphalt_02', tile: 5, size: 1024, courses: [NC], use: 'streets and flat roofs; good base for wet ground' },
  'metal-panels': { acg: 'MetalPlates006', tile: 3, size: 1024, courses: [NC], use: 'dark clean metal cladding' },
  'metal-blue': { ph: 'blue_metal_plate', tile: 3, size: 1024, courses: [NC, SS], use: 'painted steel plates' },
  corrugated: { ph: 'box_profile_metal_sheet', tile: 3, size: 1024, courses: [NC, SS], use: 'red corrugated sheet: sheds, roofs' },
  planks: { ph: 'weathered_plank_siding', tile: 3, size: 1024, courses: [NC], use: 'weathered wood' },
  snow: { ph: 'snow_02', tile: 4, courses: [FC], use: 'snow cover, drifts' },
  'ice-cracked': { acg: 'Ice003', tile: 4, grade: { mul: [0.6, 0.62, 0.66], add: [52, 74, 92] }, courses: [FC], use: 'clear cracked ice: walls and floor' },
  'ice-blue': { acg: 'Ice002', tile: 5, grade: { mul: [0.4, 0.4, 0.42], add: [104, 138, 160] }, size: 1024, courses: [FC], use: 'cloudy ice with a fine cell pattern, icicles' },
  'frost-rock': { acg: 'Rock058', normalSize: 1024, tile: 6, courses: [FC], use: 'blue-grey cave rock' },
  'snow-rock': { ph: 'snow_field_aerial', tile: 20, size: 1024, courses: [FC], use: 'distant snowfields with rock' },
  'storm-rock': { acg: 'Rock035', normalSize: 1024, tile: 6, courses: [SS], use: 'near-black wet crag' },
  'stone-wall': { ph: 'castle_wall_slates', normalSize: 1024, tile: 4, courses: [SS], use: 'old spire masonry' },
  'rusty-paint': { ph: 'rusty_metal_04', tile: 3, size: 1024, courses: [NC, SS], use: 'flaking painted steel' },
  rust: { acg: 'Rust009', tile: 3, size: 1024, courses: [NC, SS], use: 'orange rust' },
  'yellow-hazard': { acg: 'PaintedMetal016', tile: 2, size: 1024, courses: [SS], use: 'worn hazard stripes: mark moving machinery' },
  'yellow-paint': { acg: 'PaintedMetal009', tile: 3, size: 1024, courses: [SS], use: 'chipped yellow paint: crane, gears' },
  'tread-plate': { ph: 'metal_plate', tile: 2, size: 1024, courses: [SS], use: 'diamond plate floors' },
  'riveted-plate': { ph: 'metal_plate_02', tile: 3, size: 1024, courses: [SS], use: 'dirty steel panels: tower cladding' },
  grating: { acg: 'MetalWalkway006', tile: 1.5, size: 1024, courses: [SS], use: 'see-through grating (alpha test)' },
};

const rock = { kind: 'rock', lods: [9000, 2200, 450], collider: 1400 };
const cliff = { kind: 'cliff', lods: [14500, 4200, 900], collider: 2000 };
const prop = { kind: 'prop', lods: [9000, 2500, 500], collider: 1000 };

export const MODELS = {
  // ---- shared rocks
  'boulder-blocky': { src: 'namaqualand_boulder_03', ...rock, courses: [CG, RC, FC, SS], use: 'large squared boulder' },
  'boulder-round': { src: 'namaqualand_boulder_04', ...rock, courses: [CG, RC, FC], use: 'large rounded boulder' },
  'boulder-jagged': { src: 'boulder_01', ...rock, courses: [CG, RC, FC, SS], use: 'craggy boulder' },
  'boulder-cluster': { src: 'namaqualand_boulder_02', ...rock, courses: [CG, RC], use: 'row of broken boulders' },
  'rock-mossy-a': { src: 'rock_moss_set_01', nodes: /rock02$/, ...rock, lods: [5000, 1500, 350], collider: 800, courses: [CG, FC, SS], use: 'mossy rock' },
  'rock-mossy-b': { src: 'rock_moss_set_01', nodes: /rock05$/, ...rock, lods: [5000, 1500, 350], collider: 800, courses: [CG, FC, SS], use: 'mossy rock' },
  // ---- cliffs
  'cliff-mossy-wall': { src: 'coastal_cliff_02', res: '2k', tex: 2048, ...cliff, courses: [CG], use: '41 m wide mossy cliff wall, one-sided' },
  'cliff-layered-a': { src: 'rock_face_01', res: '2k', ...cliff, courses: [CG], use: 'layered rock face, one-sided' },
  'cliff-layered-b': { src: 'rock_face_02', res: '2k', ...cliff, courses: [CG], use: 'layered rock face, one-sided' },
  'cliff-blocky': { src: 'namaqualand_cliff_01', res: '2k', ...cliff, courses: [RC, FC], use: 'stacked block cliff, one-sided' },
  'cliff-wide': { src: 'namaqualand_cliff_02', res: '2k', tex: 2048, ...cliff, courses: [RC], use: '20 m wide fractured cliff, one-sided' },
  'cliff-steep': { src: 'mountainside', res: '2k', ...cliff, courses: [RC, SS], use: 'tall steep crag, one-sided' },
  // ---- trees
  'tree-gnarled-a': { src: 'island_tree_01', kind: 'tree', leaves: /leaves/, scale: 2, courses: [CG], use: 'broad gnarled tree, about 10 m' },
  'tree-gnarled-b': { src: 'island_tree_02', kind: 'tree', leaves: /leaves/, scale: 2.2, courses: [CG], use: 'low leaning tree, about 7 m' },
  'tree-slender': { src: 'tree_small_02', kind: 'tree', leaves: /leaves|leaf/, scale: 2, courses: [CG], use: 'slender tree, about 9 m' },
  // ---- plants (no colliders)
  'fern-a': { src: 'fern_02', nodes: /_b$/, kind: 'plant', scale: 1.6, lods: [2400], courses: [CG], use: 'fern' },
  'fern-b': { src: 'fern_02', nodes: /_c$/, kind: 'plant', scale: 1.6, lods: [2400], courses: [CG], use: 'fern' },
  'shrub-leafy': { src: 'searsia_lucida', nodes: /_a_/, kind: 'tree', leaves: /leaves|twigs/, noCollider: true, bake: { k: [90, 34], atlasSize: 1024, trunkTris: [1800, 500] }, courses: [CG], use: 'leafy bush, 2.3 m, no collider' },
  'shrub-round': { src: 'searsia_lucida', nodes: /_c_/, kind: 'tree', leaves: /leaves|twigs/, noCollider: true, bake: { k: [80, 30], atlasSize: 1024, trunkTris: [1500, 400] }, courses: [CG], use: 'leafy bush, 1.7 m, no collider' },
  'grass-patch': { src: 'grass_medium_01', kind: 'plant', nodes: /large_/, patch: { count: 3, radius: 0.09 }, tufts: { n: 60, radius: 1.05, tall: 1.9 }, scale: 1.7, distances: [0, 40], courses: [CG], use: 'grass tuft patch, instance densely' },
  'flowers-orange': { src: 'flower_gazania', kind: 'plant', nodes: /_[efgh]_/, patch: { count: 6, radius: 0.4 }, scale: 2, lods: [3500], courses: [CG], use: 'orange flower patch' },
  'flowers-yellow': { src: 'celandine_01', kind: 'plant', nodes: /./, patch: { count: 9, radius: 0.35 }, scale: 2.2, lods: [3500], courses: [CG], use: 'yellow ground flowers' },
  'flowers-pink': { src: 'periwinkle_plant', kind: 'plant', nodes: /0[1236]/, patch: { count: 5, radius: 0.3 }, scale: 2, lods: [4000], courses: [CG], use: 'tall pink flowers' },
  // ---- Red Canyon
  'tree-quiver': { src: 'quiver_tree_01', ...prop, lods: [11000, 3200, 700], colliderSkip: /leaf/, scale: 2.4, courses: [RC], use: 'tall aloe tree, 6.5 m' },
  'aloe-stout': { src: 'quiver_tree_02', ...prop, lods: [9000, 2600, 600], scale: 2.2, courses: [RC], use: 'stout aloe, 3.2 m' },
  'tree-dead': { src: 'island_tree_02', kind: 'tree', leaves: /leaves/, leafless: true, scale: 2.2, collider: 1900, courses: [RC, SS], use: 'bare gnarled tree, 7 m' },
  'trunk-dead': { src: 'dead_quiver_trunk', ...prop, lods: [4000, 1200, 300], scale: 2.5, courses: [RC], use: 'standing dead trunk, 5 m' },
  'log-dead': { src: 'dead_tree_trunk_02', ...prop, courses: [RC], use: 'fallen log, 4 m' },
  'bush-dry': { src: 'searsia_burchellii', nodes: /medium/, kind: 'tree', leaves: /leaves|twigs/, noCollider: true, bake: { k: [90, 34], atlasSize: 1024, trunkTris: [2200, 600] }, courses: [RC], use: 'arid bush, 2.6 m, no collider' },
  'bush-dry-small': { src: 'wild_rooibos_bush', nodes: /_a$/, kind: 'plant', scale: 2, lods: [5000], courses: [RC], use: 'dry low bush' },
  // ---- Neon City
  'fire-escape': { src: 'modular_fire_escape', paint: { metal: 0.35, lift: 1.5, add: 14 }, nodes: /platform_middle|railing_middle|stairs/, offsets: { railing: [0, -0.9, 0], stairs: [0, 1.1, 0] }, ...prop, lods: [7900, 2600, 700], collider: 1800, courses: [NC], use: 'one storey (4 m) of fire escape, stack vertically' },
  'ac-unit': { src: 'exterior_aircon_unit', nodes: /unit$/, cutBelow: -0.02, ...prop, lods: [6000, 1200, 200], collider: 200, courses: [NC], use: 'wall or roof air conditioner' },
  'ac-unit-rusty': { src: 'exterior_aircon_unit', nodes: /rusted$/, cutBelow: -0.02, ...prop, lods: [6000, 1200, 200], collider: 200, courses: [NC, SS], use: 'rusty air conditioner' },
  'street-lamp': { src: 'street_lamp_01', paint: { metal: 0.35, lift: 1.5, add: 14 }, skip: /glass/, ...prop, lods: [9000, 2200, 400], collider: 500, scale: 1.5, glow: { street_lamp_01_bulb: { color: [1, 0.72, 0.4], intensity: 12 } }, courses: [NC], use: 'cast-iron lamp, 5.8 m, glowing bulb' },
  'utility-box': { src: 'utility_box_02', ...prop, lods: [5000, 1000], collider: 200, courses: [NC, SS], use: 'street cabinet' },
  'duct-straight': { src: 'modular_airduct_rectangular_01', nodes: /tripple_01$/, ...prop, lods: [3176, 900, 150], collider: 200, scale: 2, courses: [NC, SS], use: 'square roof duct, 3.6 m along Z' },
  'duct-corner': { src: 'modular_airduct_rectangular_01', nodes: /bend_02$/, ...prop, lods: [3392, 900, 200], collider: 300, scale: 2, courses: [NC, SS], use: 'square duct bend' },
  'vent-fan': { src: 'modular_airduct_circular_01', nodes: /circular_fan$/, ...prop, lods: [3340, 1000, 250], collider: 500, scale: 4, pivot: 'center', courses: [NC, SS], use: 'round fan, 2.2 m, axis Z' },
  'duct-round': { src: 'modular_airduct_circular_01', nodes: /circular_triple$/, ...prop, lods: [512, 200], collider: 150, scale: 3, courses: [NC, SS], use: 'round duct, 4.3 m along Z' },
  'water-tower': { kind: 'original', mats: { rust: 'rust', planks: 'planks', roof: 'corrugated' }, collider: 1200, courses: [NC], use: 'rooftop water tank on legs, 9.6 m' },
  'lattice-mast': { kind: 'original', mats: { paint: 'rusty-paint', dish: { params: { color: [0.55, 0.57, 0.6], roughness: 0.5, metalness: 0.4 } }, beacon: { params: { color: [0.2, 0, 0], roughness: 0.4, metalness: 0 }, glow: { color: [1, 0.05, 0.03], intensity: 20 } } }, collider: 2000, courses: [NC, SS], use: 'radio mast with dishes and red beacon, 32 m' },
  // ---- Frost Caverns
  'fir-snow-a': { src: 'fir_sapling_medium', nodes: /_a_/, kind: 'tree', leaves: /twigs/, bake: { k: [230, 80], droop: 0.35, snow: 0.8, trunkTris: [2500, 700] }, courses: [FC], use: 'snowy fir, 8.8 m' },
  'fir-snow-b': { src: 'fir_sapling_medium', nodes: /_c_/, kind: 'tree', leaves: /twigs/, bake: { k: [180, 64], droop: 0.35, snow: 0.8, trunkTris: [2000, 600] }, courses: [FC], use: 'snowy fir, 5.9 m' },
  icicles: { kind: 'original', mats: { ice: 'ice-blue' }, collider: 900, pivot: 'top', courses: [FC], use: 'hanging icicle cluster, hangs down from its origin' },
  'ice-spire': { kind: 'original', mats: { ice: 'ice-blue' }, collider: 900, pivot: 'origin', courses: [FC], use: 'tall ice crystals, 8 m' },
  'ice-shards': { kind: 'original', mats: { ice: 'ice-cracked' }, collider: 1200, pivot: 'origin', courses: [FC], use: 'low spiky ice crystals' },
  // ---- Storm Spire
  'gear-large': { kind: 'original', mats: { body: 'rusty-paint', hub: 'yellow-paint' }, collider: 1500, pivot: 'center', courses: [SS], use: 'gear, 10 m, axis Z, 28 teeth (meshes with gear-small at 7.33 m centre distance)' },
  'gear-small': { kind: 'original', mats: { body: 'rust', hub: 'yellow-paint' }, collider: 1000, pivot: 'center', courses: [SS], use: 'gear, 5 m, axis Z, 14 teeth' },
  'crane-mast': { kind: 'original', mats: { paint: 'yellow-paint', rust: 'rust' }, collider: 2000, courses: [SS], use: 'tower crane mast, 42.5 m' },
  'crane-jib': { kind: 'original', mats: { paint: 'yellow-paint', rust: 'rust', weight: 'concrete' }, collider: 2000, pivot: 'origin', courses: [SS], use: 'crane arm, 53 m along X; origin is the turning axis, put it at mast height 42.9' },
  catwalk: { kind: 'original', mats: { grate: 'grating', rust: 'rust', paint: 'yellow-paint' }, collider: 600, pivot: 'origin', courses: [SS], use: 'grated walkway with rails, 6 m along X, deck at y = 0' },
  'pipe-straight': { src: 'modular_industrial_pipes_01', nodes: /pipe02$/, ...prop, lods: [648, 250], collider: 200, scale: 4, courses: [SS, NC], use: 'flanged pipe, 7.8 m tall, 0.85 m wide' },
  'pipe-elbow': { src: 'modular_industrial_pipes_01', nodes: /pipe04$/, ...prop, lods: [840, 300], collider: 300, scale: 4, courses: [SS, NC], use: 'pipe bend, 1.7 m' },
  'pipe-offset': { src: 'modular_industrial_pipes_01', nodes: /pipe03$/, ...prop, lods: [984, 350], collider: 400, scale: 4, courses: [SS], use: 'S-bend pipe, 5.2 m' },
  'pipe-valve': { src: 'modular_industrial_pipes_01', nodes: /pipe08$/, ...prop, lods: [5788, 1500, 350], collider: 600, scale: 4, courses: [SS], use: 'pipe with red valve wheel' },
  'overhead-crane': { src: 'overhead_crane', nodes: /crane$|winch/, ...prop, lods: [14500, 4200, 1000], collider: 2000, courses: [SS], use: 'gantry crane with hook, 12 m' },
  compressor: { src: 'old_military_compressor', skip: /glass/, ...prop, lods: [12000, 3000, 600], collider: 800, scale: 1.8, courses: [SS], use: 'old compressor, 2 m' },
  'barrel-red': { src: 'Barrel_01', ...prop, lods: [2682, 700, 150], collider: 120, courses: [SS, NC], use: 'red oil drum' },
  'barrel-blue': { src: 'barrel_03', ...prop, lods: [1473, 500, 150], collider: 120, courses: [SS, NC], use: 'blue oil drum' },
  'gas-tank': { src: 'small_lpg_tank', ...prop, lods: [6000, 1500, 300], collider: 400, scale: 3, courses: [SS], use: 'pressure tank, 1.9 m' },
  'flood-light': { src: 'flood_lights', nodes: /standing_double_a_(?!cable)/, ...prop, lods: [8000, 2200, 500], collider: 500, scale: 1.8, glow: { flood_lights_glass: { color: [1, 0.92, 0.78], intensity: 15 } }, courses: [SS, NC], use: 'work light on tripod, 3 m, glowing' },
  'fort-tower': { src: 'modular_fort_01', nodes: /tower_round$/, res: '2k', ...prop, lods: [4772, 2400, 700], collider: 1800, courses: [SS], use: 'round stone tower, 16 m wide, 13.5 m tall' },
  'fort-gate': { src: 'modular_fort_01', nodes: /wall_thin_gate_01$/, res: '2k', ...prop, lods: [1368, 700], collider: 900, courses: [SS], use: 'stone wall with gateway, 7.4 m along Z' },
  'fort-wall': { src: 'modular_fort_01', nodes: /wall_thick_straight_01$/, res: '2k', ...prop, lods: [2340, 1100, 400], collider: 900, courses: [SS], use: 'thick battlement wall, 14.6 m along Z' },
};

// Material slots of the pilot. Slots with maps share one neutral texture set, so changing material.color restyles the suit.
export const PILOT = {
  v: 2, size: 2048, courses: all,
  materials: {
    suit_main: { color: '#26303d', roughness: 1, maps: true },
    suit_accent: { color: '#e8601c', roughness: 1, maps: true },
    suit_trim: { color: '#15171b', roughness: 1, maps: true },
    helmet: { color: '#e9e7e2', roughness: 0.28 },
    visor: { color: '#1a1206', roughness: 0.06, metalness: 0.9 },
    pack: { color: '#1c2430', roughness: 0.7 },
  },
};
