/** Points, combo, near misses and medals. Deterministic: only simulation state goes in. */

export const SCORING = {
  ring: 100, boostRing: 150, finish: 500,
  nearDistance: 2.5, // metres between the pilot's body and the surface
  nearSpeed: 18,
  nearMin: 50, nearMax: 200,
  nearCooldown: 1.2, // seconds before the same obstacle can pay again
  ringBoost: 0.5, boostRingBoost: 1, // seconds of automatic boost
  lowDistance: 5, lowSpeed: 25, lowDelay: 0.6, lowRate: 60,
  comboMax: 10, comboTime: 5, comboDecay: 1.5,
  trickRepeat: [1, 0.6, 0.3, 0.15], // what the same trick is worth again and again
  trickFresh: 12, // seconds that make up for one repeat, counted for each trick by itself
  trickComboMax: 5, // tricks are a bonus: flying the course well stays worth more
  trickCombo: 0.5, // tricks worth less than this do not feed the combo
  timeBonus: 25, // per second under the bronze time, in score attack
};

export class Scoring {
  constructor() { this.reset(); }

  reset() {
    this.points = 0; // exact; `score` is the rounded value to show
    this.combo = 1;
    this.maxCombo = 1;
    this.timer = 0;
    this.window = SCORING.comboTime;
    this.nearMisses = 0;
    this.tricks = 0;
    this.trickRuns = new Map(); // id -> { t, repeats }
    this.trickShare = 1;
    this.lowTime = 0;
    this.lowTotal = 0;
    this.pass = { id: 0, min: Infinity, paid: false };
    this.paidAt = new Map();
    this.last = { distance: 0, points: 0 };
  }

  get score() { return Math.round(this.points); }
  /** 1 = combo just refreshed, 0 = about to drop. */
  get comboTimer() { return this.combo > 1 ? Math.max(0, Math.min(1, this.timer / this.window)) : 0; }

  #raise() {
    this.combo = Math.min(SCORING.comboMax, this.combo + 1);
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.timer = this.window = SCORING.comboTime;
  }

  add(base) {
    const points = Math.round(base * this.combo);
    this.points += points;
    return points;
  }

  ring(type) {
    const points = this.add(type === 'boost' ? SCORING.boostRing : type === 'finish' ? SCORING.finish : SCORING.ring);
    this.#raise();
    return points;
  }

  /** A landed trick. `trickShare` then says what it was worth, so that boost and slow time can follow. */
  trick(id, base, t) {
    const { trickRepeat, trickFresh, trickCombo, trickComboMax } = SCORING, last = this.trickRuns.get(id);
    const repeats = last ? Math.max(0, Math.min(trickRepeat.length - 1, last.repeats + 1 - Math.floor((t - last.t) / trickFresh))) : 0;
    this.trickRuns.set(id, { t, repeats });
    this.trickShare = trickRepeat[repeats];
    this.tricks++;
    const points = Math.round(base * this.trickShare * Math.min(this.combo, trickComboMax));
    this.points += points;
    if (this.trickShare >= trickCombo) this.#raise();
    return points;
  }

  breakCombo() { this.combo = 1; this.timer = 0; }

  /** After a crash or respawn: the combo is gone and half-finished near misses do not count. */
  crash() {
    this.breakCombo();
    this.pass.id = 0; this.pass.min = Infinity; this.pass.paid = false;
    this.lowTime = 0;
  }

  /**
   * One step of near-miss, low-flying and combo logic.
   * @param {number} clearance metres from the pilot's body to the nearest surface (Infinity if none is near)
   * @param {number} id obstacle that surface belongs to
   * @returns {{distance:number, points:number}|null} a near miss that was completed in this step (object is reused)
   */
  step(dt, t, clearance, id, speed) {
    let result = null;
    const p = this.pass;
    // A near miss pays at the moment the gap starts to open again, so a crash never earns one.
    if (p.id && !p.paid && (id !== p.id || clearance > p.min + 0.15 || clearance === Infinity)) {
      p.paid = true;
      if (speed >= SCORING.nearSpeed && t - (this.paidAt.get(p.id) ?? -Infinity) > SCORING.nearCooldown) {
        this.paidAt.set(p.id, t);
        const close = 1 - Math.max(0, p.min) / SCORING.nearDistance;
        const base = Math.round((SCORING.nearMin + (SCORING.nearMax - SCORING.nearMin) * close) / 5) * 5;
        this.last.distance = p.min;
        this.last.points = this.add(base);
        this.nearMisses++;
        this.#raise();
        result = this.last;
      }
    }
    if (clearance < SCORING.nearDistance) {
      if (id !== p.id) { p.id = id; p.min = clearance; p.paid = false; } else if (!p.paid) p.min = Math.min(p.min, clearance);
    } else if (clearance > SCORING.nearDistance + 1.5) { p.id = 0; p.min = Infinity; p.paid = false; }

    if (clearance < SCORING.lowDistance && speed > SCORING.lowSpeed) {
      this.lowTime += dt;
      if (this.lowTime > SCORING.lowDelay) {
        this.lowTotal += dt;
        this.points += SCORING.lowRate * (1.3 - 0.6 * clearance / SCORING.lowDistance) * this.combo * dt;
        this.timer = Math.min(this.window, this.timer + dt * 1.2); // holds the combo while skimming
      }
    } else this.lowTime = 0;

    if (this.combo > 1) {
      this.timer -= dt;
      if (this.timer <= 0) { this.combo--; this.timer = this.window = SCORING.comboDecay; }
    }
    return result;
  }
}

/** Medal for a finished run. Times: lower is better; scores: higher is better. */
export function medalFor(medals, mode, time, score) {
  const table = mode === 'time' ? medals?.time : mode === 'score' ? medals?.score : null;
  if (!table) return null;
  for (const tier of ['gold', 'silver', 'bronze']) {
    if (mode === 'time' ? time <= table[tier] : score >= table[tier]) return tier;
  }
  return null;
}

/** Time against the best run at the same ring; negative = ahead. Null without a best run. */
export function splitAgainst(best, index, time) {
  const b = best?.splits?.[index];
  return Number.isFinite(b) ? time - b : null;
}
