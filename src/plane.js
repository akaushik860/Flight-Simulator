import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { TYPES, LIVERIES } from './fleet.js';
import { gfx } from './graphics.js';
import { phone } from './touch.js';

// The physics reference point is 3.4 m above the wheels for every type.
const REF_HEIGHT = 3.4;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (t) => Math.min(1, Math.max(0, t));

let environment = null;
// Set while building the simpler copies used for other traffic.
let lite = false;
// A tiny sky with some cloud and a ground scene in the colours of the hour, so paint and metal have
// something to reflect. `time` is one of TIMES.
export function setEnvironment(renderer, time) {
  const s = new THREE.Scene(), u = Object.fromEntries(['haze', 'mid', 'zenith', 'cloud', 'below'].map((k) => [k, { value: new THREE.Color(time[k]) }]));
  const ball = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide, uniforms: u,
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 d; uniform vec3 haze, mid, zenith, cloud, below; void main(){ vec3 n = normalize(d); float y = n.y;
      vec3 c = mix(mix(haze, mid, smoothstep(0., .35, y)), zenith, smoothstep(.25, 1., y));
      vec2 p = n.xz / max(y + .18, .05);
      float puff = sin(p.x * 2.1 + sin(p.y * 1.7) * 1.4) * sin(p.y * 2.6 + sin(p.x * 1.3) * 1.2) + .35 * sin(p.x * 5.3 + p.y * 3.1);
      c = mix(c, cloud * 1.05, smoothstep(.35, .85, puff) * smoothstep(.05, .25, y) * .75);
      vec3 g = mix(below * .75, below * .4, smoothstep(0., .8, -y));
      gl_FragColor = vec4(mix(g, c, smoothstep(-.015, .015, y)), 1.); }`,
  }));
  s.add(ball);
  const g = new THREE.PMREMGenerator(renderer), old = environment;
  environment = g.fromScene(s, 0.01).texture;
  g.dispose(); ball.geometry.dispose(); ball.material.dispose();
  // Materials still hold the old picture until they are lit again, right after this.
  if (old) setTimeout(() => old.dispose());
}

const paint = (opts) => new THREE.MeshStandardMaterial({ roughness: 0.34, metalness: 0, envMap: environment, envMapIntensity: 0.65, ...opts });
// Lacquer over the paint: a second, sharper reflection. Only the player's aircraft on the High level has it.
const gloss = (opts) => (lite || gfx.fine < 2 ? paint(opts) : new THREE.MeshPhysicalMaterial({ roughness: 0.34, metalness: 0, envMap: environment, envMapIntensity: 0.75, clearcoat: 0.7, clearcoatRoughness: 0.06, ...opts }));
const metal = (color, roughness = 0.3) => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.85, envMap: environment });

// Joins equal-length point rings into a skin; optional flat caps.
function loft(rings, { close = true, caps = true, crease = 0.6, uv = null } = {}) {
  const n = rings[0].length, pos = [], idx = [], uvs = [];
  rings.forEach((r, i) => r.forEach((p, j) => { pos.push(p.x, p.y, p.z); if (uv) uvs.push(...uv(i, j)); }));
  const m = close ? n : n - 1;
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < m; j++) {
    const a = i * n + j, b = i * n + (j + 1) % n, c = a + n, d = b + n;
    idx.push(a, c, b, b, c, d);
  }
  if (caps) for (const i of [0, rings.length - 1]) {
    const c = pos.length / 3, mid = rings[i].reduce((s, p) => s.add(p), V(0, 0, 0)).divideScalar(n);
    pos.push(mid.x, mid.y, mid.z);
    if (uv) uvs.push(0, 0);
    for (let j = 0; j < n; j++) {
      const a = i * n + j, b = i * n + (j + 1) % n;
      if (i) idx.push(c, a, b); else idx.push(c, b, a);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  // Make sure faces point outwards whichever way the rings were wound.
  const vol = signedVolume(pos, idx);
  if (vol < 0) { for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]]; g.setIndex(idx); }
  if (crease === null) { g.computeVertexNormals(); return g; }
  return toCreasedNormals(g, crease);
}

function signedVolume(p, idx) {
  let v = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3];
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v;
}

// Airfoil outline between two chord fractions, as [chordwise, thickness] pairs.
function airfoil(thick, from, to, camber = 0.015) {
  const N = 12, up = [], low = [];
  for (let i = 0; i <= N; i++) {
    const x = from + (to - from) * (from === 0 ? 1 - Math.cos((i / N) * Math.PI / 2) : i / N);
    const t = 5 * thick * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4) + 0.0012;
    const c = camber * 4 * x * (1 - x);
    up.push([x, c + t]); low.push([x, c - t]);
  }
  return [...up, ...low.reverse()];
}

// Station: position of the leading edge, chord, thickness ratio and cant (0 flat, 90 deg upright).
const ring = (s, from, to) => airfoil(s.t, from, to, s.camber ?? 0.015).map(([c, h]) =>
  V(s.x - Math.sin(s.cant ?? 0) * h * s.c * Math.sign(s.x || 1), s.y + Math.cos(s.cant ?? 0) * h * s.c, s.z + c * s.c));

const between = (a, b, t) => Object.fromEntries(Object.keys(a).map((k) => [k, lerp(a[k], b[k] ?? 0, t)]));

// Nose shapes, all lengths in hull radii: distance from the tip, then the heights of the crown and the
// keel and the half width. `glass` holds the flight deck windows of one side: four corners each, as distance
// from the tip and angle from the crown, starting low at the front and going round over the top.
const NOSES = {
  airbus: {
    rows: [[0, -0.4, -0.4, 0], [0.03, -0.235, -0.545, 0.17], [0.12, -0.075, -0.665, 0.33], [0.3, 0.075, -0.77, 0.49], [0.6, 0.23, -0.865, 0.65], [1, 0.4, -0.93, 0.79], [1.25, 0.535, -0.955, 0.845], [1.75, 0.8, -0.985, 0.925], [2.2, 0.93, -0.997, 0.968], [2.7, 0.985, -1, 0.992], [3.3, 1, -1, 1]],
    glass: [[[1.1, 2], [1.78, 2], [1.86, 35], [1.24, 50]], [[1.31, 54], [1.93, 38.5], [2.42, 48], [2.08, 73]], [[2.17, 73], [2.5, 49.5], [2.86, 57], [2.9, 71]]],
  },
  boeing: {
    rows: [[0, -0.38, -0.38, 0], [0.03, -0.24, -0.5, 0.14], [0.12, -0.105, -0.61, 0.28], [0.3, 0.035, -0.72, 0.43], [0.6, 0.18, -0.825, 0.59], [1, 0.34, -0.905, 0.74], [1.22, 0.45, -0.935, 0.8], [1.68, 0.77, -0.975, 0.9], [2.1, 0.905, -0.99, 0.95], [2.7, 0.975, -1, 0.985], [3.4, 1, -1, 1]],
    glass: [[[1.1, 2], [1.66, 2], [1.72, 36], [1.2, 51]], [[1.26, 55], [1.78, 39.5], [2.16, 49], [1.94, 74]], [[2.02, 74], [2.24, 51], [2.62, 61], [2.46, 75]]],
  },
  smooth: {
    rows: [[0, -0.44, -0.44, 0], [0.03, -0.27, -0.585, 0.17], [0.12, -0.09, -0.7, 0.34], [0.3, 0.1, -0.795, 0.51], [0.6, 0.305, -0.88, 0.67], [1, 0.52, -0.94, 0.81], [1.4, 0.69, -0.97, 0.895], [1.9, 0.84, -0.99, 0.952], [2.5, 0.945, -1, 0.985], [3.2, 1, -1, 1]],
    glass: [[[0.74, 2], [1.24, 2], [1.32, 40], [0.86, 52]], [[0.92, 55], [1.38, 42.5], [1.98, 62], [1.6, 73]]],
  },
  pointed: {
    rows: [[0, -0.38, -0.38, 0], [0.04, -0.27, -0.48, 0.12], [0.2, -0.13, -0.6, 0.29], [0.5, 0, -0.71, 0.45], [1, 0.14, -0.83, 0.63], [1.6, 0.28, -0.92, 0.79], [2, 0.42, -0.955, 0.86], [2.65, 0.83, -0.985, 0.94], [3.1, 0.95, -1, 0.975], [3.9, 1, -1, 1]],
    glass: [[[1.92, 2], [2.62, 2], [2.7, 37], [2.02, 52]], [[2.1, 56], [2.78, 40.5], [3.28, 52], [2.95, 74]], [[3.08, 73], [3.38, 54], [3.76, 62], [3.7, 73]]],
  },
  // The flight deck sits low, between the two passenger decks, under a tall forehead.
  double: {
    eye: 0.3,
    rows: [[0, -0.42, -0.42, 0], [0.03, -0.28, -0.56, 0.17], [0.12, -0.13, -0.67, 0.33], [0.3, 0.02, -0.77, 0.5], [0.55, 0.13, -0.85, 0.65], [0.72, 0.21, -0.885, 0.72], [1.02, 0.49, -0.925, 0.82], [1.4, 0.67, -0.96, 0.9], [2, 0.845, -0.985, 0.965], [2.8, 0.955, -1, 0.995], [3.7, 1, -1, 1]],
    glass: [[[0.75, 2], [1.02, 2], [1.07, 28], [0.82, 42]], [[0.85, 45], [1.1, 31.5], [1.33, 43], [1.16, 59]], [[1.2, 59.5], [1.36, 45], [1.57, 54], [1.55, 63]]],
  },
  regional: {
    rows: [[0, -0.36, -0.36, 0], [0.04, -0.21, -0.49, 0.16], [0.2, -0.04, -0.63, 0.35], [0.5, 0.09, -0.75, 0.52], [0.9, 0.2, -0.85, 0.68], [1.35, 0.33, -0.92, 0.81], [1.95, 0.82, -0.97, 0.92], [2.4, 0.95, -0.99, 0.97], [3.2, 1, -1, 1]],
    glass: [[[1.36, 2], [1.94, 2], [2, 38], [1.45, 53]], [[1.52, 57], [2.07, 41.5], [2.52, 53], [2.4, 76]], [[2.5, 76], [2.61, 55], [3, 62], [2.98, 76]]],
  },
  cowl: {
    rows: [[0, 0.12, -0.42, 0.25], [0.08, 0.2, -0.52, 0.36], [0.5, 0.27, -0.66, 0.5], [1.5, 0.31, -0.82, 0.63], [2.6, 0.36, -0.93, 0.76], [3.2, 0.43, -0.97, 0.86], [4.1, 0.94, -1, 0.97], [4.7, 1, -1, 1]],
    glass: [[[3.3, 2], [4.02, 2], [4.1, 34], [3.4, 50]], [[3.5, 60], [4.2, 38], [4.95, 40], [4.95, 78]]],
  },
};

// A smooth curve through points that never swings past them.
function curveThrough(xs, ys) {
  const n = xs.length, d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  for (let i = 0; i < n; i++) m.push(!i ? d[0] : i === n - 1 ? 0 : d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]));
  return (x) => {
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = clamp01((x - xs[i]) / h), u = t * t, v = u * t;
    return (2 * v - 3 * u + 1) * ys[i] + (v - 2 * u + t) * h * m[i] + (3 * u - 2 * v) * ys[i + 1] + (v - u) * h * m[i + 1];
  };
}

function fuselage(T) {
  const R = T.radius, K = T.tall ?? 1, D = 2 * R, L = T.length, shape = NOSES[T.nose], { rows } = shape, nose = rows.at(-1)[0] * R, tail = (T.small ? 2.7 : 3.3) * D;
  // Against the square root of the distance the tip comes out round.
  const s = rows.map((r) => Math.sqrt(r[0])), [top, low, wide] = [1, 2, 3].map((k) => curveThrough(s, rows.map((r) => r[k])));
  // Crown, keel and half width, with the height `y` of the widest point.
  const at = (X) => {
    if (X < nose) {
      const q = Math.sqrt(Math.max(0, X) / R), t = top(q) * R * K, b = low(q) * R * K, y = rows[0][1] * R * K * Math.max(0, 1 - X / nose) ** 1.6;
      const mid = Math.min(t - 0.002, Math.max(b + 0.002, y));
      return { top: t - mid, low: mid - b, wide: Math.max(0.004, wide(q) * R), r: Math.max(0.02, (t - b) / 2), y: mid };
    }
    if (X > L - tail) {
      const t = clamp01((X - L + tail) / tail), r = R * (1 - 0.9 * Math.pow(t, 1.75));
      return { r: r * K, top: r * K, low: r * K, wide: r * (1 - 0.18 * t * t), y: (R - r) * K * 0.72 };
    }
    return { r: R * K, top: R * K, low: R * K, wide: R, y: 0 };
  };
  const pow = (v, k) => Math.sign(v) * Math.abs(v) ** k;
  // Point on the skin; `a` runs from the crown over the right side, in radians.
  const skin = (X, a, out = 0) => {
    const c = at(X), k = 2 / (T.square ? 2 + (T.square - 2) * clamp01(X / nose) : 2), p = V(pow(Math.sin(a), k) * c.wide, c.y + pow(Math.cos(a), k) * (Math.cos(a) > 0 ? c.top : c.low), X);
    if (!out) return p;
    const e = 0.004, u = skin(X, a + e).sub(skin(X, a - e)), v = skin(X + 0.02, a).sub(skin(Math.max(0, X - 0.02), a)), n = u.cross(v).normalize();
    if (n.x * p.x + n.y * (p.y - c.y) < 0) n.negate();
    return p.addScaledVector(n, out);
  };
  return { at, skin, nose, tail, L, R, glass: shape.glass.map((q) => q.map(([x, d]) => [x * R, d])) };
}

// A piece of skin between four corners, lifted `out` metres. `grow` widens it on every side, in metres.
function patch(F, side, corners, out, grow = 0, n = 7) {
  const flat = corners.map(([X, d]) => [X, d * Math.PI / 180 * F.R]), c = [0, 1].map((k) => flat.reduce((s, q) => s + q[k], 0) / 4);
  const q = flat.map(([x, y]) => { const l = Math.hypot(x - c[0], y - c[1]), k = 1 + grow * 1.35 / l; return [c[0] + (x - c[0]) * k, c[1] + (y - c[1]) * k]; });
  const pos = [], idx = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
    const u = i / n, v = j / n, mix = (k) => (q[0][k] * (1 - u) + q[1][k] * u) * (1 - v) + (q[3][k] * (1 - u) + q[2][k] * u) * v;
    pos.push(...F.skin(mix(0), side * mix(1) / F.R, out).toArray());
    if (i && j) { const a = (i - 1) * (n + 1) + j - 1, b = a + n + 1; if (side > 0) idx.push(a, b, a + 1, a + 1, b, b + 1); else idx.push(a, a + 1, b, a + 1, b + 1, b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function fuselageTexture(T, F, livery) {
  const fine = !lite && gfx.fine > 1 && !phone, W = lite ? 2048 : fine ? 8192 : 4096, H = lite ? 512 : fine ? 2048 : 1024, Q = W / 4096, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), sx = W / T.length;
  // Angle from the top of the hull, 0 to 180 degrees; side 1 is right, -1 left.
  // A second picture holds only the windows, which light up after dark.
  const lit = document.createElement('canvas');
  const half = fine ? 0.5 : 1;
  lit.width = W * half; lit.height = H * half;
  const lg = lit.getContext('2d');
  lg.scale(half, half);
  lg.fillStyle = '#000'; lg.fillRect(0, 0, W, H);
  const px = (X, deg, side) => [X * sx, (side > 0 ? deg / 360 : 1 - deg / 360) * H];
  const degAt = (h) => Math.acos(Math.max(-1, Math.min(1, h))) * 180 / Math.PI;
  const poly = (pts, side, fill) => {
    g.beginPath();
    pts.forEach(([X, d], i) => (i ? g.lineTo(...px(X, d, side)) : g.moveTo(...px(X, d, side))));
    g.closePath(); g.fillStyle = fill; g.fill();
  };
  g.fillStyle = livery.body; g.fillRect(0, 0, W, H);

  const rows = T.decks ?? [0.24], windowDeg = degAt(rows.at(-1)), L = T.length, k = T.radius / 1.99;
  for (const s of [1, -1]) {
    if (livery.bellyLine > -1) {
      const d = degAt(livery.bellyLine), pts = [[0, 180]];
      for (let i = 0; i <= 60; i++) {
        const X = L * i / 60, rise = Math.max(0, (X - L * 0.6) / (L * 0.4));
        pts.push([X, d + (180 - d) * clamp01(1.25 - X / (F.nose * 0.8)) - (d + 4) * rise ** 2.2]);
      }
      pts.push([L, 180]);
      poly(pts, s, livery.belly);
      if (livery.windowBand && T.small) { g.strokeStyle = livery.windowBand; g.lineWidth = 0.07 * sx; g.beginPath(); pts.slice(1, 50).forEach(([X, a], i) => g[i ? 'lineTo' : 'moveTo'](...px(X, a - 4, s))); g.stroke(); }
    }
    // The tail colour sweeps down and forward onto the rear hull.
    const c = livery.plainHull ? null : livery.sweepColor ?? livery.tail;
    if (livery.sweepColor && livery.bands[0]) poly([[L * 0.69, 0], [L * 0.8, 180], [L, 180], [L, 0]], s, livery.bands[0]);
    if (c) poly([[L * (livery.sweepColor ? 0.72 : 0.79), 0], [L * (livery.sweepColor ? 0.83 : 0.93), 180], [L, 180], [L, 0]], s, c);
    if (livery.windowBand && !T.small) {
      const d = degAt(rows.at(-1) - 0.36);
      poly([[F.nose * 0.5, d + 1], [L * 0.86, d + 1], [L * 0.86, d + 5], [F.nose * 0.7, d + 5]], s, livery.windowBand);
    }
  }

  const degPerM = 180 / (Math.PI * T.radius);
  // Panel joints: a dark line with a light edge beside it, and rows of rivets on either side.
  const seam = (x0, y0, x1, y1, strong = 1) => {
    const across = x0 === x1, o = Math.max(1, 1.1 * Q), at = (d) => { g.beginPath(); g.moveTo(x0 + (across ? d : 0), y0 + (across ? 0 : d)); g.lineTo(x1 + (across ? d : 0), y1 + (across ? 0 : d)); g.stroke(); };
    g.lineWidth = 1.15 * Q;
    g.strokeStyle = `rgba(58,68,78,${0.24 * strong})`; at(0);
    g.strokeStyle = `rgba(255,255,255,${0.3 * strong})`; at(o);
    if (!fine) return;
    g.strokeStyle = 'rgba(58,68,78,.14)'; g.lineWidth = 1.5; g.setLineDash([1.5, 7]);
    at(-5); at(6);
    g.setLineDash([]);
  };
  const lines = lite ? [78, 128] : [22, 52, 78, 104, 128, 158];
  let bay = 0;
  for (let X = F.nose; X < L - 4 * k; X += 3.1 * k, bay++) {
    seam(X * sx, 0, X * sx, H);
    if (lite) continue;
    // Skin panels differ very slightly in shade.
    for (let i = 0; i < lines.length - 1; i++) for (const s of [1, -1]) {
      const v = Math.sin(bay * 12.9 + i * 78.2 + s * 3.1) * 43758.5, n = v - Math.floor(v), [x, y] = px(X, lines[i], s), [x2, y2] = px(X + 3.1 * k, lines[i + 1], s);
      g.fillStyle = n > 0.5 ? `rgba(255,255,255,${(n - 0.5) * 0.09})` : `rgba(40,50,60,${(0.5 - n) * 0.07})`;
      g.fillRect(x, y, x2 - x, y2 - y);
    }
  }
  for (const d of lines) for (const s of [1, -1]) { const [x, y] = px(F.nose, d, s), [x2] = px(L - F.tail, d, s); seam(x, y, x2, y, 0.8); }
  // The radome is a separate piece: a fine joint goes round the nose.
  if (T.nose !== 'cowl') { g.strokeStyle = 'rgba(60,70,80,.4)'; g.lineWidth = 1.6 * Q; const x = (T.tall ? 0.5 : 0.72) * T.radius * sx; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
  // Dirt gathers along the keel and behind the wheels.
  { const dirt = g.createLinearGradient(0, H * 0.38, 0, H * 0.62); dirt.addColorStop(0, 'rgba(70,66,60,0)'); dirt.addColorStop(0.5, 'rgba(70,66,60,.2)'); dirt.addColorStop(1, 'rgba(70,66,60,0)'); g.fillStyle = dirt; g.fillRect(F.nose * 0.5 * sx, 0, W, H); }

  const rounded = (X, deg, w, h, s, fill, stroke) => {
    const [x, y] = px(X, deg, s), hh = h * degPerM / 360 * H, ww = w * sx;
    g.beginPath(); g.roundRect(x - ww / 2, y - hh / 2, ww, hh, Math.min(ww, hh) * 0.42);
    if (fill) {
      g.fillStyle = fill; g.fill();
      lg.beginPath(); lg.roundRect(x - ww / 2, y - hh / 2, ww, hh, Math.min(ww, hh) * 0.42);
      lg.fillStyle = '#ffdba6'; lg.fill();
    }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = 2 * Q; g.stroke(); }
  };
  const win = T.windows, doors = T.small ? [F.nose * 1.08] : [F.nose * 0.93, L * 0.79].concat(L > 50 ? [L * 0.33, L * 0.6] : [], rows.length > 1 ? [L * 0.22] : []), door = Math.min(1.95, T.radius * 1.3);
  for (const s of [1, -1]) {
    const pitch = win?.pitch ?? 0.53 * (L > 50 ? 1.12 : 1), wide = win?.w ?? (L > 50 ? 0.3 : 0.24), tall = win?.h ?? (L > 50 ? 0.48 : 0.34);
    rows.forEach((h, deck) => {
      const deg = degAt(h), exits = rows.length > 1 && !deck ? [F.nose * 1.35, L * 0.42, L * 0.66] : doors, mid = deg + (T.small ? 0.1 : 0.25) * degPerM;
      for (let X = F.nose * (deck ? 0.62 : 1.08); X < L * (win?.to ?? (rows.length > 1 ? 0.8 - deck * 0.02 : 0.77)); X += pitch) {
        if (exits.some((d) => Math.abs(d - X) < 0.6 + wide)) continue;
        rounded(X, deg, wide + 0.07, tall + 0.08, s, null, 'rgba(120,130,138,.5)');
        rounded(X, deg, wide, tall, s, '#141c23');
        // The pane sits a little inside the skin: its lower rim catches the light.
        if (!lite) { const [x, y] = px(X, deg + tall * 0.42 * degPerM, s); g.fillStyle = 'rgba(190,205,215,.35)'; g.fillRect(x - wide * sx * 0.32, y - 0.6 * Q, wide * sx * 0.64, 1.2 * Q); }
      }
      for (const d of exits) {
        const w = Math.min(1.05, door * 0.62);
        rounded(d, mid, w, door, s, null, 'rgba(50,60,70,.7)');
        rounded(d, deg, 0.2, 0.28, s, '#1a242d');
        if (lite) continue;
        rounded(d, mid, w + 0.14, door + 0.14, s, null, 'rgba(50,60,70,.22)');
        // Handle, and the sill where crews step
        const [x, y] = px(d, mid + 0.12 * degPerM, s), [, sill] = px(d, mid + door * 0.52 * degPerM, s);
        g.fillStyle = 'rgba(60,68,76,.75)'; g.fillRect(x - 0.13 * sx, y, 0.26 * sx, 2.2 * Q);
        g.fillStyle = 'rgba(150,158,165,.8)'; g.fillRect(x - w * 0.5 * sx, sill - Q, w * sx, 2 * Q);
      }
    });
    if (!T.small && !lite) {
      // Cargo doors on the right, service panels, pressure ports and drain masts along both sides
      if (s > 0) for (const X of [T.wingAt * 0.78, L * 0.66]) rounded(X, degAt(-0.62), 1.8 * Math.min(1.5, k), 1.2 * Math.min(1.5, k), s, null, 'rgba(50,60,70,.55)');
      for (const [X, d, w, h] of [[0.09, 118, 0.5, 0.35], [0.13, 141, 0.6, 0.6], [0.3, 150, 0.9, 0.5], [0.62, 146, 0.7, 0.7], [0.72, 124, 0.45, 0.3], [0.83, 100, 0.6, 0.4]]) rounded(L * X, d, w * Math.min(1.4, k), h * Math.min(1.4, k), s, null, 'rgba(50,60,70,.34)');
      for (const X of [0.115, 0.125]) { const [x, y] = px(L * X, 112, s); g.fillStyle = 'rgba(70,78,86,.8)'; g.beginPath(); g.arc(x, y, 0.045 * sx, 0, 7); g.fill(); }
    }
    // Over-wing exits
    if (L < 50 && !win) for (const o of [0, 1]) rounded(T.wingAt + T.root * 0.45 + o, windowDeg + 0.05 * degPerM, 0.62, 1.05, s, null, 'rgba(60,70,80,.45)');

    // Airline name. The right side is mirrored in texture space, the left is upside down.
    const size = 1.45 * (rows.length > 1 ? 1 : k), [tx, ty] = px(F.nose * 1.25, rows.length > 1 ? degAt(0.18) : windowDeg - 0.92 * k * degPerM, s);
    g.save();
    g.translate(tx, ty);
    if (s > 0) g.scale(-1, 1); else g.scale(1, -1);
    const yScale = (degPerM / 360 * H) / sx;
    g.scale(1, yScale);
    g.font = livery.font.replace('{s}', Math.round(size * sx));
    g.fillStyle = livery.ink; g.textBaseline = 'middle';
    g.textAlign = s > 0 ? 'right' : 'left';
    g.fillText(livery.title, 0, 0);
    // Registration near the tail
    g.restore();
    const [rx, ry] = px(L * (T.small ? 0.68 : 0.745), rows.length > 1 ? degAt(0.2) : windowDeg - (T.small ? 0.1 : 0.62) * k * degPerM, s);
    g.save(); g.translate(rx, ry);
    if (s > 0) g.scale(-1, yScale); else g.scale(1, -yScale);
    g.font = `600 ${Math.round((T.small ? 0.42 : 0.34) * sx)}px "Avenir Next", Futura, sans-serif`; g.fillStyle = livery.ink; g.textBaseline = 'middle'; g.textAlign = 'center';
    g.fillText('TG-627', 0, 0);
    g.restore();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  t.wrapT = THREE.RepeatWrapping;
  const glow = t.clone();
  glow.source = new THREE.Source(lit);
  glow.needsUpdate = true;
  return { map: t, emissiveMap: glow };
}

function finTexture(livery) {
  const cv = document.createElement('canvas');
  const S = lite ? 512 : 1024;
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.scale(S / 512, S / 512);
  g.fillStyle = livery.tail; g.fillRect(0, 0, 512, 512);
  for (const [c, ...at] of livery.fin ?? []) {
    g.fillStyle = c;
    g.beginPath();
    for (let i = 0; i < at.length; i += 2) g.lineTo(at[i] * 512, (1 - at[i + 1]) * 512);
    g.fill();
  }
  if (!livery.fin) livery.bands.forEach((c, i) => {
    g.fillStyle = c;
    const o = 150 + i * 105;
    g.beginPath(); g.moveTo(o, 512); g.lineTo(o + 52, 512); g.lineTo(o + 262, 0); g.lineTo(o + 190, 0); g.fill();
  });
  if (!lite) {
    // Ribs, the rudder's hinge line and a few hatches
    const line = (x0, y0, x1, y1, a) => { g.strokeStyle = `rgba(20,28,36,${a})`; g.lineWidth = 0.7; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.strokeStyle = `rgba(255,255,255,${a * 0.7})`; g.beginPath(); g.moveTo(x0, y0 + 0.9); g.lineTo(x1, y1 + 0.9); g.stroke(); };
    for (let y = 46; y < 512; y += 66) line(0, y, 512, y, 0.28);
    for (const x of [120, 250]) line(x, 512, x + 250, 0, 0.2);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// Panel joints, hatches and streaks for wings and tailplanes: root to tip across, front edge to back up.
// Drawn on white, so it takes the colour of the part it lies on.
function wingTexture() {
  const W = 2048, H = 512, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  const rnd = (i) => { const v = Math.sin(i * 127.1) * 43758.5; return v - Math.floor(v); };
  for (let i = 0; i < 36; i++) for (let j = 0; j < 5; j++) { g.fillStyle = `rgba(40,52,64,${rnd(i * 7 + j) * 0.09})`; g.fillRect(i * W / 36, j * H / 5, W / 36, H / 5); }
  // Oil and dust trail backwards.
  for (let i = 0; i < 150; i++) {
    const x = rnd(i + 500) * W, y = rnd(i + 900) * H * 0.7, l = 60 + rnd(i) * 200, f = g.createLinearGradient(0, y, 0, y + l);
    f.addColorStop(0, `rgba(52,50,46,${0.05 + rnd(i + 40) * 0.09})`); f.addColorStop(1, 'rgba(52,50,46,0)');
    g.fillStyle = f; g.fillRect(x, y, 2 + rnd(i + 70) * 7, l);
  }
  const line = (x0, y0, x1, y1, a, w = 1.4) => {
    g.lineWidth = w; g.strokeStyle = `rgba(34,44,54,${a})`; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  };
  for (let i = 1; i < 18; i++) line(i * W / 18, H * 0.13, i * W / 18, H, 0.28);
  for (const y of [0.3, 0.47, 0.6]) line(0, y * H, W, y * H, 0.26);
  // The slats' back edge and the gaps between them
  line(0, H * 0.13, W, H * 0.13, 0.6, 2.6);
  for (const x of [0.2, 0.36, 0.52, 0.68, 0.84]) line(x * W, 0, x * W, H * 0.13, 0.55, 2.2);
  g.strokeStyle = 'rgba(34,44,54,.4)'; g.lineWidth = 1.4;
  for (let i = 0; i < 17; i++) { g.beginPath(); g.ellipse((i + 0.5) * W / 18, H * 0.385, 17, 15, 0, 0, 7); g.stroke(); }
  // Where feet must not go
  g.strokeStyle = 'rgba(30,34,38,.55)'; g.lineWidth = 3; g.setLineDash([26, 14]); g.strokeRect(W * 0.03, H * 0.17, W * 0.9, H * 0.5);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// Joints, latches and a warning stripe round an engine's cowling, also on white: around across, front to back up.
function cowlTexture() {
  return drawn(1024, 512, (g) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, 1024, 512);
    g.strokeStyle = 'rgba(30,38,46,.4)'; g.lineWidth = 2;
    for (const x of [256, 768]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 512); g.stroke(); }
    for (const y of [150, 345]) { g.beginPath(); g.moveTo(0, y); g.lineTo(1024, y); g.stroke(); }
    g.fillStyle = 'rgba(40,48,56,.55)';
    for (let i = 0; i < 6; i++) for (const x of [256, 768]) g.fillRect(x - 9, 165 + i * 28, 18, 9);
    g.strokeStyle = 'rgba(30,38,46,.35)'; g.lineWidth = 1.6;
    for (const [x, y, w, h] of [[90, 200, 90, 70], [560, 190, 120, 60], [880, 230, 70, 80], [380, 370, 80, 50]]) { g.beginPath(); g.roundRect(x, y, w, h, 9); g.stroke(); }
    const soot = g.createLinearGradient(0, 380, 0, 512); soot.addColorStop(0, 'rgba(50,46,42,0)'); soot.addColorStop(1, 'rgba(50,46,42,.3)');
    g.fillStyle = soot; g.fillRect(0, 380, 1024, 132);
  });
}

function fanTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d');
  g.translate(128, 128);
  g.fillStyle = '#0b0e11'; g.beginPath(); g.arc(0, 0, 128, 0, 7); g.fill();
  for (let i = 0; i < 20; i++) {
    g.rotate(Math.PI / 10);
    const f = g.createLinearGradient(0, 0, 18, 10);
    f.addColorStop(0, '#767f87'); f.addColorStop(1, '#20262b');
    g.fillStyle = f;
    g.beginPath(); g.moveTo(4, 30); g.quadraticCurveTo(26, 78, 12, 126); g.lineTo(-8, 126); g.quadraticCurveTo(8, 76, -4, 30); g.fill();
  }
  g.fillStyle = '#23292e'; g.beginPath(); g.arc(0, 0, 38, 0, 7); g.fill();
  g.strokeStyle = '#f2f4f5'; g.lineWidth = 7; g.beginPath();
  for (let a = 0; a < 5.2; a += 0.1) g.lineTo(Math.cos(a) * a * 6, Math.sin(a) * a * 6);
  g.stroke();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Twisted blades for a fan of radius `r`.
function fanBlades(r, n) {
  const pos = [], idx = [], S = 6, C = 3;
  for (let k = 0; k < n; k++) {
    const o = pos.length / 3, turn = k / n * Math.PI * 2;
    for (let i = 0; i <= S; i++) for (let j = 0; j <= C; j++) {
      const t = i / S, rad = lerp(0.26, 0.99, t) * r, tw = lerp(0.45, 1.08, t), c = r * lerp(0.13, 0.335, t), u = j / C - 0.5, bow = 0.12 * (0.25 - u * u) * c;
      const a = turn + (u * c * Math.sin(tw) + bow + 0.1 * r * Math.sin(t * 2.6)) / rad;
      pos.push(Math.cos(a) * rad, Math.sin(a) * rad, u * c * Math.cos(tw) + 0.03);
      if (i && j) { const q = o + i * (C + 1) + j; idx.push(q, q - 1, q - C - 2, q, q - C - 2, q - C - 1); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const drawn = (w, h, draw) => {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'));
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};
// The white curl on a spinner that shows ground crew the engine is turning.
const spiral = () => drawn(128, 64, (g) => {
  g.fillStyle = '#15191c'; g.fillRect(0, 0, 128, 64);
  g.fillStyle = '#f0f2f3'; g.beginPath(); g.moveTo(8, 58); g.lineTo(30, 58); g.lineTo(100, 14); g.lineTo(92, 10); g.fill();
});
// Faint rings left by fast propeller blades, with bright tips.
const blur = () => drawn(256, 256, (g) => {
  const r = g.createRadialGradient(128, 128, 10, 128, 128, 128);
  r.addColorStop(0, 'rgba(40,44,48,.5)'); r.addColorStop(0.55, 'rgba(60,66,72,.3)'); r.addColorStop(0.9, 'rgba(70,76,82,.26)'); r.addColorStop(0.91, 'rgba(240,240,235,.5)'); r.addColorStop(1, 'rgba(240,240,235,.35)');
  g.fillStyle = r; g.fillRect(0, 0, 256, 256);
});

// One merged copy of an aircraft for instancing: a few parts, wheels down, no moving pieces.
export function bakePlane(typeKey, liveryKey) {
  lite = true;
  const root = buildPlane(typeKey, liveryKey);
  lite = false;
  root.updateMatrixWorld(true);
  const plain = [], parts = [], c = new THREE.Color();
  root.traverse((o) => {
    if (!o.isMesh || o.material.isMeshBasicMaterial) return;
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld), n = g.attributes.position.count;
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (o.material.map) return parts.push({ geo: g, mat: o.material });
    g.deleteAttribute('uv');
    c.copy(o.material.color);
    if (o.material.metalness > 0.5) c.multiplyScalar(0.75);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(col, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    plain.push(g);
  });
  parts.push({ geo: mergeGeometries(plain), mat: paint({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.42 }) });
  const light = root.userData.light;
  return { parts, light(dark, shine) { light(dark, shine); Object.assign(parts.at(-1).mat, { envMap: environment, envMapIntensity: 0.65 * shine }); } };
}

export function buildPlane(typeKey, liveryKey) {
  const T = TYPES[typeKey], livery = LIVERIES[liveryKey];
  const root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  const F = fuselage(T);
  // Model space: x from the nose. Shift so the main wheels sit just behind the reference point.
  const tall = T.tall ?? 1, wheelY = -(T.radius * tall + T.belly);
  body.position.set(0, -REF_HEIGHT - wheelY, -T.mainGear + 0.5 * Math.min(1, T.length / 30));
  const add = (geo, mat, parent = body) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  // `panels` is shared by all parts that carry it and lies on them through their own picture coordinates.
  const panels = !lite && gfx.fine > 0 ? wingTexture() : null;
  const white = paint({ color: livery.body }), grey = paint({ color: 0xc3cacf, roughness: 0.42 });
  const wingMat = paint({ color: 0xb9c2c9, roughness: 0.36, map: panels }), tailMat = panels ? paint({ color: livery.body, map: panels }) : white, dark = paint({ color: 0x1b2025, roughness: 0.7 });
  const steel = metal(0xc9d0d5), chrome = metal(0xe8ecef, 0.16), rubber = paint({ color: 0x17191b, roughness: 0.92, envMapIntensity: 0.2 });

  // Hull
  const xs = [];
  const fine = lite ? 26 : 44;
  for (let i = 0; i <= fine; i++) xs.push(F.nose * (i / fine) ** 1.9);
  for (let i = 1; i <= 8; i++) xs.push(lerp(F.nose, F.L - F.tail, i / 8));
  for (let i = 1; i <= 20; i++) xs.push(lerp(F.L - F.tail, F.L, i / 20));
  const around = lite ? 24 : 72;
  const hull = loft(xs.map((X) => {
    return Array.from({ length: around + 1 }, (_, j) => F.skin(X, j / around * Math.PI * 2));
  }), { close: false, crease: null, uv: (i, j) => [xs[i] / T.length, 1 - j / around] });
  // Weld normals along the top seam.
  const hn = hull.attributes.normal;
  for (let i = 0; i < xs.length; i++) {
    const a = i * (around + 1), b = a + around;
    const n = V(0, hn.getY(a) + hn.getY(b), hn.getZ(a) + hn.getZ(b)).normalize();
    hn.setXYZ(a, n.x, n.y, n.z); hn.setXYZ(b, n.x, n.y, n.z);
  }
  add(hull, gloss({ ...fuselageTexture(T, F, livery), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.3 }));
  // Flight deck windows: real panes with a dark frame, lying on the skin.
  const glass = paint({ color: 0x06090c, roughness: 0.12, envMapIntensity: 0.55 }), seal = paint({ color: 0x3a434b, roughness: 0.55 }), lift = lite ? 0.03 : 0.007;
  {
    const panes = [1, -1].flatMap((s) => F.glass.map((c) => [s, c])), k = Math.min(1, T.radius / 1.6);
    add(mergeGeometries(panes.map(([s, c]) => patch(F, s, c, lift, 0.05 * k, lite ? 3 : 8))), seal);
    add(mergeGeometries(panes.map(([s, c]) => patch(F, s, c, lift * 1.9, -0.02 * k, lite ? 3 : 8))), glass);
    if (!lite && T.nose !== 'cowl') {
      // Wipers at rest, probes on the cheeks and aerials on the crown and keel
      const rod = (a, b, w) => { const l = a.distanceTo(b); return new THREE.CylinderGeometry(w, w, l, 6).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize())).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); };
      const [low, , , out] = F.glass[0], rad = Math.PI / 180, bits = [], fin = (X, a, h) => {
        const o = F.skin(X, a), up = a ? -1 : 1, g = new THREE.BoxGeometry(0.035, h, h * 1.1), q = g.attributes.position;
        for (let i = 0; i < q.count; i++) if (q.getY(i) * up > 0) q.setZ(i, q.getZ(i) * 0.5 + h * 0.4);
        return g.translate(0, o.y + up * h * 0.42, X);
      };
      for (const s of [1, -1]) {
        bits.push(rod(F.skin(low[0] - 0.02, s * low[1] * 2 * rad, 0.03), F.skin(lerp(low[0], out[0], 0.8), s * out[1] * 0.8 * rad, 0.03), 0.014 * k));
        for (const [x, d] of [[1.25, 98], [1.45, 108]]) { const o = F.skin(x * T.radius, s * d * rad, 0.09); bits.push(rod(F.skin(x * T.radius, s * d * rad), o, 0.02), rod(o, o.clone().add(V(0, 0, -0.24)), 0.014)); }
      }
      add(mergeGeometries(bits), seal);
      add(mergeGeometries([fin(F.nose * 1.35, 0, 0.42 * k), fin(F.L * 0.62, 0, 0.42 * k), fin(F.nose * 1.6, Math.PI, 0.34 * k)]), white);
    }
  }
  const tailEnd = F.at(F.L);
  add(new THREE.CylinderGeometry(tailEnd.r * 0.62, tailEnd.r * 0.62, 0.3, 16).rotateX(Math.PI / 2).translate(0, tailEnd.y, F.L), dark);

  const moving = { props: [], flaps: [], ailerons: [], elevators: [], rudder: [], spoilers: [], fans: [] };
  // A lofted skin between chord fractions `from` and `to`. `fs` places each ring from root (0) to tip (1).
  const plate = (rings, from, to, fs) => loft(rings, panels ? { uv: (i, j) => { const n = rings[0].length / 2, k = j < n ? j : 2 * n - 1 - j; return [fs[i], from + (to - from) * k / (n - 1)]; } } : {});
  const hinged = (a, b, from, to, mat, list, side, fs = [0, 1]) => {
    // The hinge runs along the front of the panel; its axis always points right.
    const ra = ring(a, from, to), rb = ring(b, from, to);
    const p = ra[0].clone().lerp(ra.at(-1), 0.5), q = rb[0].clone().lerp(rb.at(-1), 0.5);
    const axis = q.clone().sub(p).normalize();
    if (axis.x < 0) axis.negate();
    const pivot = new THREE.Group();
    pivot.position.copy(p);
    const geo = plate([ra, rb], from, to, fs);
    geo.translate(-p.x, -p.y, -p.z);
    add(geo, mat, pivot);
    pivot.userData = { axis, side, home: p.clone(), end: q.x, chord: (a.c + b.c) / 2 };
    body.add(pivot);
    list.push(pivot);
  };

  // Wings
  const wingY = T.radius * tall * (T.high ? 0.86 : -0.55), half = T.span / 2, rootX = T.high ? 0 : T.radius * 0.5;
  // Wing bend: the skin follows a curve in the vertex shader, and flaps, engines and lights are moved
  // to match. `bend.value` is how far the tip has moved up, in metres.
  const bend = { value: 0 }, inner = T.radius, reach = half - T.radius;
  const curve = (x) => bend.value * Math.max(0, (Math.abs(x) - inner) / reach) ** 2;
  const bendy = (m) => {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uBend = bend;
      sh.vertexShader = `uniform float uBend;\n${sh.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.y += uBend * pow(max(0.0, (abs(position.x) - ${inner.toFixed(3)}) / ${reach.toFixed(3)}), 2.0);`);
    };
    m.customProgramCacheKey = () => `bend ${inner.toFixed(3)} ${reach.toFixed(3)}`;
    return m;
  };
  const bendShadow = lite ? null : bendy(new THREE.MeshDepthMaterial());
  // Distant traffic keeps stiff wings, so its parts can still be merged.
  const skin = (m) => (lite ? m : bendy(m.clone()));
  const engines = [];
  const cowl = gloss({ color: livery.engine, side: THREE.DoubleSide, map: panels ? cowlTexture() : null }), hot = metal(0x8d8a86, 0.42);
  const lathe = (pts, r, len, seg = lite ? 16 : 40) => new THREE.LatheGeometry(pts.map(([x, z]) => new THREE.Vector2(x * r, z * len)), seg).rotateX(Math.PI / 2);
  // A turbofan: profiles run from intake to exhaust, then the fan with its spinner.
  const turbofan = (eng, r, len) => {
    const turn = (pts) => lathe(pts, r, len);
    add(turn([[0.9, 0.03], [0.965, 0.085], [1, 0.2], [1, 0.4], [0.95, 0.58], [0.84, 0.74], [0.8, 0.74]]), cowl, eng);
    add(turn([[0.8, 0.075], [0.785, 0.035], [0.805, 0.006], [0.845, 0], [0.885, 0.012], [0.915, 0.042]]), chrome, eng);
    add(turn([[0.8, 0.07], [0.83, 0.2], [0.83, 0.3]]), paint({ color: 0x4c555d, side: THREE.DoubleSide, roughness: 0.6 }), eng);
    add(turn([[0.8, 0.74], [0.6, 0.7], [0.58, 0.72]]), dark, eng);
    add(turn([[0.6, 0.62], [0.58, 0.78], [0.44, 0.93], [0.4, 0.93], [0.4, 0.85]]), hot, eng);
    add(turn([[0.33, 0.84], [0.3, 0.94], [0.12, 1.07], [0.001, 1.11]]), metal(0x6e675f, 0.5), eng);
    const fan = new THREE.Group();
    fan.position.z = len * 0.2;
    eng.add(fan);
    moving.fans.push(fan);
    if (lite) add(new THREE.CircleGeometry(r * 0.83, 24).rotateY(Math.PI), new THREE.MeshStandardMaterial({ map: fanTexture(), roughness: 0.55, metalness: 0.4, envMap: environment }), fan);
    else {
      add(new THREE.CircleGeometry(r * 0.84, 32).rotateY(Math.PI).translate(0, 0, 0.16 * r), paint({ color: 0x07090b, roughness: 1, envMapIntensity: 0 }), eng).position.z = len * 0.2;
      add(fanBlades(r * 0.82, 20), new THREE.MeshStandardMaterial({ color: 0x59616a, roughness: 0.42, metalness: 0.7, envMap: environment, side: THREE.DoubleSide }), fan);
    }
    add(new THREE.ConeGeometry(r * 0.27, r * 0.5, 28, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -r * 0.2), paint({ map: spiral(), roughness: 0.4 }), fan);
  };
  const jetPod = (s, at, E = T.engine) => {
    const fe = (E.x - rootX) / (half - rootX), w = at(fe), eng = new THREE.Group();
    eng.position.set(s * E.x, w.y - E.drop, w.z - E.ahead);
    body.add(eng);
    engines.push(eng);
    eng.userData.home = eng.position.y;
    turbofan(eng, E.r, E.len);
    if (!lite) {
      // Cowl joints, and the small fin on the inner side
      for (const z of [0.2, 0.52]) add(new THREE.TorusGeometry(E.r * (z < 0.3 ? 1.001 : 0.972), 0.008, 4, 48).translate(0, 0, E.len * z), seal, eng).castShadow = false;
      const strake = new THREE.BoxGeometry(0.03, 0.34 * E.r, E.len * 0.2), q = strake.attributes.position;
      for (let i = 0; i < q.count; i++) if (q.getY(i) > 0 && q.getZ(i) < 0) q.setY(i, 0);
      add(strake.translate(0, E.r * 1.1, E.len * 0.36).rotateZ(s * 0.85), cowl, eng);
    }
    // Pylon, from cowl top to wing underside
    const top = w.y - 0.03 * w.c;
    const pyl = (y, z, c) => airfoil(0.09, 0, 1, 0).map(([a, h]) => V(s * E.x + h * c * 0.8, y, z + a * c));
    addWing(loft([pyl(eng.position.y + E.r * 0.7, eng.position.z + E.len * 0.2, E.len * 0.78), pyl(eng.position.y + E.r * 1.02, eng.position.z + E.len * 0.26, E.len * 0.86), pyl(top, w.z + w.c * 0.02, w.c * 0.62)]), pylonSkin);
  };
  // On the sides of the rear hull, as on private jets.
  const tailPod = (s) => {
    const E = T.engine, eng = new THREE.Group(), x = T.radius + E.r + 0.32, z = F.L - E.from, y = T.radius * 0.42;
    eng.position.set(s * x, y, z);
    body.add(eng);
    turbofan(eng, E.r, E.len);
    add(loft([[T.radius * 0.6, 0.12], [x - E.r * 0.8, 0.1]].map(([px, t]) => airfoil(t, 0, 1, 0).map(([a, h]) => V(s * px, y + h * E.len * 0.62, z + E.len * (0.2 + a * 0.62))))), white);
  };
  // Propeller blades, a spinner and a faint disc for when they are too fast to see.
  const propeller = (r, n, z, parent, hub) => {
    const g = new THREE.Group(), seg = 7, blades = [];
    g.position.z = z;
    for (let k = 0; k < n; k++) {
      const rings = [];
      for (let i = 0; i <= seg; i++) {
        const t = i / seg, x = lerp(hub * 0.7, r, t), c = r * 0.17 * (0.5 + 1.1 * t - 0.95 * t ** 4), tw = lerp(1.25, 0.5, t), sw = -r * 0.05 * t * t;
        rings.push(airfoil(lerp(0.22, 0.07, t), 0, 1, 0).map(([a, h]) => { const u = (a - 0.4) * c, w = h * c; return V(x, u * Math.cos(tw) - w * Math.sin(tw) + sw, u * Math.sin(tw) + w * Math.cos(tw)); }));
      }
      blades.push(loft(rings).rotateZ(k / n * Math.PI * 2));
    }
    const mat = paint({ color: 0x23282c, roughness: 0.5, transparent: true });
    add(mergeGeometries(blades), mat, g);
    add(lathe([[0.001, 0], [0.42, 0.12], [0.78, 0.4], [0.97, 0.8], [1, 1.1]], hub, hub * 1.9, 28).translate(0, 0, -hub * 1.55), chrome, g);
    const disc = new THREE.Mesh(new THREE.RingGeometry(hub, r, 48, 1), new THREE.MeshBasicMaterial({ map: blur(), transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
    disc.position.z = z;
    parent.add(g, disc);
    moving.props.push({ g, mat, disc });
  };
  // A turboprop's slim engine housing, faired into the wing.
  const nacelle = (s, at) => {
    const E = T.engine, w = at((E.x - rootX) / (half - rootX)), eng = new THREE.Group();
    eng.position.set(s * E.x, w.y - E.drop, w.z - E.ahead);
    body.add(eng);
    engines.push(eng);
    eng.userData.home = eng.position.y;
    const g = lathe([[0.55, 0], [0.8, 0.05], [0.97, 0.18], [1, 0.4], [0.95, 0.62], [0.68, 0.84], [0.12, 1]], E.r, E.len), q = g.attributes.position;
    // Deeper than it is wide, with the air intake under the spinner
    for (let i = 0; i < q.count; i++) if (q.getY(i) < 0) q.setY(i, q.getY(i) * 1.3);
    g.computeVertexNormals();
    add(g, cowl, eng);
    add(new THREE.SphereGeometry(1, 18, 10).scale(E.r * 0.52, E.r * 0.26, 0.34).translate(0, -E.r * 0.93, 0.18), dark, eng);
    add(new THREE.CylinderGeometry(E.r * 0.22, E.r * 0.26, 0.8, 14).rotateX(Math.PI / 2 - 0.25).translate(s * E.r * 0.72, -E.r * 0.1, E.len * 0.62), hot, eng);
    propeller(E.prop, E.blades, -0.12, eng, E.r * 0.56);
  };
  if (T.engine.mount === 'nose') {
    const E = T.engine, y = F.at(0.1).y - 0.05, front = new THREE.Group();
    front.position.y = y;
    body.add(front);
    propeller(E.prop, E.blades, -0.16, front, E.r * 0.75);
    add(new THREE.SphereGeometry(1, 20, 10).scale(0.26, 0.11, 0.12).translate(0, -0.27, 0.03), dark, front);
    for (const s of [1, -1]) add(new THREE.CylinderGeometry(0.085, 0.1, 0.6, 14).rotateX(Math.PI / 2 - 0.5).rotateY(s * 0.35).translate(s * 0.5, -0.32, 1.05), hot, front);
  }
  const wingSkin = skin(wingMat), edgeSkin = skin(steel), pylonSkin = skin(white), darkSkin = skin(dark);
  const addWing = (geo, mat) => { const m = add(geo, mat); if (bendShadow) m.customDepthMaterial = bendShadow; return m; };
  for (const s of [1, -1]) {
    const st = (f, c, t) => ({ x: s * lerp(rootX, half, f), y: wingY + (half - T.radius) * f * T.dihedral + f * f * T.span * 0.012, z: T.wingAt + half * f * T.sweep, c, t, cant: 0 });
    const stations = [st(0, T.root, 0.145), st(0.33, T.kink, 0.12), st(1, T.tip, 0.105)];
    // Straight trailing edge inboard of the kink.
    const at = (f) => (f <= 0.33 ? between(stations[0], stations[1], f / 0.33) : between(stations[1], stations[2], (f - 0.33) / 0.67));
    const cut = 0.74, spots = [0, 0.15, 0.33, 0.5, 0.7, 0.86, 1];
    addWing(plate(spots.map((f) => ring(at(f), 0, cut)), 0, cut, spots), wingSkin);
    // Polished leading edge
    addWing(loft([0.12, 0.33, 0.6, 1].map((f) => { const q = at(f); return ring({ ...q, z: q.z - 0.012 * q.c, t: q.t * 1.03 }, 0, 0.06); })), edgeSkin);
    hinged(at(0.115), at(0.325), cut, 1, wingMat, moving.flaps, s, [0.115, 0.325]);
    hinged(at(0.335), at(0.7), cut, 1, wingMat, moving.flaps, s, [0.335, 0.7]);
    hinged(at(0.71), at(0.93), cut, 1, wingMat, moving.ailerons, s, [0.71, 0.93]);
    addWing(plate([ring(at(0.935), cut, 1), ring(at(1), cut, 1)], cut, 1, [0.935, 1]), wingSkin);
    addWing(plate([ring(at(0), cut, 1), ring(at(0.11), cut, 1)], cut, 1, [0, 0.11]), wingSkin);
    for (const [a, b] of [[0.36, 0.46], [0.47, 0.57], [0.58, 0.68]]) {
      const lift = (q) => ({ ...q, y: q.y + 0.012 * q.c });
      hinged(lift(at(a)), lift(at(b)), 0.6, 0.735, grey, moving.spoilers, s);
    }
    // Flap track fairings
    for (const f of [0.24, 0.45, 0.63]) {
      const q = at(f);
      addWing(new THREE.SphereGeometry(1, 14, 10).scale(0.17 * T.radius / 2, 0.24 * T.radius / 2, q.c * 0.33).translate(q.x, q.y - q.c * 0.045, q.z + q.c * 0.83), wingSkin);
    }

    // Wing tips
    const e = at(1), u = T.span / 34;
    const tipMat = skin(paint({ color: livery.tip }));
    const tip = (dx, dy, dz, c, cant) => ({ x: e.x + s * dx * u, y: e.y + dy * u, z: e.z + dz * u, c: c * u, t: 0.09, cant, camber: 0 });
    if (T.tipStyle === 'plain') addWing(loft([e, { ...e, x: e.x + s * 0.22 * u * 2, z: e.z + e.c * 0.1, c: e.c * 0.8, t: 0.08 }, { ...e, x: e.x + s * 0.34 * u * 2, z: e.z + e.c * 0.3, c: e.c * 0.45, t: 0.05 }].map((q) => ring(q, 0, 1))), tipMat);
    else if (T.tipStyle === 'fence') {
      // A small arrow-shaped plate, above and below the tip
      const p = (h, f, c) => airfoil(0.05, 0, 1, 0).map(([a, w]) => V(e.x + s * (0.12 + w * c), e.y + h, e.z + f + a * c));
      addWing(loft([p(-1.15, 3.1, 0.5), p(0, 0.5, 3.4), p(1.25, 3.2, 0.5)]), tipMat);
    } else if (T.tipStyle === 'raked') addWing(loft([e, tip(0.7, 0.12, 0.62, 0.92, 0.1), tip(1.25, 0.3, 1.3, 0.22, 0.2)].map((q) => ring(q, 0, 1))), wingSkin);
    else {
      addWing(loft([e, tip(0.32, 0.1, 0.22, 1.45, 0.45), tip(0.58, 0.45, 0.52, 1.25, 1), tip(0.72, 1.05, 0.92, 1.02, 1.3), tip(0.9, 2.35, 1.75, 0.5, 1.4)].map((q) => ring(q, 0, 1))), tipMat);
      if (T.tipStyle === 'split') addWing(loft([tip(0.3, 0.02, 0.35, 1, -0.7), tip(0.66, -0.42, 0.75, 0.75, -1), tip(0.9, -0.95, 1.25, 0.3, -1.1)].map((q) => ring(q, 0, 1))), tipMat);
    }

    if (!T.engine.mount) { jetPod(s, at); if (T.engine.outer) jetPod(s, at, { ...T.engine, x: T.engine.outer }); }
    else if (T.engine.mount === 'tail') tailPod(s);
    else if (T.engine.mount === 'wing') nacelle(s, at);
    // A strut from the belly to the wing holds up a light aircraft's high wing.
    if (T.strut) {
      const q = at(0.5), foot = F.skin(T.wingAt + T.root * 0.45, s * 2.15);
      add(loft([[foot, 0.2], [V(q.x, q.y - q.c * 0.04, q.z + q.c * 0.35), 0.17]].map(([c, w]) => airfoil(0.24, 0, 1, 0).map(([x, h]) => V(c.x, c.y + h * w, c.z + (x - 0.5) * w)))), white);
    }

    // Tailplane
    const S = T.stab, tz = S.top ? F.L - T.fin.root * 1.42 + T.fin.h * (T.sweep > 0.2 ? 0.8 : 0.62) - S.root * 0.1 : F.L - S.root * 1.62;
    const ty = S.top ? F.at(F.L - T.fin.root * 0.9).y + F.at(F.L - T.fin.root * 0.9).r * 0.72 + T.fin.h * 0.985 : F.at(tz + S.root * 0.5).y + T.radius * 0.12;
    const ha = { x: s * (S.top ? 0.02 : 0.25), y: ty, z: tz, c: S.root, t: 0.1, cant: 0, camber: 0 };
    const hb = { x: s * S.span, y: ty + S.span * (S.top || T.small ? 0 : 0.1), z: tz + S.span * (T.sweep > 0.2 ? 0.62 : 0.16), c: S.tip, t: 0.09, cant: 0, camber: 0 };
    add(plate([ring(ha, 0, 0.7), ring(hb, 0, 0.7)], 0, 0.7, [0.1, 0.9]), tailMat);
    // Rods that let static electricity leave the trailing edges
    if (!lite && !T.prop) for (const [a, b, list] of [[at(0.72), at(1), 5], [ha, hb, 4]]) for (let i = 1; i <= list; i++) {
      const q = between(a, b, i / (list + 0.4)), rod = new THREE.CylinderGeometry(0.008, 0.012, 0.26 * u, 5).rotateX(Math.PI / 2).translate(q.x, q.y + q.c * 0.002, q.z + q.c + 0.1 * u);
      (a === ha ? add : addWing)(rod, a === ha ? dark : darkSkin).castShadow = false;
    }
    hinged(between(ha, hb, 0.14), between(ha, hb, 0.97), 0.7, 1, tailMat, moving.elevators, s, [0.14, 0.95]);
  }

  // Wing root fairing
  add(new THREE.SphereGeometry(1, 28, 18).scale(T.radius * (T.high ? 0.8 : 1.03), T.radius * (T.high ? 0.34 : 0.62), T.root * 0.86).translate(0, T.radius * tall * (T.high ? 0.86 : -0.62), T.wingAt + T.root * (T.high ? 0.5 : 0.62)), livery.bellyLine > -1 && !T.high ? paint({ color: livery.belly }) : white);
  // High-winged airliners fold their wheels into pods on the belly.
  if (T.high && !T.fixedGear) for (const s of [1, -1]) add(new THREE.SphereGeometry(1, 24, 16).scale(T.radius * 0.42, T.radius * 0.42, T.radius * 2).translate(s * T.radius * 0.86, -T.radius * 0.72, T.mainGear), white);

  // Fin and rudder
  const fz = F.L - T.fin.root * 1.42, fy = F.at(fz + T.fin.root * 0.5).y + F.at(fz + T.fin.root * 0.5).r * 0.72;
  const finMat = gloss({ map: finTexture(livery) });
  const slope = T.fin.h * (T.sweep > 0.2 ? 0.8 : T.small ? 0.55 : 0.62);
  const finRing = (h, from, to, extra = 0) => {
    const c = lerp(T.fin.root, T.fin.tip, h) + extra, z = fz + slope * h - extra;
    return airfoil(0.095, from, to, 0).map(([a, t]) => V(t * (c - extra), fy + T.fin.h * h, z + a * c));
  };
  const finUv = (geo) => {
    const p = geo.attributes.position, uv = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) uv.set([(p.getZ(i) - fz) / (slope + T.fin.tip), (p.getY(i) - fy) / T.fin.h], i * 2);
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return geo;
  };
  add(finUv(loft([finRing(-0.06, 0, 0.7, T.fin.root * 0.35), finRing(0.1, 0, 0.7), finRing(0.97, 0, 0.7), finRing(1, 0.03, 0.68)])), finMat);
  add(finUv(loft([finRing(-0.05, 0.7, 1), finRing(0.05, 0.7, 1)])), finMat);
  {
    const a = finRing(0.055, 0.7, 1), b = finRing(0.98, 0.7, 1);
    const p = a[0].clone().lerp(a.at(-1), 0.5), q = b[0].clone().lerp(b.at(-1), 0.5), pivot = new THREE.Group();
    pivot.position.copy(p);
    add(finUv(loft([a, b])).translate(-p.x, -p.y, -p.z), finMat, pivot);
    pivot.userData = { axis: q.sub(p).normalize() };
    body.add(pivot);
    moving.rudder.push(pivot);
  }

  // Landing gear
  const gear = [];
  const wheel = (r, w) => {
    const pts = [[0.42, -0.5], [0.8, -0.5], [0.95, -0.36], [1, -0.14], [1, 0.14], [0.95, 0.36], [0.8, 0.5], [0.42, 0.5]];
    return [new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a * r, b * w)), 26).rotateZ(Math.PI / 2),
      new THREE.CylinderGeometry(r * 0.46, r * 0.46, w * 0.8, 18).rotateZ(Math.PI / 2)];
  };
  const leg = (x, z, top, r, w, rows, dir) => {
    const g = new THREE.Group();
    g.position.set(x, top, z);
    const len = top - wheelY - r, gap = w * 0.95 + r * 0.12;
    const tires = [], hubs = [], struts = [];
    struts.push(new THREE.CylinderGeometry(r * 0.24, r * 0.26, len * 0.62, 14).translate(0, -len * 0.31, 0));
    struts.push(new THREE.CylinderGeometry(gap * 0.18, gap * 0.18, gap * 2, 10).rotateZ(Math.PI / 2).translate(0, -len, 0));
    const brace = new THREE.CylinderGeometry(r * 0.1, r * 0.1, len * 0.72, 8).translate(0, len * 0.36, 0).rotateX(dir === 'fwd' ? -0.62 : 0).rotateZ(dir === 'fwd' ? 0 : Math.sign(x) * 0.68).translate(0, -len * 0.62, 0);
    struts.push(brace);
    const rowZ = rows === 3 ? [-r * 2.2, 0, r * 2.2] : rows === 2 ? [-r * 1.12, r * 1.12] : [0];
    if (rows > 1) struts.push(new THREE.BoxGeometry(r * 0.35, r * 0.35, r * (rows === 3 ? 4.6 : 2.5)).translate(0, -len, 0));
    for (const dz of rowZ) for (const dx of [-gap, gap]) {
      const [t, h] = wheel(r, w);
      tires.push(t.translate(dx, -len, dz)); hubs.push(h.translate(dx, -len, dz));
    }
    if (!lite) {
      // Folding links behind the piston, brake lines, and a collar where it slides in
      const link = (y0, y1, z0, z1) => { const a = V(0, y0, z0), b = V(0, y1, z1), l = a.distanceTo(b); return new THREE.BoxGeometry(r * 0.3, l, r * 0.08).rotateX(Math.atan2(z1 - z0, y1 - y0)).translate(0, (y0 + y1) / 2, (z0 + z1) / 2); };
      struts.push(link(-len * 0.6, -len * 0.77, r * 0.24, r * 0.62), link(-len * 0.77, -len * 0.95, r * 0.62, r * 0.16));
      struts.push(new THREE.CylinderGeometry(r * 0.31, r * 0.31, r * 0.2, 14).translate(0, -len * 0.61, 0));
      const hose = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(r * 0.22, -len * 0.1, r * 0.16), V(r * 0.3, -len * 0.5, r * 0.22), V(r * 0.42, -len * 0.76, r * 0.3), V(r * 0.2, -len * 0.98, r * 0.1)]), 12, r * 0.035, 5);
      add(hose, rubber, g).castShadow = false;
      // Bolts round every hub
      const bolts = [];
      for (const dz of rowZ) for (const dx of [-gap, gap]) for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; bolts.push(new THREE.CylinderGeometry(r * 0.045, r * 0.045, w * 0.05, 6).rotateZ(Math.PI / 2).translate(dx + Math.sign(dx) * w * 0.41, -len + Math.cos(a) * r * 0.3, dz + Math.sin(a) * r * 0.3)); }
      add(mergeGeometries(bolts), dark, g).castShadow = false;
      if (dir === 'fwd') { const eyes = [-1, 1].map((k) => new THREE.CylinderGeometry(r * 0.24, r * 0.2, r * 0.16, 14).rotateX(Math.PI / 2).translate(k * r * 0.42, -len * 0.36, -r * 0.3)); add(mergeGeometries(eyes), chrome, g); }
    }
    add(mergeGeometries(struts.map((q) => q.toNonIndexed())), steel, g);
    add(new THREE.CylinderGeometry(r * 0.16, r * 0.16, len * 0.42, 12).translate(0, -len * 0.8, 0), chrome, g);
    add(mergeGeometries(tires), rubber, g);
    add(mergeGeometries(hubs), grey, g);
    // Door that moves with the leg
    const door = dir === 'fwd' ? new THREE.BoxGeometry(0.05, len * 0.42, r * 2.1).translate(r * 0.95, -len * 0.2, 0) : new THREE.BoxGeometry(0.06, len * 0.62, r * 1.9).translate(Math.sign(x) * r * 0.55, -len * 0.33, 0);
    add(door, white, g);
    if (dir === 'fwd') { const d2 = door.clone().translate(-r * 1.9, 0, 0); add(d2, white, g); }
    g.userData.dir = dir;
    body.add(g);
    gear.push(g);
  };
  const [nr, nw, mr, mw] = T.wheels ?? (T.bogie === 2 ? [0.5, 0.38, 0.66, 0.5] : [0.38, 0.22, 0.57, 0.4]), front = F.at(T.noseGear);
  leg(0, T.noseGear, Math.max(-T.radius * 0.72, front.y - front.low * 0.75), nr, nw, 1, 'fwd');
  for (const s of [-1, 1]) leg(s * T.track / 2, T.mainGear, T.high ? -T.radius * 0.7 : wingY - T.radius * 0.1, mr, mw, T.bogie, 'in');
  // The largest aircraft also stand on wheels under the belly, which fold backwards.
  if (T.body) for (const s of [-1, 1]) leg(s * T.body.x, T.mainGear + T.body.back, -T.radius * tall * 0.72, mr, mw, 3, 'aft');
  // Spring legs from the belly out to the wheels
  if (T.fixedGear) for (const s of [-1, 1]) add(loft([[V(s * T.radius * 0.5, -T.radius * 0.86, T.mainGear), 0.34], [V(s * T.track / 2, wheelY + mr + 0.06, T.mainGear), 0.18]].map(([c, w]) => airfoil(0.3, 0, 1, 0).map(([x, h]) => V(c.x, c.y + h * w, c.z + (x - 0.5) * w)))), white);

  // Lights
  const lamp = (hex, x, y, z, r = 0.11) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), new THREE.MeshBasicMaterial({ color: hex }));
    m.position.set(x, y, z);
    body.add(m);
    return m;
  };
  const glow = new THREE.CanvasTexture((() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d'), r = g.createRadialGradient(32, 32, 1, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,.45)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return cv;
  })());
  const small = Math.min(1, 0.35 + T.radius * 0.33);
  const flare = (hex, x, y, z, size) => {
    const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: hex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    m.position.set(x, y, z); m.scale.setScalar(size * small);
    body.add(m);
    return m;
  };
  const endY = wingY + (half - T.radius) * T.dihedral + T.span * 0.012, endZ = T.wingAt + half * T.sweep;
  const lamps = [lamp(0xff2a20, -half - 0.05, endY + 0.05, endZ + 0.1), lamp(0x27ff58, half + 0.05, endY + 0.05, endZ + 0.1)];
  const beacons = [flare(0xff3322, 0, T.radius * tall + 0.18, T.wingAt + T.root * 0.5, 1.5), flare(0xff3322, 0, -T.radius * tall - T.radius * 0.2, T.wingAt + T.root * 0.5, 1.5)];
  const strobes = [-1, 1].map((s) => flare(0xffffff, s * (half + 0.2), endY + 0.1, endZ + T.tip * 0.8, 2.4));
  const landing = [-1, 1].map((s) => flare(0xfff3d6, s * T.radius * 1.12, wingY + 0.1, T.wingAt + T.radius * 0.6 * T.sweep - 0.1, 1.5));

  // Everything carried by the wing tips.
  const tips = [...lamps, ...strobes].map((o) => ({ o, y: o.position.y }));
  const q = new THREE.Quaternion(), lean = new THREE.Quaternion(), Z = V(0, 0, 1);
  // Puts a flap, aileron or spoiler back on the bent wing after its own movement.
  const follow = (p) => {
    const { home, end } = p.userData, y = curve(home.x);
    p.position.y += y;
    p.quaternion.premultiply(lean.setFromAxisAngle(Z, Math.atan((curve(end) - y) / (end - home.x))));
  };
  const turnTo = (p, angle) => p.quaternion.copy(q.setFromAxisAngle(p.userData.axis, angle));
  root.userData = {
    type: typeKey, livery: liveryKey, length: T.length,
    // Pilot's eye, in the frame of the physics reference point.
    // A window seat just behind the wing, on the left.
    seat: V(-(T.radius * (T.decks ? Math.sqrt(1 - T.decks[0] ** 2) : 1) - 0.66), body.position.y + (T.decks ? T.decks[0] * T.radius * tall - 0.05 : T.radius * 0.36), body.position.z + (T.small ? T.length * 0.5 : F.nose + T.wingAt + T.root + 1.2)),
    eye: V(0, body.position.y + T.radius * (NOSES[T.nose].eye ?? 0.5), body.position.z + F.glass[0][1][0] + 0.45),
    // Height of the hull's centre, so outside cameras look at the aircraft and not above it.
    middle: body.position.y,
    // `tip` is the bend for a 34 m span; longer wings bend further.
    flex(tip) { bend.value = tip * (T.span / 34) ** 1.4 * (T.stiff ?? 1); },
    update(a, time, dt) {
      const f = a.flapPos / 3;
      for (const p of moving.flaps) {
        turnTo(p, f * 0.6);
        const { home, chord } = p.userData;
        p.position.set(home.x, home.y - f * chord * 0.035, home.z + f * chord * 0.1);
      }
      for (const p of moving.ailerons) turnTo(p, -p.userData.side * a.stick.roll * 0.36);
      for (const p of moving.spoilers) turnTo(p, a.spoiler ? -0.75 : Math.min(0, -Math.max(0, p.userData.side * a.stick.roll) * 0.25));
      for (const p of [...moving.ailerons, ...moving.spoilers]) p.position.y = p.userData.home.y;
      for (const list of [moving.flaps, moving.ailerons, moving.spoilers]) list.forEach(follow);
      for (const e of engines) e.position.y = e.userData.home + curve(e.position.x);
      for (const { o, y } of tips) o.position.y = y + bend.value;
      for (const p of moving.elevators) turnTo(p, -a.stick.pitch * 0.35);
      for (const p of moving.rudder) turnTo(p, a.stick.yaw * 0.35);
      for (const p of moving.fans) p.rotation.z -= (3 + a.engine * 30) * (a.spool?.[0] ?? 1) * dt;
      for (const g of gear) {
        const t = (1 - a.gearPos) * Math.PI / 2;
        if (g.userData.dir === 'fwd') g.rotation.x = t;
        else if (g.userData.dir === 'aft') g.rotation.x = -t;
        else g.rotation.z = -Math.sign(g.position.x) * t;
        g.visible = T.fixedGear || a.gearPos > 0.04;
        if (T.fixedGear) g.rotation.set(0, 0, 0);
      }
      const c = time % 1.2;
      beacons.forEach((b) => { b.visible = c < 0.1; });
      strobes.forEach((b) => { b.visible = (c > 0.5 && c < 0.55) || (c > 0.63 && c < 0.68); });
      landing.forEach((b) => { b.visible = a.gearPos > 0.9; });
      // Propellers: blades fade into a disc as they speed up.
      moving.props.forEach(({ g, mat, disc }, i) => {
        const k = (a.spool?.[T.single ? 1 : i] ?? 1);
        g.rotation.z -= k * (9 + 12 * a.engine) * dt;
        mat.opacity = 1 - 0.72 * clamp01(k * 1.6 - 0.5);
        disc.material.opacity = clamp01(k * 1.6 - 0.5) * 0.5;
      });
    },
    // `dark` 0 to 1 lights the cabin; `shine` scales sky reflections.
    light(dark, shine) {
      root.traverse(({ material: m }) => {
        if (!m?.isMeshStandardMaterial) return;
        m.userData.shine ??= m.envMapIntensity;
        m.envMap = environment;
        m.envMapIntensity = m.userData.shine * shine;
        if (m.emissiveMap) m.emissiveIntensity = dark * 0.9;
      });
    },
    dispose() {
      bendShadow?.dispose();
      root.traverse((o) => { o.geometry?.dispose(); if (o.material) { o.material.map?.dispose(); o.material.emissiveMap?.dispose(); o.material.dispose(); } });
    },
  };
  return root;
}
