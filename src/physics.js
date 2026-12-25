import { Vector3, Quaternion, Euler } from 'three';
import { clearfield } from './clearfield.js';
import { TYPES } from './fleet.js';
import { across } from './runway.js';

// Body axes: -Z nose, +X right wing, +Y up. SI units throughout.
export const DEG = Math.PI / 180;
export const KT = 1.94384;
export const FT = 3.28084;
export const FPM = 196.85;
export const GEAR_HEIGHT = 3.4;

const G = 9.81;
const STALL = 15 * DEG;
export const TAXI_DRAG = 0.084, TAXI_THRUST = 0.3;
export const FLAPS = [
  { name: 'UP', cl: 0, cd: 0 },
  { name: '1', cl: 0.25, cd: 0.012 },
  { name: '2', cl: 0.5, cd: 0.03 },
  { name: 'FULL', cl: 0.85, cd: 0.065 },
];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const approach = (v, target, step) => v + clamp(target - v, -step, step);

// Share of full thrust left at `v` m/s: jets lose little, propellers a lot.
const grip = (type, v) => (type.prop ? 1 / (1 + (v / (type.small ? 62 : 85)) ** 1.6) : Math.max(0.2, 1 - v / 450));

// Angle of attack and thrust (0 to 1) that hold the 3 degree approach at `v` m/s with gear down and full flaps.
// `flaps` is the setting the angle is for.
export function steady(type, density, v, flaps = 3) {
  const q = 0.5 * 1.225 * density * v * v * type.wing, full = FLAPS[3], weight = type.mass * G;
  const i = Math.min(2, Math.floor(flaps)), flapLift = FLAPS[i].cl + (FLAPS[i + 1].cl - FLAPS[i].cl) * (flaps - i);
  const cl = weight * Math.cos(3 * DEG) / q;
  const drag = q * (0.022 + 0.04 * cl * cl + full.cd + (type.fixedGear ? 0.012 : 0.02));
  const most = type.thrust * density ** 0.7 * grip(type, v);
  return { alpha: (cl - 0.25 - flapLift) / 5.2, thrust: clamp(((drag - weight * Math.sin(3 * DEG)) / most - 0.03) / 0.97, 0, 1) };
}

// The same for level flight with everything tucked in.
export function cruise(type, density, v) {
  const q = 0.5 * 1.225 * density * v * v * type.wing, cl = type.mass * G / q;
  const drag = q * (0.022 + 0.04 * cl * cl + (type.fixedGear ? 0.012 : 0)), most = type.thrust * density ** 0.7 * grip(type, v);
  return { alpha: (cl - 0.25) / 5.2, thrust: clamp((drag / most - 0.03) / 0.97, 0, 1) };
}

export class Aircraft {
  constructor(env = clearfield, type = TYPES.a320) {
    this.env = env;
    this.type = type;
    // Weather: strength of the bumps, 0 to 1, and a wet runway.
    this.rough = 0;
    this.wet = false;
    this.bumps = 0;
    // Thunderstorm gusts, 0 to 1: sudden drops and pushes on a wing.
    this.gusts = 0;
    // Where gusts take their chance from; the daily challenge gives everyone the same ones.
    this.random = Math.random;
    // Moving air in m/s, and how forgiving the aircraft is; see levels.js.
    this.wind = new Vector3();
    this.skill = { help: 1, sink: 7.5, bank: 12 };
    this.pos = new Vector3();
    this.vel = new Vector3();
    this.quat = new Quaternion();
    this.euler = new Euler(0, 0, 0, 'YXZ');
    this.input = { pitch: 0, roll: 0, yaw: 0, brake: false, reverse: false };
    this.reset('takeoff');
  }

  // `end` is the runway end to use; the default is the airport's first runway.
  reset(mode, end = this.env.runways[0].ends[0], farthest = Infinity) {
    const { groundHeight } = this.env;
    this.stick = { pitch: 0, roll: 0, yaw: 0 };
    this.rate = new Vector3();
    this.spoiler = false;
    this.gearDown = true;
    this.gearPos = 1;
    this.push = { left: 0, wait: 2 };
    this.crashed = null;
    this.touchdown = null;
    this.hasFlown = false;
    this.landed = null;
    this.alpha = 0;
    this.beta = 0;
    // Each engine from 0, shut down, to 1, running. `taxiing` adds the drag that keeps taxi speed in check.
    this.spool = [1, 1];
    this.taxiing = false;
    this.gLoad = 1;
    this.stalled = false;
    this.reversing = false;
    if (mode === 'approach') {
      const dist = Math.min(farthest, this.env.approachDistance(end));
      const v = (this.type.vref + 3) / KT;
      this.pos.set(end.aim.x - end.dx * dist, end.aim.elev + GEAR_HEIGHT + dist * Math.tan(3 * DEG), end.aim.z - end.dz * dist);
      // Ground speed along the path that gives the right airspeed, with the nose turned into the wind.
      const w = this.wind, on = w.x * end.dx + w.z * end.dz, over = w.x * -end.dz + w.z * end.dx, ground = on + Math.sqrt(v * v - over * over);
      this.vel.set(end.dx * ground * Math.cos(3 * DEG), -ground * Math.sin(3 * DEG), end.dz * ground * Math.cos(3 * DEG));
      // Balanced on the path: with the controls left alone it neither sinks below nor climbs above.
      const calm = steady(this.type, this.density, v);
      this.euler.set(calm.alpha - 3 * DEG, end.yaw + Math.asin(over / v), 0);
      this.flaps = 3;
      this.throttle = this.engine = calm.thrust;
      this.onGround = false;
      this.hasFlown = true;
    } else {
      const x = end.x + end.dx * 90, z = end.z + end.dz * 90;
      this.pos.set(x, groundHeight(x, z) + GEAR_HEIGHT, z);
      this.vel.set(0, 0, 0);
      this.euler.set(0, end.yaw, 0);
      this.flaps = 1;
      this.throttle = this.engine = 0;
      this.onGround = true;
    }
    this.flapPos = this.flaps;
    this.quat.setFromEuler(this.euler);
  }

  get speed() { return this.vel.length(); }
  get density() { return Math.exp(-Math.max(0, this.pos.y) / 8500); }
  get airspeed() { return Math.hypot(this.vel.x - this.wind.x, this.vel.y, this.vel.z - this.wind.z); }
  // Airspeed as the instruments show it, in m/s.
  get ias() { return this.airspeed * Math.sqrt(this.density); }
  get pitch() { return this.euler.x; }
  get bank() { return -this.euler.z; }
  get heading() { return ((-this.euler.y / DEG) % 360 + 360) % 360; }
  get agl() { return this.pos.y - GEAR_HEIGHT - this.env.groundHeight(this.pos.x, this.pos.z); }

  // Angle between the nose and the way over the ground.
  get slip() {
    const s = Math.sin(this.euler.y), c = Math.cos(this.euler.y), { x, z } = this.vel;
    return this.speed > 5 ? Math.atan2(x * c - z * s, -x * s - z * c) : 0;
  }

  toggleGear() {
    if (!this.onGround && !this.type.fixedGear) this.gearDown = !this.gearDown;
  }

  step(dt) {
    if (this.crashed) return;
    this.#moveControls(dt);
    const accel = this.#forces();
    if (this.onGround) this.#ground(accel, dt);
    else this.#air(accel, dt);
    this.#collide();
  }

  #moveControls(dt) {
    for (const k of ['pitch', 'roll', 'yaw']) {
      this.stick[k] = approach(this.stick[k], this.input[k], dt * 3);
    }
    this.throttle = clamp(this.throttle, 0, 1);
    if (this.type.fixedGear) this.gearDown = true;
    this.engine = approach(this.engine, this.throttle, dt * 0.28);
    this.flapPos = approach(this.flapPos, this.flaps, dt * 0.45);
    this.gearPos = approach(this.gearPos, this.gearDown ? 1 : 0, dt * 0.3);
    this.reversing = this.onGround && this.input.reverse && this.throttle === 0 && this.speed > 8;
  }

  // Returns world acceleration from aerodynamics, thrust and gravity.
  #forces() {
    const right = new Vector3(1, 0, 0).applyQuaternion(this.quat);
    const up = new Vector3(0, 1, 0).applyQuaternion(this.quat);
    const fwd = new Vector3(0, 0, -1).applyQuaternion(this.quat);
    const flow = this.vel.clone().sub(this.wind), v = flow.length();
    const rho = 1.225 * this.density;
    const { mass: MASS, wing: WING, thrust: THRUST } = this.type;
    const qS = 0.5 * rho * v * v * WING;
    const vf = flow.dot(fwd);
    this.alpha = v > 5 ? Math.atan2(-flow.dot(up), vf) : 0;
    this.beta = v > 5 ? Math.atan2(flow.dot(right), Math.abs(vf)) : 0;

    const i = Math.min(2, Math.floor(this.flapPos));
    const f = this.flapPos - i;
    const flapCl = FLAPS[i].cl + (FLAPS[i + 1].cl - FLAPS[i].cl) * f;
    const flapCd = FLAPS[i].cd + (FLAPS[i + 1].cd - FLAPS[i].cd) * f;

    const a = this.alpha;
    let cl = 0.25 + flapCl + 5.2 * clamp(a, -STALL, STALL);
    const past = Math.max(0, Math.abs(a) - STALL);
    if (past > 0) cl *= Math.max(0.25, 1 - past * 3.5);
    if (this.spoiler) cl *= this.onGround ? 0.25 : 0.8;
    const cd = 0.022 + 0.04 * cl * cl + flapCd + (this.type.fixedGear ? 0.012 : 0.02) * this.gearPos
      + (this.spoiler ? 0.055 : 0) + past * 1.6 + Math.abs(this.beta) * 0.12;
    this.stalled = !this.onGround && a > STALL;
    this.stallWarn = !this.onGround && a > STALL - 3 * DEG;

    const force = new Vector3();
    if (v > 1) {
      const dir = flow.divideScalar(v);
      const lift = right.clone().cross(dir).normalize();
      force.addScaledVector(lift, qS * cl).addScaledVector(dir, -qS * cd);
      force.addScaledVector(right, -qS * 0.9 * this.beta);
      this.lift = qS * cl;
    } else this.lift = 0;
    const lapse = (rho / 1.225) ** 0.7 * grip(this.type, v);
    const thrust = this.reversing ? -0.3 * THRUST : THRUST * (0.03 + 0.97 * this.engine) * lapse * (this.spool[0] + this.spool[1]) / 2;
    force.addScaledVector(fwd, thrust);
    this.gLoad = this.onGround ? 1 : force.dot(up) / (MASS * G);
    force.y -= MASS * G;
    return force.divideScalar(MASS);
  }

  // Rate-command controls: releasing the stick holds pitch and bank.
  #air(accel, dt) {
    const v = Math.max(20, this.speed);
    const authority = clamp((this.ias / (this.type.vref / KT * 0.9)) ** 2, 0, 1);
    const bank = this.bank;
    const s = this.stick;
    const target = new Vector3(s.pitch * this.type.pitch * DEG, -s.yaw * 5 * DEG, -s.roll * this.type.roll * DEG).multiplyScalar(authority);

    if (Math.abs(this.pitch) < 60 * DEG && Math.abs(bank) < 80 * DEG) {
      const turn = -G * Math.tan(clamp(bank, -60 * DEG, 60 * DEG)) / v;
      target.add(new Vector3(0, turn, 0).applyQuaternion(this.quat.clone().invert()));
      if (Math.abs(this.input.roll) < 0.05) {
        const excess = Math.abs(bank) < 4 * DEG ? bank : Math.sign(bank) * Math.max(0, Math.abs(bank) - 35 * DEG);
        target.z += excess * 0.6;
      }
    }
    target.y -= this.beta * 0.9 * authority;
    if (this.alpha > STALL - 2 * DEG) target.x -= (this.alpha - STALL + 2 * DEG) * 2.2;

    this.rate.lerp(target, 1 - Math.exp(-dt * 4));
    const w = this.rate;
    const angle = w.length() * dt;
    if (angle > 1e-9) {
      this.quat.multiply(new Quaternion().setFromAxisAngle(w.clone().normalize(), angle)).normalize();
    }
    this.euler.setFromQuaternion(this.quat, 'YXZ');
    if (this.rough) {
      // Smooth, bounded and centred on zero, so bumps never push the aircraft away for good.
      const t = this.bumps += dt, k = this.rough * (this.agl < 40 ? 0.3 : 1);
      this.vel.y += k * 1.1 * (Math.sin(t * 2.3) + Math.sin(t * 4.1 + 1) + Math.sin(t * 6.7 + 2)) * dt;
      this.quat.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), k * 0.03 * (Math.sin(t * 1.7) + Math.sin(t * 3.3 + 2)) * dt));
    }
    if (this.gusts > 0.05) this.#gust(dt);
    this.vel.addScaledVector(accel, dt);
    this.#cushion(dt);
    this.pos.addScaledVector(this.vel, dt);
    if (this.agl > 15) this.hasFlown = true;
  }

  #gust(dt) {
    const p = this.push;
    if (p.left > 0) {
      const k = dt / 0.6;
      p.left -= dt;
      this.vel.y += p.lift * k;
      this.quat.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), p.roll * k));
    } else if ((p.wait -= dt) <= 0) {
      // None on the way down to a runway: landing in a storm is hard enough.
      const size = this.gusts * (this.agl < 600 ? 0 : 1), any = () => 0.5 + this.random() * 0.5;
      Object.assign(p, { left: 0.6, wait: 1.5 + this.random() * 4, lift: (this.random() < 0.7 ? -5 : 4) * any() * size, roll: (this.random() < 0.5 ? -13 : 13) * DEG * any() * size, fresh: size });
    }
  }

  // Help for the flare: close above a runway or just short of one, wheels down and wings nearly
  // level, the descent slows and a low nose comes up by itself. A dive gets no help.
  #cushion(dt) {
    const h = this.agl, { help } = this.skill;
    if (!help || !this.hasFlown || h > 45 || this.gearPos < 0.95 || Math.abs(this.bank) > 15 * DEG) return;
    const extra = -this.vel.y - (1.8 + Math.max(0, h) * 0.13);
    if (extra <= 0 || this.vel.y < -13) return;
    const { x, z } = this.pos;
    if (!this.env.runwayAt(x, z) && !(this.approachGuide()?.dist < 700)) return;
    this.vel.y += Math.min(6, extra * 2.5) * help * dt;
    if (h < 25 && this.pitch < 1 * DEG) this.quat.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 3 * DEG * Math.min(1.3, help) * dt));
  }

  #ground(accel, dt) {
    const s = this.stick;
    const e = this.euler;
    const fwd = new Vector3(-Math.sin(e.y), 0, -Math.cos(e.y));
    const side = new Vector3(-fwd.z, 0, fwd.x);
    let along = this.vel.dot(fwd);
    let across = this.vel.dot(side);

    const steer = clamp(s.yaw + s.roll * 0.6, -1, 1);
    const turnRate = Math.min(Math.abs(along) * 0.13, 0.62, 14 / Math.max(12, Math.abs(along)));
    e.y -= steer * turnRate * 0.5 * Math.sign(along) * dt;

    const { wind } = this;
    if (wind.x || wind.z) {
      // The tail acts like a weathervane, so a crosswind turns the nose towards it; tyres that slide
      // sideways after a landing pull the nose back in line with the way the aircraft is going.
      e.y += (wind.x * side.x + wind.z * side.z) * 0.0032 * clamp(along / 30, 0, 1) * dt;
      if (along > 15) e.y -= Math.atan2(across, along) * 2.6 * dt;
    }

    const lifting = s.pitch > 0.1 && along > this.type.vr / KT * 0.8;
    const pitchRate = lifting ? s.pitch * 4 * DEG : -3 * DEG;
    e.x = clamp(e.x + pitchRate * dt, Math.min(0, e.x + 3 * DEG * dt), 11 * DEG);
    e.z = approach(e.z, 0, dt * 6 * DEG);

    const paved = this.isPaved();
    const load = Math.max(0, G - this.lift / this.type.mass);
    const mu = (paved ? 0.018 : 0.07) + this.input.brake * (paved ? (this.wet ? 0.28 : 0.38) : 0.22);
    along += accel.dot(fwd) * dt;
    along = approach(along, 0, mu * load * dt);
    // While taxiing each thrust setting has its own steady speed: 30% gives about 25 kt.
    if (this.taxiing) along -= along * TAXI_DRAG * dt;
    across *= Math.exp(-dt * 5);

    this.vel.copy(fwd).multiplyScalar(along).addScaledVector(side, across);
    this.vel.y = Math.max(0, accel.y) * dt;
    this.quat.setFromEuler(e);
    this.rate.set(lifting ? pitchRate : 0, 0, 0);
    this.pos.addScaledVector(this.vel, dt);
    const floor = this.env.groundHeight(this.pos.x, this.pos.z) + GEAR_HEIGHT;
    if (accel.y > 0) this.onGround = false;
    else this.pos.y = floor;

    if (this.touchdown && this.hasFlown && !this.landed && this.speed < 1.5) {
      this.landed = { ...this.touchdown, stoppedOnRunway: !!this.env.runwayAt(this.pos.x, this.pos.z) };
    }
  }

  isPaved() {
    const { x, z } = this.pos;
    return !!this.env.runwayAt(x, z) || this.env.isPaved(x, z);
  }

  #collide() {
    const { x, y, z } = this.pos;
    const { groundHeight, isWater, hitsBuilding } = this.env;
    const agl = this.agl;
    if (agl < 100 && hitsBuilding(x, y, z)) return this.#crash('Hit an airport building');
    if (!this.onGround && agl > 0) return;
    if (isWater(x, z)) return this.#crash('Went into the water');
    const slope = Math.hypot(groundHeight(x + 15, z) - groundHeight(x - 15, z),
      groundHeight(x, z + 15) - groundHeight(x, z - 15)) / 30;
    if (this.onGround) {
      // Paving is level in truth; a step there comes from the elevation data.
      if (slope > 0.12 && this.speed > 8 && !this.isPaved()) this.#crash('Ran into rising ground');
      return;
    }

    const sink = -this.vel.y;
    if (sink <= 0 && slope < 0.12) return;
    if (slope > 0.12) return this.#crash('Flew into terrain');
    if (this.gearPos < 0.95) return this.#crash('Landing gear was not down');
    if (sink > this.skill.sink) return this.#crash(`Touched down too hard: ${Math.round(sink * FPM)} ft/min`);
    if (Math.abs(this.bank) > this.skill.bank * DEG) return this.#crash('Wing hit the ground');
    if (this.pitch < -3 * DEG) return this.#crash('Nose hit the ground first');
    if (Math.abs(this.slip) > 14 * DEG) return this.#crash('Landed sideways');

    this.onGround = true;
    this.pos.y = groundHeight(x, z) + GEAR_HEIGHT;
    this.vel.y = 0;
    // A bounce keeps the hardest contact of the landing.
    if (this.hasFlown && (!this.touchdown || sink > this.touchdown.sink || this.touchdown.done)) {
      const rw = this.env.runwayAt(x, z);
      const heading = (e) => -Math.sin(this.euler.y) * e.dx - Math.cos(this.euler.y) * e.dz;
      const end = rw?.ends.reduce((a, b) => (heading(a) > heading(b) ? a : b));
      this.touchdown = {
        sink, speed: this.speed, runway: !!rw,
        name: rw ? `${rw.airport.code} ${end.ident}` : null,
        x: rw ? across(rw, x, z) : 0,
        fromAim: rw ? Math.hypot(x - end.aim.x, z - end.aim.z) : 0,
      };
    }
    this.contact = { sink };
  }

  #crash(reason) {
    this.crashed = reason;
    this.vel.set(0, 0, 0);
  }

  // Deviation from the 3 degree approach to the best lined-up runway ahead.
  approachGuide() {
    const { x, y, z } = this.pos;
    const fx = -Math.sin(this.euler.y), fz = -Math.cos(this.euler.y);
    let best = null;
    for (const rw of this.env.runways) for (const e of rw.ends) {
      if (fx * e.dx + fz * e.dz < 0.5) continue;
      const rx = x - e.aim.x, rz = z - e.aim.z;
      const dist = -(rx * e.dx + rz * e.dz);
      if (dist < 150 || dist > 20000) continue;
      const lateral = Math.atan2(rz * e.dx - rx * e.dz, dist + 2700) / DEG;
      if (Math.abs(lateral) > 20) continue;
      const rank = Math.abs(lateral) + dist / 4000;
      if (best && rank >= best.rank) continue;
      const angle = Math.atan2(y - GEAR_HEIGHT - e.aim.elev, dist) / DEG;
      // Angle of the flight path to the runway's direction, positive to the right.
      const track = Math.atan2(this.vel.z * e.dx - this.vel.x * e.dz, this.vel.x * e.dx + this.vel.z * e.dz);
      best = { rank, runway: e.ident, airport: rw.airport.code, dist, lateral, track, vertical: angle - 3 };
    }
    return best;
  }
}

export function scoreLanding(l) {
  let score = 100;
  score -= clamp((l.sink * FPM - 150) / 9, 0, 50);
  score -= clamp((l.fromAim - 200) / 25, 0, 20);
  score -= clamp((Math.abs(l.x) - 3) * 1.2, 0, 20);
  if (!l.runway) score -= 50;
  if (!l.stoppedOnRunway) score -= 20;
  score = Math.round(clamp(score, 0, 100));
  const grade = score >= 90 ? 'Excellent landing' : score >= 70 ? 'Good landing' : score >= 45 ? 'Rough landing' : 'Poor landing';
  return { score, grade };
}
