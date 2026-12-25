// Where an airport's boundary runs: a line kept at a set distance around its runways, taxiways and aprons.
const STEP = 20, PAD = 40;
const RUNWAY = 140, TAXI = 60, APRON = 48;

const inPoly = (pts, x, z) => {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const p = pts[i], q = pts[j];
    if (p.z > z !== q.z > z && x < (q.x - p.x) * (z - p.z) / (q.z - p.z) + p.x) hit = !hit;
  }
  return hit;
};

export class Perimeter {
  constructor(airport, items) {
    const runs = [];
    for (const rw of airport.runways) runs.push([[{ x: rw.x, z: rw.z }, { x: rw.x + rw.dx * rw.len, z: rw.z + rw.dz * rw.len }], RUNWAY]);
    const aprons = items.filter((i) => i.kind === 'apron' && i.pts.length > 2);
    for (const i of items) if (i.kind === 'taxiway' && i.pts.length > 1) runs.push([i.pts, TAXI]);
    for (const a of aprons) runs.push([[...a.pts, a.pts[0]], APRON]);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [pts, r] of runs) for (const p of pts) { x0 = Math.min(x0, p.x - r); x1 = Math.max(x1, p.x + r); z0 = Math.min(z0, p.z - r); z1 = Math.max(z1, p.z + r); }
    this.x0 = x0 - PAD * 2; this.z0 = z0 - PAD * 2;
    this.w = Math.ceil((x1 - x0 + PAD * 4) / STEP) + 1; this.h = Math.ceil((z1 - z0 + PAD * 4) / STEP) + 1;
    // Metres to the boundary at each grid point: negative inside, at most PAD outside.
    const g = this.grid = new Float32Array(this.w * this.h).fill(PAD);
    for (const [pts, r] of runs) for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 12)), far = r + PAD;
      for (let q = 0; q <= n; q++) {
        const x = a.x + (b.x - a.x) * q / n, z = a.z + (b.z - a.z) * q / n;
        const i0 = Math.max(0, Math.ceil((x - far - this.x0) / STEP)), i1 = Math.min(this.w - 1, Math.floor((x + far - this.x0) / STEP));
        const j0 = Math.max(0, Math.ceil((z - far - this.z0) / STEP)), j1 = Math.min(this.h - 1, Math.floor((z + far - this.z0) / STEP));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const d = Math.hypot(this.x0 + i * STEP - x, this.z0 + j * STEP - z) - r, o = j * this.w + i;
          if (d < g[o]) g[o] = d;
        }
      }
    }
    for (const { pts } of aprons) {
      const xs = pts.map((p) => p.x), zs = pts.map((p) => p.z);
      for (let j = Math.ceil((Math.min(...zs) - this.z0) / STEP); j <= (Math.max(...zs) - this.z0) / STEP; j++) for (let i = Math.ceil((Math.min(...xs) - this.x0) / STEP); i <= (Math.max(...xs) - this.x0) / STEP; i++) {
        if (inPoly(pts, this.x0 + i * STEP, this.z0 + j * STEP)) g[j * this.w + i] = Math.min(g[j * this.w + i], -APRON);
      }
    }
  }

  inside(x, z) {
    const u = (x - this.x0) / STEP, v = (z - this.z0) / STEP, i = Math.floor(u), j = Math.floor(v);
    if (i < 0 || j < 0 || i >= this.w - 1 || j >= this.h - 1) return false;
    const a = u - i, b = v - j, o = j * this.w + i, g = this.grid;
    return (g[o] * (1 - a) + g[o + 1] * a) * (1 - b) + (g[o + this.w] * (1 - a) + g[o + this.w + 1] * a) * b < 0;
  }

  // Closed lines of points where the distance equals `level`. Lines inside another one are left out.
  loops(level = 0) {
    const { grid: g, w, h } = this, next = new Map(), spot = new Map();
    // A crossing on a grid edge is known by its first corner and direction.
    const cross = (o, right) => {
      const key = o * 2 + (right ? 1 : 0);
      if (!spot.has(key)) {
        const p = o + (right ? 1 : w), t = (level - g[o]) / (g[p] - g[o]), i = o % w, j = Math.floor(o / w);
        spot.set(key, { x: this.x0 + (i + (right ? t : 0)) * STEP, z: this.z0 + (j + (right ? 0 : t)) * STEP });
      }
      return key;
    };
    for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
      const o = j * w + i, a = g[o] < level, b = g[o + 1] < level, c = g[o + w + 1] < level, d = g[o + w] < level, n = a + b + c + d;
      if (n === 0 || n === 4) continue;
      const top = () => cross(o, true), right = () => cross(o + 1, false), low = () => cross(o + w, true), left = () => cross(o, false);
      const link = (from, to) => next.set(from, to);
      // The inside is always on the same hand, so every line runs one way round.
      if (a && !b && !c && !d) link(left(), top());
      else if (!a && b && !c && !d) link(top(), right());
      else if (!a && !b && c && !d) link(right(), low());
      else if (!a && !b && !c && d) link(low(), left());
      else if (a && b && !c && !d) link(left(), right());
      else if (!a && b && c && !d) link(top(), low());
      else if (!a && !b && c && d) link(right(), left());
      else if (a && !b && !c && d) link(low(), top());
      else if (!a && b && c && d) link(top(), left());
      else if (a && !b && c && d) link(right(), top());
      else if (a && b && !c && d) link(low(), right());
      else if (a && b && c && !d) link(left(), low());
      else if (a && c) { link(left(), top()); link(right(), low()); }
      else { link(top(), right()); link(low(), left()); }
    }
    const out = [];
    for (const start of [...next.keys()]) {
      if (!next.has(start)) continue;
      const pts = [];
      for (let k = start; next.has(k);) { pts.push(spot.get(k)); const n = next.get(k); next.delete(k); k = n; }
      const long = pts.reduce((s, p, i) => s + Math.hypot(p.x - pts[(i + 1) % pts.length].x, p.z - pts[(i + 1) % pts.length].z), 0);
      if (long > 500) out.push({ long, pts });
    }
    out.sort((a, b) => b.long - a.long);
    return out.filter((l, i) => !out.slice(0, i).some((o) => inPoly(o.pts, l.pts[0].x, l.pts[0].z))).map((l) => thin(l.pts, 5));
  }
}

// Fewer points for the same line: none is moved by more than `off` metres.
function thin(pts, off) {
  const keep = new Uint8Array(pts.length), far = Math.floor(pts.length / 2), todo = [[0, far], [far, pts.length - 1]];
  keep[0] = keep[far] = keep[pts.length - 1] = 1;
  while (todo.length) {
    const [a, b] = todo.pop(), p = pts[a], q = pts[b], l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    let worst = off, at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i].x - p.x) * (q.z - p.z) - (pts[i].z - p.z) * (q.x - p.x)) / l;
      if (d > worst) { worst = d; at = i; }
    }
    if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// The line as pieces of at most `step` metres, cut wherever `free(x, z)` says no. Closed lines that are
// never cut end where they began.
export function pieces(loop, step, free) {
  const runs = [];
  let run = [];
  loop.forEach((a, i) => {
    const b = loop[(i + 1) % loop.length], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / step));
    for (let k = 0; k < n; k++) {
      const p = { x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n };
      if (free(p.x, p.z)) run.push(p);
      else { if (run.length > 1) runs.push(run); run = []; }
    }
  });
  if (runs.length === 0 && run.length) run.push(run[0]);
  if (run.length > 1) runs.push(run);
  return runs;
}

// Places where a taxiway meets a runway's holding distance: { x, z, ux, uz, width, rw }, facing the runway.
export function holds(airport, lines) {
  const out = [];
  for (const rw of airport.runways) {
    const across = (p) => -(p.x - rw.x) * rw.dz + (p.z - rw.z) * rw.dx, along = (p) => (p.x - rw.x) * rw.dx + (p.z - rw.z) * rw.dz, d = rw.width / 2 + 52;
    for (const [a, b, width] of lines) {
      const p = Math.abs(across(a)), q = Math.abs(across(b));
      if (p > d === q > d) continue;
      const [far, near] = p > d ? [a, b] : [b, a], t = (Math.max(p, q) - d) / Math.abs(p - q), x = far.x + (near.x - far.x) * t, z = far.z + (near.z - far.z) * t, s = along({ x, z }), l = Math.hypot(near.x - far.x, near.z - far.z) || 1;
      if (s < -30 || s > rw.len + 30 || out.some((o) => Math.hypot(o.x - x, o.z - z) < 45)) continue;
      const u = { ux: (near.x - far.x) / l, uz: (near.z - far.z) / l };
      // A taxiway that runs beside the runway only brushes this distance.
      if (Math.abs(-u.ux * rw.dz + u.uz * rw.dx) < 0.4) continue;
      out.push({ x, z, ...u, width, rw });
    }
  }
  return out;
}
