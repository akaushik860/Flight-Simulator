// Flight guidance. It draws the command bars for hand flying and drives the autopilot.
import { KT, DEG } from './physics.js';

const G = 9.81;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const wrap = (a) => ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;

export class Autopilot {
  constructor() { this.on = false; this.hold = null; }

  engage(craft) {
    this.on = true;
    this.trim = craft.throttle;
    this.hold = { yaw: craft.euler.y, alt: craft.pos.y, ias: clamp(craft.ias * KT, craft.type.vref + 40, Math.min(290, craft.type.vmax ?? 290)) };
  }

  release() { this.on = false; }

  // Knots. Distance to go is along the path, so slowing down matches the descent.
  targetSpeed(craft, at) { return Math.min(this.#wanted(craft, at), craft.type.vmax ?? Infinity); }

  #wanted(craft, at) {
    const { vref } = craft.type;
    if (!at) return this.hold?.ias ?? 250;
    if (at.toGo < 11500) return vref + 4;
    if (at.toGo < 17000) return Math.min(165, vref + 35);
    if (at.toGo < 26000) return Math.min(195, vref + 60);
    const high = craft.pos.y - craft.env.groundHeight(craft.pos.x, craft.pos.z);
    if (craft.pos.y > 3050) return 272;
    return high < 500 && at.s < 12000 ? vref + 35 : 245;
  }

  // Bank and pitch needed to follow the route, or to hold heading and height without one.
  guide(craft, route) {
    const v = Math.max(50, craft.speed), { x, y, z } = craft.pos;
    let bank, sink, at = null;
    if (route) {
      const pr = craft.env.pr;
      at = route.locate(x, z, pr);
      const reach = clamp(v * 14, 900, 5000), aim = route.at(Math.min(route.total, at.s + reach), pr);
      let dx = aim.x - x, dz = aim.z - z;
      if (at.s + reach > route.total) { const over = at.s + reach - route.total; dx += Math.cos(aim.th) * over; dz += Math.sin(aim.th) * over; }
      const track = Math.atan2(craft.vel.z, craft.vel.x), eta = clamp(wrap(Math.atan2(dz, dx) - track), -1.3, 1.3);
      bank = Math.atan(2 * v * v * Math.sin(eta) / (Math.hypot(dx, dz) * G));
      const soon = route.at(Math.min(route.total, at.s + v * 4), pr);
      const slope = at.toGo < v * 4 ? at.slope : (soon.h - at.h) / (v * 4);
      sink = slope * v + clamp((at.h + 3.4 - y) / 7, -9, 9);
    } else {
      const h = this.hold ?? { yaw: craft.euler.y, alt: y };
      bank = clamp(-wrap(h.yaw - craft.euler.y) * 1.4, -0.44, 0.44);
      sink = clamp((h.alt - y) / 7, -8, 8);
    }
    bank = clamp(bank, -27 * DEG, 27 * DEG);
    const speed = this.targetSpeed(craft, at);
    let gamma = Math.asin(clamp(sink / v, -0.12, 0.17));
    // Never trade away safe speed for height.
    const spare = craft.ias * KT - Math.min(speed, craft.type.vref + 22) + 6;
    gamma = Math.min(gamma, clamp(0.02 + spare * 0.006, -0.05, 0.17));
    return { at, bank, pitch: clamp(gamma + clamp(craft.alpha, -0.05, 0.2) * Math.cos(craft.bank), -0.14, 0.3), speed, gamma };
  }

  // Called at a fixed simulation rate while engaged.
  fly(craft, route, dt) {
    const g = this.guide(craft, route), i = craft.input, kt = craft.ias * KT;
    i.roll = clamp((g.bank - craft.bank) * 3.2, -1, 1);
    if (Math.abs(i.roll) < 0.06) i.roll = Math.sign(i.roll) * 0.06;
    i.pitch = clamp((g.pitch - craft.pitch) * 11, -1, 1);
    i.yaw = 0;
    i.brake = i.reverse = false;

    const err = g.speed - kt;
    this.trim = clamp(this.trim + err * 0.004 * dt, 0, 1);
    craft.throttle = clamp(this.trim + err * 0.035, 0, 1);
    craft.spoiler = kt > g.speed + (craft.spoiler ? 5 : 16) && craft.throttle < 0.05;

    if (g.at) {
      const { toGo, s } = g.at, { vref } = craft.type;
      if (toGo < 13000 && kt < 230) craft.gearDown = true;
      else if (craft.agl > 60 && s < route.total / 2) craft.gearDown = false;
      let flaps = craft.flaps;
      if (toGo < 26000 && kt < 215) flaps = Math.max(flaps, 1);
      if (toGo < 17000 && kt < 190) flaps = Math.max(flaps, 2);
      if (toGo < 12500 && kt < 178) flaps = 3;
      if (s < route.total / 2 && toGo > 26000 && kt > vref + 50) flaps = 0;
      craft.flaps = flaps;
    } else if (craft.agl > 60) {
      if (kt > craft.type.vref + 50) craft.flaps = 0;
      craft.gearDown = kt < craft.type.vref + 25 && craft.gearDown;
    }
    return g;
  }
}
