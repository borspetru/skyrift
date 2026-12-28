import { COURSE_IDS } from '../core/constants.js';

/**
 * Suits and trails, and how each is earned. `primary` and `color` are what the pilot model wears; `accent` is only used in the menu drawings.
 * Unlock rules: { kind:'start' }
 *             | { kind:'course', course, tier }   that medal (or better) on one course
 *             | { kind:'count', tier, n }         that medal (or better) on n courses
 */
export const SUITS = [
  { id: 'suit-signal', name: 'Signal', primary: '#f2541b', accent: '#14283a', unlock: { kind: 'start' } },
  { id: 'suit-glacier', name: 'Glacier', primary: '#eef4f6', accent: '#17324a', unlock: { kind: 'start' } },
  { id: 'suit-canopy', name: 'Canopy', primary: '#2f7d4f', accent: '#143524', unlock: { kind: 'course', course: 'cloud-gardens', tier: 'silver' } },
  { id: 'suit-ember', name: 'Ember', primary: '#9e2a1f', accent: '#35110d', unlock: { kind: 'course', course: 'red-canyon', tier: 'bronze' } },
  { id: 'suit-nocturne', name: 'Nocturne', primary: '#2d2a6e', accent: '#0f1030', unlock: { kind: 'course', course: 'neon-city', tier: 'bronze' } },
  { id: 'suit-aurora', name: 'Aurora', primary: '#1c8f8a', accent: '#0d2f3d', unlock: { kind: 'course', course: 'frost-caverns', tier: 'silver' } },
  { id: 'suit-tempest', name: 'Tempest', primary: '#2b3137', accent: '#0f1316', unlock: { kind: 'course', course: 'storm-spire', tier: 'bronze' } },
  { id: 'suit-gilded', name: 'Gilded', primary: '#d9a227', accent: '#4a3209', unlock: { kind: 'count', tier: 'gold', n: 5 } },
];

export const TRAILS = [
  { id: 'trail-vapour', name: 'Vapour', color: '#ffffff', unlock: { kind: 'start' } },
  { id: 'trail-flare', name: 'Flare', color: '#ff7a3c', unlock: { kind: 'count', tier: 'bronze', n: 1 } },
  { id: 'trail-tide', name: 'Tide', color: '#39b8e8', unlock: { kind: 'count', tier: 'bronze', n: 3 } },
  { id: 'trail-fern', name: 'Fern', color: '#5fce7b', unlock: { kind: 'count', tier: 'silver', n: 2 } },
  { id: 'trail-orchid', name: 'Orchid', color: '#e069c4', unlock: { kind: 'count', tier: 'silver', n: 4 } },
  { id: 'trail-aurum', name: 'Aurum', color: '#f4c03e', unlock: { kind: 'count', tier: 'gold', n: 3 } },
];

export const DEFAULT_STYLE = Object.freeze({ suit: 'suit-signal', trail: 'trail-vapour' });

export const TIERS = ['bronze', 'silver', 'gold'];
/** 0 = no medal, 3 = gold. */
export const medalRank = (medal) => TIERS.indexOf(medal) + 1;

/** The rule that opens a course: any medal on the one before it. */
export function courseRule(id) {
  const i = COURSE_IDS.indexOf(id);
  if (i < 0) return null;
  return i === 0 ? { kind: 'start' } : { kind: 'course', course: COURSE_IDS[i - 1], tier: 'bronze' };
}

export const ruleFor = (id) =>
  courseRule(id) ?? SUITS.find((s) => s.id === id)?.unlock ?? TRAILS.find((t) => t.id === id)?.unlock ?? null;

/** Every id that can be locked. */
export const UNLOCKABLE_IDS = [...COURSE_IDS, ...SUITS.map((s) => s.id), ...TRAILS.map((t) => t.id)];
