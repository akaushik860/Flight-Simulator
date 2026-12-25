// Trees and houses near the aircraft. The photo's colour decides which goes where; the
// positions are invented. They give low flying a sense of speed.
import * as THREE from 'three';
import { hash } from './terrain.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { litWindows } from './conditions.js';
import { treeKit } from './foliage.js';
import { phone } from './touch.js';

const CELL = 480, REACH = 2900, PER = 72, BLOCKS = 140;
const WALLS = [0xd8d0c2, 0xc4b6a2, 0xb9bdc0, 0xe0ddd6, 0xb08e78, 0xa9b4ba].map((c) => new THREE.Color(c));

const ROOFS = [0xa0705c, 0x8b6354, 0x8a8f94, 0x9c9184, 0x77685f, 0xa9a7a0].map((c) => new THREE.Color(c));

const painted = (g, shade) => {
  const out = g.index ? g.toNonIndexed() : g, n = out.attributes.position.count;
  out.deleteAttribute('uv');
  out.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3).fill(shade), 3));
  return out;
};
// Both are 1 wide, 1 deep and 1 high to the top of the walls.
export const blockShape = () => mergeGeometries([
  painted(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), 1),
  painted(new THREE.BoxGeometry(0.34, 0.09, 0.3).translate(-0.14, 1.04, 0.1), 0.72),
  painted(new THREE.BoxGeometry(0.16, 0.05, 0.2).translate(0.24, 1.02, -0.2), 0.6),
]);
function gable() {
  const e = 0.56, s = 0.58, y = 0.96, t = 1.42;
  const p = [[-e, y, s], [e, y, s], [e, t, 0], [-e, y, s], [e, t, 0], [-e, t, 0], [e, y, -s], [-e, y, -s], [-e, t, 0], [e, y, -s], [-e, t, 0], [e, t, 0],
    [-e, y, -s], [-e, y, s], [-e, t, 0], [e, y, s], [e, y, -s], [e, t, 0], [-e, y, -s], [e, y, -s], [e, y, s], [-e, y, -s], [e, y, s], [-e, y, s]];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p.flat(), 3));
  g.computeVertexNormals();
  return g;
}

export class Scatter {
  constructor(scenery) {
    this.s = scenery;
    this.group = new THREE.Group();
    this.climate = { value: 0 };
    const tree = treeKit(phone ? 2 : 3, this.climate);
    const make = (geo, mat) => {
      const m = new THREE.InstancedMesh(geo, mat, BLOCKS * PER);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, new THREE.Color());
      m.count = 0;
      m.frustumCulled = false;
      this.group.add(m);
      return m;
    };
    this.trees = make(tree.geo, tree.mat);
    this.houses = make(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), litWindows(new THREE.MeshLambertMaterial({ color: 0xffffff }), 0.4, true));
    this.roofs = make(gable(), new THREE.MeshLambertMaterial({ color: 0xffffff }));
    this.towers = make(blockShape(), litWindows(new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true }), 0.4, true));
    this.all = [this.trees, this.houses, this.roofs, this.towers];
    this.clear();
  }

  clear() {
    this.cells = new Map();
    for (const m of this.all) m.count = 0;
  }

  update(plane) {
    this.group.visible = this.s.above < 1100;
    this.climate.value = Math.abs(this.s.ground.pr.lat) > 30 ? 1 : 0;
    if (!this.group.visible) return;
    // An airport layout that arrives later clears objects off its taxiways.
    const { size } = this.s.ground.layouts;
    if (size !== this.layouts) { this.layouts = size; this.clear(); }
    const cx = Math.floor(plane.x / CELL), cz = Math.floor(plane.z / CELL), r = Math.ceil(REACH / CELL), want = [];
    let changed = false;
    const dist = (i, j) => Math.hypot((i + 0.5) * CELL - plane.x, (j + 0.5) * CELL - plane.z);
    for (const [key, c] of this.cells) if (dist(c.i, c.j) > REACH + CELL) { this.cells.delete(key); changed = true; }
    for (let i = cx - r; i <= cx + r; i++) for (let j = cz - r; j <= cz + r; j++) {
      const d = dist(i, j);
      if (d < REACH && !this.cells.has(`${i},${j}`)) want.push([d, i, j]);
    }
    want.sort((a, b) => a[0] - b[0]);
    let left = 4;
    for (const [, i, j] of want) {
      if (!left || this.cells.size >= BLOCKS) break;
      const list = this.#plant(i, j);
      if (!list) continue;
      left--;
      this.cells.set(`${i},${j}`, { i, j, sets: this.#build(list) });
      changed = true;
    }
    if (changed) this.#pack();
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
      if (ground.nearest < 270 || ground.isFenced(x, z)) continue;
      const home = built || (!leafy && c < 0.09);
      if (home && Math.abs(ground.height(x + 20, z) - y) + Math.abs(ground.height(x, z + 20) - y) > 6) continue;
      if ([[0, 0], [45, 0], [-45, 0], [0, 45], [0, -45]].some(([u, v]) => ground.isPaved(x + u, z + v) || ground.hitsBuilding(x + u, y, z + v))) continue;
      out.push({ x, y, z, home, a: hash(k, i + j * 3), b: hash(j + k, i), p });
    }
    return out;
  }

  // Matrices and colours of one cell's objects, for each kind of mesh.
  #build(list) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), size = new THREE.Vector3(), c = new THREE.Color();
    const sets = this.all.map(() => ({ m: [], c: [] })), [trees, houses, roofs, towers] = sets;
    const put = (set) => { set.m.push(...m.elements); set.c.push(c.r, c.g, c.b); };
    for (const o of list) {
      if (o.home) {
        const tall = o.b > 0.7;
        if (tall) size.set(15 + o.a * 15, 12 + (o.b - 0.7) * 70 + 2, 13 + o.a * 9);
        else size.set(10 + o.a * 8, 4.2 + o.b * 4 + 2, 8 + o.b * 6);
        m.compose(pos.set(o.x, o.y - 2, o.z), q.setFromAxisAngle(up, Math.round(o.a * 3) * 0.4), size);
        c.copy(WALLS[Math.floor(o.b * 97) % WALLS.length]);
        put(tall ? towers : houses);
        if (!tall) { c.copy(ROOFS[Math.floor(o.a * 89) % ROOFS.length]); put(roofs); }
      } else {
        const s = 7.5 + o.a * 6;
        m.compose(pos.set(o.x, o.y - 1, o.z), q.setFromAxisAngle(up, o.b * 6), size.set(s, s * (0.85 + o.b * 0.4), s));
        // Leaves follow the photo's colour, so forests match their surroundings.
        c.setRGB(o.p[0] / 255 * 0.85 + 0.02, o.p[1] / 255 * 1.05 + 0.03, o.p[2] / 255 * 0.8 + 0.01, THREE.SRGBColorSpace);
        put(trees);
      }
    }
    return sets.map((t) => ({ m: new Float32Array(t.m), c: new Float32Array(t.c) }));
  }

  // Puts every cell's objects one after another, so nothing empty is drawn.
  #pack() {
    this.all.forEach((mesh, k) => {
      let n = 0;
      for (const { sets } of this.cells.values()) {
        mesh.instanceMatrix.array.set(sets[k].m, n * 16);
        mesh.instanceColor.array.set(sets[k].c, n * 3);
        n += sets[k].c.length / 3;
      }
      mesh.count = n;
      for (const [a, wide] of [[mesh.instanceMatrix, 16], [mesh.instanceColor, 3]]) { a.clearUpdateRanges(); if (n) a.addUpdateRange(0, n * wide); a.needsUpdate = true; }
    });
  }

  dispose() {
    for (const m of this.all) { m.geometry.dispose(); m.material.dispose(); m.dispose(); }
  }
}
