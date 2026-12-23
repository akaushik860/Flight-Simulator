// The flight deck and a passenger's window seat. Simple shapes, sized in metres from the eye.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LIVERIES } from './fleet.js';

// Interiors carry their own soft light through `emissive`, which costs nothing outside.
const lambert = (color, extra) => new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.1, ...extra });
const glowAll = (root, k) => root.traverse((o) => { if (o.material?.isMeshLambertMaterial && !o.material.map) o.material.emissiveIntensity = k; });
const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

// A flat bar between two points.
function bar(a, b, w, t = w) {
  const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b), l = p.distanceTo(q);
  const g = new THREE.BoxGeometry(w, l, t);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), q.clone().sub(p).normalize()));
  return g.translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
}

const canvas = (w, h) => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; return [cv, cv.getContext('2d')]; };
const texture = (cv) => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; return t; };

export class Cockpit {
  constructor(pfd, map) {
    this.group = new THREE.Group();
    this.glow = [];
    const dark = lambert(0x434c54), trim = lambert(0x515a61), grey = lambert(0x3d464d), black = lambert(0x14171a);
    const add = (geos, mat) => { const m = new THREE.Mesh([geos].flat().length > 1 ? mergeGeometries([geos].flat()) : [geos].flat()[0], mat); this.group.add(m); return m; };
    // The captain sits left of centre, so the middle of the deck is at x = C.
    const C = 0.53;
    // Glareshield: a padded shelf over the instruments.
    add([box(2.5, 0.04, 0.34, C, -0.215, -1.06), bar([C - 1.25, -0.218, -0.9], [C + 1.25, -0.218, -0.9], 0.045)], lambert(0x1d2226));
    add(box(2.6, 0.62, 0.05, C, -0.55, -0.93).rotateX(0), dark);
    // Window frames: sill, posts, top
    const T = 0.5, posts = [];
    const frame = [[C - 1.18, -0.2, -0.42], [C - 0.86, -0.2, -1.0], [C, -0.2, -1.22], [C + 0.86, -0.2, -1.0], [C + 1.18, -0.2, -0.42]];
    const top = [[C - 0.98, T, -0.28], [C - 0.7, T, -0.62], [C, T + 0.02, -0.74], [C + 0.7, T, -0.62], [C + 0.98, T, -0.28]];
    frame.forEach((p, i) => { posts.push(bar(p, top[i], i === 2 ? 0.055 : 0.075, 0.05)); if (i) posts.push(bar(frame[i - 1], p, 0.07), bar(top[i - 1], top[i], 0.1)); });
    posts.push(bar([C - 1.2, -0.2, 0.5], frame[0], 0.08), bar([C - 1, T, 0.5], top[0], 0.1), bar([C - 1.2, -0.2, 0.12], [C - 1, T, 0.12], 0.1));
    posts.push(bar([C + 1.2, -0.2, 0.5], frame[4], 0.08), bar([C + 1, T, 0.5], top[4], 0.1), bar([C + 1.2, -0.2, 0.12], [C + 1, T, 0.12], 0.1));
    add(posts, trim);
    // Side walls below the windows, ceiling, floor
    add([box(0.06, 0.9, 1.7, C - 1.24, -0.68, -0.05), box(0.06, 0.9, 1.7, C + 1.24, -0.68, -0.05), box(0.34, 0.06, 1.1, C - 1.05, -0.4, -0.1), box(0.34, 0.06, 1.1, C + 1.05, -0.4, -0.1)], grey);
    add([box(2.1, 0.05, 1.5, C, T + 0.07, 0.35), box(2.6, 0.05, 2, C, -1.15, -0.1)], dark);

    const screen = (tex, w, h, x, y = -0.385, z = -0.88) => {
      add(box(w + 0.03, h + 0.03, 0.02, x, y, z - 0.012), black);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h).translate(x, y, z), new THREE.MeshBasicMaterial({ map: tex, fog: false, toneMapped: false }));
      this.group.add(m);
      return m;
    };
    this.pfd = texture(pfd); this.map = texture(map);
    [this.eng, this.eg] = canvas(384, 384);
    this.engT = texture(this.eng);
    screen(this.pfd, 0.5, 0.25, -0.06); screen(this.map, 0.185, 0.25, 0.303);
    screen(this.engT, 0.25, 0.25, C + 0.01);
    screen(this.map, 0.185, 0.25, C + 0.247); screen(this.pfd, 0.5, 0.25, C + 0.61);
    // Printed panels: overhead switches and the pedestal
    const panel = (w, h, rows, cols, seed) => {
      const [cv, g] = canvas(w, h);
      g.fillStyle = '#39424a'; g.fillRect(0, 0, w, h);
      const cw = w / cols, ch = h / rows;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const k = Math.abs(Math.sin(r * 12.9 + c * 78.2 + seed) * 43758.5) % 1, x = c * cw + cw / 2, y = r * ch + ch / 2;
        if (c % 4 === 0) { g.strokeStyle = '#7e8a93'; g.lineWidth = 1.5; g.strokeRect(c * cw + 3, r * ch + 3, cw * 4 - 6, ch - 6); }
        if (k < 0.45) { g.fillStyle = '#12161a'; g.fillRect(x - cw * 0.28, y - ch * 0.26, cw * 0.56, ch * 0.5); g.fillStyle = k < 0.09 ? '#57c4ff' : k < 0.15 ? '#5dff8f' : k < 0.18 ? '#ffb636' : '#59656e'; g.fillRect(x - cw * 0.2, y - ch * 0.02, cw * 0.4, ch * 0.09); }
        else if (k < 0.75) { g.fillStyle = '#101418'; g.beginPath(); g.arc(x, y, cw * 0.24, 0, 7); g.fill(); g.strokeStyle = '#dfe5e8'; g.lineWidth = 3; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(k * 30) * cw * 0.22, y + Math.sin(k * 30) * cw * 0.22); g.stroke(); }
        g.fillStyle = '#c5ced4'; g.fillRect(x - cw * 0.22, y - ch * 0.42, cw * 0.44, 3);
      }
      const t = texture(cv), m = lambert(0xffffff, { map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0 });
      this.glow.push(m);
      return m;
    };
    const over = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.8), panel(512, 512, 12, 12, 1));
    over.position.set(C, T + 0.02, -0.22); over.rotation.x = Math.PI / 2 - 0.35;
    const ped = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.62), panel(256, 400, 9, 8, 5));
    ped.position.set(C, -0.66, -0.52); ped.rotation.x = -1.1;
    // Mode control panel on the shelf
    const mcp = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.055).translate(C, -0.19, -0.872), panel(640, 64, 1, 20, 9));
    this.group.add(over, ped, mcp);
    add(box(0.58, 0.07, 0.08, C, -0.19, -0.916), grey);
    add(box(0.42, 0.5, 0.6, C, -0.95, -0.5), dark);
    // Thrust levers
    this.levers = [-0.045, 0.045].map((x) => {
      const g = new THREE.Group(), m = new THREE.Mesh(mergeGeometries([box(0.02, 0.17, 0.03, 0, 0.085, 0), box(0.07, 0.035, 0.05, 0, 0.18, 0)]), lambert(0xd8dde0));
      g.position.set(C + x, -0.64, -0.6); g.add(m); this.group.add(g);
      return g;
    });
    // Control columns
    this.yokes = [0, C * 2].map((x) => {
      const g = new THREE.Group(), wheel = new THREE.Group();
      wheel.add(new THREE.Mesh(mergeGeometries([bar([-0.15, 0.06, 0], [-0.12, -0.05, 0], 0.035), bar([0.15, 0.06, 0], [0.12, -0.05, 0], 0.035), bar([-0.12, -0.05, 0], [0.12, -0.05, 0], 0.04), box(0.1, 0.07, 0.04, 0, -0.04, 0)]), black));
      wheel.position.y = 0.45;
      g.add(new THREE.Mesh(bar([0, 0, 0], [0, 0.41, 0], 0.05), black), wheel);
      g.position.set(x, -1.06, -0.62); this.group.add(g);
      g.userData.wheel = wheel;
      return g;
    });
    this.tick = 0;
  }

  update(a, dark) {
    this.levers.forEach((l) => { l.rotation.x = 0.55 - a.throttle * 1.05; });
    for (const y of this.yokes) { y.rotation.x = a.stick.pitch * 0.16; y.userData.wheel.rotation.z = -a.stick.roll * 0.9; }
    for (const m of this.glow) m.emissiveIntensity = 0.06 + dark * 0.4;
    glowAll(this.group, 0.12);
    if (this.tick++ % 2 === 0) this.pfd.needsUpdate = this.map.needsUpdate = true;
    if (this.tick % 6) return;
    const g = this.eg;
    g.fillStyle = '#0c1318'; g.fillRect(0, 0, 384, 384);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const [i, x] of [105, 279].entries()) {
      const n1 = a.spool[i] * 20 + a.engine * 78;
      g.lineWidth = 8; g.strokeStyle = '#4b5a64'; g.beginPath(); g.arc(x, 100, 62, 2.6, 6.9); g.stroke();
      g.strokeStyle = a.reversing ? '#ffd23c' : '#5dff8f'; g.beginPath(); g.arc(x, 100, 62, 2.6, 2.6 + 4.3 * n1 / 104); g.stroke();
      g.fillStyle = '#fff'; g.font = '600 34px Menlo, monospace'; g.fillText(n1.toFixed(0), x, 100);
    }
    g.fillStyle = '#a9b8c1'; g.font = '22px Menlo, monospace'; g.fillText(a.reversing ? 'REV' : 'N1 %', 192, 60);
    const line = (y, name, value, ok) => { g.textAlign = 'left'; g.fillStyle = '#a9b8c1'; g.fillText(name, 40, y); g.textAlign = 'right'; g.fillStyle = ok ? '#5dff8f' : '#ffd23c'; g.fillText(value, 344, y); };
    g.font = '600 30px Menlo, monospace';
    line(215, 'FLAPS', ['UP', '1', '2', 'FULL'][a.flaps], Math.abs(a.flapPos - a.flaps) < 0.05);
    line(262, 'GEAR', a.gearPos > 0.98 ? 'DOWN' : a.gearPos < 0.02 ? 'UP' : 'MOVING', a.gearPos > 0.98 || a.gearPos < 0.02);
    line(309, 'SPOILER', a.spoiler ? 'OUT' : 'IN', !a.spoiler);
    line(356, 'BRAKE', a.input.brake ? 'ON' : 'OFF', !a.input.brake);
    this.engT.needsUpdate = true;
  }
}

export class Cabin {
  constructor(livery) {
    this.group = new THREE.Group();
    const accent = LIVERIES[livery].seat ?? LIVERIES[livery].tail, wall = lambert(0xe9e6df, { side: THREE.DoubleSide }), rim = lambert(0xf6f4ef), seat = lambert(accent), soft = lambert(0x363c44);
    // The wall is at x = -0.52 from the passenger's eye. Windows sit a little below eye level.
    const W = -0.52, pitch = 0.53, shape = new THREE.Shape();
    shape.moveTo(-2.4, -1.1); shape.lineTo(1.6, -1.1); shape.lineTo(1.6, 0.42); shape.lineTo(-2.4, 0.42);
    const oval = (cx, rx, ry, P) => { const p = new P(); const r = rx * 0.95; p.moveTo(cx - rx, -0.05 - ry + r); p.lineTo(cx - rx, -0.05 + ry - r); p.absarc(cx - rx + r, -0.05 + ry - r, r, Math.PI, Math.PI / 2, true); p.lineTo(cx + rx - r, -0.05 + ry); p.absarc(cx + rx - r, -0.05 + ry - r, r, Math.PI / 2, 0, true); p.lineTo(cx + rx, -0.05 - ry + r); p.absarc(cx + rx - r, -0.05 - ry + r, r, 0, -Math.PI / 2, true); p.lineTo(cx - rx + r, -0.05 - ry); p.absarc(cx - rx + r, -0.05 - ry + r, r, -Math.PI / 2, -Math.PI, true); return p; };
    const spots = [-4, -3, -2, -1, 0, 1, 2].map((i) => i * pitch - 0.1);
    for (const c of spots) shape.holes.push(oval(c, 0.145, 0.2, THREE.Path));
    // Shape x runs along the cabin: negative is forward.
    const place = (g, x) => g.rotateY(-Math.PI / 2).translate(x, 0, 0);
    this.group.add(new THREE.Mesh(place(new THREE.ShapeGeometry(shape, 10), W), wall));
    const rims = spots.map((c) => { const s = oval(c, 0.165, 0.22, THREE.Shape); s.holes.push(oval(c, 0.125, 0.178, THREE.Path)); return place(new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: false, curveSegments: 10 }), W + 0.02); });
    this.group.add(new THREE.Mesh(mergeGeometries(rims), rim));
    // Shades: fully open near the passenger, as the crew asks for take-off and landing.
    this.group.add(new THREE.Mesh(mergeGeometries(spots.map((c, i) => box(0.012, i === 1 ? 0.2 : 0.05, 0.27, W - 0.012, i === 1 ? 0.06 : 0.125, c))), lambert(0xd9d5cb)));
    // Overhead bins, ceiling, and the seat rows ahead
    this.group.add(new THREE.Mesh(mergeGeometries([box(0.75, 0.36, 4, W + 0.36, 0.6, -0.4), box(3.4, 0.05, 4, 1.1, 0.95, -0.4)]), rim));
    const back = (x, z) => [box(0.46, 0.72, 0.11, x, -0.5, z), box(0.34, 0.22, 0.12, x, -0.02, z), box(0.42, 0.26, 0.03, x, -0.42, z + 0.075)];
    const rows = [];
    for (const z of [-0.78, -1.56, -2.3]) for (const x of [-0.16, 0.34, 0.84, 1.75, 2.25]) rows.push(...back(x, z));
    this.group.add(new THREE.Mesh(mergeGeometries(rows), soft));
    this.group.add(new THREE.Mesh(mergeGeometries([-0.78, -1.56, -2.3].flatMap((z) => [-0.16, 0.34, 0.84, 1.75, 2.25].map((x) => box(0.345, 0.15, 0.125, x, 0.02, z)))), seat));
    // Closed tray table with its latch, and the sign panel above
    this.group.add(new THREE.Mesh(mergeGeometries([box(0.4, 0.25, 0.02, -0.16, -0.4, -0.69), box(0.05, 0.03, 0.02, -0.16, -0.26, -0.675)]), lambert(0xb9bdc0)));
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
    this.sg = cv.getContext('2d'); this.sign = texture(cv);
    const s = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.06), new THREE.MeshBasicMaterial({ map: this.sign, toneMapped: false }));
    s.position.set(-0.12, 0.415, -0.62); s.rotation.x = Math.PI / 2 - 0.9;
    this.group.add(s);
    this.belt = null;
  }

  // `belt`: seat belt sign on. `dim`: 0 to 1, cabin lights lowered for take-off and landing in the dark.
  update(belt, dim) {
    glowAll(this.group, 0.34 - dim * 0.27);
    if (belt === this.belt) return;
    this.belt = belt;
    const g = this.sg;
    g.fillStyle = '#22272c'; g.fillRect(0, 0, 256, 64);
    g.fillStyle = belt ? '#ffc65c' : '#454c53'; g.font = '600 25px "Avenir Next", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('FASTEN SEAT BELT', 128, 33);
    this.sign.needsUpdate = true;
  }

  dispose() { this.group.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); }); }
}
