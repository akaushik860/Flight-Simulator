// The ground part of a departure: stand, pushback, taxi, hold, line up.
import * as THREE from 'three';
import { at } from './traffic.js';
import { jetBridge } from './ramp.js';
import { TAXI_DRAG, TAXI_THRUST } from './physics.js';

const wrap = (a) => ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const REF = 3.4;

export class Taxi {
  constructor(path, type, height) {
    Object.assign(this, { path, type, height });
    // Departures: gate, push, taxi, done. Arrivals: taxi, dock, parked, done.
    this.arrival = !!path.arrival;
    this.phase = this.arrival ? 'taxi' : 'gate';
    // Engines: off, starting or on.
    this.engines = this.arrival ? 'on' : 'off';
    this.left = 0;
    this.auto = false;
    this.goal = 0;
    this.s = 0;
    this.t = 0;
    this.cleared = this.arrival;
    // Distance along the path that is free of other traffic.
    this.limit = Infinity;
    this.group = new THREE.Group();
    this.#line();
    this.#equipment();
    if (this.arrival) { this.bar.visible = this.tug.visible = false; this.left = 99; if (this.bridge) this.bridge.userData.arm.rotation.y -= 0.75; }
    let sum = 0;
    this.turnRate = 0;
    path.push.forEach((p, i) => { if (i) sum += Math.hypot(p.x - path.push[i - 1].x, p.z - path.push[i - 1].z); p.s = sum; });
  }

  // Green guidance line with arrows, and a red bar at the runway that turns green.
  #line() {
    const { pts, hold } = this.path, pos = [], uv = [], idx = [];
    pts.forEach((p, i) => {
      const h = at(pts, p.s + 0.01), w = 1.5, y = this.height(p.x, p.z) + 0.19;
      pos.push(p.x + h.hz * w, y, p.z - h.hx * w, p.x - h.hz * w, y, p.z + h.hx * w);
      uv.push(0, p.s / 14, 1, p.s / 14);
      if (i) { const a = i * 2; idx.push(a - 2, a - 1, a, a - 1, a + 1, a); }
    });
    const cv = document.createElement('canvas');
    cv.width = 32; cv.height = 128;
    const c = cv.getContext('2d');
    c.fillStyle = 'rgba(40,255,120,.4)'; c.fillRect(12, 0, 8, 128);
    c.strokeStyle = '#6dffa4'; c.lineWidth = 6; c.beginPath(); c.moveTo(3, 74); c.lineTo(16, 48); c.lineTo(29, 74); c.stroke();
    const map = new THREE.CanvasTexture(cv);
    map.wrapT = THREE.RepeatWrapping; map.anisotropy = 8;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map, transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    m.renderOrder = 5;
    this.line = m;
    const p = pts[hold], h = at(pts, p.s);
    this.bar = new THREE.Mesh(new THREE.PlaneGeometry(26, 0.9).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff3020, toneMapped: false, transparent: true, depthWrite: false }));
    this.bar.position.set(p.x, this.height(p.x, p.z) + 0.24, p.z);
    this.bar.rotation.y = Math.atan2(-h.hx, -h.hz);
    this.bar.renderOrder = 6;
    this.group.add(m, this.bar);
  }

  #equipment() {
    const { stand } = this.path;
    // Small aircraft have their own steps.
    if (stand.gate && !(this.type.small || this.type.prop)) {
      this.bridge = jetBridge(stand, this.type);
      this.bridge.position.set(stand.x, this.height(stand.x, stand.z), stand.z);
      this.bridge.rotation.y = stand.yaw;
      this.group.add(this.bridge);
    }
    this.tug = new THREE.Group();
    const add = (w, h, d, x, y, z, color) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d).translate(x, y, z), new THREE.MeshLambertMaterial({ color })); m.castShadow = true; this.tug.add(m); };
    // A low nose needs a smaller tug on a longer bar.
    const low = this.type.small || this.type.prop, k = low ? 0.6 : 1, out = low ? this.type.noseGear / k : 0;
    this.tug.scale.setScalar(k);
    add(2.5, 1, 5, 0, 0.9, -3.6 - out, 0xe8b71f); add(1.5, 0.9, 1.4, 0, 1.8, -4.4 - out, 0x22303a); add(0.3, 0.2, 2.4 + out, 0, 0.5, 0.2 - out / 2, 0x353c42);
    for (const x of [-1.2, 1.2]) for (const z of [-5.2, -2]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.35, 12).rotateZ(Math.PI / 2).translate(x, 0.5, z - out), new THREE.MeshLambertMaterial({ color: 0x15171a })); this.tug.add(w); }
    this.group.add(this.tug);
  }

  place(craft) {
    const { stand } = this.path, f = (stand.len - this.type.length) / 2 - 1;
    this.offset = f;
    this.#set(craft, stand.x + stand.hx * f, stand.z + stand.hz * f, stand.yaw);
  }

  #set(craft, x, z, yaw) {
    craft.pos.set(x, this.height(x, z) + REF, z);
    craft.euler.set(0, yaw, 0);
    craft.quat.setFromEuler(craft.euler);
    const n = this.type.length / 2 - this.type.noseGear;
    this.tug.position.set(x - Math.sin(yaw) * n, craft.pos.y - REF, z - Math.cos(yaw) * n);
    this.tug.rotation.y = yaw;
  }

  start() { if (this.phase === 'gate' && this.engines === 'off') { this.engines = 'starting'; return true; } return false; }

  push() { if (this.phase === 'gate' && this.engines === 'on') { this.phase = 'push'; this.t = 0; this.d = 0; } }

  // Metres to the hold line along the path.
  get toHold() { return this.path.holdAt - this.s; }

  // Moves the aircraft while it is on the tug, and sets the controls while it taxies.
  // `want` is -1 to 1 from the throttle keys, `steer` from the steering keys.
  update(craft, dt, want, steer, brake) {
    const { path } = this;
    this.t += dt;
    if (!this.arrival && this.bridge && this.phase !== 'gate') {
      const { arm, open } = this.bridge.userData;
      arm.rotation.y = open - 0.75 * clamp(this.t / 5, 0, 1);
    }
    if (this.phase === 'gate') {
      // Right engine first, then the left, as crews usually do.
      if (this.engines !== 'starting') { if (this.engines === 'off') craft.spool = [0, 0]; return; }
      const [l, r] = craft.spool;
      if (this.type.single) { const n = Math.min(1, r + dt * (0.1 + r * 0.22)); craft.spool = [n, n]; if (n === 1) this.engines = 'on'; return; }
      craft.spool = r < 1 ? [l, Math.min(1, r + dt * (0.1 + r * 0.22))] : [Math.min(1, l + dt * (0.1 + l * 0.22)), 1];
      if (craft.spool[0] === 1) this.engines = 'on';
      return;
    }
    if (this.phase === 'dock') return this.#dock(craft);
    if (this.phase === 'parked') {
      craft.spool = craft.spool.map((v) => Math.max(0, v - dt * 0.24));
      if (this.bridge) this.bridge.userData.arm.rotation.y = this.bridge.userData.open - 0.75 * clamp(1 - (this.t - 1) / 4, 0, 1);
      if (this.t > 6.5) this.phase = 'done';
      return;
    }
    if (this.phase === 'push') {
      if (this.t < 4) return;
      const total = path.push.at(-1).s, v = Math.min(3.2, (this.t - 4) * 0.5, 0.15 + (total - this.d) * 0.3) * clamp(1.15 - Math.abs(this.lag ?? 0) * 1.6, 0.12, 1);
      this.d = Math.min(total, this.d + v * dt);
      // The nose turns towards the line's direction with a gentle start and stop, never in steps.
      const p = at(path.push, this.d), k = this.offset * (1 - this.d / total);
      const err = wrap(Math.atan2(p.hx, p.hz) - craft.euler.y);
      const n = Math.ceil(dt / 0.02), h = dt / n;
      let yaw = craft.euler.y, left = err;
      for (let i = 0; i < n; i++) { this.turnRate = clamp(this.turnRate + (left * 2.2 - this.turnRate * 3) * h, -0.13, 0.13); yaw += this.turnRate * h; left -= this.turnRate * h; }
      this.lag = left;
      this.#set(craft, p.x - Math.sin(yaw) * k, p.z - Math.cos(yaw) * k, yaw);
      craft.engine = craft.throttle = 0;
      if (this.d >= total - 0.05 && Math.abs(left) < 0.03) { this.phase = 'taxi'; this.left = 0; }
      return;
    }
    if (this.phase === 'done') return;
    craft.taxiing = true;
    // The tug drives off to the side.
    this.left += dt;
    this.tug.position.x += Math.cos(this.tug.rotation.y) * 4 * dt; this.tug.position.z -= Math.sin(this.tug.rotation.y) * 4 * dt;
    this.tug.visible = this.left < 14;

    this.#locate(craft);
    const v = craft.vel.length(), total = path.length;
    let top = 12;
    const bend = Math.abs(this.turn(craft, 34));
    if (bend > 0.3) top = 4.5; else if (Math.abs(this.turn(craft, 58)) > 0.3) top = 6; else if (Math.abs(this.turn(craft, 95)) > 0.3) top = 9;
    if (this.auto) {
      this.goal = top;
      const stop = Math.min(this.limit, this.arrival ? total + 1 : this.cleared ? total + 20 : path.holdAt - 9);
      this.goal = Math.min(this.goal, Math.sqrt(Math.max(0, stop - this.s) * (this.arrival ? 0.6 : 1.3)));
      // Pure pursuit: steer at a point a little way ahead on the line.
      const p = at(path.pts, this.s + 15 + v * 1.2), e = wrap(Math.atan2(-(p.x - craft.pos.x), -(p.z - craft.pos.z)) - craft.euler.y);
      // Stay slow until the nose is back on the line.
      if (Math.abs(e) > 0.2 && this.away < 25) this.goal = Math.min(this.goal, 4.5);
      craft.input.yaw = clamp(-e * 3.2, -1, 1);
      // The thrust that holds the wanted speed, plus a little to get there. The lever moves gently.
      const err = this.goal - v, full = craft.type.thrust / craft.type.mass;
      const lever = this.goal < 0.2 ? 0 : clamp(((TAXI_DRAG * this.goal + 0.18 + err * 0.3) / full - 0.03) / 0.97, 0, TAXI_THRUST);
      craft.throttle += clamp(lever - craft.throttle, -0.4 * dt, 0.2 * dt);
      craft.input.brake = brake ? 1 : this.goal < 0.2 ? (v > 0.05 ? 0.35 : 1) : clamp((-err - 0.4) * 0.2, 0, 0.6);
    } else {
      // The lever stays where it is put and never passes the taxi limit.
      craft.throttle = clamp(craft.throttle + want * 0.3 * dt, 0, TAXI_THRUST);
      craft.input.yaw = steer;
      craft.input.brake = brake ? 1 : craft.throttle < 0.005 ? (want < 0 ? 0.35 : v < 0.6 ? 1 : 0.03) : 0;
    }
    craft.input.roll = craft.input.pitch = 0;
    craft.input.reverse = false;
    this.bar.material.color.set(this.cleared ? 0x35ff70 : 0xff3020);
    if (this.arrival) {
      const gap = total - this.s;
      if (this.away < 7 && (gap < 2 || (gap < 6 && v < 0.4))) { this.phase = 'dock'; this.t = 0; this.from = { x: craft.pos.x, z: craft.pos.z, yaw: craft.euler.y }; }
      return;
    }
    // On the runway and lined up: the take-off can start.
    const { end } = path, off = Math.abs((craft.pos.x - end.x) * -end.dz + (craft.pos.z - end.z) * end.dx), face = Math.abs(wrap(craft.euler.y - end.yaw));
    this.onRunway = off < end.rw.width / 2;
    const straight = this.auto && this.s < total - 10 ? face < 0.025 && off < 2 : face < 0.09 && off < 9;
    if (this.onRunway && straight && this.s > path.holdAt) { this.phase = 'done'; this.group.visible = false; }
    if (this.onRunway && path.backtrack && off < 12) { this.phase = 'done'; this.back = true; this.group.visible = false; }
  }

  // The last step onto the exact parking spot.
  #dock(craft) {
    const { from } = this, p = this.path.pts.at(-1), t = clamp(this.t / 2, 0, 1), k = 1 - (1 - t) ** 2;
    this.#set(craft, from.x + (p.x - from.x) * k, from.z + (p.z - from.z) * k, from.yaw + wrap(this.path.stand.yaw - from.yaw) * k);
    craft.vel.set(0, 0, 0);
    craft.throttle = craft.engine = 0;
    craft.input.brake = 1;
    if (t === 1) { this.phase = 'parked'; this.t = 0; this.line.visible = false; }
  }

  // Straight to the parking spot.
  finish(craft) {
    this.from = { x: 0, z: 0, yaw: 0 };
    this.t = 9;
    this.phase = 'dock';
    this.#dock(craft);
  }

  #locate(craft) {
    let best = this.s, d = Infinity;
    for (const p of this.path.pts) {
      if (p.s < this.s - 60 || p.s > this.s + 120) continue;
      const q = Math.hypot(p.x - craft.pos.x, p.z - craft.pos.z);
      if (q < d) { d = q; best = p.s; }
    }
    // Between two points, measure along the line itself.
    const p = at(this.path.pts, best), along = (craft.pos.x - p.x) * p.hx + (craft.pos.z - p.z) * p.hz;
    this.s = clamp(best + clamp(along, -6, 6), 0, this.path.length);
    this.away = Math.abs((craft.pos.x - p.x) * p.hz - (craft.pos.z - p.z) * p.hx) + Math.max(0, Math.abs(along) - 6);
  }

  // Signed change of direction over the next `m` metres; positive is left.
  turn(craft, m) {
    const a = at(this.path.pts, this.s), b = at(this.path.pts, Math.min(this.path.length, this.s + m));
    return wrap(Math.atan2(-b.hx, -b.hz) - Math.atan2(-a.hx, -a.hz));
  }

  // The next clear turn as { distance, right }, or null.
  nextTurn() {
    for (let d = 10; d < 500 && this.s + d < this.path.length; d += 10) {
      const a = at(this.path.pts, this.s + d - 10), b = at(this.path.pts, this.s + d + 25), t = wrap(Math.atan2(-b.hx, -b.hz) - Math.atan2(-a.hx, -a.hz));
      if (Math.abs(t) > 0.4) return { distance: Math.max(0, d - 10), right: t < 0 };
    }
    return null;
  }

  dispose() {
    this.group.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.map?.dispose(); o.material.dispose(); } });
  }
}
