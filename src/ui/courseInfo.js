import { COURSE_IDS } from '../core/constants.js';
import { SUITS, TRAILS, ruleFor } from '../save/catalog.js';
import { MEDAL_NAMES } from './art.js';
import { courseDef } from './courseDefs.js';

/** Names and blurbs shown until (or unless) the real course definitions provide their own. */
const info = {
  'cloud-gardens': { name: 'Cloud Gardens', blurb: 'Green islands adrift in the morning sun. Wide gaps and gentle winds.' },
  'red-canyon': { name: 'Red Canyon', blurb: 'Hug the canyon walls, slip the arches and ride the warm air up.' },
  'neon-city': { name: 'Neon City', blurb: 'Rain-slick towers after dark. Turn hard and mind the traffic.' },
  'frost-caverns': { name: 'Frost Caverns', blurb: 'Tight tunnels of blue ice. Tuck in and hold your nerve.' },
  'storm-spire': { name: 'Storm Spire', blurb: 'Circle the last tower while the storm tries to take you.' },
};
for (const id of COURSE_IDS) Object.assign(info[id], { id, order: COURSE_IDS.indexOf(id), medals: null });

export const MODE_INFO = {
  time: { name: 'Time Attack', short: 'Time', blurb: 'Reach the finish as fast as you can. Race your own ghost.' },
  score: { name: 'Score Attack', short: 'Score', blurb: 'Fly close to danger and chain near misses to build a combo.' },
  practice: { name: 'Practice', short: 'Practice', blurb: 'No clock and no medals. Learn the line at your own pace.' },
};

export const courseInfo = (id) => info[id] ?? info[COURSE_IDS[0]];

/** Takes names, blurbs and medal targets from the course definitions. */
export function setCourseDefs(defs) {
  for (const def of defs) {
    const target = info[def?.id];
    if (!target) continue;
    for (const key of ['name', 'blurb', 'medals']) if (def[key]) target[key] = def[key];
  }
}

/** The menus still work if a definition is missing. */
export async function loadCourseDefs() {
  setCourseDefs((await Promise.all(COURSE_IDS.map(courseDef))).filter(Boolean));
}

/** Tells the player how to earn something, for example "Silver or better on Cloud Gardens". */
export function unlockText(id) {
  const rule = ruleFor(id);
  if (!rule || rule.kind === 'start') return '';
  const tier = rule.tier === 'gold' ? 'Gold' : `${MEDAL_NAMES[rule.tier]} or better`;
  if (rule.kind === 'course') return `${tier} on ${courseInfo(rule.course).name}`;
  if (rule.n === COURSE_IDS.length) return `${tier} on every course`;
  return rule.n === 1 ? `${tier} on any course` : `${tier} on ${rule.n} courses`;
}

/** What an unlocked id is, for announcements. */
export function describeUnlock(id) {
  if (info[id]) return { kind: 'New course', name: info[id].name };
  const suit = SUITS.find((s) => s.id === id);
  if (suit) return { kind: 'New suit', name: suit.name, suit };
  const trail = TRAILS.find((t) => t.id === id);
  return trail ? { kind: 'New trail', name: trail.name, trail } : { kind: 'Unlocked', name: id };
}
