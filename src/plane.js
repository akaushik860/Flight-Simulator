import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { TYPES, LIVERIES } from './fleet.js';

// The physics reference point is 3.4 m above the wheels for every type.
const REF_HEIGHT = 3.4;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (t) => Math.min(1, Math.max(0, t));

let environment = null;
// Set while building the simpler copies used for other traffic.
let lite = false;
// A tiny sky and ground scene, so paint and metal have something to reflect.
export function setEnvironment(renderer) {
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 d; void main(){ float y = normalize(d).y;
      vec3 c = y > 0. ? mix(vec3(.82,.9,.98), vec3(.2,.42,.75), pow(y, .6)) : mix(vec3(.42,.44,.38), vec3(.2,.22,.17), pow(-y, .5));
      gl_FragColor = vec4(c, 1.); }`,
  })));
  const g = new THREE.PMREMGenerator(renderer);
  environment = g.fromScene(s, 0.02).texture;
  g.dispose();
}

const paint = (opts) => new THREE.MeshStandardMaterial({ roughness: 0.34, metalness: 0, envMap: environment, envMapIntensity: 0.65, ...opts });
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

function fuselage(T) {
  const R = T.radius, D = 2 * R, L = T.length, nose = 1.55 * D, tail = 3.3 * D;
  const at = (X) => {
    if (X < nose) {
      const t = clamp01(X / nose);
      const r = R * Math.pow(1 - Math.pow(1 - t, 2.1), 0.6);
      return { r: Math.max(0.02, r), y: -0.3 * R * Math.pow(1 - t, 1.9) };
    }
    if (X > L - tail) {
      const t = clamp01((X - L + tail) / tail), r = R * (1 - 0.9 * Math.pow(t, 1.75));
      return { r, y: (R - r) * 0.72 };
    }
    return { r: R, y: 0 };
  };
  return { at, nose, tail, L, R };
}

function fuselageTexture(T, F, livery) {
  const W = lite ? 2048 : 4096, H = lite ? 512 : 1024, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), sx = W / T.length;
  // Angle from the top of the hull, 0 to 180 degrees; side 1 is right, -1 left.
  // A second picture holds only the windows, which light up after dark.
  const lit = document.createElement('canvas');
  lit.width = W; lit.height = H;
  const lg = lit.getContext('2d');
  lg.fillStyle = '#000'; lg.fillRect(0, 0, W, H);
  const px = (X, deg, side) => [X * sx, (side > 0 ? deg / 360 : 1 - deg / 360) * H];
  const degAt = (h) => Math.acos(Math.max(-1, Math.min(1, h))) * 180 / Math.PI;
  const poly = (pts, side, fill) => {
    g.beginPath();
    pts.forEach(([X, d], i) => (i ? g.lineTo(...px(X, d, side)) : g.moveTo(...px(X, d, side))));
    g.closePath(); g.fillStyle = fill; g.fill();
  };
  g.fillStyle = livery.body; g.fillRect(0, 0, W, H);

  const windowDeg = degAt(0.24), L = T.length, k = T.radius / 1.99;
  for (const s of [1, -1]) {
    if (livery.bellyLine > -1) {
      const d = degAt(livery.bellyLine), pts = [[0, 180]];
      for (let i = 0; i <= 60; i++) {
        const X = L * i / 60, rise = Math.max(0, (X - L * 0.6) / (L * 0.4));
        pts.push([X, d + 22 * Math.max(0, 1 - X / (L * 0.14)) - (d + 4) * rise ** 2.2]);
      }
      pts.push([L, 180]);
      poly(pts, s, livery.belly);
    }
    // The tail colour sweeps down and forward onto the rear hull.
    const c = livery.plainHull ? null : livery.sweepColor ?? livery.tail;
    if (livery.sweepColor && livery.bands[0]) poly([[L * 0.69, 0], [L * 0.8, 180], [L, 180], [L, 0]], s, livery.bands[0]);
    if (c) poly([[L * (livery.sweepColor ? 0.72 : 0.79), 0], [L * (livery.sweepColor ? 0.83 : 0.93), 180], [L, 180], [L, 0]], s, c);
    if (livery.windowBand) {
      const d = degAt(-0.12);
      poly([[F.nose * 0.5, d + 1], [L * 0.86, d + 1], [L * 0.86, d + 5], [F.nose * 0.7, d + 5]], s, livery.windowBand);
    }
  }

  // Panel joints
  g.strokeStyle = 'rgba(70,80,90,.16)'; g.lineWidth = 1.2;
  for (let X = F.nose; X < L - 4; X += 3.1 * k) { g.beginPath(); g.moveTo(X * sx, 0); g.lineTo(X * sx, H); g.stroke(); }

  const degPerM = 180 / (Math.PI * T.radius);
  const rounded = (X, deg, w, h, s, fill, stroke) => {
    const [x, y] = px(X, deg, s), hh = h * degPerM / 360 * H, ww = w * sx;
    g.beginPath(); g.roundRect(x - ww / 2, y - hh / 2, ww, hh, Math.min(ww, hh) * 0.42);
    if (fill) {
      g.fillStyle = fill; g.fill();
      lg.beginPath(); lg.roundRect(x - ww / 2, y - hh / 2, ww, hh, Math.min(ww, hh) * 0.42);
      lg.fillStyle = '#ffdba6'; lg.fill();
    }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = 2; g.stroke(); }
  };
  const doors = [F.nose * 0.96, L * 0.79].concat(L > 50 ? [L * 0.33, L * 0.6] : []);
  for (const s of [1, -1]) {
    const pitch = 0.53 * (L > 50 ? 1.12 : 1);
    for (let X = F.nose * 1.12; X < L * 0.77; X += pitch) {
      if (doors.some((d) => Math.abs(d - X) < 0.85)) continue;
      rounded(X, windowDeg, L > 50 ? 0.3 : 0.25, L > 50 ? 0.48 : 0.36, s, '#1a242d');
    }
    for (const d of doors) {
      rounded(d, windowDeg + 0.25 * degPerM, 0.95, 1.95, s, null, 'rgba(60,70,80,.6)');
      rounded(d, windowDeg, 0.2, 0.28, s, '#1a242d');
    }
    // Over-wing exits
    if (L < 50) for (const o of [0, 1]) rounded(T.wingAt + T.root * 0.45 + o, windowDeg + 0.05 * degPerM, 0.62, 1.05, s, null, 'rgba(60,70,80,.45)');

    // Airline name. The right side is mirrored in texture space, the left is upside down.
    const size = 1.45 * k, [tx, ty] = px(F.nose * 1.25, windowDeg - 0.92 * k * degPerM, s);
    g.save();
    g.translate(tx, ty);
    if (s > 0) g.scale(-1, 1); else g.scale(1, -1);
    const yScale = (degPerM / 360 * H) / sx;
    g.scale(1, yScale);
    g.font = livery.font.replace('{s}', Math.round(size * sx));
    g.fillStyle = livery.ink; g.textBaseline = 'middle';
    g.textAlign = s > 0 ? 'right' : 'left';
    g.fillText(livery.title, 0, 0);
    g.restore();

    // Flight deck glass, given as distance from the nose and angle from the top.
    const n = F.nose / 6.2;
    const glass = '#10171d', frame = '#2a333b';
    const panes = [
      [[1.62, 3], [2.62, 3], [2.72, 40], [1.78, 47]],
      [[1.84, 51], [2.76, 44], [3.35, 53], [3.05, 71], [2.2, 71]],
      [[3.2, 71], [3.47, 54], [4.0, 59], [4.05, 71]],
    ];
    for (const p of panes) {
      const pts = p.map(([X, d]) => [X * n, d]);
      poly(pts, s, glass);
      g.strokeStyle = frame; g.lineWidth = 2; g.stroke();
    }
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
  cv.width = cv.height = 512;
  const g = cv.getContext('2d');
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
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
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
  return { parts, light(dark, shine) { light(dark, shine); parts.at(-1).mat.envMapIntensity = 0.65 * shine; } };
}

export function buildPlane(typeKey, liveryKey) {
  const T = TYPES[typeKey], livery = LIVERIES[liveryKey];
  const root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  const F = fuselage(T);
  // Model space: x from the nose. Shift so the main wheels sit just behind the reference point.
  const wheelY = -(T.radius + T.belly);
  body.position.set(0, -REF_HEIGHT - wheelY, -T.mainGear + 0.5);
  const add = (geo, mat, parent = body) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const white = paint({ color: livery.body }), grey = paint({ color: 0xc3cacf, roughness: 0.42 });
  const wingMat = paint({ color: 0xb4bdc4, roughness: 0.4 }), dark = paint({ color: 0x1b2025, roughness: 0.7 });
  const steel = metal(0xc9d0d5), chrome = metal(0xe8ecef, 0.16), rubber = paint({ color: 0x17191b, roughness: 0.92, envMapIntensity: 0.2 });

  // Hull
  const xs = [];
  for (let i = 0; i <= 26; i++) xs.push(F.nose * (i / 26) ** 1.7);
  for (let i = 1; i <= 8; i++) xs.push(lerp(F.nose, F.L - F.tail, i / 8));
  for (let i = 1; i <= 20; i++) xs.push(lerp(F.L - F.tail, F.L, i / 20));
  const around = lite ? 24 : 48;
  const hull = loft(xs.map((X) => {
    const { r, y } = F.at(X);
    return Array.from({ length: around + 1 }, (_, j) => {
      const a = j / around * Math.PI * 2;
      return V(Math.sin(a) * r, y + Math.cos(a) * r, X);
    });
  }), { close: false, crease: null, uv: (i, j) => [xs[i] / T.length, 1 - j / around] });
  // Weld normals along the top seam.
  const hn = hull.attributes.normal;
  for (let i = 0; i < xs.length; i++) {
    const a = i * (around + 1), b = a + around;
    const n = V(0, hn.getY(a) + hn.getY(b), hn.getZ(a) + hn.getZ(b)).normalize();
    hn.setXYZ(a, n.x, n.y, n.z); hn.setXYZ(b, n.x, n.y, n.z);
  }
  add(hull, paint({ ...fuselageTexture(T, F, livery), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.3 }));
  const tailEnd = F.at(F.L);
  add(new THREE.CylinderGeometry(tailEnd.r * 0.62, tailEnd.r * 0.62, 0.3, 16).rotateX(Math.PI / 2).translate(0, tailEnd.y, F.L), dark);

  const moving = { flaps: [], ailerons: [], elevators: [], rudder: [], spoilers: [], fans: [] };
  const hinged = (a, b, from, to, mat, list, side) => {
    // The hinge runs along the front of the panel; its axis always points right.
    const ra = ring(a, from, to), rb = ring(b, from, to);
    const p = ra[0].clone().lerp(ra.at(-1), 0.5), q = rb[0].clone().lerp(rb.at(-1), 0.5);
    const axis = q.clone().sub(p).normalize();
    if (axis.x < 0) axis.negate();
    const pivot = new THREE.Group();
    pivot.position.copy(p);
    const geo = loft([ra, rb]);
    geo.translate(-p.x, -p.y, -p.z);
    add(geo, mat, pivot);
    pivot.userData = { axis, side, home: p.clone(), end: q.x, chord: (a.c + b.c) / 2 };
    body.add(pivot);
    list.push(pivot);
  };

  // Wings
  const wingY = -T.radius * 0.55, half = T.span / 2;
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
  const wingSkin = skin(wingMat), edgeSkin = skin(steel), pylonSkin = skin(white);
  const addWing = (geo, mat) => { const m = add(geo, mat); if (bendShadow) m.customDepthMaterial = bendShadow; return m; };
  for (const s of [1, -1]) {
    const st = (f, c, t) => ({ x: s * lerp(T.radius * 0.5, half, f), y: wingY + (half - T.radius) * f * T.dihedral + f * f * T.span * 0.012, z: T.wingAt + half * f * T.sweep, c, t, cant: 0 });
    const stations = [st(0, T.root, 0.145), st(0.33, T.kink, 0.12), st(1, T.tip, 0.105)];
    // Straight trailing edge inboard of the kink.
    const at = (f) => (f <= 0.33 ? between(stations[0], stations[1], f / 0.33) : between(stations[1], stations[2], (f - 0.33) / 0.67));
    const cut = 0.74, spots = [0, 0.15, 0.33, 0.5, 0.7, 0.86, 1];
    addWing(loft(spots.map((f) => ring(at(f), 0, cut))), wingSkin);
    // Polished leading edge
    addWing(loft([0.12, 0.33, 0.6, 1].map((f) => { const q = at(f); return ring({ ...q, z: q.z - 0.012 * q.c, t: q.t * 1.03 }, 0, 0.06); })), edgeSkin);
    hinged(at(0.115), at(0.325), cut, 1, wingMat, moving.flaps, s);
    hinged(at(0.335), at(0.7), cut, 1, wingMat, moving.flaps, s);
    hinged(at(0.71), at(0.93), cut, 1, wingMat, moving.ailerons, s);
    addWing(loft([ring(at(0.935), cut, 1), ring(at(1), cut, 1)]), wingSkin);
    addWing(loft([ring(at(0), cut, 1), ring(at(0.11), cut, 1)]), wingSkin);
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
    if (T.tipStyle === 'raked') addWing(loft([e, tip(0.7, 0.12, 0.62, 0.92, 0.1), tip(1.25, 0.3, 1.3, 0.22, 0.2)].map((q) => ring(q, 0, 1))), wingSkin);
    else {
      addWing(loft([e, tip(0.32, 0.1, 0.22, 1.45, 0.45), tip(0.58, 0.45, 0.52, 1.25, 1), tip(0.72, 1.05, 0.92, 1.02, 1.3), tip(0.9, 2.35, 1.75, 0.5, 1.4)].map((q) => ring(q, 0, 1))), tipMat);
      if (T.tipStyle === 'split') addWing(loft([tip(0.3, 0.02, 0.35, 1, -0.7), tip(0.66, -0.42, 0.75, 0.75, -1), tip(0.9, -0.95, 1.25, 0.3, -1.1)].map((q) => ring(q, 0, 1))), tipMat);
    }

    // Engine: lathe profiles run from intake to exhaust.
    const E = T.engine, fe = (E.x - T.radius * 0.5) / (half - T.radius * 0.5), w = at(fe);
    const eng = new THREE.Group();
    eng.position.set(s * E.x, w.y - E.drop, w.z - E.ahead);
    body.add(eng);
    engines.push(eng);
    eng.userData.home = eng.position.y;
    const turn = (pts, seg = lite ? 16 : 40) => new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r * E.r, z * E.len)), seg).rotateX(Math.PI / 2);
    const cowl = paint({ color: livery.engine, side: THREE.DoubleSide });
    add(turn([[0.91, 0.035], [0.97, 0.09], [1, 0.22], [1, 0.4], [0.95, 0.58], [0.84, 0.74], [0.8, 0.74]]), cowl, eng);
    add(turn([[0.8, 0.07], [0.795, 0.03], [0.82, 0.005], [0.86, 0], [0.9, 0.014], [0.925, 0.045]]), chrome, eng);
    add(turn([[0.8, 0.07], [0.83, 0.2], [0.83, 0.3]]), paint({ color: 0x59636b, side: THREE.DoubleSide, roughness: 0.6 }), eng);
    add(turn([[0.8, 0.74], [0.6, 0.7], [0.58, 0.72]]), dark, eng);
    add(turn([[0.6, 0.62], [0.58, 0.78], [0.44, 0.93], [0.4, 0.93], [0.4, 0.85]]), metal(0x8d8a86, 0.42), eng);
    add(turn([[0.33, 0.84], [0.3, 0.94], [0.12, 1.07], [0.001, 1.11]]), metal(0x6e675f, 0.5), eng);
    const fan = add(new THREE.CircleGeometry(E.r * 0.83, 40).rotateY(Math.PI), new THREE.MeshStandardMaterial({ map: fanTexture(), roughness: 0.55, metalness: 0.4, envMap: environment }), eng);
    fan.position.z = E.len * 0.2;
    fan.castShadow = false;
    moving.fans.push(fan);
    add(new THREE.ConeGeometry(E.r * 0.25, E.len * 0.11, 24).rotateX(-Math.PI / 2).translate(0, 0, E.len * 0.15), dark, eng);
    // Pylon, from cowl top to wing underside
    const top = w.y - 0.03 * w.c;
    const pyl = (y, z, c) => airfoil(0.09, 0, 1, 0).map(([a, h]) => V(s * E.x + h * c * 0.8, y, z + a * c));
    addWing(loft([pyl(eng.position.y + E.r * 0.7, eng.position.z + E.len * 0.2, E.len * 0.78), pyl(eng.position.y + E.r * 1.02, eng.position.z + E.len * 0.26, E.len * 0.86), pyl(top, w.z + w.c * 0.02, w.c * 0.62)]), pylonSkin);

    // Tailplane
    const S = T.stab, tz = F.L - S.root * 1.62, ty = F.at(tz + S.root * 0.5).y + T.radius * 0.12;
    const ha = { x: s * 0.25, y: ty, z: tz, c: S.root, t: 0.1, cant: 0, camber: 0 };
    const hb = { x: s * S.span, y: ty + S.span * 0.1, z: tz + S.span * 0.62, c: S.tip, t: 0.09, cant: 0, camber: 0 };
    add(loft([ring(ha, 0, 0.7), ring(hb, 0, 0.7)]), white);
    hinged(between(ha, hb, 0.14), between(ha, hb, 0.97), 0.7, 1, white, moving.elevators, s);
  }

  // Wing root fairing
  add(new THREE.SphereGeometry(1, 28, 18).scale(T.radius * 1.03, T.radius * 0.62, T.root * 0.86).translate(0, -T.radius * 0.62, T.wingAt + T.root * 0.62), livery.bellyLine > -1 ? paint({ color: livery.belly }) : white);

  // Fin and rudder
  const fz = F.L - T.fin.root * 1.42, fy = F.at(fz + T.fin.root * 0.5).y + F.at(fz + T.fin.root * 0.5).r * 0.72;
  const finMat = paint({ map: finTexture(livery) });
  const slope = T.fin.h * 0.8;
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
    const rowZ = rows === 2 ? [-r * 1.12, r * 1.12] : [0];
    if (rows === 2) struts.push(new THREE.BoxGeometry(r * 0.35, r * 0.35, r * 2.5).translate(0, -len, 0));
    for (const dz of rowZ) for (const dx of [-gap, gap]) {
      const [t, h] = wheel(r, w);
      tires.push(t.translate(dx, -len, dz)); hubs.push(h.translate(dx, -len, dz));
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
  const big = T.bogie === 2;
  leg(0, T.noseGear, -T.radius * 0.72, big ? 0.5 : 0.38, big ? 0.38 : 0.22, 1, 'fwd');
  for (const s of [-1, 1]) leg(s * T.track / 2, T.mainGear, wingY - T.radius * 0.1, big ? 0.66 : 0.57, big ? 0.5 : 0.4, T.bogie, 'in');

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
  const flare = (hex, x, y, z, size) => {
    const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: hex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    m.position.set(x, y, z); m.scale.setScalar(size);
    body.add(m);
    return m;
  };
  const endY = wingY + (half - T.radius) * T.dihedral + T.span * 0.012, endZ = T.wingAt + half * T.sweep;
  const lamps = [lamp(0xff2a20, -half - 0.05, endY + 0.05, endZ + 0.1), lamp(0x27ff58, half + 0.05, endY + 0.05, endZ + 0.1)];
  const beacons = [flare(0xff3322, 0, T.radius + 0.18, T.wingAt + T.root * 0.5, 1.5), flare(0xff3322, 0, -T.radius * 1.2, T.wingAt + T.root * 0.5, 1.5)];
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
    seat: V(-(T.radius - 0.66), body.position.y + T.radius * 0.36, body.position.z + F.nose + T.wingAt + T.root + 1.2),
    eye: V(0, body.position.y + T.radius * 0.42, body.position.z + F.nose * 0.42),
    // `tip` is the bend for a 34 m span; longer wings bend further.
    flex(tip) { bend.value = tip * (T.span / 34) ** 1.4; },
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
        else g.rotation.z = -Math.sign(g.position.x) * t;
        g.visible = a.gearPos > 0.04;
      }
      const c = time % 1.2;
      beacons.forEach((b) => { b.visible = c < 0.1; });
      strobes.forEach((b) => { b.visible = (c > 0.5 && c < 0.55) || (c > 0.63 && c < 0.68); });
      landing.forEach((b) => { b.visible = a.gearPos > 0.9; });
    },
    // `dark` 0 to 1 lights the cabin; `shine` scales sky reflections.
    light(dark, shine) {
      root.traverse(({ material: m }) => {
        if (!m?.isMeshStandardMaterial) return;
        m.userData.shine ??= m.envMapIntensity;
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
