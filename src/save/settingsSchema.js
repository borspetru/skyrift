import { cleanBindings, defaultBindings } from '../flight/bindings.js';

/** Every setting: type, limits and default. Used for validation and to build the settings screen. */
const bool = (def) => ({ type: 'bool', def });
const range = (min, max, step, def) => ({ type: 'range', min, max, step, def });
const level = (max, def) => ({ type: 'level', min: 0, max, step: 1, def });

export const PRESETS = {
  low: { shadows: 0, ao: false, reflections: false, volumetrics: false, motionBlur: false, bloom: true, sss: false, particles: 0, antialias: false, maxRenderScale: 0.8 },
  medium: { shadows: 1, ao: false, reflections: false, volumetrics: true, motionBlur: true, bloom: true, sss: true, particles: 1, antialias: true, maxRenderScale: 0.9 },
  high: { shadows: 2, ao: true, reflections: true, volumetrics: true, motionBlur: true, bloom: true, sss: true, particles: 1, antialias: true, maxRenderScale: 1 },
  ultra: { shadows: 3, ao: true, reflections: true, volumetrics: true, motionBlur: true, bloom: true, sss: true, particles: 2, antialias: true, maxRenderScale: 1 },
};
/** Changing any of these by hand turns the preset into 'custom'. */
export const PRESET_KEYS = Object.keys(PRESETS.high);

const d = PRESETS.high;
export const SETTINGS_SCHEMA = {
  preset: { type: 'enum', values: ['low', 'medium', 'high', 'ultra', 'custom'], def: 'high' },
  shadows: level(3, d.shadows),
  ao: bool(d.ao),
  reflections: bool(d.reflections),
  volumetrics: bool(d.volumetrics),
  motionBlur: bool(d.motionBlur),
  motionBlurStrength: range(0, 1, 0.05, 0.5),
  bloom: bool(d.bloom),
  sss: bool(d.sss),
  particles: level(2, d.particles),
  antialias: bool(d.antialias),
  autoResolution: bool(true),
  maxRenderScale: range(0.5, 1, 0.05, d.maxRenderScale),
  /** Which button and key does what: see flight/bindings.js. Always replaced as a whole. */
  bindings: { type: 'bindings', def: defaultBindings() },
  /** What holding the tuck button does: 'speed' folds the wings, 'turn' opens them and folded is the normal state. */
  ltMode: { type: 'enum', values: ['speed', 'turn'], def: 'speed' },
  sensitivity: range(0.4, 2, 0.1, 1),
  invertY: bool(false),
  rumble: range(0, 1, 0.1, 0.8),
  mouseSteer: bool(true),
  cameraShake: range(0, 1, 0.1, 0.7),
  master: range(0, 1, 0.05, 0.8),
  music: range(0, 1, 0.05, 0.6),
  sfx: range(0, 1, 0.05, 0.85),
  showFps: bool(false),
};

export const defaultSettings = () =>
  Object.fromEntries(Object.entries(SETTINGS_SCHEMA).map(([k, s]) => [k, s.type === 'bindings' ? defaultBindings() : s.def]));

/** Settings are plain values, except the bindings. */
export const sameSetting = (a, b) => a === b || (typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b));

/** Returns a legal value for `key`, or `fallback` when `value` cannot be used. */
export function cleanSetting(key, value, fallback = SETTINGS_SCHEMA[key]?.def) {
  const s = SETTINGS_SCHEMA[key];
  if (!s) return undefined;
  if (s.type === 'bindings') return cleanBindings(value);
  if (s.type === 'bool') return typeof value === 'boolean' ? value : fallback;
  if (s.type === 'enum') return s.values.includes(value) ? value : fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const clamped = Math.min(s.max, Math.max(s.min, value));
  // Snap to the step, then drop floating point dust (0.30000000000000004).
  return Number((s.min + Math.round((clamped - s.min) / s.step) * s.step).toFixed(4));
}
