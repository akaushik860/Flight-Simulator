// Dresses an airport: stand markings, jet bridges, vehicles, staff, floodlights and its sign.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { litWindows, night } from './conditions.js';
import { Traffic } from './traffic.js';
import { Airside } from './airside.js';
import { hash } from './terrain.js';

const tint = (g, hex) => {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
};
const box = (w, h, d, x, y, z, hex) => tint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);
const wheels = (w, zs, r = 0.4) => zs.flatMap((z) => [-1, 1].map((s) => tint(new THREE.CylinderGeometry(r, r, 0.3, 10).rotateZ(Math.PI / 2).translate(s * w / 2, r, z), 0x15171a)));

// Vehicles face -Z, like the aircraft.
const KITS = {
  baggage: () => mergeGeometries([box(1.5, 0.8, 2.6, 0, 0.8, -5, 0xf2f2ee), box(1.4, 0.9, 0.2, 0, 1.6, -4, 0x20262b), ...wheels(1.5, [-5.8, -4.2], 0.35),
    ...[-1.6, 1.6, 4.8].flatMap((z) => [box(1.6, 0.15, 2.7, 0, 0.55, z, 0x77808a), box(1.4, 0.8, 1.1, 0, 1.05, z - 0.6, 0x27405e), box(1.3, 0.7, 1, 0.05, 1, z + 0.65, 0x7a3030), box(1.6, 0.08, 2.7, 0, 1.95, z, 0xd8dcdf), ...wheels(1.5, [z - 0.9, z + 0.9], 0.25)])]),
  fuel: () => mergeGeometries([box(2.4, 2.2, 2.1, 0, 1.6, -4.2, 0xe9ecee), box(2.2, 0.8, 0.1, 0, 2.1, -5.26, 0x1c2a35), tint(new THREE.CylinderGeometry(1.15, 1.15, 6.4, 18).rotateX(Math.PI / 2).translate(0, 1.95, 0.4), 0xd9dde0), box(2.32, 0.35, 6.42, 0, 1.95, 0.4, 0xd8453a), box(2.2, 0.3, 8.6, 0, 0.75, -0.6, 0x30363b), ...wheels(2.3, [-4.2, 1.4, 2.7], 0.5)]),
  catering: () => mergeGeometries([box(2.3, 2, 1.9, 0, 1.5, -3.4, 0xf4f4f1), box(2.1, 0.8, 0.1, 0, 1.9, -4.36, 0x1c2a35), box(2.4, 2.4, 5.2, 0, 3.6, 0.4, 0xf7f8f8), box(2.44, 0.4, 5.22, 0, 3.4, 0.4, 0x2f7f86), box(0.2, 2.4, 0.2, 0.8, 1.6, -0.8, 0x59626a), box(0.2, 2.4, 0.2, -0.8, 1.6, 1.6, 0x59626a), box(2.2, 0.3, 7, 0, 0.75, -0.5, 0x30363b), ...wheels(2.2, [-3.3, 2], 0.5)]),
  bus: () => mergeGeometries([box(2.9, 2.5, 12, 0, 1.65, 0, 0xf3f4f3), box(2.94, 1, 11, 0, 2, 0, 0x1d2a34), box(2.94, 0.3, 12.04, 0, 0.75, 0, 0x2a6fb0), ...wheels(2.8, [-4, 4], 0.5)]),
  stairs: () => mergeGeometries([box(2, 0.5, 5.4, 0, 0.7, 0.8, 0xe6b52e), ...wheels(2, [-1, 2.8], 0.4), ...Array.from({ length: 11 }, (_, i) => box(1.5, 0.12, 0.5, 0, 0.95 + i * 0.24, 2.9 - i * 0.44, 0xb9c0c5)), box(1.5, 0.1, 1.4, 0, 3.55, -2.4, 0xb9c0c5)]),
  tug: () => mergeGeometries([box(2.6, 0.95, 5.6, 0, 0.85, 0, 0xe6b52e), box(2.62, 0.25, 5.62, 0, 0.55, 0, 0x23282c), box(1.5, 0.85, 1.5, 0, 1.7, -1.4, 0x1c2a35), box(1.6, 0.08, 1.7, 0, 2.16, -1.4, 0xf2f2ee), box(0.5, 0.16, 0.2, 0, 2.28, -1.4, 0xff9a1c), ...wheels(2.6, [-1.8, 1.8], 0.55)]),
  belt: () => mergeGeometries([box(1.8, 0.6, 5, 0, 0.75, 0.4, 0xf0f0ea), box(0.8, 0.9, 1.1, -0.4, 1.4, 1.8, 0x1c2a35), tint(new THREE.BoxGeometry(0.9, 0.16, 8).rotateX(0.24).translate(0.35, 1.9, -0.8), 0x2a2f33), tint(new THREE.BoxGeometry(1.05, 0.1, 8.1).rotateX(0.24).translate(0.35, 1.76, -0.8), 0xd7a92c), ...wheels(1.8, [-1.2, 2], 0.38)]),
  power: () => mergeGeometries([box(1.5, 1.15, 2.7, 0, 1, 0, 0x3f7fb5), box(1.52, 0.4, 2, 0, 1.1, 0, 0x20303c), box(0.1, 0.1, 1.6, 0, 0.5, -2, 0x23282c), ...wheels(1.5, [-0.8, 0.8], 0.3)]),
  cones: () => mergeGeometries([[-1, 0], [1, 0], [0, 1.6]].flatMap(([x, z]) => [tint(new THREE.ConeGeometry(0.2, 0.7, 8).translate(x, 0.38, z), 0xf0641e), box(0.42, 0.05, 0.42, x, 0.03, z, 0x22262a)])),
  staff: () => mergeGeometries([box(0.36, 0.8, 0.24, 0, 0.42, 0, 0x26303c), box(0.46, 0.62, 0.28, 0, 1.12, 0, 0xc8f02c), box(0.48, 0.09, 0.3, 0, 1.05, 0, 0xf1f1f1), tint(new THREE.SphereGeometry(0.13, 8, 6).translate(0, 1.58, 0), 0x9c6b4a), tint(new THREE.SphereGeometry(0.14, 8, 4, 0, 6.3, 0, 1.4).translate(0, 1.62, 0), 0xf2b31b)]),
  mast: () => mergeGeometries([tint(new THREE.CylinderGeometry(0.16, 0.34, 24, 8).translate(0, 12, 0), 0x9aa3a9), box(3.4, 0.5, 0.5, 0, 24, 0, 0x767f86)]),
  chocks: () => mergeGeometries([box(0.3, 0.25, 0.3, -0.6, 0.12, 0, 0xf0c419), box(0.3, 0.25, 0.3, 0.6, 0.12, 0, 0xf0c419)]),
};

// A jet bridge from the terminal wall to the front left door, in the stand's own frame.
export function jetBridge(stand, type) {
  const g = new THREE.Group(), nose = stand.len / 2 - 1 - (stand.len - type.length) / 2;
  // The door: just behind the nose on the left; the wall root is further left.
  const f = (stand.len - type.length) / 2 - 1 + type.length / 2 - type.length * 0.135, door = [-type.radius - 0.9, -f];
  const wall = [-15, -(stand.len / 2 + 9)], dx = door[0] - wall[0], dz = door[1] - wall[1], len = Math.hypot(dx, dz), h = 3.4 + type.radius * 0.05 + (type.tall ? 1.3 : 0);
  const arm = new THREE.Group();
  arm.position.set(wall[0], 0, wall[1]);
  arm.rotation.y = Math.atan2(dx, dz);
  const shell = litWindows(new THREE.MeshLambertMaterial({ vertexColors: true }), 0.95, true);
  arm.add(new THREE.Mesh(mergeGeometries([
    box(2.7, 2.7, len * 0.62, 0, h + 1.2, len * 0.31, 0xdfe3e5), box(3, 3, len * 0.45, 0, h + 1.2, len * 0.72, 0xcdd3d7), box(3.6, 3.2, 3, 0, h + 1.2, len - 0.9, 0x3a444c),
    box(0.5, h, 0.5, 0, h / 2, len * 0.74, 0x6d767d), box(3.4, 0.8, 1, 0, 0.5, len * 0.74, 0x3b4248),
  ]), shell));
  const root = new THREE.Mesh(tint(new THREE.CylinderGeometry(2.4, 2.4, h + 3, 16).translate(wall[0], (h + 3) / 2, wall[1]), 0xc9cfd3), new THREE.MeshLambertMaterial({ vertexColors: true }));
  g.add(arm, root);
  g.userData = { arm, open: arm.rotation.y, nose };
  return g;
}

export class Ramp {
  // `land` tells the airside how the ground beside the paving is drawn and where it is dry.
  constructor(field, height, name, land) {
    this.field = field;
    this.height = height;
    this.group = new THREE.Group();
    this.traffic = new Traffic(field, height);
    this.group.add(this.traffic.group);
    this.airside = new Airside(field, height, land);
    this.group.add(this.airside.group);
    this.#paint();
    if (name) this.#sign(name);
  }

  // Yellow lead-in lines, stop bars and safety edges for every stand.
  #paint() {
    const pos = [], col = [], idx = [], y = new THREE.Color(0xe3b52a), w = new THREE.Color(0xe8e8e2), r = new THREE.Color(0xb63a2e);
    const strip = (s, f0, r0, f1, r1, wide, c) => {
      const p = (f, q) => [s.x + s.hx * f - s.hz * q, s.z + s.hz * f + s.hx * q], l = Math.hypot(f1 - f0, r1 - r0), u = (r1 - r0) / l * wide / 2, v = (f1 - f0) / l * wide / 2, n = Math.max(1, Math.ceil(l / 12));
      for (let i = 0; i < n; i++) {
        const o = pos.length / 3;
        for (const t of [i / n, (i + 1) / n]) for (const k of [-1, 1]) {
          const [x, z] = p(f0 + (f1 - f0) * t - u * k, r0 + (r1 - r0) * t + v * k);
          pos.push(x, this.height(x, z) + 0.13, z); col.push(c.r, c.g, c.b);
        }
        idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
      }
    };
    for (const s of this.field.stands) {
      const L = s.len / 2, S = s.span / 2 + 2;
      strip(s, -L - 16, 0, L - 2, 0, 0.35, y);
      strip(s, L - 6, -1.6, L - 6, 1.6, 0.35, y);
      strip(s, -L, S, L - 4, S, 0.2, r); strip(s, -L, -S, L - 4, -S, 0.2, r);
      strip(s, L - 4, -S, L - 4, S, 0.2, w);
    }
    if (!idx.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, depthWrite: false, transparent: true }));
    m.renderOrder = 2;
    this.group.add(m);
  }

  // City name on the longest terminal wall that faces the apron.
  #sign(name) {
    let best = null;
    for (const t of this.field.items) if (t.kind === 'terminal' && t.pts.length > 2) t.pts.forEach((a, i) => {
      const b = t.pts[(i + 1) % t.pts.length], l = Math.hypot(b.x - a.x, b.z - a.z), mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
      const near = this.field.stands.filter((s) => Math.hypot(s.x - mx, s.z - mz) < 160).length, score = Math.min(l, 160) + near * 25;
      if (l > 20 && (!best || score > best.score)) best = { a, b, l, mx, mz, score, t };
    });
    if (!best) return;
    const cv = document.createElement('canvas'), text = name.toUpperCase();
    cv.width = 1024; cv.height = 128;
    const g = cv.getContext('2d');
    g.font = '600 104px "Avenir Next", "Segoe UI", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
    const k = Math.min(1, 980 / g.measureText(text).width);
    g.setTransform(k, 0, 0, k, 512, 68); g.fillText(text, 0, 0);
    const wide = Math.min(best.l * 0.92, 90), map = new THREE.CanvasTexture(cv);
    map.anisotropy = 8;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(wide, wide / 8), new THREE.MeshBasicMaterial({ map, transparent: true, color: 0xf4f8fa }));
    const stand = this.field.stands.reduce((p, s) => (Math.hypot(s.x - best.mx, s.z - best.mz) < Math.hypot(p.x - best.mx, p.z - best.mz) ? s : p), this.field.stands[0]);
    if (!stand) return;
    let nx = -(best.b.z - best.a.z) / best.l, nz = (best.b.x - best.a.x) / best.l;
    if ((stand.x - best.mx) * nx + (stand.z - best.mz) * nz < 0) { nx = -nx; nz = -nz; }
    m.position.set(best.mx + nx * 0.6, Math.min(...best.t.pts.map((p) => this.height(p.x, p.z))) + best.t.height + wide / 16 + 1.2, best.mz + nz * 0.6);
    m.rotation.y = Math.atan2(nx, nz);
    this.group.add(m);
  }

  // Vehicles and bridges around every occupied stand. Call after the traffic has parked.
  furnish() {
    if (this.kit) { this.group.remove(this.kit); disposeKit(this.kit); }
    this.kit = new THREE.Group();
    this.group.add(this.kit);
    const put = Object.fromEntries(Object.keys(KITS).map((k) => [k, []])), bridges = [];
    const place = (kind, s, f, r, turn) => {
      const x = s.x + s.hx * f - s.hz * r, z = s.z + s.hz * f + s.hx * r;
      put[kind].push([x, this.height(x, z) + 0.1, z, s.yaw + turn]);
    };
    const lit = [], path = this.traffic.path, taken = new Set(this.traffic.parked.map((p) => p.stand));
    if (path) taken.add(path.stand);
    this.field.stands.forEach((s, i) => {
      const L = s.len / 2, own = path?.stand === s, a = hash(i, 5), wing = s.span / 2;
      const mx = s.x + s.hx * (L + 5) - s.hz * (wing + 2.5), mz = s.z + s.hz * (L + 5) + s.hx * (wing + 2.5);
      if (i % 3 === 0 && this.field.nearest({ x: mx, z: mz }, 32) < 0) { place('mast', s, L + 5, wing + 2.5, 0); lit.push(s); }
      if (!taken.has(s)) { if (a < 0.4) place('baggage', s, L - 4, 6, 1.4); return; }
      const type = own ? path.type : this.traffic.parked.find((p) => p.stand === s).type;
      if (s.gate && !own && !type.prop) bridges.push([s, type]);
      else if (!own) place('stairs', s, L - type.length * 0.16, -type.radius - 3.3, -Math.PI / 2);
      if (a < 0.75 && !type.small) place('baggage', s, L - type.length * 0.32, type.radius + 5.5, own ? 0.1 : 0.2);
      if (a > 0.35 && !own) place('fuel', s, -1, wing * 0.62, 0.05);
      if (a > 0.55) place('catering', s, own ? L - 2 : -L * 0.42, own ? wing - 1 : type.radius + 6, own ? 0 : Math.PI / 2);
      if (!s.gate && a < 0.5) place('bus', s, L + 1, -9, Math.PI / 2);
      if (!own && !type.small) { place('tug', s, L + 3.5, a > 0.5 ? 6 : -6, a > 0.5 ? 1.5 : -1.4); if (a > 0.2) place('belt', s, L - type.length * 0.27, type.radius + 5.2, Math.PI / 2); if (a < 0.7) place('power', s, L - 3.5, 4.2, 0.4); }
      if (!own) { place('cones', s, 2, wing + 0.8, 0); place('cones', s, 2, -wing - 0.8, Math.PI); }
      if (!own) place('chocks', s, L - type.noseGear - 2.4, 0, 0);
      place('staff', s, L + 1.5, own ? 3 : 1.5, Math.PI); place('staff', s, L - 9, wing * 0.45, a * 6); if (a > 0.3) place('staff', s, L - type.length * 0.3, type.radius + 3.4, a * 9);
    });
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    for (const [kind, list] of Object.entries(put)) {
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(KITS[kind](), new THREE.MeshLambertMaterial({ vertexColors: true }), list.length);
      list.forEach(([x, y, z, yaw], i) => mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, yaw), one)));
      mesh.computeBoundingSphere();
      this.kit.add(mesh);
    }
    for (const [s, type] of bridges) {
      const b = jetBridge(s, type);
      b.position.set(s.x, this.height(s.x, s.z), s.z);
      b.rotation.y = s.yaw;
      this.kit.add(b);
    }
    // Floodlight heads glow after dark and brighten the apron below them.
    const p = put.mast.flatMap(([x, y, z]) => [x, y + 24.7, z]);
    if (p.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      this.flood = new THREE.Points(g, new THREE.PointsMaterial({ size: 7, sizeAttenuation: false, color: 0xffe9c4, fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      this.kit.add(this.flood);
      const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(150, 150).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: pool(), color: 0xffd9a0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), put.mast.length);
      lit.forEach((s, i) => pools.setMatrixAt(i, m.compose(new THREE.Vector3(s.x, this.height(s.x, s.z) + 0.2, s.z), q.setFromAxisAngle(up, 0), one)));
      pools.renderOrder = 4;
      this.pools = pools;
      this.kit.add(pools);
    }
  }

  // Prepares the player's stand. `path` is their taxi path, or null.
  ready(path) {
    while (!this.traffic.ready) this.traffic.prepare();
    this.traffic.park(path);
    this.furnish();
  }

  // Prepares for the player's landing towards `end` and keeps a stand free for them.
  welcome(end, type) {
    const far = Math.min(end.rw.len * 0.6, 1700), p = this.field.arrival({ x: end.x + end.dx * far, z: end.z + end.dz * far }, end, type.span, type.length);
    if (p) { p.type = type; p.span = type.span; }
    this.traffic.welcome(end, p);
    this.furnish();
    this.reserved = p?.stand ?? null;
  }

  update(dt, player) {
    this.airside.update(dt);
    const was = this.traffic.ready;
    this.traffic.update(dt, player);
    if (!was && this.traffic.ready) this.furnish();
    if (this.flood) {
      this.flood.visible = this.pools.visible = night.value > 0.15;
      this.pools.material.opacity = night.value * 0.62;
      this.flood.material.opacity = night.value;
    }
  }

  dispose() {
    this.traffic.dispose();
    disposeKit(this.group);
  }
}

function disposeKit(root) {
  root.traverse((o) => { if (o.isMesh && !o.isInstancedMesh || o.isPoints) { o.geometry.dispose(); o.material.map?.dispose(); o.material.dispose(); } else if (o.isInstancedMesh && !o.material.isMeshStandardMaterial) { o.geometry.dispose(); o.material.dispose(); o.dispose(); } });
}

function pool() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d'), r = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,.9)'); r.addColorStop(0.5, 'rgba(255,255,255,.35)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
}
