// Trees and houses near the aircraft. The photo's colour decides which goes where; the
// positions are invented. They give low flying a sense of speed.
import * as THREE from 'three';
import { hash } from './terrain.js';
import { litWindows } from './conditions.js';

const CELL = 480, REACH = 2900, PER = 72, BLOCKS = 140;
const WALLS = [0xd8d0c2, 0xc4b6a2, 0xb9bdc0, 0xe0ddd6, 0xb08e78, 0xa9b4ba].map((c) => new THREE.Color(c));

export class Scatter {
  constructor(scenery) {
    this.s = scenery;
    this.group = new THREE.Group();
    const tree = new THREE.IcosahedronGeometry(1, 0).scale(1, 1.25, 1).translate(0, 1.1, 0);
    const make = (geo, mat) => {
      const m = new THREE.InstancedMesh(geo, mat, BLOCKS * PER);
      m.instanceMatrix.array.fill(0);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      this.group.add(m);
      return m;
    };
    this.trees = make(tree, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }));
    this.houses = make(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), litWindows(new THREE.MeshLambertMaterial({ color: 0xffffff }), 0.4));
    this.clear();
  }

  clear() {
    this.cells = new Map();
    this.free = Array.from({ length: BLOCKS }, (_, i) => i);
    for (const m of [this.trees, this.houses]) { m.instanceMatrix.array.fill(0); m.instanceMatrix.needsUpdate = true; }
  }

  update(plane) {
    this.group.visible = this.s.above < 1100;
    if (!this.group.visible) return;
    // An airport layout that arrives later clears objects off its taxiways.
    const { size } = this.s.ground.layouts;
    if (size !== this.layouts) { this.layouts = size; this.clear(); }
    const cx = Math.floor(plane.x / CELL), cz = Math.floor(plane.z / CELL), r = Math.ceil(REACH / CELL), want = [];
    const dist = (i, j) => Math.hypot((i + 0.5) * CELL - plane.x, (j + 0.5) * CELL - plane.z);
    for (const [key, c] of this.cells) if (dist(c.i, c.j) > REACH + CELL) { this.#fill(c.block, []); this.free.push(c.block); this.cells.delete(key); }
    for (let i = cx - r; i <= cx + r; i++) for (let j = cz - r; j <= cz + r; j++) {
      const d = dist(i, j);
      if (d < REACH && !this.cells.has(`${i},${j}`)) want.push([d, i, j]);
    }
    want.sort((a, b) => a[0] - b[0]);
    let left = 4;
    for (const [, i, j] of want) {
      if (!left || !this.free.length) break;
      const list = this.#plant(i, j);
      if (!list) continue;
      left--;
      const block = this.free.pop();
      this.cells.set(`${i},${j}`, { i, j, block });
      this.#fill(block, list);
    }
  }

  #plant(i, j) {
    const { ground } = this.s, out = [];
    if (!this.s.pixelAt((i + 0.5) * CELL, (j + 0.5) * CELL)) return null;
    for (let k = 0; k < PER; k++) {
      const a = hash(i * 131 + k, j * 71), b = hash(i * 37, j * 193 + k), c = hash(i + k * 17, j - k * 5);
      const x = (i + a) * CELL, z = (j + b) * CELL, p = this.s.pixelAt(x, z);
      if (!p) continue;
      const [red, green, blue] = p, light = red * 0.3 + green * 0.6 + blue * 0.1;
      const wide = Math.max(red, green, blue) - Math.min(red, green, blue);
      if (light > 190 || (blue > red + 3 && blue >= green - 7 && light < 62)) continue;
      const leafy = green >= red + 2 && green > blue, built = !leafy && wide < 34 && light > 62;
      if (c > (leafy ? 0.9 : built ? 0.92 : 0.32)) continue;
      const y = ground.height(x, z);
      if (ground.raw === null) return null;
      if (ground.nearest < 270) continue;
      const home = built || (!leafy && c < 0.09);
      if (home && Math.abs(ground.height(x + 20, z) - y) + Math.abs(ground.height(x, z + 20) - y) > 6) continue;
      if ([[0, 0], [45, 0], [-45, 0], [0, 45], [0, -45]].some(([u, v]) => ground.isPaved(x + u, z + v) || ground.hitsBuilding(x + u, y, z + v))) continue;
      out.push({ x, y, z, home, a: hash(k, i + j * 3), b: hash(j + k, i), p });
    }
    return out;
  }

  #fill(block, list) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), size = new THREE.Vector3(), c = new THREE.Color();
    for (const mesh of [this.trees, this.houses]) mesh.instanceMatrix.array.fill(0, block * PER * 16, (block + 1) * PER * 16);
    let t = block * PER, h = block * PER;
    for (const o of list) {
      if (o.home) {
        size.set(11 + o.a * 15, (o.b > 0.88 ? 16 + o.a * 16 : 4.5 + o.b * 6) + 2, 10 + o.b * 12);
        m.compose(pos.set(o.x, o.y - 2, o.z), q.setFromAxisAngle(up, Math.round(o.a * 3) * 0.4), size);
        this.houses.setColorAt(h, c.copy(WALLS[Math.floor(o.b * 97) % WALLS.length]));
        this.houses.setMatrixAt(h++, m);
      } else {
        const s = 2.6 + o.a * 3;
        m.compose(pos.set(o.x, o.y - 1, o.z), q.setFromAxisAngle(up, o.b * 6), size.set(s, s * (0.9 + o.b * 0.6), s));
        // Leaves follow the photo's colour, so forests match their surroundings.
        c.setRGB(o.p[0] / 255 * 0.85 + 0.02, o.p[1] / 255 * 1.05 + 0.03, o.p[2] / 255 * 0.8 + 0.01, THREE.SRGBColorSpace);
        this.trees.setColorAt(t, c);
        this.trees.setMatrixAt(t++, m);
      }
    }
    for (const mesh of [this.trees, this.houses]) { mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; }
  }

  dispose() {
    for (const m of [this.trees, this.houses]) { m.geometry.dispose(); m.material.dispose(); m.dispose(); }
  }
}
