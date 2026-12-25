// What surrounds the runways: boundary fence, service road with patrol cars, holding signs and lines,
// windsocks and a car park behind the terminal.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { night, worn } from './conditions.js';
import { Perimeter, pieces, holds } from './perimeter.js';
import { inside } from './airfield.js';
import { gfx } from './graphics.js';
import { hash } from './terrain.js';

const FENCE = 2.7;
const tint = (g, hex) => {
  const out = g.index ? g.toNonIndexed() : g, c = new THREE.Color(hex), n = out.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(a, 3));
  out.deleteAttribute('uv');
  return out;
};
const box = (w, h, d, x, y, z, hex) => tint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);
const wheels = (w, zs, r) => zs.flatMap((z) => [-1, 1].map((s) => tint(new THREE.CylinderGeometry(r, r, 0.24, 10).rotateZ(Math.PI / 2).translate(s * w / 2, r, z), 0x15171a)));
// Vehicles face -Z.
const patrol = () => mergeGeometries([box(1.9, 0.75, 4.9, 0, 0.85, 0, 0xf2f2ee), box(1.92, 0.22, 4.92, 0, 0.8, 0, 0xe0a21c), box(1.7, 0.7, 2.1, 0, 1.55, -0.3, 0x1b262d), box(1.6, 0.08, 1.9, 0, 1.93, -0.3, 0xf2f2ee), box(1.2, 0.16, 0.3, 0, 2.05, -0.3, 0xff9a1c), ...wheels(1.8, [-1.5, 1.5], 0.38)]);
const car = () => mergeGeometries([box(1.8, 0.62, 4.3, 0, 0.68, 0, 0xffffff), box(1.6, 0.52, 2.2, 0, 1.22, 0.15, 0x2a343b), box(1.5, 0.06, 1.7, 0, 1.5, 0.2, 0xffffff), ...wheels(1.7, [-1.35, 1.35], 0.32)]);
const lambert = (extra) => new THREE.MeshLambertMaterial({ vertexColors: true, ...extra });

// Chain link between posts with three wires on top. `wall` is the height of the solid part below, in metres.
function mesh(wall) {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, depthWrite: false });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWall = { value: wall };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 run; varying vec2 vRun;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRun = run;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uWall; varying vec2 vRun;')
      // Both sides are lit alike.
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 w = max(fwidth(vRun), 1e-4), k = vec2(vRun.x + vRun.y, vRun.x - vRun.y) * 6.5, kw = max(fwidth(k), 1e-4), kf = abs(fract(k) - .5);
        float far = clamp(max(kw.x, kw.y) * 1.6 - .35, 0., 1.);
        float link = mix(max(1. - smoothstep(.05, .05 + kw.x, .5 - kf.x), 1. - smoothstep(.05, .05 + kw.y, .5 - kf.y)) * .9, .24, far) * step(vRun.y, 2.15);
        float px = abs(fract(vRun.x / 3.) - .5) * 3., post = (1. - smoothstep(.045, .045 + w.x, 1.5 - px)) * mix(1., .5, clamp(w.x * 2., 0., 1.));
        float wy = min(abs(vRun.y - 2.3), min(abs(vRun.y - 2.45), abs(vRun.y - 2.6))), wires = (1. - smoothstep(.012, .012 + w.y, wy)) * .7 * (1. - clamp(w.y * 4., 0., 1.));
        float rail = 1. - smoothstep(.035, .035 + w.y, abs(vRun.y - 2.15)), solid = 1. - smoothstep(uWall, uWall + w.y, vRun.y);
        float a = max(max(link, wires), max(post, rail * .9));
        diffuseColor.rgb = mix(mix(vec3(.36, .39, .4), vec3(.52, .55, .56), max(post, rail)), vec3(.56, .54, .49) * (.92 + .08 * step(.03, abs(fract(vRun.x / 3.) - .5))), solid);
        diffuseColor.a = max(a, solid);
        if (diffuseColor.a < .02) discard;`);
  };
  m.customProgramCacheKey = () => 'fence';
  return m;
}

export class Airside {
  // `height(x, z)` is the levelled ground and `drop` how far below it the land around the paving is drawn.
  // `dry(x, z)` says where a fence can stand.
  constructor(field, height, { drop = 0, dry = () => true } = {}) {
    Object.assign(this, { field, height, drop });
    this.group = new THREE.Group();
    this.extras = new THREE.Group();
    this.group.add(this.extras);
    this.edge = new Perimeter(field.airport, field.items);
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.v = new THREE.Vector3(); this.one = new THREE.Vector3(1, 1, 1); this.up = new THREE.Vector3(0, 1, 0);
    this.clock = 0;
    const clear = (x, z) => dry(x, z) && !field.buildings.some((b) => inside(b.pts, x, z));
    this.#fence(this.edge.loops(0).flatMap((l) => pieces(l, 12, clear)));
    this.#road(this.edge.loops(-11).flatMap((l) => pieces(l, 10, clear)));
    this.#signs(holds(field.airport, field.lines));
    this.#socks();
    this.#parking(dry);
  }

  #fence(runs) {
    if (!runs.length) return;
    const pos = [], run = [], nor = [], idx = [];
    for (const pts of runs) {
      let s = 0;
      pts.forEach((p, i) => {
        if (i) s += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
        const o = pos.length / 3, y = this.height(p.x, p.z) - this.drop;
        pos.push(p.x, y - 1, p.z, p.x, y + FENCE, p.z);
        run.push(s, -1, s, FENCE);
        nor.push(0, 1, 0, 0, 1, 0);
        if (i) idx.push(o - 2, o, o - 1, o - 1, o, o + 1);
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('run', new THREE.Float32BufferAttribute(run, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    // Indian airports mostly stand behind a wall with wire on top.
    this.fence = new THREE.Mesh(g, mesh(this.field.airport.country === 'IN' ? 1.5 : 0.12));
    this.fence.renderOrder = 5;
    this.group.add(this.fence);
  }

  #road(runs) {
    if (!runs.length) return;
    const pos = [], nor = [], idx = [];
    for (const pts of runs) pts.forEach((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b.x - a.x, b.z - a.z) || 1, nx = -(b.z - a.z) / l * 2.6, nz = (b.x - a.x) / l * 2.6, o = pos.length / 3;
      for (const s of [-1, 1]) { pos.push(p.x + nx * s, this.height(p.x + nx * s, p.z + nz * s) - this.drop + 0.22, p.z + nz * s); nor.push(0, 1, 0); }
      if (i) idx.push(o - 2, o - 1, o, o - 1, o + 1, o);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    const road = new THREE.Mesh(g, worn(new THREE.MeshLambertMaterial({ color: 0x66686a, side: THREE.DoubleSide, transparent: true, depthWrite: false }), 'asphalt'));
    road.renderOrder = 0.4;
    road.receiveShadow = true;
    this.group.add(road);
    // Patrol cars drive the longest stretch, up and down.
    const way = runs.reduce((a, b) => (b.length > a.length ? b : a)), at = [0];
    for (let i = 1; i < way.length; i++) at.push(at[i - 1] + Math.hypot(way[i].x - way[i - 1].x, way[i].z - way[i - 1].z));
    this.way = { pts: way, at, long: at.at(-1) };
    const n = Math.min(5, Math.max(1, Math.round(this.way.long / 1800)));
    this.cars = new THREE.InstancedMesh(patrol(), lambert(), n);
    this.cars.frustumCulled = false;
    this.cars.castShadow = true;
    const lamp = new THREE.BufferGeometry();
    lamp.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.beacons = new THREE.Points(lamp, new THREE.PointsMaterial({ size: 5, sizeAttenuation: false, color: 0xffa21a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.beacons.frustumCulled = false;
    this.extras.add(this.cars, this.beacons);
  }

  // Red boards with the runway's name where taxiways meet it, a black one with the taxiway's letter, and
  // the double yellow line on the ground.
  #signs(list) {
    if (!list.length) return;
    list = list.slice(0, 48);
    const cv = document.createElement('canvas'), H = 64, rows = list.length;
    cv.width = 256; cv.height = H * rows;
    const g = cv.getContext('2d'), boards = [], frames = [], pos = [], col = [], idx = [], letters = new Map(), yellow = new THREE.Color(0xe3b52a), black = new THREE.Color(0x26282a);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold 48px Arial';
    list.forEach((h, i) => {
      const n = letters.get(h.rw) ?? 0, letter = 'ABCDEFGHJKLMNPQRSTUVWY'[(n + this.field.airport.runways.indexOf(h.rw) * 6) % 22];
      letters.set(h.rw, n + 1);
      const [one, two] = h.rw.ends.map((e) => e.ident);
      g.fillStyle = '#111'; g.fillRect(0, i * H, 62, H);
      g.strokeStyle = g.fillStyle = '#ffd21f'; g.lineWidth = 4; g.strokeRect(5, i * H + 5, 52, H - 10); g.fillText(letter, 31, i * H + H / 2 + 3);
      g.fillStyle = '#c3161c'; g.fillRect(62, i * H, 194, H);
      g.save(); g.translate(159, i * H + H / 2 + 3); g.scale(Math.min(1, 176 / g.measureText(`${one}-${two}`).width), 1); g.fillStyle = '#fff'; g.fillText(`${one}-${two}`, 0, 0); g.restore();
      const yaw = Math.atan2(-h.ux, -h.uz), sx = -h.uz, sz = h.ux;
      for (const s of [-1, 1]) {
        const off = h.width / 2 + 7, x = h.x + sx * s * off, z = h.z + sz * s * off, y = this.height(x, z) - this.drop;
        const face = new THREE.PlaneGeometry(4, 1).translate(0, 0.95 + this.drop, 0.13), uv = face.attributes.uv;
        for (let k = 0; k < 4; k++) uv.setY(k, 1 - (i + 1 - uv.getY(k)) / rows);
        boards.push(face.rotateY(yaw).translate(x, y, z));
        frames.push(...[box(4.12, 1.12, 0.22, 0, 0.95 + this.drop, 0, 0x202427), box(0.1, 0.5 + this.drop, 0.1, -1.4, (0.5 + this.drop) / 2, 0, 0x8a9094), box(0.1, 0.5 + this.drop, 0.1, 1.4, (0.5 + this.drop) / 2, 0, 0x8a9094)].map((b) => b.rotateY(yaw).translate(x, y, z)));
      }
      const quad = (f0, f1, r0, r1, c) => {
        const o = pos.length / 3;
        for (const [f, r] of [[f0, r0], [f0, r1], [f1, r0], [f1, r1]]) { const x = h.x + h.ux * f + sx * r, z = h.z + h.uz * f + sz * r; pos.push(x, this.height(x, z) + 0.15, z); col.push(c.r, c.g, c.b); }
        idx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
      };
      const half = h.width / 2;
      quad(-1.3, 1.3, -half, half, black);
      for (const f of [-1, -0.45]) quad(f - 0.13, f + 0.13, -half, half, yellow);
      for (const f of [0.15, 0.7]) for (let r = -half + 0.4; r < half - 0.5; r += 1.8) quad(f - 0.13, f + 0.13, r, r + 0.9, yellow);
    });
    const map = new THREE.CanvasTexture(cv);
    map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
    this.boards = new THREE.Mesh(mergeGeometries(boards), new THREE.MeshLambertMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0 }));
    const posts = new THREE.Mesh(mergeGeometries(frames), lambert()), pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    pg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    pg.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    pg.setIndex(idx);
    const paint = new THREE.Mesh(pg, lambert({ side: THREE.DoubleSide, transparent: true, depthWrite: false }));
    paint.renderOrder = 1.8;
    paint.receiveShadow = true;
    this.group.add(this.boards, posts, paint);
  }

  // A windsock beside each landing area, on the side away from the angle lights.
  #socks() {
    const spots = this.field.airport.runways.filter((rw) => rw.len > 900).slice(0, 4).flatMap((rw) => rw.ends.map((e) => {
      const off = rw.width / 2 + 42, x = e.aim.x - e.dz * off, z = e.aim.z + e.dx * off;
      return [x, this.height(x, z) - this.drop, z];
    }));
    if (!spots.length) return;
    this.spots = spots;
    const rings = Array.from({ length: 5 }, (_, i) => tint(new THREE.CylinderGeometry(0.46 - i * 0.06, 0.52 - i * 0.06, 0.76, 12, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.4 - i * 0.76), i % 2 ? 0xf4f2ec : 0xf0641e));
    this.socks = new THREE.InstancedMesh(mergeGeometries(rings), lambert({ side: THREE.DoubleSide }), spots.length);
    this.socks.frustumCulled = false;
    const poles = new THREE.InstancedMesh(tint(new THREE.CylinderGeometry(0.06, 0.1, 7 + this.drop, 8).translate(0, (7 + this.drop) / 2, 0), 0xe4e6e6), lambert(), spots.length);
    spots.forEach(([x, y, z], i) => poles.setMatrixAt(i, this.m.makeTranslation(x, y, z)));
    poles.computeBoundingSphere();
    this.group.add(this.socks, poles);
    this.blow(0, 0);
  }

  // Wind in m/s. Socks point where it blows to and hang in calm air.
  blow(x, z) {
    if (!this.socks) return;
    const speed = Math.hypot(x, z), sag = Math.min(1.25, Math.max(0.06, 1.25 - speed * 0.15)), e = new THREE.Euler(0, 0, 0, 'YXZ');
    this.spots.forEach(([px, py, pz], i) => {
      const yaw = speed > 0.3 ? Math.atan2(-x, -z) : i * 1.7, wave = Math.sin(this.clock * 3 + i) * 0.05 * Math.min(1, speed / 4 + 0.15);
      this.q.setFromEuler(e.set(-sag + wave, yaw + wave * 1.6, 0));
      this.socks.setMatrixAt(i, this.m.compose(this.v.set(px, py + 6.8 + this.drop, pz), this.q, this.one));
    });
    this.socks.instanceMatrix.needsUpdate = true;
  }

  // Rows of parked cars on the town side of the largest terminal, where there is room.
  #parking(dry) {
    const { field } = this, size = (t) => Math.max(...t.pts.map((p) => Math.hypot(p.x - t.pts[0].x, p.z - t.pts[0].z)));
    const list = field.items.filter((i) => i.kind === 'terminal' && i.pts.length > 2).sort((a, b) => size(b) - size(a)).slice(0, 3), cars = [], pads = [];
    for (const t of list) t.pts.forEach((a, i) => {
      const b = t.pts[(i + 1) % t.pts.length], l = Math.hypot(b.x - a.x, b.z - a.z), wide = Math.min(l, 170) - 10;
      if (l < 45 || cars.length > 320) return;
      const ux = (b.x - a.x) / l, uz = (b.z - a.z) / l, mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, s = inside(t.pts, mx - uz * 3, mz + ux * 3) ? -1 : 1, nx = -uz * s, nz = ux * s;
      const at = (r, f) => [mx + ux * r + nx * f, mz + uz * r + nz * f];
      for (let r = -wide / 2; r <= wide / 2 + 1; r += wide / 6) for (let f = 14; f <= 70; f += 8) {
        const [x, z] = at(r, f);
        if (field.paved(x, z) || !dry(x, z) || field.buildings.some((q) => inside(q.pts, x, z)) || field.airport.runways.some((rw) => Math.abs(-(x - rw.x) * rw.dz + (z - rw.z) * rw.dx) < 160 && (x - rw.x) * rw.dx + (z - rw.z) * rw.dz > -400 && (x - rw.x) * rw.dx + (z - rw.z) * rw.dz < rw.len + 400)) return;
      }
      if (pads.some((p) => Math.hypot(p.x - at(0, 42)[0], p.z - at(0, 42)[1]) < 130)) return;
      const yaw = Math.atan2(nx, nz), [cx, cz] = at(0, 42), y = this.height(cx, cz) - this.drop;
      pads.push({ x: cx, z: cz, geo: new THREE.PlaneGeometry(wide + 8, 56).rotateX(-Math.PI / 2).rotateY(yaw).translate(cx, y + 0.24, cz) });
      for (const [row, f] of [18, 34, 40, 56, 62].entries()) for (let r = -wide / 2 + 2; r < wide / 2; r += 2.7) {
        const k = hash(Math.round(r * 10) + i, row * 7 + cars.length);
        if (k < 0.24) continue;
        const [x, z] = at(r, f);
        cars.push([x, y + 0.24, z, yaw + (row % 2 ? Math.PI : 0), k]);
      }
    });
    if (!cars.length) return;
    const pad = new THREE.Mesh(mergeGeometries(pads.map((p) => p.geo)), worn(new THREE.MeshLambertMaterial({ color: 0x54575a, transparent: true, depthWrite: false }), 'asphalt'));
    pad.renderOrder = 0.5;
    pad.receiveShadow = true;
    const lot = new THREE.InstancedMesh(car(), lambert(), cars.length), paints = [0xe9ebec, 0xc9ced1, 0x2b3036, 0x8b9298, 0x9c2f2a, 0x2d4f7c, 0xf4f4f1, 0x5a5f55].map((c) => new THREE.Color(c));
    cars.forEach(([x, y, z, yaw, k], i) => { lot.setMatrixAt(i, this.m.compose(this.v.set(x, y, z), this.q.setFromAxisAngle(this.up, yaw), this.one)); lot.setColorAt(i, paints[Math.floor(k * 97) % paints.length]); });
    lot.computeBoundingSphere();
    this.extras.add(pad, lot);
  }

  update(dt) {
    this.clock += dt;
    this.extras.visible = gfx.fine > 0;
    if (this.boards) this.boards.material.emissiveIntensity = night.value * 0.7;
    if (!this.cars || !this.extras.visible) return;
    const { pts, at, long } = this.way, n = this.cars.count, lamp = this.beacons.geometry.attributes.position;
    for (let i = 0; i < n; i++) {
      const s = (this.clock * 10 + i * long * 2 / n) % (long * 2), back = s > long, d = back ? long * 2 - s : s;
      let lo = 0, hi = at.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (at[mid] <= d) lo = mid; else hi = mid; }
      const a = pts[lo], b = pts[hi], t = (d - at[lo]) / (at[hi] - at[lo] || 1), way = back ? -1 : 1, l = Math.hypot(b.x - a.x, b.z - a.z) || 1, dx = (b.x - a.x) / l * way, dz = (b.z - a.z) / l * way;
      // Each direction keeps to its own side.
      const x = a.x + (b.x - a.x) * t + dz * 1.2, z = a.z + (b.z - a.z) * t - dx * 1.2, y = this.height(x, z) - this.drop + 0.24;
      this.cars.setMatrixAt(i, this.m.compose(this.v.set(x, y, z), this.q.setFromAxisAngle(this.up, Math.atan2(-dx, -dz)), this.one));
      lamp.setXYZ(i, x, y + 2.2, z);
    }
    this.cars.instanceMatrix.needsUpdate = lamp.needsUpdate = true;
    this.beacons.material.opacity = (0.35 + 0.65 * night.value) * (this.clock % 1 < 0.45 ? 1 : 0.1);
  }
}
