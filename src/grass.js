// Tufts of grass around the camera when it is low over an airport. They take the colour of the ground they
// stand on and shrink away with distance.
import * as THREE from 'three';
import { hash } from './terrain.js';
import { distanceTo } from './runway.js';
import { gfx } from './graphics.js';

const CELL = 14, PER = 90, MOST = 90;

function blades() {
  const pos = [], col = [], idx = [];
  // Each tuft is a handful of bent blades, light at the tips.
  for (let i = 0; i < 11; i++) {
    const a = hash(i, 3) * 6.283, r = hash(i, 5) * 0.55, x = Math.cos(a) * r, z = Math.sin(a) * r, t = hash(i, 9) * 6.283, w = 0.035 + hash(i, 11) * 0.03, h = 0.55 + hash(i, 13) * 0.45, lean = 0.12 + hash(i, 15) * 0.25, dx = Math.cos(t), dz = Math.sin(t), o = pos.length / 3;
    pos.push(x - dz * w, 0, z + dx * w, x + dz * w, 0, z - dx * w, x + dx * lean * 0.4 - dz * w * 0.7, h * 0.6, z + dz * lean * 0.4 + dx * w * 0.7, x + dx * lean * 0.4 + dz * w * 0.7, h * 0.6, z + dz * lean * 0.4 - dx * w * 0.7, x + dx * lean, h, z + dz * lean);
    for (const v of [0.6, 0.6, 0.88, 0.88, 1.06]) col.push(v, v, v);
    idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

export class Grass {
  constructor() {
    this.reach = { value: 60 };
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uReach = this.reach;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uReach;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed *= 1. - smoothstep(.6, 1., distance(instanceMatrix[3].xz, cameraPosition.xz) / uReach);');
      // Both faces of a blade catch the light from above.
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
    };
    mat.customProgramCacheKey = () => 'tufts';
    this.mesh = new THREE.InstancedMesh(blades(), mat, MOST * PER);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, new THREE.Color());
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.clear();
  }

  clear() { this.cells = new Map(); this.mesh.count = 0; }

  // `scenery.tone(x, z, color)` gives the ground's colour, or null where nothing should grow.
  update(eye, scenery) {
    const { env } = scenery, reach = gfx.grass, { mesh } = this;
    mesh.visible = reach > 0 && env.runways.some((rw) => distanceTo(rw, eye.x, eye.z) < 420) && eye.y - env.groundHeight(eye.x, eye.z) < 45;
    if (!mesh.visible) return;
    this.reach.value = reach;
    const cx = Math.floor(eye.x / CELL), cz = Math.floor(eye.z / CELL), r = Math.ceil(reach / CELL), want = [], far = (i, j) => Math.hypot((i + 0.5) * CELL - eye.x, (j + 0.5) * CELL - eye.z);
    let changed = false;
    for (const [k, c] of this.cells) if (far(c.i, c.j) > reach + CELL * 1.5) { this.cells.delete(k); changed = true; }
    for (let i = cx - r; i <= cx + r; i++) for (let j = cz - r; j <= cz + r; j++) { const d = far(i, j); if (d < reach + 6 && !this.cells.has(`${i},${j}`)) want.push([d, i, j]); }
    want.sort((a, b) => a[0] - b[0]);
    for (const [, i, j] of want.slice(0, 3)) {
      if (this.cells.size >= MOST) break;
      const c = this.#sow(i, j, scenery);
      if (!c) continue;
      this.cells.set(`${i},${j}`, c);
      changed = true;
    }
    if (!changed) return;
    let n = 0;
    for (const c of this.cells.values()) { mesh.instanceMatrix.array.set(c.m, n * 16); mesh.instanceColor.array.set(c.c, n * 3); n += c.c.length / 3; }
    mesh.count = n;
    for (const [a, w] of [[mesh.instanceMatrix, 16], [mesh.instanceColor, 3]]) { a.clearUpdateRanges(); if (n) a.addUpdateRange(0, n * w); a.needsUpdate = true; }
  }

  #sow(i, j, scenery) {
    const { env, drop } = scenery, tone = new THREE.Color(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), size = new THREE.Vector3(), ms = [], cs = [];
    for (let k = 0; k < PER; k++) {
      const a = hash(i * 57 + k, j * 91), b = hash(i * 23, j * 67 + k), c = hash(i + k * 13, j - k * 7), x = (i + a) * CELL, z = (j + b) * CELL;
      const grows = scenery.tone(x, z, tone);
      if (grows === null) return null;
      if (c > grows || env.runways.some((rw) => distanceTo(rw, x, z) < 11) || env.isPaved(x, z) || env.isPaved(x + 3, z) || env.isPaved(x, z + 3) || env.isPaved(x - 3, z) || env.isPaved(x, z - 3)) continue;
      // Around real airports the land is drawn a little lower than the paving, so tufts are taller there.
      const s = (0.12 + c * 0.32) * (grows < 1 ? 0.7 : 1);
      m.compose(pos.set(x, env.groundHeight(x, z) - drop - 0.25, z), q.setFromAxisAngle(up, c * 40), size.set(1.3 + s, s + 0.3 + drop * 0.5, 1.3 + s)).toArray(ms, ms.length);
      tone.multiplyScalar(0.85 + b * 0.35).toArray(cs, cs.length);
    }
    return { i, j, m: new Float32Array(ms), c: new Float32Array(cs) };
  }
}
