import { COURSE_IDS, MODES } from '../core/constants.js';
import { DEFAULT_STYLE, SUITS, TRAILS, TIERS, UNLOCKABLE_IDS, medalRank, ruleFor } from './catalog.js';
import { cleanName } from '../net/protocol.js';
import { PRESETS, PRESET_KEYS, SETTINGS_SCHEMA, cleanSetting, defaultSettings, sameSetting } from './settingsSchema.js';
import { decodeGhost, encodeGhost } from './ghostCodec.js';

const VERSION = 1;
const KEY = 'skyrift.save';
const BACKUP_KEY = 'skyrift.save.damaged';
const GHOST_PREFIX = 'skyrift.ghost.';
/** Practice runs are never ranked. */
const RANKED = ['time', 'score'];
const MAX_TIME = 3600;
const MAX_SPLITS = 200;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const cleanNumber = (v, min, max) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null);
const cleanId = (v, list, fallback) => (list.some((x) => x.id === v) ? v : fallback);

function cleanRun(run, mode) {
  if (!isObject(run)) return null;
  const time = cleanNumber(run.time, 0.001, MAX_TIME);
  const score = cleanNumber(run.score, 0, 1e9);
  if (mode === 'time' ? time === null : score === null) return null;
  const splits = Array.isArray(run.splits) && run.splits.length <= MAX_SPLITS
    && run.splits.every((s) => cleanNumber(s, 0, MAX_TIME) !== null) ? [...run.splits] : [];
  return { time, score, medal: TIERS.includes(run.medal) ? run.medal : null, splits };
}

/** Uses localStorage when it works, and memory when it is missing or blocked. */
function openStorage(given) {
  const memory = new Map();
  const fallback = {
    getItem: (k) => memory.get(k) ?? null,
    setItem: (k, v) => memory.set(k, String(v)),
    removeItem: (k) => memory.delete(k),
  };
  try {
    const store = given ?? globalThis.localStorage;
    if (!store) return { store: fallback, persistent: false };
    store.getItem(KEY);
    return { store, persistent: true };
  } catch {
    return { store: fallback, persistent: false };
  }
}

/** Colours and ids for a suit and trail, in the shape that style:change carries. */
export function styleOf(suitId, trailId) {
  const suit = SUITS.find((s) => s.id === suitId) ?? SUITS[0];
  const trail = TRAILS.find((t) => t.id === trailId) ?? TRAILS[0];
  return { suit: suit.primary, trail: trail.color, suitId: suit.id, trailId: trail.id };
}

/** Settings, best runs, medals, ghosts, unlocks and the chosen style, kept in localStorage. */
export class SaveStore {
  #store;
  #inMemory;
  #data;
  /** The confirmed settings. `#data.settings` may be ahead of them while the player tries things out. */
  #kept;
  #previous = new Map();

  constructor(storage) {
    const { store, persistent } = openStorage(storage);
    this.#store = store;
    /** False when progress cannot be kept after the game closes. */
    this.persistent = persistent;
    this.#inMemory = !persistent;
    this.#data = this.#load();
    this.#kept = { ...this.#data.settings };
  }

  #load() {
    let raw = null;
    let parsed = null;
    try {
      raw = this.#store.getItem(KEY);
      parsed = raw ? JSON.parse(raw) : null;
    } catch { /* damaged: handled below */ }
    if (raw && !isObject(parsed)) {
      try { this.#store.setItem(BACKUP_KEY, raw); } catch { /* no room for a backup */ }
    }
    return this.#clean(isObject(parsed) ? parsed : {});
  }

  // Every field is checked on its own, so one bad value never costs the player the rest.
  #clean(src) {
    const settings = defaultSettings();
    if (isObject(src.settings)) {
      for (const key of Object.keys(SETTINGS_SCHEMA)) settings[key] = cleanSetting(key, src.settings[key]);
    }
    const runs = {};
    for (const id of COURSE_IDS) {
      runs[id] = {};
      for (const mode of RANKED) {
        const run = cleanRun(src.runs?.[id]?.[mode], mode);
        if (run) runs[id][mode] = run;
      }
    }
    const data = {
      v: VERSION,
      settings,
      runs,
      style: {
        suit: cleanId(src.style?.suit, SUITS, DEFAULT_STYLE.suit),
        trail: cleanId(src.style?.trail, TRAILS, DEFAULT_STYLE.trail),
      },
      tutorialDone: src.tutorialDone === true,
      name: typeof src.name === 'string' ? cleanName(src.name, '') : '',
      last: {
        courseId: COURSE_IDS.includes(src.last?.courseId) ? src.last.courseId : COURSE_IDS[0],
        mode: MODES.includes(src.last?.mode) ? src.last.mode : 'time',
      },
    };
    if (!this.#unlockedIn(data, data.style.suit)) data.style.suit = DEFAULT_STYLE.suit;
    if (!this.#unlockedIn(data, data.style.trail)) data.style.trail = DEFAULT_STYLE.trail;
    if (!this.#unlockedIn(data, data.last.courseId)) data.last.courseId = COURSE_IDS[0];
    return data;
  }

  #removeGhosts(exceptKey) {
    for (const id of COURSE_IDS) for (const mode of RANKED) {
      const key = `${GHOST_PREFIX}${id}.${mode}`;
      if (key !== exceptKey) try { this.#store.removeItem(key); } catch { /* storage is gone */ }
    }
  }

  // Progress matters more than ghosts: if storage is full, ghosts are dropped to make room.
  #write() {
    const text = JSON.stringify({ ...this.#data, settings: this.#kept });
    try { this.#store.setItem(KEY, text); this.persistent = !this.#inMemory; return; } catch { /* full */ }
    this.#removeGhosts();
    try { this.#store.setItem(KEY, text); this.persistent = true; } catch { this.persistent = false; }
  }

  // ---- settings ----

  /** Live object: read it freely, change it only with the methods below. */
  get settings() { return this.#data.settings; }

  /**
   * Changes a setting for now, without saving it: keepSettings() or undoSettings() decides later.
   * A preset sets its whole group; changing one of that group by hand makes it 'custom'.
   */
  previewSetting(key, value) {
    const s = this.#data.settings;
    if (!(key in SETTINGS_SCHEMA)) return false;
    const next = cleanSetting(key, value, s[key]);
    if (sameSetting(next, s[key])) return false;
    s[key] = next;
    if (key === 'preset') Object.assign(s, PRESETS[next]);
    else if (PRESET_KEYS.includes(key)) s.preset = 'custom';
    return true;
  }

  previewDefaults() { Object.assign(this.#data.settings, defaultSettings()); }

  /** Names of the settings that differ from the saved ones. */
  get unsaved() { return Object.keys(SETTINGS_SCHEMA).filter((k) => !sameSetting(this.#data.settings[k], this.#kept[k])); }

  keepSettings() {
    this.#kept = { ...this.#data.settings };
    this.#write();
  }

  /** @returns {string[]} the names of the settings that went back */
  undoSettings() {
    const changed = this.unsaved;
    Object.assign(this.#data.settings, this.#kept);
    return changed;
  }

  /** Changes a setting and saves it straight away. */
  setSetting(key, value) {
    const changed = this.previewSetting(key, value);
    if (changed) this.keepSettings();
    return changed;
  }

  resetSettings() {
    this.previewDefaults();
    this.keepSettings();
  }

  // ---- runs ----

  /** @returns {{time, score, medal, splits}|null} */
  getBest(courseId, mode) { return this.#data.runs[courseId]?.[mode] ?? null; }

  /** The best run that the latest submit() was compared with, for the results screen. */
  getPreviousBest(courseId, mode) { return this.#previous.get(`${courseId}.${mode}`) ?? null; }

  /** Best medal on a course: in one mode, or in either when mode is left out. */
  getMedal(courseId, mode) {
    const modes = mode ? [mode] : RANKED;
    const rank = Math.max(0, ...modes.map((m) => medalRank(this.getBest(courseId, m)?.medal)));
    return TIERS[rank - 1] ?? null;
  }

  /**
   * Records a finished run.
   * @returns {{best:boolean, unlocked:string[]}} whether it is a new best, and any ids it opened
   */
  submit(result, ghost) {
    const { courseId, mode } = result ?? {};
    const run = RANKED.includes(mode) && COURSE_IDS.includes(courseId) ? cleanRun(result, mode) : null;
    if (!run) return { best: false, unlocked: [] };

    const before = UNLOCKABLE_IDS.filter((id) => this.isUnlocked(id));
    const old = this.getBest(courseId, mode);
    this.#previous.set(`${courseId}.${mode}`, old);
    const best = !old || (mode === 'time' ? run.time < old.time : run.score > old.score);
    // A medal, once earned, is never taken away.
    const medal = TIERS[Math.max(medalRank(run.medal), medalRank(old?.medal)) - 1] ?? null;
    this.#data.runs[courseId][mode] = { ...(best ? run : old), medal };
    this.#write();
    if (best) this.#saveGhost(courseId, mode, ghost);
    return { best, unlocked: UNLOCKABLE_IDS.filter((id) => !before.includes(id) && this.isUnlocked(id)) };
  }

  #saveGhost(courseId, mode, ghost) {
    const key = `${GHOST_PREFIX}${courseId}.${mode}`;
    const text = ghost ? encodeGhost(ghost) : null;
    try {
      // The old ghost no longer matches the best run, so it goes even if there is no new one.
      this.#store.removeItem(key);
      if (!text) return;
      try { this.#store.setItem(key, text); } catch {
        this.#removeGhosts(key);
        this.#store.setItem(key, text);
      }
    } catch { /* no room even so: the run still counts, only its ghost is lost */ }
  }

  /** @returns {{hz, count, pos:Float32Array, quat:Float32Array, tuck:Float32Array}|null} */
  getGhost(courseId, mode) {
    try {
      const text = this.#store.getItem(`${GHOST_PREFIX}${courseId}.${mode}`);
      return text ? decodeGhost(text) : null;
    } catch { return null; }
  }

  // ---- unlocks ----

  #unlockedIn(data, id) {
    const rule = ruleFor(id);
    if (!rule) return false;
    if (rule.kind === 'start') return true;
    const rankOf = (c) => Math.max(...RANKED.map((m) => medalRank(data.runs[c]?.[m]?.medal)));
    const need = medalRank(rule.tier);
    if (rule.kind === 'course') return rankOf(rule.course) >= need;
    return COURSE_IDS.filter((c) => rankOf(c) >= need).length >= rule.n;
  }

  /** Works for course, suit and trail ids. */
  isUnlocked(id) { return this.#unlockedIn(this.#data, id); }

  // ---- style, tutorial, last course ----

  /** `suit` and `trail` are colours, ready for Pilot.setStyle; `suitId` and `trailId` say which ones they are. */
  get style() { return styleOf(this.#data.style.suit, this.#data.style.trail); }

  /** Takes ids. Locked or unknown ones are ignored. */
  setStyle({ suit, trail } = {}) {
    const style = this.#data.style;
    if (SUITS.some((s) => s.id === suit) && this.isUnlocked(suit)) style.suit = suit;
    if (TRAILS.some((t) => t.id === trail) && this.isUnlocked(trail)) style.trail = trail;
    this.#write();
    return this.style;
  }

  /** What friends see in an online room. Until one is chosen it is a made-up one, kept so that it stays the same. */
  get playerName() {
    if (!this.#data.name) this.playerName = `Pilot ${10 + Math.floor(Math.random() * 90)}`;
    return this.#data.name;
  }
  set playerName(name) { this.#data.name = cleanName(name, this.#data.name); this.#write(); }

  get tutorialDone() { return this.#data.tutorialDone; }
  set tutorialDone(done) { this.#data.tutorialDone = done === true; this.#write(); }

  /** Remembered so the course screen opens where the player left off. */
  get last() { return { ...this.#data.last }; }
  setLast(courseId, mode) {
    if (COURSE_IDS.includes(courseId)) this.#data.last.courseId = courseId;
    if (MODES.includes(mode)) this.#data.last.mode = mode;
    this.#write();
  }
}
