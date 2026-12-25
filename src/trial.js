// One daily challenge in progress: puts the aircraft where the challenge starts, says what to do, and
// measures how well it is done. Pure flight data in, figures for scoring.js out.
import { cruise, steady, DEG, KT, FT, FPM, GEAR_HEIGHT } from './physics.js';
import { PARTS, scoreTask, gradeOf } from './scoring.js';

const CLIMB = 1500, HOLD = 75, CRUISE = 5000;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), round5 = (v) => Math.round(v / 5) * 5;
// The same sequence of chances for everyone on one day.
const seeded = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export class Trial {
  constructor(c, end, type) {
    // The height to reach or hold, in feet as the ALT instrument shows it: above the sea, in round figures.
    const over = c.kind === 'turbulence' ? CRUISE : CLIMB, field = end.aim.elev * FT;
    this.alt = Math.ceil((field + over) / 100) * 100;
    this.top = this.alt / FT - end.aim.elev;
    Object.assign(this, { c, kind: c.kind, end, type, t: 0, done: false, failed: null, called: false, sum: {}, n: 0 });
    const start = { takeoff: type.vr + 25, goaround: type.vref + 20, turbulence: type.vref + (type.small ? 45 : 65) }[c.kind];
    // The speed to hold, in knots; slow aircraft hold less extra.
    this.speed = start && round5(type.vref < 100 ? start - 5 : start);
    this.r = { landing: null, takeoff: { off: 0, side: 0, gear: type.fixedGear ? 0 : 999 }, goaround: { power: 999, lost: 0, side: 0, gear: type.fixedGear ? 0 : 999, touch: 0 }, turbulence: {} }[c.kind];
  }

  // Metres right of the runway's line, and height above the runway.
  side({ pos }) { const { end: e } = this; return (pos.x - e.aim.x) * -e.dz + (pos.z - e.aim.z) * e.dx; }
  height({ pos }) { return pos.y - GEAR_HEIGHT - this.end.aim.elev; }

  place(a) {
    const { c, end: e, type } = this;
    a.random = seeded(c.day);
    a.bumps = 0;
    if (this.kind === 'takeoff') return;
    if (this.kind === 'turbulence') {
      a.pos.set(e.aim.x - e.dx * 5500, e.aim.elev + this.top + GEAR_HEIGHT, e.aim.z - e.dz * 5500);
      const v = this.speed / KT / Math.sqrt(a.density), calm = cruise(type, a.density, v);
      a.vel.set(e.dx * v, 0, e.dz * v);
      a.euler.set(calm.alpha, e.yaw, 0);
      Object.assign(a, { flaps: 0, flapPos: 0, gearDown: !!type.fixedGear, gearPos: type.fixedGear ? 1 : 0, throttle: calm.thrust, engine: calm.thrust });
    } else {
      const dist = this.kind === 'goaround' ? 1900 : 5500, k = Math.max(0.5, type.vref / 138), far = -(a.pos.x - e.aim.x) * e.dx - (a.pos.z - e.aim.z) * e.dz, near = Math.max(0, far - dist);
      a.pos.x += e.dx * near - e.dz * c.side * k; a.pos.z += e.dz * near + e.dx * c.side * k;
      a.pos.y += c.high * k - near * Math.tan(3 * DEG);
      // Turned away with the wind still carried along, and perhaps too fast.
      const v = (type.vref + 3 + c.fast) / KT / Math.sqrt(a.density), calm = steady(type, a.density, v), yaw = a.euler.y - c.turn * DEG, w = a.wind;
      a.vel.set(-Math.sin(yaw) * v * Math.cos(3 * DEG) + w.x, -v * Math.sin(3 * DEG), -Math.cos(yaw) * v * Math.cos(3 * DEG) + w.z);
      a.euler.set(calm.alpha - 3 * DEG, yaw, 0);
      if (c.clean && !type.fixedGear) Object.assign(a, { gearDown: false, gearPos: 0, flaps: 1, flapPos: 1 });
    }
    a.quat.setFromEuler(a.euler);
  }

  // What to do, in one line that stays on the screen.
  get goal() {
    const kt = `${this.speed} kt`, alt = `${this.alt.toLocaleString('en')} ft`, { ident } = this.end;
    const heading = String(Math.round(((-this.end.yaw / DEG) % 360 + 360) % 360) || 360).padStart(3, '0');
    return {
      landing: `Land on runway ${ident} and stop. Softly, near the aiming point, on the centre line`,
      takeoff: `Lift the nose at ${this.type.vr} kt. Climb straight ahead at ${kt} to ${alt}${this.type.fixedGear ? '' : ', gear up'}`,
      turbulence: `Hold ${alt}, heading ${heading} and ${kt} for ${HOLD} seconds`,
      goaround: `Approach runway ${ident}. When the tower calls: full thrust, climb straight ahead at ${kt} to ${alt}${this.type.fixedGear ? '' : ', gear up'}`,
    }[this.kind];
  }

  // Short figures beside the goal while flying.
  now(a) {
    if (this.kind === 'turbulence') { const off = Math.round((this.height(a) - this.top) * FT / 10) * 10; return `${Math.ceil(Math.max(0, HOLD - this.t))} s left, ${off === 0 ? 'on height' : `${Math.abs(off)} ft ${off > 0 ? 'high' : 'low'}`}`; }
    return this.kind === 'landing' || a.onGround || (this.kind === 'goaround' && !this.called) ? '' : `${(Math.max(0, Math.round((this.top - this.height(a)) * FT / 10)) * 10).toLocaleString('en')} ft to go`;
  }

  #mean(k, v, dt) { this.sum[k] = (this.sum[k] ?? 0) + v * dt; }

  step(dt, a) {
    if (this.done || a.crashed) return;
    this.t += dt;
    const { r } = this, kt = a.ias * KT, side = Math.abs(this.side(a)), h = this.height(a);
    if (this.kind === 'takeoff') {
      if (a.onGround) {
        if (this.up !== undefined) return a.speed < 15 ? this.#fail('You came back down. The task was to climb away.') : undefined;
        r.off = Math.max(r.off, side);
        if (r.lift === undefined && a.pitch > 2 * DEG) r.lift = Math.abs(kt - this.type.vr);
      } else if (this.up === undefined) { if (h > 2) { this.up = this.t; r.lift ??= Math.abs(kt - this.type.vr); } } else this.#climb(dt, a, kt, side, h, this.up);
    } else if (this.kind === 'goaround') {
      if (!this.called) {
        // The call comes on the way down, or after a while for someone who never goes down.
        if (a.onGround || a.agl < (this.c.call ?? 55) || this.t > 40) { this.called = true; this.at = this.t; this.low = h; this.from = h; }
        return;
      }
      if (a.throttle >= 0.95 && r.power === 999) r.power = this.t - this.at;
      this.low = Math.min(this.low, h);
      r.lost = Math.max(0, this.from - this.low) * FT;
      if (a.onGround) { r.touch = 1; if (a.speed < 15) this.#fail('You landed. The task was to go around.'); return; }
      this.#climb(dt, a, kt, side, h, this.at);
    } else if (this.kind === 'turbulence') {
      const want = this.end.yaw, e = Math.abs(Math.atan2(Math.sin(a.euler.y - want), Math.cos(a.euler.y - want))) / DEG;
      this.#mean('high', Math.abs(h - this.top) * FT, dt); this.#mean('turn', e, dt); this.#mean('bank', Math.abs(a.bank) / DEG, dt); this.#mean('pace', Math.abs(kt - this.speed), dt);
      if (this.t >= HOLD) { for (const k in this.sum) r[k] = this.sum[k] / this.t; this.done = true; }
    }
  }

  // From lift-off or the tower's call up to the height. The speed counts once the climb is established.
  #climb(dt, a, kt, side, h, from) {
    const { r } = this;
    if (r.gear === 999 && !a.gearDown) r.gear = this.t - from;
    if (h > 120) { this.#mean('pace', Math.abs(kt - this.speed), dt); this.n += dt; r.side = Math.max(r.side, side); }
    if (this.t - from > 240) return this.#fail('That took too long. Climb to the height within four minutes.');
    if (h >= this.top) { r.pace = this.sum.pace / this.n; this.done = true; }
  }

  #fail(words) { this.failed = words; this.done = true; }

  // A landing is measured by the aircraft itself.
  landed(l) {
    if (this.kind !== 'landing' || this.done) return;
    if (!l.runway) return this.#fail('You touched down off the runway.');
    this.r = { sink: Math.max(1, l.sink * FPM), aim: l.fromAim, off: Math.abs(l.x), away: l.stoppedOnRunway ? 0 : 1 };
    this.done = true;
  }

  // Null until the challenge is finished properly.
  get result() {
    if (!this.done || this.failed) return null;
    const r = Object.fromEntries(PARTS[this.kind].map((p) => [p.key, Math.round(clamp(this.r[p.key], 0, p.most) * 100) / 100]));
    const out = scoreTask(this.kind, r);
    return { ...out, r, grade: gradeOf(out.score), rows: PARTS[this.kind].map((p) => { const cost = p.cost(r[p.key]); return [p.name, p.text(r[p.key]), cost >= 0.05 ? `−${cost.toFixed(1)} points` : 'full points']; }) };
  }
}
