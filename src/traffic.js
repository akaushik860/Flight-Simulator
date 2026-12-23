// Other aircraft: parked at stands, taxiing, departing and landing.
import * as THREE from 'three';
import { bakePlane } from './plane.js';
import { TYPES } from './fleet.js';
import { hash } from './terrain.js';

const REF = 3.4, MOVERS = 7;
const baked = new Map();
let mood = [0, 1];

function variant(type, livery) {
  const key = `${type}/${livery}`;
  if (!baked.has(key)) { const b = bakePlane(type, livery); b.light(...mood); baked.set(key, b); }
  return baked.get(key);
}

// Cabin windows and paint shine of all other traffic follow the time of day.
export function lightTraffic(dark, shine) {
  mood = [dark, shine];
  for (const b of baked.values()) b.light(dark, shine);
}

const NARROW = { IN: ['a320/indigo', 'a320/airindia', 'b737/akasa', 'a320/indigo', 'b737/spicejet'], 
  US: ['b737/american', 'a320/delta', 'b737/united', 'b737/southwest'], GB: ['a320/british', 'a320/easyjet', 'b737/ryanair', 'a320/british'],
  other: ['a320/teal', 'b737/ember', 'a320/clearfield', 'a320/teal'] };
const WIDE = { IN: 'b787/airindia', US: 'b787/united', GB: 'b787/british', other: 'b787/teal' };

export class Traffic {
  // `height(x, z)` is the ground, `field` an Airfield, `path` the player's own taxi path if any.
  constructor(field, height) {
    this.field = field;
    this.height = height;
    this.group = new THREE.Group();
    const home = field.airport.country in NARROW ? field.airport.country : 'other';
    this.narrow = NARROW[home];
    this.wide = WIDE[home];
    this.sets = new Map();
    this.parked = [];
    this.movers = [];
    this.clock = 0;
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.e = new THREE.Euler(0, 0, 0, 'YXZ');
    this.v = new THREE.Vector3();
    this.one = new THREE.Vector3(1, 1, 1);
    this.todo = [...new Set([...this.narrow, ...(field.stands.some((s) => s.span > 40) ? [this.wide] : [])])];

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MOVERS * 9), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MOVERS * 9), 3));
    this.lamps = new THREE.Points(g, new THREE.PointsMaterial({ size: 5, sizeAttenuation: false, vertexColors: true, fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.lamps.frustumCulled = false;
    this.group.add(this.lamps);
    this.shade = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0, alphaMap: blob(), transparent: true, opacity: 0.5, depthWrite: false }), 90);
    this.shade.frustumCulled = false;
    this.shade.renderOrder = 3;
    this.shade.count = 0;
    this.group.add(this.shade);
  }

  // Aircraft models are prepared one per call, so the picture never stalls for long.
  get ready() { return !this.todo.length; }

  prepare() {
    const key = this.todo.shift();
    if (!key) return;
    const [type, livery] = key.split('/'), b = variant(type, livery), cap = this.field.stands.length + MOVERS;
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16);
    const set = { attr, type, count: 0, parts: b.parts.map(({ geo, mat }) => {
      const m = new THREE.InstancedMesh(geo, mat, 0);
      m.instanceMatrix = attr;
      m.frustumCulled = false;
      this.group.add(m);
      return m;
    }) };
    this.sets.set(key, set);
    if (!this.todo.length) this.park(null);
  }

  // Fills most stands. The player's stand and anything too close to their path stay empty.
  park(path) {
    if (!this.ready) return;
    this.path = path;
    this.parked = [];
    for (const s of this.sets.values()) s.count = 0;
    const busy = path ? [...path.push, ...path.pts] : [], own = TYPES.a320.span / 2;
    this.field.stands.forEach((s, i) => {
      if (path?.stand === s || hash(i, 91) > 0.8) return;
      if (busy.some((p) => Math.hypot(p.x - s.x, p.z - s.z) < (path.span ?? own * 2) / 2 + s.span / 2 + 1.5)) return;
      const key = s.span > 40 ? this.wide : this.narrow[Math.floor(hash(i, 17) * this.narrow.length)], t = TYPES[key.split('/')[0]];
      // Noses line up, so shorter aircraft sit further forward.
      const f = (s.len - t.length) / 2 - 1;
      const p = { key, type: t, x: s.x + s.hx * f, z: s.z + s.hz * f, yaw: s.yaw, stand: s };
      p.y = this.height(p.x, p.z) + REF;
      this.parked.push(p);
      p.slot = this.#slot(key);
      this.#put(p, p.slot);
    });
    this.base = new Map([...this.sets].map(([k, s]) => [k, s.count]));
    this.#shadows();
    this.#cast(path);
    this.#draw();
  }

  #slot(key) { return { set: this.sets.get(key), i: this.sets.get(key).count++ }; }

  #put(p, { set, i }) {
    this.m.compose(this.v.set(p.x, p.y, p.z), this.q.setFromEuler(this.e.set(p.pitch ?? 0, p.yaw, p.bank ?? 0)), this.one);
    this.m.toArray(set.attr.array, i * 16);
    set.attr.needsUpdate = true;
  }

  #shadows() {
    const list = [...this.parked, ...this.movers.filter((m) => m.on && m.y - m.ground < 60)];
    let n = 0;
    for (const p of list) {
      const t = p.type, up = p.ground === undefined ? 0 : p.y - p.ground - REF;
      for (const [w, l, f] of [[t.radius * 3.4, t.length * 1.05, 0], [t.span * 0.95, t.root * 1.6, -1]]) {
        if (n >= 90) break;
        const y = (p.ground ?? p.y - REF) + 0.16;
        this.m.compose(this.v.set(p.x + Math.sin(p.yaw) * -f, y, p.z + Math.cos(p.yaw) * -f), this.q.setFromEuler(this.e.set(0, p.yaw, 0)), new THREE.Vector3(w, 1, l).multiplyScalar(Math.max(0.01, 1 - up / 60)));
        this.shade.setMatrixAt(n++, this.m);
      }
    }
    this.shade.count = n;
    this.shade.instanceMatrix.needsUpdate = true;
  }

  // Chooses who moves. Each mover has one job; jobs never block the player's own path.
  #cast(path) {
    this.movers = [];
    const { field } = this, { nodes } = field, rwOf = path?.end.rw;
    const add = (o) => { const key = o.key ?? this.narrow[this.movers.length % this.narrow.length]; this.movers.push({ key, type: TYPES[key.split('/')[0]], on: true, x: 0, y: 0, z: 0, yaw: 0, v: 0, ...o }); };
    if (path) {
      // The aircraft ahead of the player: it taxies the last part of the same path and departs.
      add({ job: 'lead', pts: path.pts, s: Math.max(0, path.holdAt - Math.min(140, path.holdAt * 0.3)), end: path.end, stop: path.holdAt });
      add({ job: 'land', end: path.end, wait: 34 });
    }
    // Traffic on runways well clear of the player's.
    for (const rw of field.airport.runways) {
      if (rw === rwOf || rw.len < 1500 || this.movers.length > 4) continue;
      const base = rwOf ?? field.airport.runways[0];
      if (base !== rw && this.#clash(base, rw)) continue;
      if (path && this.#crosses(path, rw)) continue;
      if (!path && rw === base) continue;
      add({ job: 'circuit', end: rw.ends[path ? rw.ends.findIndex((e) => e.dx * path.end.dx + e.dz * path.end.dz > 0) : 0] ?? rw.ends[0], wait: 6 + this.movers.length * 9 });
    }
    // Two that taxi around, away from the player's path.
    const near = (i) => (path ? [...path.pts, ...path.push] : []).some((p) => Math.hypot(p.x - nodes[i].x, p.z - nodes[i].z) < 75);
    this.closed = new Set(nodes.map((_, i) => i).filter((i) => nodes[i].onRunway || near(i)));
    for (let k = 0; k < 2; k++) {
      const m = { job: 'roam', seed: k * 57 + 5 };
      if (this.#wander(m)) add(m);
    }
  }

  #crosses(path, rw) {
    return path.pts.some((p) => { const s = (p.x - rw.x) * rw.dx + (p.z - rw.z) * rw.dz; return s > -60 && s < rw.len + 60 && Math.abs((p.x - rw.x) * -rw.dz + (p.z - rw.z) * rw.dx) < rw.width / 2 + 45; });
  }

  // Makes way for a path chosen after the airport was already busy.
  yield(path) {
    this.path = path;
    const near = (o, r) => path.pts.some((p) => Math.hypot(p.x - o.x, p.z - o.z) < r);
    this.movers = this.movers.filter((m) => !(m.job === 'circuit' && this.#crosses(path, m.end.rw)) && !(m.job === 'roam' && m.pts.some((p) => near(p, 60))) && !(m.phase === 'taxi' && m.job === 'lead' && near(m, 70)));
    this.parked = this.parked.filter((p) => {
      if (!near(p, path.span / 2 + p.type.span / 2 + 1)) return true;
      this.#put({ ...p, y: -900 }, p.slot);
      return false;
    });
    this.#shadows();
  }

  #clash(a, b) {
    for (let t = 0; t <= 1.001; t += 0.05) for (let u = 0; u <= 1.001; u += 0.05) {
      if (Math.hypot(a.x + a.dx * a.len * t - b.x - b.dx * b.len * u, a.z + a.dz * a.len * t - b.z - b.dz * b.len * u) < 260) return true;
    }
    return false;
  }

  // Picks the next stretch of taxiway, starting where the last one ended.
  #wander(m) {
    const { field } = this, { nodes } = field, open = nodes.length;
    if (open < 12) return false;
    for (let tries = 0; tries < 14; tries++) {
      m.seed++;
      const from = m.last ?? Math.floor(hash(m.seed, 3) * open), to = Math.floor(hash(m.seed, 11) * open);
      if (this.closed.has(from) || this.closed.has(to) || from === to) continue;
      if (this.parked.some((p) => Math.hypot(p.x - nodes[to].x, p.z - nodes[to].z) < 60)) continue;
      const back = m.prev;
      const r = field.search(from, (i) => i === to, (i) => this.closed.has(i) || i === back);
      if (!r || r.cost < 250 || r.cost > 6000) continue;
      if (r.path.some((i) => this.parked.some((p) => Math.hypot(p.x - nodes[i].x, p.z - nodes[i].z) < 24 + p.type.span / 4))) continue;
      m.pts = field.smooth(r.path);
      m.s = 0;
      m.last = to;
      m.prev = r.path.at(-2);
      return true;
    }
    return false;
  }

  // True when the player's runway is free for them.
  clear(rw) {
    return !this.movers.some((m) => m.on && m.end?.rw === rw && (m.phase === 'roll' || m.phase === 'line' || m.phase === 'final' || m.phase === 'slow') && m.y - m.ground < 130 && !(m.phase === 'final' && m.d > 3800));
  }

  // `player`: pos, onGround, speed, rolling (on or lined up on the runway), final (metres to go, or Infinity).
  update(dt, player) {
    if (!this.ready) return this.prepare();
    this.clock += dt;
    for (const m of this.movers) this.#move(m, dt, player);
    this.#draw();
    if (Math.floor(this.clock * 8) !== this.tick) { this.tick = Math.floor(this.clock * 8); this.#shadows(); }
  }

  #draw() {
    for (const [k, s] of this.sets) s.count = this.base?.get(k) ?? 0;
    const pos = this.lamps.geometry.attributes.position, col = this.lamps.geometry.attributes.color;
    col.array.fill(0);
    this.movers.forEach((m, i) => {
      if (!m.on) return;
      this.#put(m, this.#slot(m.key));
      const c = (this.clock + i * 0.37) % 1.2, fx = -Math.sin(m.yaw), fz = -Math.cos(m.yaw);
      pos.setXYZ(i * 3, m.x, m.y + m.type.radius + 0.6, m.z);
      if (c < 0.12) col.setXYZ(i * 3, 1, 0.1, 0.05);
      pos.setXYZ(i * 3 + 1, m.x - fx * m.type.length * 0.45, m.y + 1.5, m.z - fz * m.type.length * 0.45);
      if (c > 0.5 && c < 0.56) col.setXYZ(i * 3 + 1, 1, 1, 1);
      pos.setXYZ(i * 3 + 2, m.x + fx * m.type.length * 0.5, m.y - 0.5, m.z + fz * m.type.length * 0.5);
      if (m.phase === 'final' || m.phase === 'roll' || m.phase === 'line') col.setXYZ(i * 3 + 2, 1, 0.95, 0.8);
    });
    pos.needsUpdate = col.needsUpdate = true;
    for (const s of this.sets.values()) for (const p of s.parts) p.count = s.count;
  }

  #follow(m, dt, top, player) {
    const total = m.pts.at(-1).s, stop = Math.min(m.stop ?? total, total), left = stop - m.s;
    let want = Math.min(top, Math.sqrt(Math.max(0, left) * 1.4));
    const look = at(m.pts, m.s + 26), here = at(m.pts, m.s);
    const bend = Math.abs(wrap(Math.atan2(-look.hx, -look.hz) - m.yaw));
    want = Math.min(want, bend > 0.35 ? 4.5 : top);
    // Give way to the player and to anyone ahead.
    const ahead = (x, z, r) => { const dx = x - m.x, dz = z - m.z, d = Math.hypot(dx, dz); return d < r && d > 1 && (dx * -Math.sin(m.yaw) + dz * -Math.cos(m.yaw)) / d > 0.55; };
    if (player.onGround && ahead(player.pos.x, player.pos.z, 95)) want = 0;
    if (this.movers.some((o) => o !== m && o.on && o.y - o.ground < 8 && ahead(o.x, o.z, 85))) want = 0;
    m.v += Math.max(-2 * dt, Math.min(0.9 * dt, want - m.v));
    m.s = Math.min(stop, m.s + m.v * dt);
    m.x = here.x; m.z = here.z;
    const back = at(m.pts, m.s - 9), front = at(m.pts, m.s + 9);
    m.yaw = Math.atan2(-(front.x - back.x), -(front.z - back.z));
    m.ground = this.height(m.x, m.z); m.y = m.ground + REF; m.pitch = 0;
    return left < 1.5;
  }

  #onRunway(m, d, h) {
    const { end } = m;
    m.x = end.x + end.dx * d; m.z = end.z + end.dz * d; m.yaw = end.yaw;
    m.ground = this.height(m.x, m.z);
    m.y = m.ground + REF + h;
  }

  // True when the player is flying towards this runway end, whichever runway their instruments show.
  #inbound(end, player) {
    if (!end || player.onGround) return false;
    const rx = player.pos.x - end.x, rz = player.pos.z - end.z, s = -(rx * end.dx + rz * end.dz), c = Math.abs(rz * end.dx - rx * end.dz);
    return s > -end.rw.len && s < 6500 && c < 350 + Math.max(0, s) * 0.12 && -Math.sin(player.yaw) * end.dx - Math.cos(player.yaw) * end.dz > 0.7;
  }

  #move(m, dt, player) {
    const mine = player.end?.rw === m.end?.rw;
    // The player always goes first on their own runway.
    const taken = (mine && player.rolling) || this.#inbound(m.end, player);
    if (m.job === 'roam') {
      m.phase = 'taxi';
      if (this.#follow(m, dt, 9, player) && (m.idle = (m.idle ?? 0) + dt) > 6) { m.idle = 0; if (!this.#wander(m)) m.idle = -20; }
      return;
    }
    if (m.job === 'lead' && !m.phase) m.phase = 'taxi';
    if (m.phase === 'taxi') {
      if (this.#follow(m, dt, 9, player) && !taken) { m.phase = 'line'; m.stop = undefined; }
      return;
    }
    if (m.phase === 'line') {
      if (this.#follow(m, dt, 8, player)) { m.phase = 'roll'; m.d = (m.x - m.end.x) * m.end.dx + (m.z - m.end.z) * m.end.dz; m.v = Math.max(2, m.v); m.h = 0; m.up = 0; }
      return;
    }
    if (m.phase === 'roll') {
      m.v = Math.min(88, m.v + 2.4 * dt);
      m.d += m.v * dt;
      if (m.v > 72) m.up = Math.min(1, m.up + dt / 6);
      m.h += m.up * m.v * 0.15 * dt;
      m.pitch = Math.min(1, m.up * 2) * 0.2;
      this.#onRunway(m, m.d, 0);
      m.y = Math.max(m.y, this.fieldTop(m) + m.h + REF);
      if (m.d > 14000) { m.phase = null; m.on = false; m.job = m.job === 'lead' ? 'done' : m.job; m.wait = 25 + hash(Math.floor(this.clock), 4) * 30; }
      return;
    }
    if (m.phase === 'final') {
      m.d -= 70 * dt;
      const h = Math.max(0, m.d * 0.0524), aim = (m.end.aim.x - m.end.x) * m.end.dx + (m.end.aim.z - m.end.z) * m.end.dz;
      this.#onRunway(m, aim - m.d, 0);
      m.y = Math.max(m.ground + REF, m.end.aim.elev + REF + h);
      m.pitch = m.d < 250 ? 0.075 : 0.04;
      if (m.d <= 0) { m.phase = 'slow'; m.v = 68; m.d = aim; m.touch = true; }
      return;
    }
    if (m.phase === 'slow') {
      const { len } = m.end.rw, left = len - 60 - m.d;
      m.v = Math.max(left > 5 ? 9 : 0, m.v - 2.3 * dt);
      m.d = Math.min(len - 60, m.d + m.v * dt);
      m.pitch = Math.max(0, m.pitch - dt * 0.03);
      this.#onRunway(m, m.d, 0);
      // Turned off the runway: gone once nobody is close enough to notice.
      if (m.v < 12 && (Math.hypot(player.pos.x - m.x, player.pos.z - m.z) > 900 || left < 5)) { m.on = false; m.phase = null; m.wait = 40; m.job = m.job === 'land' ? 'done' : m.job; }
      return;
    }
    // Waiting out of sight for the next turn.
    if (m.job === 'done') { m.on = false; return; }
    m.on = false;
    m.wait -= dt;
    if (m.wait > 0 || taken || !this.clear(m.end.rw)) return;
    if (m.job === 'land' && player.toHold < 700) { m.job = 'done'; return; }
    if (m.job === 'circuit' && (m.turn = !m.turn) && Math.hypot(player.pos.x - m.end.x, player.pos.z - m.end.z) > 700) {
      m.phase = 'roll'; m.d = 40; m.v = 0; m.h = m.up = 0;
    } else { m.phase = 'final'; m.d = m.job === 'land' ? 4200 : 6500; }
    m.on = true;
  }

  fieldTop(m) { return m.end.rw.e1 + (m.end.rw.e2 - m.end.rw.e1) * 0.5; }

  // Shows a departure already climbing out ahead, for starts on the runway.
  launch(end) {
    const m = { key: this.narrow[0], type: TYPES.a320, on: true, job: 'lead', phase: 'roll', end, d: 2300, v: 84, h: 70, up: 1, pitch: 0.2, x: 0, y: 0, z: 0, yaw: 0 };
    this.movers = this.movers.filter((o) => o.job !== 'lead' && o.job !== 'land').concat(m);
  }

  // Arrivals: one departs before the player lands, one waits at the runway for them.
  // `path` is the player's likely way to their stand, which stays free.
  welcome(end, path = null) {
    const hold = this.field.plan(end, 34, 38, 500);
    this.park(path);
    this.movers = this.movers.filter((m) => m.job === 'roam' || m.end?.rw !== end.rw).slice(0, 4);
    const own = (o) => this.movers.push({ type: TYPES.a320, key: this.narrow[0], on: true, x: 0, y: 0, z: 0, yaw: 0, v: 0, end, ...o });
    const clear = !path?.pts.some((p) => hold && Math.hypot(p.x - hold.pts[hold.hold].x, p.z - hold.pts[hold.hold].z) < 90);
    if (hold && !hold.backtrack && clear) own({ key: this.narrow[1], type: TYPES[this.narrow[1].split('/')[0]], job: 'lead', phase: 'taxi', pts: hold.pts, s: Math.max(0, hold.holdAt - 25), stop: hold.holdAt });
    own({ job: 'lead', phase: 'roll', d: 60, h: 0, up: 0 });
  }

  // What the player's aircraft touches, if anything.
  hit(craft, type) {
    const { x, y, z } = craft.pos, yaw = craft.euler.y, f = [-Math.sin(yaw), -Math.cos(yaw)], r = [Math.cos(yaw), -Math.sin(yaw)], L = type.length / 2, S = type.span / 2;
    const mine = [[L * 0.95, 0], [0, 0], [-L * 0.95, 0], [-2, S], [-2, -S], [0, S / 2], [0, -S / 2]].map(([a, b]) => [x + f[0] * a + r[0] * b, z + f[1] * a + r[1] * b]);
    for (const o of [...this.parked, ...this.movers]) {
      if (o.on === false || Math.abs(o.y - y) > 9 || Math.hypot(o.x - x, o.z - z) > 90) continue;
      const g = [-Math.sin(o.yaw), -Math.cos(o.yaw)], w = [Math.cos(o.yaw), -Math.sin(o.yaw)], l = o.type.length / 2, h = o.type.span / 2;
      for (const [px, pz] of mine) {
        const a = (px - o.x) * g[0] + (pz - o.z) * g[1], b = Math.abs((px - o.x) * w[0] + (pz - o.z) * w[1]);
        if ((Math.abs(a) < l && b < o.type.radius + 0.6) || (a > -7 && a < 3.5 && b < h)) return true;
      }
    }
    return false;
  }

  dispose() {
    for (const s of this.sets.values()) for (const p of s.parts) p.dispose();
    this.shade.geometry.dispose(); this.shade.material.alphaMap.dispose(); this.shade.material.dispose(); this.shade.dispose();
    this.lamps.geometry.dispose(); this.lamps.material.dispose();
  }
}

const wrap = (a) => ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;

// Point and direction at distance `s` along evenly spaced points that carry their own distance.
export function at(pts, s) {
  const n = pts.length;
  if (s <= 0 || s >= pts[n - 1].s) {
    const [a, b] = s <= 0 ? [pts[0], pts[1]] : [pts[n - 2], pts[n - 1]], l = Math.hypot(b.x - a.x, b.z - a.z) || 1, hx = (b.x - a.x) / l, hz = (b.z - a.z) / l;
    const o = s <= 0 ? a : b, d = s <= 0 ? s : s - pts[n - 1].s;
    return { x: o.x + hx * d, z: o.z + hz * d, hx, hz };
  }
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m].s <= s) lo = m; else hi = m; }
  const a = pts[lo], b = pts[hi], l = b.s - a.s || 1, t = (s - a.s) / l;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, hx: (b.x - a.x) / l, hz: (b.z - a.z) / l };
}

function blob() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d'), r = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  r.addColorStop(0, '#fff'); r.addColorStop(0.55, '#999'); r.addColorStop(1, '#000');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
}
