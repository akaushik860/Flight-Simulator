// Plans a flyable path between two runways: climb out, turn, straight leg, turn, final approach.
import { Projection, Elevation, placeAirport } from './geo.js';

const TAU = Math.PI * 2, RAD = Math.PI / 180;
const TURN = 5000;       // turn radius, m
const CLEARANCE = 450;   // height above terrain away from the airports, m
const FINAL = 16000;     // straight final approach, m
const GLIDE = Math.tan(3 * RAD);
const mod = (a, n) => ((a % n) + n) % n;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const flight = (d) => clamp(d, 0, 1);

// Shortest turn, straight, turn path. Poses are {u, v, th}; `th` grows clockwise seen from above.
export function dubins(a, b, r1, r2) {
  let best = null;
  for (const s1 of [1, -1]) for (const s2 of [1, -1]) {
    const c1 = [a.u - s1 * r1 * Math.sin(a.th), a.v + s1 * r1 * Math.cos(a.th)];
    const c2 = [b.u - s2 * r2 * Math.sin(b.th), b.v + s2 * r2 * Math.cos(b.th)];
    const du = c2[0] - c1[0], dv = c2[1] - c1[1], L = Math.hypot(du, dv), q = s2 * r2 - s1 * r1;
    if (L <= Math.abs(q) || L < 1e-15) continue;
    const th = Math.atan2(dv, du) - Math.asin(q / L);
    const turn = (x) => { const m = mod(x, TAU); return m > TAU - 1e-5 ? 0 : m; };
    const t1 = turn(s1 * (th - a.th)), t2 = turn(s2 * (b.th - th)), straight = Math.sqrt(L * L - q * q);
    const length = r1 * t1 + r2 * t2 + straight;
    if (!best || length < best.length) best = { length, s1, s2, c1, c2, th, t1, t2, straight, r1, r2 };
  }
  return best;
}

export class Route {
  // `fromEnd` indexes the runway ends; `toEnd` may be null to choose the best one.
  constructor(from, fromEnd, to, toEnd, fetchTile) {
    this.from = from;
    this.to = to;
    this.prA = new Projection(from[5], from[6]);
    this.prB = new Projection(to[5], to[6]);
    this.a = placeAirport(from, this.prA);
    this.b = placeAirport(to, this.prB);
    this.start = this.a.runways.flatMap((r) => r.ends)[fromEnd];
    const ends = this.b.runways.flatMap((r) => r.ends);
    const longest = Math.max(...ends.map((e) => e.rw.len));
    this.choices = toEnd === null ? ends.filter((e) => e.rw.len > Math.min(1900, longest * 0.9)) : [ends[toEnd]];
    this.elevation = fetchTile ? new Elevation(this.prA, fetchTile) : null;
    this.#choose();
  }

  // Loads coarse terrain along the way, then plans again with safe heights. A new path
  // can cross ground that is not loaded yet, so this repeats until nothing is missing.
  async loadTerrain() {
    if (!this.elevation) return;
    const Z = 9, asked = new Set();
    for (let round = 0; round < 5; round++) {
      const need = new Set();
      const mark = (u, v) => { const k = `${Math.floor(u * 2 ** Z)}/${Math.floor(v * 2 ** Z)}`; if (!asked.has(k)) need.add(k); };
      const step = Math.max(1, Math.ceil(this.points.length / 900));
      for (let i = 0; i < this.points.length; i += step) mark(this.points[i].u, this.points[i].v);
      if (!round) for (const [pr, r] of [[this.prA, 45000], [this.prB, 36000]]) {
        const u0 = pr === this.prB ? this.uB : pr.u0;
        for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) mark(u0 + i * r / pr.span, pr.v0 + j * r / pr.span);
      }
      if (!need.size) break;
      const batch = [...need].slice(0, 160);
      for (const k of batch) asked.add(k);
      await Promise.allSettled(batch.map((k) => { const [x, y] = k.split('/').map(Number); return this.elevation.load(Z, x, y); }));
      this.#choose();
    }
  }

  #choose() {
    let best = null;
    for (const end of this.choices) {
      const plan = this.#plan(end);
      // Terrain that forces a steep path costs as much as a long detour.
      const cost = plan.total + plan.steep * 60;
      if (!best || cost < best.cost) best = { ...plan, cost, end };
    }
    // Hills in the way of the first turn: look for a valley to climb along instead.
    if (this.elevation && best.steep > 60) {
      const { end } = best;
      for (const ahead of [11000, 18000, 26000, 36000]) for (const bend of [0, -12, 12, -25, 25, -40, 40]) {
        const plan = this.#plan(end, { ahead, bend: bend * RAD });
        if (!plan) continue;
        const cost = plan.total + plan.steep * 60;
        if (cost < best.cost) best = { ...plan, cost, end };
      }
    }
    this.points = best.points;
    this.total = best.total;
    this.end = best.end;
    this.cruise = best.cruise;
    this.descent = best.descent;
    this.steep = best.steep;
    this.room = best.room;
    this.index = 0;
  }

  // `via` adds a climb leg after take-off: metres ahead and radians off the runway heading.
  #plan(end, via) {
    const { prA, prB, start } = this;
    this.uB = prB.u0 - Math.round(prB.u0 - prA.u0);
    const uv = (pr, u0, x, z) => ({ u: u0 + x / pr.span, v: pr.v0 + z / pr.span });
    const apart = Math.hypot((this.uB - prA.u0), prB.v0 - prA.v0) * prA.span;
    const final = clamp(apart * 0.35, 9000, FINAL), out = start.rw.len + clamp(apart * 0.06, 2500, 5000);
    const p0 = { ...uv(prA, prA.u0, start.x, start.z), th: Math.atan2(start.dz, start.dx) };
    const p1 = { ...uv(prA, prA.u0, start.x + start.dx * out, start.z + start.dz * out), th: p0.th };
    const aim = uv(prB, this.uB, end.aim.x, end.aim.z), th = Math.atan2(end.dz, end.dx);
    const p2 = { ...uv(prB, this.uB, end.aim.x - end.dx * final, end.aim.z - end.dz * final), th };
    let from = p1, leg = null;
    if (via) {
      const t = p1.th + via.bend, m = via.ahead / prA.span;
      from = { u: p1.u + Math.cos(t) * m, v: p1.v + Math.sin(t) * m, th: t };
      leg = dubins(p1, from, TURN / prA.span, TURN / prA.span);
      // A full circle here would mean the leg is too short for the turn.
      if (!leg || leg.t1 + leg.t2 > 2.5) return null;
    }
    const d = dubins(from, p2, TURN / prA.span, TURN / prB.span);
    if (!d) return null;

    const pts = [], span = (v) => 2 * Math.PI * 6378137 / Math.cosh(Math.PI * (1 - 2 * v));
    let total = 0;
    const push = (u, v) => {
      const last = pts.at(-1);
      if (last) {
        const m = Math.hypot(u - last.u, v - last.v) * span((v + last.v) / 2);
        if (m < 1) return;
        total += m;
      }
      pts.push({ u, v, s: total, h: 0 });
    };
    const line = (a, b) => {
      const n = Math.max(1, Math.ceil(Math.hypot(b.u - a.u, b.v - a.v) * span(a.v) / 400));
      for (let i = 0; i <= n; i++) push(a.u + (b.u - a.u) * i / n, a.v + (b.v - a.v) * i / n);
    };
    const arc = (c, r, s, from, angle) => {
      const n = Math.max(1, Math.ceil(angle / 0.06));
      for (let i = 0; i <= n; i++) {
        const t = from + s * angle * i / n;
        push(c[0] + s * r * Math.sin(t), c[1] - s * r * Math.cos(t));
      }
      return { u: pts.at(-1).u, v: pts.at(-1).v };
    };
    const curve = (c, th0) => {
      const q = arc(c.c1, c.r1, c.s1, th0, c.t1);
      line(q, { u: c.c2[0] + c.s2 * c.r2 * Math.sin(c.th), v: c.c2[1] - c.s2 * c.r2 * Math.cos(c.th) });
      arc(c.c2, c.r2, c.s2, c.th, c.t2);
    };
    line(p0, p1);
    if (leg) curve(leg, p1.th);
    curve(d, from.th);
    line(p2, aim);

    // Height: runway roll, a climb that eases with altitude, cruise, then 3 degrees down.
    const e1 = profileAt(start, 0), e2 = end.aim.elev, roll = Math.min(1700, start.rw.len * 0.75);
    let cruise = Math.max(e1, e2) + clamp(700 + (total - 30000) * 0.028, 700, 8300);
    const ground = pts.map((p) => {
      if (!this.elevation) return -Infinity;
      const x = (p.u - prA.u0) * prA.span, z = (p.v - prA.v0) * prA.span, w = p.s < out + 12000 ? 700 : 1800;
      return Math.max(...[[0, 0], [w, 0], [-w, 0], [0, w], [0, -w]].map(([i, j]) => this.elevation.at(x + i, z + j, 9) ?? -Infinity));
    });
    const safe = pts.map((p, i) => {
      if (p.s < out - 1500 || p.s > total - 10000) return -Infinity;
      // Less room is needed at first, while the aircraft is still low.
      return ground[i] + clamp(120 + (p.s - out) * 0.028, 120, CLEARANCE);
    });
    cruise = clamp(Math.max(cruise, ...safe), 0, 9200);
    // Round to a whole thousand feet, as pilots fly them.
    cruise = Math.ceil(cruise / 304.8) * 304.8;
    let climb = e1;
    pts.forEach((p, i) => {
      const ds = i ? p.s - pts[i - 1].s : 0;
      if (p.s > roll) climb += Math.min(ds, p.s - roll) * (0.078 - 0.058 * flight((climb - e1) / 8000));
      p.h = Math.min(cruise, climb, e2 + (total - p.s) * GLIDE);
    });
    // Lift the path over terrain, with ramps no steeper than 5 degrees.
    const max = Math.tan(5 * RAD);
    let steep = 0;
    const lifted = pts.map((p, i) => Math.max(p.h, safe[i]));
    for (let i = 1; i < pts.length; i++) lifted[i] = Math.max(lifted[i], lifted[i - 1] - (pts[i].s - pts[i - 1].s) * max);
    for (let i = pts.length - 2; i >= 0; i--) lifted[i] = Math.max(lifted[i], lifted[i + 1] - (pts[i + 1].s - pts[i].s) * max);
    pts.forEach((p, i) => {
      const cap = Math.min(p.s <= roll ? e1 : e1 + (p.s - roll) * 0.095, e2 + (total - p.s) * Math.tan(5.5 * RAD));
      steep = Math.max(steep, lifted[i] - cap, (lifted[i] - p.h) * 0.3);
      p.h = Math.max(p.h, Math.min(lifted[i], cap));
    });
    // Round off the corners between climb, cruise and descent.
    const area = [0];
    for (let i = 1; i < pts.length; i++) area.push(area[i - 1] + (pts[i].h + pts[i - 1].h) / 2 * (pts[i].s - pts[i - 1].s));
    const raw = pts.map((p) => p.h);
    let k = 1;
    const areaTo = (s) => {
      while (k > 1 && pts[k - 1].s > s) k--;
      while (k < pts.length - 1 && pts[k].s < s) k++;
      const a = pts[k - 1], t = (s - a.s) / (pts[k].s - a.s);
      return area[k - 1] + (s - a.s) * (raw[k - 1] + (raw[k] - raw[k - 1]) * t / 2);
    };
    for (const p of pts) {
      const w = Math.min(2500, Math.max(0, p.s - roll - 600) * 0.5, Math.max(0, total - 12000 - p.s) * 0.5);
      if (w > 50) p.h = (areaTo(p.s + w) - areaTo(p.s - w)) / (2 * w);
    }
    pts.forEach((p, i) => {
      const n = pts[Math.min(pts.length - 1, i + 1)], m = pts[Math.max(0, i - (n === p ? 1 : 0))];
      p.th = Math.atan2(n.v - m.v, n.u - m.u);
    });
    cruise = Math.max(...pts.map((p) => p.h));
    const room = Math.min(...pts.map((p, i) => (p.s < out || p.s > total - 10000 ? Infinity : p.h - ground[i])));
    // Top of descent: the last point close to the highest level.
    let descent = pts.length - 1;
    while (descent > 0 && pts[descent].h < cruise - 60) descent--;
    return { points: pts, total, cruise, descent: pts[descent].s, steep, room };
  }

  xz(p, pr) {
    let du = p.u - pr.u0;
    du -= Math.round(du);
    return { x: du * pr.span, z: (p.v - pr.v0) * pr.span };
  }

  // Interpolated point at distance `s` along the path, in the scenery's coordinates.
  at(s, pr) {
    const pts = this.points;
    let lo = 0, hi = pts.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m].s <= s) lo = m; else hi = m; }
    const a = pts[lo], b = pts[hi], t = clamp((s - a.s) / (b.s - a.s), 0, 1);
    const p = this.xz({ u: a.u + (b.u - a.u) * t, v: a.v + (b.v - a.v) * t }, pr);
    return { ...p, h: a.h + (b.h - a.h) * t, slope: (b.h - a.h) / (b.s - a.s), th: a.th, s };
  }

  // The path moved to one side of something in the way, such as a storm at distance `centre`. It leaves the
  // old path at `from`; `side` is 1 for right, -1 for left. Null when hills or missing data forbid it.
  bypass(from, centre, side, wide) {
    const near = centre - 4500, far = centre + 4500, lead = near - from, back = far + Math.min(17000, Math.max(14000, lead));
    if (lead < 14000 || back > this.total - 15000) return null;
    const ease = (t) => { const k = clamp(t, 0, 1); return k * k * (3 - 2 * k); };
    const points = this.points.map((p, i, all) => {
      const off = side * wide * ease((p.s - from) / lead) * (1 - ease((p.s - far) / (back - far)));
      if (!off) return { ...p };
      const a = all[Math.max(0, i - 1)], b = all[Math.min(all.length - 1, i + 1)], perMetre = Math.hypot(b.u - a.u, b.v - a.v) / (b.s - a.s);
      return { ...p, moved: true, u: p.u - Math.sin(p.th) * off * perMetre, v: p.v + Math.cos(p.th) * off * perMetre };
    });
    const { prA, elevation } = this;
    for (const p of points) {
      if (!p.moved || !elevation) continue;
      const x = (p.u - prA.u0) * prA.span, z = (p.v - prA.v0) * prA.span;
      for (const [i, j] of [[0, 0], [1500, 0], [-1500, 0], [0, 1500], [0, -1500]]) if (!((elevation.at(x + i, z + j, 9) ?? Infinity) < p.h - 300)) return null;
    }
    points.forEach((p, i) => { const m = points[Math.max(0, i - 1)], n = points[Math.min(points.length - 1, i + 1)]; if (p.moved || n.moved || m.moved) p.th = Math.atan2(n.v - m.v, n.u - m.u); });
    return points;
  }

  reset() { this.index = 0; }

  // Where the aircraft is relative to the path. `cross` is metres right of it.
  locate(x, z, pr) {
    const pts = this.points;
    const dist = (i) => { const p = this.xz(pts[i], pr); return Math.hypot(p.x - x, p.z - z); };
    const scan = (from, to, step) => {
      let best = this.index, d = Infinity;
      for (let i = Math.max(0, from); i < Math.min(pts.length, to); i += step) { const q = dist(i); if (q < d) { d = q; best = i; } }
      return [best, d];
    };
    let [i, d] = scan(this.index - 8, this.index + 60, 1);
    if (d > 9000) {
      const [j, far] = scan(0, pts.length, 4);
      if (far < d - 2000) i = j;
    }
    this.index = i;
    const p = this.xz(pts[i], pr), c = Math.cos(pts[i].th), n = Math.sin(pts[i].th);
    const s = clamp(pts[i].s + (x - p.x) * c + (z - p.z) * n, 0, this.total);
    const q = this.at(s, pr);
    return { ...q, cross: -(x - q.x) * Math.sin(q.th) + (z - q.z) * Math.cos(q.th), toGo: this.total - s };
  }

  // The next clear change of direction, or null.
  nextTurn(s) {
    const pts = this.points;
    let i = pts.findIndex((p) => p.s >= s);
    if (i < 0) return null;
    const diff = (a, b) => mod(a - b + Math.PI, TAU) - Math.PI;
    const th = pts[i].th;
    while (i < pts.length && Math.abs(diff(pts[i].th, th)) < 0.05) i++;
    if (i >= pts.length - 1) return null;
    const at = pts[i].s;
    while (i < pts.length - 2 && Math.abs(diff(pts[i + 1].th, pts[i].th)) > 0.005) i++;
    let turn = 0;
    for (let k = pts.findIndex((p) => p.s >= s); k < i; k++) turn += diff(pts[k + 1].th, pts[k].th);
    if (Math.abs(turn) < 0.12) return null;
    return { distance: at - s, right: turn > 0, heading: Math.round(mod(pts[i].th / RAD + 90, 360)) || 360 };
  }
}

const profileAt = (end, s) => end.rw.e1 + (end.rw.e2 - end.rw.e1) * ((end === end.rw.ends[0] ? s : end.rw.len - s) / end.rw.len);
