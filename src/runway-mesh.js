import * as THREE from 'three';
import { profile } from './runway.js';
import { SURFACE } from './geo.js';
import { night, worn } from './conditions.js';
import { phone } from './touch.js';
import { gfx } from './graphics.js';

const LIGHT_LIFT = 0.6;

function texture(rw) {
  const cv = document.createElement('canvas');
  // Twice as sharp across on the High level, where memory allows it.
  const P = gfx.fine > 1 && !phone ? 512 : 256;
  cv.width = P;
  cv.height = Math.min(8192, Math.max(2048, Math.ceil(rw.len * 2.7)));
  const g = cv.getContext('2d');
  const W = rw.width, L = rw.len, sx = P / W, sy = cv.height / L;
  g.fillStyle = '#4b4d50';
  g.fillRect(0, 0, P, cv.height);
  for (let i = 0; i < L * 3; i++) {
    g.fillStyle = `rgba(${i % 2 ? '20,20,22' : '110,110,112'},.12)`;
    g.fillRect(Math.random() * P, Math.random() * cv.height, P / 85, 14);
  }
  // Tyre rubber, heaviest where aircraft touch down, in two broad bands beside the centre line.
  for (const e of [0, 1]) for (let i = 0; i < 1300; i++) {
    const far = (e ? rw.d2 : rw.d1) + 170 + (Math.random() + Math.random() + Math.random()) / 3 * Math.min(900, L * 0.36), z = e ? L - far : far;
    const x = (i % 2 ? 1 : -1) * (4.2 + (Math.random() + Math.random() - 1) * 3.4), l = 20 + Math.random() * 60;
    g.fillStyle = `rgba(14,14,15,${0.06 + Math.random() * 0.1})`;
    g.fillRect((x + W / 2) * sx, (z - l / 2) * sy, 0.5 * sx, l * sy);
  }
  g.fillStyle = '#eceae2';
  const mark = (x, z, w, l) => g.fillRect((x + W / 2 - w / 2) * sx, z * sy, w * sx, l * sy);
  for (const s of [-1, 1]) mark(s * (W / 2 - 1.2), 0, 0.9, L);
  for (let z = rw.d1 + 120; z < L - rw.d2 - 140; z += 50) mark(0, z, 0.9, 30);

  // Drawn from the threshold inwards; digits read upright to a landing pilot.
  const end = (ident, shift) => {
    const half = W / 2, stripes = Math.max(2, Math.floor((half - 4) / 3));
    if (shift) mark(0, shift - 3, W - 3, 2);
    for (let z = 30; z < shift - 40; z += 60) mark(0, z, 0.9, 25);
    for (let i = 0; i < stripes; i++) for (const s of [-1, 1]) mark(s * (3.2 + i * 3), shift + 8, 1.8, 30);
    if (W > 28 && L > 1500) for (const s of [-1, 1]) {
      mark(s * W * 0.2, shift + 295, W * 0.15, 48);
      if (L > 2200) for (const [z, k] of [[150, 3], [450, 2], [600, 1]]) for (let i = 0; i < k; i++) mark(s * (W * 0.15 + i * 3), shift + z, 1.8, 22);
    }
    const write = (text, z, metres) => {
      g.save();
      g.translate(P / 2, (shift + z) * sy);
      g.rotate(Math.PI);
      g.scale(sx, sy);
      g.font = `bold ${metres}px Arial`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      // Runway digits are stretched lengthways so they read from a shallow angle.
      g.scale(Math.min(1, (W * 0.6) / g.measureText(text).width), 1.3);
      g.fillText(text, 0, 0);
      g.restore();
    };
    const letter = ident.match(/[LRC]$/)?.[0];
    if (letter) write(letter, 54, 16);
    write(ident.replace(/\D/g, ''), letter ? 80 : 68, 22);
  };
  end(rw.ends[0].ident, rw.d1);
  g.translate(P, cv.height); g.rotate(Math.PI);
  end(rw.ends[1].ident, rw.d2);
  g.setTransform(1, 0, 0, 1, 0, 0);
  // Paint wears where the wheels run.
  for (let i = 0; i < L * 0.5; i++) {
    g.fillStyle = `rgba(52,54,56,${0.12 + Math.random() * 0.2})`;
    g.fillRect(Math.random() * P, Math.random() * cv.height, (1 + Math.random() * 3) * P / 256, 6 + Math.random() * 40);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

// One white dot: the shoulder's shader needs picture coordinates but no picture.
const plain = () => { const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); t.needsUpdate = true; return t; };

// `height(x, z)` gives the levelled ground; `lift` is the surface offset above it.
// `drop` is how far the land beside it is drawn below that ground.
export function buildRunway(rw, height, lift = SURFACE, drop = 0.7) {
  const group = new THREE.Group();
  group.position.set(rw.x, 0, rw.z);
  const at = (s, c, h = 0) => {
    const x = rw.dx * s - rw.dz * c, z = rw.dz * s + rw.dx * c;
    return [x, height(rw.x + x, rw.z + z) + lift + h, z];
  };
  const n = Math.ceil(rw.len / 40), pos = [], uv = [], nor = [], idx = [];
  for (let i = 0; i <= n; i++) for (const c of [-1, 0, 1]) {
    pos.push(...at(rw.len * i / n, c * rw.width / 2));
    uv.push(0.5 - c / 2, 1 - i / n);
    nor.push(0, 1, 0);
  }
  for (let i = 0; i < n; i++) for (const c of [0, 1]) {
    const a = i * 3 + c;
    idx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setIndex(idx);
  const strip = new THREE.Mesh(geo, worn(new THREE.MeshLambertMaterial({ map: texture(rw) }), 'runway'));
  strip.receiveShadow = true;
  strip.renderOrder = 2;
  group.add(strip);

  // Paved shoulders on both sides that slope down to the grass. Taxiways are drawn over them.
  const sp = [], su = [], sn = [], si = [], low = Math.max(0.03, lift - 0.12) - lift;
  for (const side of [-1, 1]) for (let i = 0; i <= n; i++) {
    const o = sp.length / 3;
    for (const [out, h, u] of [[-0.2, low, 1], [6, low, 0.72], [10, low - drop, 0]]) { sp.push(...at(rw.len * i / n, side * (rw.width / 2 + out), h)); su.push(u, i / n); sn.push(0, 1, 0); }
    if (i) for (const k of [0, 1]) { const a = o + k - 3, b = a + 1, c = o + k, d = c + 1; if (side > 0) si.push(a, b, c, b, d, c); else si.push(a, c, b, b, c, d); }
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  sg.setAttribute('uv', new THREE.Float32BufferAttribute(su, 2));
  sg.setAttribute('normal', new THREE.Float32BufferAttribute(sn, 3));
  sg.setIndex(si);
  const shoulder = new THREE.Mesh(sg, worn(new THREE.MeshLambertMaterial({ color: 0x55565a, map: plain(), side: THREE.DoubleSide, transparent: true, depthWrite: false }), 'shoulder'));
  shoulder.receiveShadow = true;
  shoulder.renderOrder = 0.6;
  group.add(shoulder);

  const p = [], c = [], color = new THREE.Color();
  const light = (s, x, hex, h = LIGHT_LIFT) => { p.push(...at(s, x, h)); c.push(...color.set(hex).toArray()); };
  const half = rw.width / 2;
  for (let s = 0; s <= rw.len; s += 60) for (const x of [-half - 1.5, half + 1.5]) light(s, x, 0xfff2c8);
  for (const [sign, base] of [[-1, 0], [1, rw.len]]) {
    for (let x = -half; x <= half; x += 3) light(base + sign * 3, x, 0x35ff6a);
    if (rw.len > 1800) {
      for (let d = 30; d <= 720; d += 30) for (let x = -3; x <= 3; x += 1.5) light(base + sign * d, x, 0xffffff, 1.4);
      for (let x = -18; x <= 18; x += 2.5) light(base + sign * 300, x, 0xffffff, 1.4);
    }
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  lg.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  const lights = new THREE.Points(lg, new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true, fog: false }));
  group.add(lights);

  const papi = [];
  for (const e of rw.ends) for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ fog: false }));
    const off = half + 13 + i * 7;
    const x = e.aim.x + e.dz * off, z = e.aim.z - e.dx * off;
    m.position.set(x - rw.x, height(x, z) + 1.4, z - rw.z);
    // The light nearest the runway turns red first when low.
    m.userData = { e, limit: 3.5 - i * 0.333 };
    papi.push(m);
    group.add(m);
  }

  const world = new THREE.Vector3();
  group.userData.update = (plane, camera) => {
    const far = Math.hypot(plane.x - rw.x, plane.z - rw.z);
    lights.visible = far < 16000 + night.value * 14000;
    lights.material.size = 3 + night.value * (far < 6000 ? 2 : 1);
    for (const m of papi) {
      const { e, limit } = m.userData;
      const dist = (e.aim.x - plane.x) * e.dx + (e.aim.z - plane.z) * e.dz;
      m.visible = dist > 0 && dist < 14000;
      if (!m.visible) continue;
      const angle = Math.atan2(plane.y - 3.4 - e.aim.elev, Math.max(1, dist)) * 180 / Math.PI;
      m.material.color.set(angle > limit ? 0xffffff : 0xff2018);
      m.scale.setScalar(Math.max(1, camera.position.distanceTo(world.copy(m.position).add(group.position)) / 420));
    }
  };
  return group;
}

export function disposeTree(root) {
  root.traverse((o) => {
    o.geometry?.dispose();
    for (const m of [o.material ?? []].flat()) { m.map?.dispose(); m.dispose(); }
  });
}
