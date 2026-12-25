// Scores a flight phase by phase. No drawing here, so it can be tested on its own.
import { DEG, KT, FT, scoreLanding } from './physics.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const PHASES = {
  out: { name: 'Taxi to runway', weight: 15 },
  takeoff: { name: 'Take-off', weight: 20 },
  flight: { name: 'Flight', weight: 20 },
  landing: { name: 'Landing', weight: 30 },
  in: { name: 'Taxi to parking', weight: 15 },
};
const GRADES = [[90, 'Excellent flight'], [75, 'Good flight'], [55, 'Fair flight'], [0, 'Rough flight']];

export class Journey {
  constructor() {
    this.phase = null;
    // Finished phases: key to { score, note }, or { skipped: true }.
    this.done = {};
    this.lost = {};
    this.g = 1;
  }

  begin(phase) {
    if (this.phase === phase || this.done[phase]) return;
    this.phase = phase;
    this.lost = {};
    this.time = this.auto = 0;
    this.yaw = null;
  }

  // Points lost so far in this phase. Each reason has a limit, so one mistake never costs everything.
  #lose(reason, points, most = 40) {
    if (points > 0) this.lost[reason] = Math.min(most, (this.lost[reason] ?? 0) + points);
  }

  get now() { return Math.round(clamp(100 - Object.values(this.lost).reduce((a, b) => a + b, 0), 0, 100)); }

  // Closes the current phase and returns it for display.
  end() {
    const { phase } = this;
    if (!phase) return null;
    if ((phase === 'out' || phase === 'in') && this.time > 0) this.#lose('automatic taxi', 20 * this.auto / this.time, 20);
    const worst = Object.entries(this.lost).sort((a, b) => b[1] - a[1])[0];
    this.done[phase] = { score: this.now, note: worst && worst[1] >= 1.5 ? worst[0] : '' };
    this.phase = null;
    this.lost = {};
    return { name: PHASES[phase].name, ...this.done[phase] };
  }

  skip(phase) {
    this.done[phase] = { skipped: true };
    if (this.phase === phase) { this.phase = null; this.lost = {}; }
  }

  // Taxi: `t` is { auto, away, crossed }.
  taxi(dt, a, t) {
    this.time += dt;
    if (t.auto) this.auto += dt;
    const turn = this.yaw === null ? 0 : Math.abs(Math.atan2(Math.sin(a.euler.y - this.yaw), Math.cos(a.euler.y - this.yaw))) / Math.max(dt, 1e-4);
    this.yaw = a.euler.y;
    this.#lose('taxi speed too high', Math.max(0, a.speed * KT - 28) * 0.4 * dt);
    if (turn > 0.1) this.#lose('turned too fast', Math.max(0, a.speed * KT - 14) * 0.5 * dt, 30);
    this.#lose('left the green line', Math.max(0, t.away - 9) * 0.25 * dt);
    if (t.crossed) this.#lose('passed the red bar without clearance', 40);
  }

  // Take-off roll and first climb; `off` is metres from the centreline while on the runway.
  takeoff(dt, a, off) {
    this.time += dt;
    const kt = a.ias * KT;
    if (a.onGround) {
      if (kt > 25) this.#lose('drifted off the centreline', Math.max(0, Math.abs(off) - 2.5) * 0.7 * dt, 30);
      this.was = kt;
    } else {
      if (this.was) {
        this.#lose(this.was > a.type.vr ? 'lifted off late' : 'lifted off early', Math.max(0, Math.abs(this.was - a.type.vr - 7) - 11) * 1.5, 30);
        this.was = 0;
      }
      this.#lose('climbed too steeply', Math.max(0, a.pitch / DEG - 17) * 0.8 * dt, 25);
      this.#lose('banked too low', Math.max(0, Math.abs(a.bank) / DEG - 20) * 0.4 * dt, 25);
    }
    if (a.stallWarn) this.#lose('stall warning', 12 * dt);
  }

  // `cross` is metres from the route, 0 in free flight. In a storm the bumps are not the pilot's fault.
  flight(dt, a, cross = 0, storm = false) {
    this.time += dt;
    this.g += ((a.gLoad ?? 1) - this.g) * Math.min(1, dt * 2);
    if (!storm) this.#lose('rough handling', Math.max(0, Math.abs(this.g - 1) - 0.35) * 7 * dt);
    if (!storm) this.#lose('banked too steeply', Math.max(0, Math.abs(a.bank) / DEG - 34) * 0.15 * dt);
    this.#lose('flew too fast', Math.max(0, a.ias * KT - 335) * 0.1 * dt, 25);
    this.#lose('left the route', Math.max(0, Math.abs(cross) - 900) * 0.001 * dt, 25);
    if (!a.type?.fixedGear && a.gearPos > 0.5 && a.agl * FT > 6000) this.#lose('gear left down', 0.5 * dt, 15);
    if (a.stallWarn) this.#lose('stall warning', 10 * dt);
  }

  // `l` is the physics touchdown record.
  landing(l) {
    this.phase = null;
    const { score } = scoreLanding(l), feet = Math.round(l.sink * 196.85);
    const note = !l.runway ? 'missed the runway' : feet > 300 ? `firm touchdown, ${feet} ft/min` : l.fromAim > 350 ? `touched down ${Math.round(l.fromAim)} m from the aiming point` : Math.abs(l.x) > 5 ? 'off the centreline' : '';
    this.done.landing = { score, note };
    return { name: PHASES.landing.name, score, note };
  }

  // Weighted over the phases actually flown; null when none was.
  total() {
    let sum = 0, weight = 0;
    for (const [k, d] of Object.entries(this.done)) if (!d.skipped) { sum += d.score * PHASES[k].weight; weight += PHASES[k].weight; }
    if (!weight) return null;
    const score = Math.min(100, Math.round(sum / weight) + (this.bonus ?? 0));
    return { score, grade: GRADES.find(([s]) => score >= s)[1] };
  }

  rows() { return Object.keys(PHASES).filter((k) => this.done[k]).map((k) => ({ name: PHASES[k].name, ...this.done[k] })); }
}
