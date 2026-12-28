/** Simulation runs at a fixed rate so physics is identical at any frame rate. */
export const FIXED_DT = 1 / 120;
/** Longest frame the simulation will try to catch up on (avoids a spiral after a hitch). */
export const MAX_FRAME_DT = 0.1;

export const FLIGHT = {
  GRAVITY: 20,
  STALL_SPEED: 12,
  CRUISE: 30,
  MAX_DIVE: 80,
  SINK: 3,
};

/** Collision radius of the pilot: normal, and fully tucked. */
export const PILOT_RADIUS = 0.75;
export const PILOT_RADIUS_TUCKED = 0.45;

export const COURSE_IDS = ['cloud-gardens', 'red-canyon', 'neon-city', 'frost-caverns', 'storm-spire'];
export const MODES = ['time', 'score', 'practice'];
