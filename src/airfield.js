// Works out how an airport is used: where aircraft park and how they taxi to a runway.
// Input is a flat list of items with points in metres: taxiway, apron, terminal, hangar, tower.
import { along, across } from './runway.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function toSegment(p, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z, l = dx * dx + dz * dz || 1e-9;
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l));
  return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t);
}

export function inside(pts, x, z) {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const p = pts[i], q = pts[j];
    if (p.z > z !== q.z > z && x < (q.x - p.x) * (z - p.z) / (q.z - p.z) + p.x) hit = !hit;
  }
  return hit;
}

// A plain layout for airports without map data: parallel taxiway, apron, terminal and tower.
export function inventLayout(airport, prefer = null) {
  const rw = prefer ?? airport.runways.reduce((a, b) => (b.len > a.len ? b : a));
  const at = (s, c) => ({ x: rw.x + rw.dx * s - rw.dz * c, z: rw.z + rw.dz * s + rw.dx * c });
  // The side with no other runway close by.
  const blocked = (side) => airport.runways.filter((o) => o !== rw).reduce((n, o) => {
    for (let t = 0; t <= 1; t += 0.05) {
      const c = across(rw, o.x + o.dx * o.len * t, o.z + o.dz * o.len * t) * side;
      if (c > -30 && c < 620) n++;
    }
    return n;
  }, 0);
  const side = blocked(1) <= blocked(-1) ? 1 : -1;
  const small = rw.len < 1700, T = small ? 110 : 170, L = rw.len, mid = L / 2, half = Math.min(small ? 130 : 330, L * 0.3);
  const p = (s, c) => at(s, c * side), items = Object.assign([], { few: true });
  const line = (width, ...pts) => {
    // Points every 40 m, so taxiways join wherever they cross.
    const out = [];
    pts.forEach((q, i) => {
      if (!i) return out.push(p(...q));
      const [s0, c0] = pts[i - 1], n = Math.max(1, Math.round(Math.hypot(q[0] - s0, q[1] - c0) / 40));
      for (let k = 1; k <= n; k++) out.push(p(s0 + (q[0] - s0) * k / n, c0 + (q[1] - c0) * k / n));
    });
    items.push({ kind: 'taxiway', width, pts: out });
  };
  const stops = [40, L * 0.3, mid, L * 0.7, L - 40], lane = T + 95, room = L > 2700 ? 26 : 0;
  line(23, ...stops.map((s) => [s, T]));
  for (const s of stops) line(23, [s, T], [s, 0]);
  line(20, [mid - half, T], [mid - half, lane], [mid, lane], [mid + half, lane], [mid + half, T]);
  items.push({ kind: 'apron', pts: [p(mid - half - 40, T + 40), p(mid + half + 40, T + 40), p(mid + half + 40, lane + room + 130), p(mid - half - 40, lane + room + 130)] });
  const wall = lane + room + 92, deep = small ? 26 : 48, w = half * (small ? 0.5 : 0.82);
  items.push({ kind: 'terminal', height: small ? 9 : 17, pts: [p(mid - w, wall), p(mid + w, wall), p(mid + w, wall + deep), p(mid - w, wall + deep)] });
  items.push({ kind: 'tower', height: small ? 22 : 46, pts: [p(mid + half + 20, wall + 30)] });
  if (!small) for (const k of [0, 1]) items.push({ kind: 'hangar', height: 16, pts: [p(mid - half - 20 - k * 90, wall), p(mid - half + 45 - k * 90, wall), p(mid - half + 45 - k * 90, wall + 60), p(mid - half - 20 - k * 90, wall + 60)] });
  return items;
}

export class Airfield {
  // `paved(x, z)` and `flat(x, z)` are optional tests from the scenery.
  constructor(airport, items, paved = () => true) {
    this.airport = airport;
    this.items = items;
    this.paved = paved;
    this.nodes = [];
    this.lines = [];
    this.#connect();
    this.buildings = items.filter((i) => i.pts.length > 2 && ['terminal', 'hangar', 'tower'].includes(i.kind));
    this.stands = this.#stands();
  }

  #connect() {
    const byKey = new Map(), { nodes } = this;
    const node = (p) => {
      const key = `${Math.round(p.x / 3)},${Math.round(p.z / 3)}`;
      if (!byKey.has(key)) { byKey.set(key, nodes.length); nodes.push({ x: p.x, z: p.z, links: [] }); }
      return byKey.get(key);
    };
    for (const i of this.items) {
      if (i.kind !== 'taxiway' || i.pts.length < 2) continue;
      for (let k = 1; k < i.pts.length; k++) {
        const a = i.pts[k - 1], b = i.pts[k], n = Math.max(1, Math.ceil(dist(a, b) / 60));
        let last = node(a);
        for (let q = 1; q <= n; q++) {
          const id = node({ x: a.x + (b.x - a.x) * q / n, z: a.z + (b.z - a.z) * q / n });
          if (id === last) continue;
          const d = dist(nodes[last], nodes[id]);
          nodes[last].links.push([id, d, i.width]); nodes[id].links.push([last, d, i.width]);
          this.lines.push([nodes[last], nodes[id], i.width]);
          last = id;
        }
      }
    }
    // Ways that stop just short of another one still join it.
    for (const [a, n] of nodes.entries()) if (n.links.length === 1) {
      let best = -1, d = 22;
      nodes.forEach((m, b) => { const q = dist(n, m); if (b !== a && b !== n.links[0][0] && q < d) { d = q; best = b; } });
      if (best >= 0) { n.links.push([best, d, 20]); nodes[best].links.push([a, d, 20]); }
    }
    for (const n of nodes) n.onRunway = this.airport.runways.some((rw) => this.#on(rw, n, 0));
  }

  #on(rw, p, extra) {
    const s = along(rw, p.x, p.z);
    return s > -5 && s < rw.len + 5 && Math.abs(across(rw, p.x, p.z)) < rw.width / 2 + extra;
  }

  // Parking places, nose towards the terminal, with room for the wings.
  #stands() {
    const out = [], fronts = this.items.filter((i) => i.kind === 'terminal' && i.pts.length > 2);
    const walls = [];
    const step = (pts, open) => {
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length], l = dist(a, b);
        if (l < 14) continue;
        const nx = -(b.z - a.z) / l, nz = (b.x - a.x) / l;
        const mid = { x: (a.x + b.x) / 2 + nx * 3, z: (a.z + b.z) / 2 + nz * 3 }, s = inside(pts, mid.x, mid.z) ? -1 : 1;
        for (let d = Math.min(l / 2, 18); d <= l - Math.min(l / 2, 18) + 0.1; d += 9) walls.push({ x: a.x + (b.x - a.x) * d / l, z: a.z + (b.z - a.z) * d / l, nx: nx * s, nz: nz * s, open });
      }
    };
    fronts.forEach((f) => step(f.pts, false));
    this.#fit(walls, out, true);
    // Aprons without a terminal next to them get open stands along their edges.
    if (out.length < 14) {
      walls.length = 0;
      for (const a of this.items) if (a.kind === 'apron') {
        const inner = [];
        for (let i = 0; i < a.pts.length; i++) {
          const p = a.pts[i], q = a.pts[(i + 1) % a.pts.length], l = dist(p, q);
          if (l < 45) continue;
          const nx = -(q.z - p.z) / l, nz = (q.x - p.x) / l, s = inside(a.pts, (p.x + q.x) / 2 + nx * 4, (p.z + q.z) / 2 + nz * 4) ? 1 : -1;
          for (let d = 24; d < l - 20; d += 12) inner.push({ x: p.x + (q.x - p.x) * d / l, z: p.z + (q.z - p.z) * d / l, nx: nx * s, nz: nz * s });
        }
        walls.push(...inner);
      }
      this.#fit(walls, out, false);
    }
    return out;
  }

  #fit(walls, out, gate) {
    // A stand for the largest aircraft first, where a runway is long enough for them, then a few
    // wide-body ones and the narrow-body ones.
    const giants = this.airport.runways.some((rw) => rw.len > 2400) ? 1 : 0, few = this.items.few;
    for (const [len, span, max] of [[74, 80, giants], [63, 60, few ? 2 : 5], [40, 36, 60]]) {
      let n = 0;
      for (const w of walls) {
        if (n >= max || out.length > 70) break;
        const nose = gate ? 9 : 5, c = { x: w.x + w.nx * (nose + len / 2), z: w.z + w.nz * (nose + len / 2) };
        const at = (f, r) => ({ x: c.x - w.nx * f - w.nz * r, z: c.z - w.nz * f + w.nx * r });
        const spots = [[len / 2, 0], [0, 0], [-len / 2, 0], [2, span / 2], [2, -span / 2], [-6, span * 0.4], [-6, -span * 0.4], [len / 4, 6], [len / 4, -6]].map(([f, r]) => at(f, r));
        if (out.some((o) => dist(o, c) < (o.span + span) / 2 + 5)) continue;
        if (spots.filter((q) => this.paved(q.x, q.z)).length < spots.length - 1) continue;
        if (this.buildings.some((b) => spots.some((q) => inside(b.pts, q.x, q.z)) || b.pts.some((q) => dist(q, c) < span * 0.42))) continue;
        if (this.airport.runways.some((rw) => spots.some((q) => this.#on(rw, q, 75)))) continue;
        // Through taxiways must stay clear; the stand's own lead-in line may touch it.
        const tail = at(-len / 2 - 4, 0), wings = [at(0, span / 2), at(0, -span / 2), tail];
        if (this.lines.some(([a, b]) => {
          const t = Math.abs(((b.x - a.x) * w.nx + (b.z - a.z) * w.nz) / (dist(a, b) || 1));
          return t < 0.75 && wings.some((q) => toSegment(q, a, b) < 21) || t >= 0.75 && [wings[0], wings[1]].some((q) => toSegment(q, a, b) < 14);
        })) continue;
        out.push({ x: c.x, z: c.z, yaw: Math.atan2(w.nx, w.nz), hx: -w.nx, hz: -w.nz, len, span, gate, wall: { x: w.x, z: w.z } });
        n++;
      }
    }
  }

  // Cheapest way from node `from` to any node accepted by `goal`, as node ids.
  search(from, goal, avoid = null) {
    const { nodes } = this, best = new Map([[from, 0]]), back = new Map(), done = new Set(), open = [[0, from]];
    while (open.length) {
      let k = 0;
      for (let i = 1; i < open.length; i++) if (open[i][0] < open[k][0]) k = i;
      const [cost, id] = open.splice(k, 1)[0];
      if (done.has(id)) continue;
      done.add(id);
      if (goal(id)) {
        const path = [id];
        while (back.has(path[0])) path.unshift(back.get(path[0]));
        return { path, cost };
      }
      for (const [to, d, width] of nodes[id].links) {
        if (done.has(to) || avoid?.(to)) continue;
        // Sharp turns are impossible on the ground, runways are not taxiways.
        const p = back.has(id) ? nodes[back.get(id)] : null;
        let turn = 0;
        if (p) {
          const a = nodes[id], b = nodes[to], u = Math.hypot(a.x - p.x, a.z - p.z) * d || 1;
          const c = ((a.x - p.x) * (b.x - a.x) + (a.z - p.z) * (b.z - a.z)) / u;
          turn = c < -0.3 ? 2500 : c < 0.3 ? 60 : 0;
        }
        const next = cost + d * (nodes[to].onRunway ? 6 : width < 18 ? 1.3 : 1) + turn;
        if (next < (best.get(to) ?? Infinity)) { best.set(to, next); back.set(to, id); open.push([next, to]); }
      }
    }
    return null;
  }

  // Drivable points, each with its distance `s`, for a list of node ids.
  smooth(ids) {
    const pts = resample(round(ids.map((i) => ({ x: this.nodes[i].x, z: this.nodes[i].z }))), 6);
    let sum = 0;
    pts.forEach((p, i) => { if (i) sum += dist(p, pts[i - 1]); p.s = sum; });
    return pts;
  }

  nearest(p, within = Infinity) {
    let best = -1, d = within;
    this.nodes.forEach((n, i) => { const q = dist(n, p); if (q < d && n.links.length) { d = q; best = i; } });
    return best;
  }

  // Where a pushback from this stand meets the taxiways.
  exit(stand) {
    let best = -1, score = Infinity;
    this.nodes.forEach((n, i) => {
      if (!n.links.length || n.onRunway) return;
      const dx = n.x - stand.x, dz = n.z - stand.z, back = -(dx * stand.hx + dz * stand.hz), side = Math.abs(dx * -stand.hz + dz * stand.hx);
      if (back < stand.len * 0.75 || back > 260 || side > back * 0.7) return;
      const s = back + side * 2.2;
      if (s < score) { score = s; best = i; }
    });
    return best;
  }

  // Taxi path from a stand to the start of a runway end: smoothed points and the pushback curve.
  taxi(stand, end) {
    const start = this.exit(stand);
    if (start < 0) return null;
    const { nodes } = this, { rw } = end, s = (p) => (p.x - end.x) * end.dx + (p.z - end.z) * end.dz;
    const off = (p) => Math.abs((p.x - end.x) * -end.dz + (p.z - end.z) * end.dx);
    const room = Math.min(rw.len * 0.35, Math.max(260, rw.len - 2300));
    const near = (reach) => this.search(start, (i) => off(nodes[i]) < rw.width / 2 + 4 && s(nodes[i]) < reach && s(nodes[i]) > -60);
    let back = false;
    // Small airports have no taxiway to the far end: aircraft enter the runway and roll back along it.
    // An entry close to the threshold is worth a longer taxi, within reason.
    let limit = Math.min(room, 420), found = near(limit);
    if (!found || found.cost > 2600) { limit = room; found = near(room); }
    if (!found) { limit = rw.len + 60; found = near(limit); back = true; }
    if (!found || found.path.length < 2) return null;
    const pts = found.path.map((i) => ({ x: nodes[i].x, z: nodes[i].z }));
    // Drop anything after the runway edge, then turn onto the centreline.
    let k = pts.findIndex((p) => off(p) < rw.width / 2 + 4 && s(p) > -60 && s(p) < limit);
    pts.length = k + 1;
    const entry = pts.at(-1), at = Math.max(20, s(entry));
    if (off(entry) > 1.5) pts.push({ x: end.x + end.dx * (at + 8), z: end.z + end.dz * (at + 8) });
    pts.push({ x: end.x + end.dx * (at + 75), z: end.z + end.dz * (at + 75) });
    const smooth = resample(round(pts), 6);
    // The hold line is where the path comes within 75 m of the runway centre for the last time.
    let hold = smooth.length - 1;
    while (hold > 0 && off(smooth[hold - 1]) < rw.width / 2 + 52) hold--;
    const path = { pts: smooth, hold, end, stand, length: 0, runwayStart: at + 75, backtrack: back };
    let sum = 0;
    smooth.forEach((p, i) => { if (i) sum += dist(p, smooth[i - 1]); p.s = sum; });
    path.length = sum;
    path.holdAt = smooth[hold].s;
    path.crossings = this.airport.runways.filter((o) => o !== rw && smooth.some((p) => this.#on(o, p, 0))).length;
    path.push = this.#pushback(stand, smooth);
    return path;
  }

  // Backwards out of the stand and round to face along the taxi path.
  #pushback(stand, pts) {
    const j = pts[0], ahead = pts[Math.min(pts.length - 1, 5)], l = dist(j, ahead) || 1, ux = (ahead.x - j.x) / l, uz = (ahead.z - j.z) / l;
    const a = { x: stand.x, z: stand.z }, e = { x: j.x - ux * 34, z: j.z - uz * 34 }, out = [];
    // If the path leads straight away from the stand, simply push back onto it.
    for (let i = 0; i <= 240; i++) {
      const t = i / 240, q = 1 - t;
      const x = q * q * a.x + 2 * q * t * j.x + t * t * e.x, z = q * q * a.z + 2 * q * t * j.z + t * t * e.z;
      const dx = q * (j.x - a.x) + t * (e.x - j.x), dz = q * (j.z - a.z) + t * (e.z - j.z), m = Math.hypot(dx, dz) || 1;
      out.push({ x, z, hx: -dx / m, hz: -dz / m });
    }
    return out;
  }

  // Path for an aircraft that has landed: along the runway, off at an exit and nose-in to `stand`.
  arrive(pos, end, stand, length) {
    const j = this.exit(stand);
    if (j < 0) return null;
    const { nodes } = this, { rw } = end, s = (p) => (p.x - end.x) * end.dx + (p.z - end.z) * end.dz;
    const strip = (p) => Math.abs((p.x - end.x) * -end.dz + (p.z - end.z) * end.dx) < rw.width / 2 + 4 && s(p) > -60 && s(p) < rw.len + 60;
    const on = (a, r) => ({ x: end.x + end.dx * a - end.dz * r, z: end.z + end.dz * a + end.dx * r }), now = s(pos);
    // `way` is 1 for exits ahead and -1 for exits behind, which need a turn on the runway first.
    const leave = (way) => {
      const bad = new Set(), ok = (i) => strip(nodes[i]) && !bad.has(i) && (s(nodes[i]) - now) * way > (way > 0 ? 110 : 90);
      for (let tries = 0; tries < 10; tries++) {
        const r = this.search(j, ok, (i) => strip(nodes[i]) && !ok(i));
        if (!r || r.path.length < 2) return null;
        const a = nodes[r.path.at(-1)], b = nodes[r.path.at(-2)];
        if (((b.x - a.x) * end.dx + (b.z - a.z) * end.dz) / (dist(a, b) || 1) * way > -0.4) return r.path.reverse();
        bad.add(r.path.at(-1));
      }
      return null;
    };
    let way = 1, ids = leave(1);
    if (!ids) { way = -1; ids = leave(-1); }
    if (!ids) return null;
    const pts = [{ x: pos.x, z: pos.z }], exit = s(nodes[ids[0]]);
    if (way < 0) {
      const c = Math.max(now + 20, Math.min(now + 55, rw.len - 25));
      for (let k = 0; k <= 6; k++) pts.push(on(c + Math.sin(k * Math.PI / 6) * 17, -Math.cos(k * Math.PI / 6) * 17));
    }
    pts.push(on(exit - way * 40, 0), ...ids.map((i) => ({ x: nodes[i].x, z: nodes[i].z })));
    const f = (stand.len - length) / 2 - 1;
    pts.push({ x: stand.x - stand.hx * stand.len * 0.55, z: stand.z - stand.hz * stand.len * 0.55 }, { x: stand.x + stand.hx * f, z: stand.z + stand.hz * f });
    const smooth = resample(round(pts), 6);
    let sum = 0;
    smooth.forEach((p, i) => { if (i) sum += dist(p, smooth[i - 1]); p.s = sum; });
    return { pts: smooth, hold: 0, holdAt: 0, end, stand, length: sum, push: [], arrival: true, turned: way < 0,
      crossings: this.airport.runways.filter((o) => o !== rw && smooth.some((p) => this.#on(o, p, 0))).length };
  }

  // Best free stand for an aircraft at `pos` after landing towards `end`.
  arrival(pos, end, span, length, free = () => true) {
    const list = this.stands.filter((t) => t.span + 1 >= span && t.len + 3 >= length && free(t)).sort((a, b) => dist(a, pos) - (a.gate ? 1200 : 0) - dist(b, pos) + (b.gate ? 1200 : 0));
    let best = null;
    for (const t of list.slice(0, 12)) {
      const p = this.arrive(pos, end, t, length);
      if (!p) continue;
      const cost = p.length + p.crossings * 700 + (p.turned ? 900 : 0) + (t.gate ? 0 : 900);
      if (!best || cost < best.cost) best = { ...p, cost };
    }
    return best;
  }

  // Best stand and taxi path for a flight from this runway end.
  plan(end, span, len, want = 900) {
    let best = null;
    const list = this.stands.filter((s) => s.span + 1 >= span && s.len + 3 >= len);
    for (const s of list) {
      const p = this.taxi(s, end);
      if (!p) continue;
      const first = p.pts[0], a = p.push[10], turn = p.push[0].hx * p.push.at(-1).hx + p.push[0].hz * p.push.at(-1).hz;
      const cost = Math.abs(p.length - want) + p.crossings * 700 + (p.backtrack ? 500 : 0) + (s.gate ? 0 : 900) + p.runwayStart * 0.4 + (turn < -0.9 ? 400 : 0) + dist(s, first) * 0.5;
      if (!best || cost < best.cost) best = { ...p, cost };
    }
    return best;
  }
}

// Cuts corners so turns can be taxied.
function round(pts) {
  let p = pts.filter((q, i) => !i || dist(q, pts[i - 1]) > 2);
  // Points along a straight line would limit how far a corner can be cut.
  p = p.filter((q, i) => {
    if (!i || i === p.length - 1) return true;
    const a = p[i - 1], b = p[i + 1], turn = Math.atan2(q.x - a.x, q.z - a.z) - Math.atan2(b.x - q.x, b.z - q.z);
    return Math.abs(Math.sin(turn)) > 0.02 || Math.cos(turn) < 0;
  });
  for (let r = 0; r < 3; r++) {
    const out = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1], l = dist(a, b), t = Math.min(0.3, 22 / l);
      if (i) out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      if (i < p.length - 2) out.push({ x: b.x + (a.x - b.x) * t, z: b.z + (a.z - b.z) * t });
    }
    out.push(p.at(-1));
    p = out;
  }
  return p;
}

export function resample(pts, gap) {
  const out = [{ ...pts[0] }];
  let left = gap;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], l = dist(a, b);
    let d = left;
    while (d <= l) { out.push({ x: a.x + (b.x - a.x) * d / l, z: a.z + (b.z - a.z) * d / l }); d += gap; }
    left = d - l;
  }
  if (dist(out.at(-1), pts.at(-1)) > 1) out.push({ ...pts.at(-1) });
  return out;
}
