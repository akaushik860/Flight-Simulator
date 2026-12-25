// Trees drawn as crossed pictures, painted here when the game starts. Each has a canopy seen from the
// side, one seen from above and a dark patch of shade on the ground.
import * as THREE from 'three';
import { hash } from './terrain.js';

const KINDS = ['round', 'wide', 'palm', 'pine', 'top', 'shade'], N = KINDS.length, S = 256;

function paintTrees() {
  const cv = document.createElement('canvas');
  cv.width = S * N; cv.height = S;
  const g = cv.getContext('2d');
  let n = 0;
  const rnd = () => hash(n++, 77);
  // Leaves in layers: dark ones low and inside, light ones on top. Instances supply the colour.
  const leaves = (cx, cy, rx, ry, count, size) => {
    for (let i = 0; i < count; i++) {
      const a = rnd() * 6.283, d = Math.sqrt(rnd()), x = cx + Math.cos(a) * d * rx, y = cy + Math.sin(a) * d * ry;
      const up = (cy - y) / ry * 0.5 + 0.5, v = Math.round(255 * Math.min(1, (0.4 + 0.5 * up) * (0.72 + 0.28 * i / count) * (0.8 + rnd() * 0.4)));
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.beginPath(); g.ellipse(x, y, size * (0.6 + rnd() * 0.8), size * (0.4 + rnd() * 0.6), rnd() * 3, 0, 7); g.fill();
    }
  };
  const trunk = (x, top, w) => { g.fillStyle = '#6b5a4a'; g.beginPath(); g.moveTo(x - w, S); g.lineTo(x - w * 0.5, top); g.lineTo(x + w * 0.5, top); g.lineTo(x + w, S); g.fill(); };
  KINDS.forEach((k, i) => {
    g.save();
    g.beginPath(); g.rect(i * S + 2, 0, S - 4, S); g.clip();
    g.translate(i * S, 0);
    const c = S / 2;
    if (k === 'round') { trunk(c, 150, 8); for (const [x, y, r] of [[c, 92, 76], [c - 46, 128, 54], [c + 46, 124, 56], [c + 8, 60, 52]]) leaves(x, y, r, r * 0.86, 240, 11); }
    if (k === 'wide') { trunk(c, 140, 9); for (const [x, y, r] of [[c - 58, 108, 54], [c + 56, 104, 58], [c, 84, 66], [c - 14, 132, 60], [c + 30, 62, 42]]) leaves(x, y, r, r * 0.66, 210, 11); }
    if (k === 'palm') {
      g.strokeStyle = '#80705c'; g.lineWidth = 9; g.beginPath(); g.moveTo(c + 6, S); g.quadraticCurveTo(c - 10, 150, c, 76); g.stroke();
      for (let j = 0; j < 17; j++) {
        const a = j / 17 * 6.283, l = 84 + rnd() * 26, ex = c + Math.cos(a) * l, ey = 76 + Math.sin(a) * l * 0.42 + 34, v = 120 + Math.round(rnd() * 100);
        g.strokeStyle = `rgb(${v},${v},${v})`;
        for (let t = 0.12; t < 1; t += 0.05) { const x = c + (ex - c) * t, y = 76 + (ey - 76) * t - Math.sin(t * 3.14) * 40; g.lineWidth = 5; g.beginPath(); g.moveTo(x, y - 3); g.lineTo(x + Math.cos(a) * 8, y + 20 * (1 - t * 0.5)); g.stroke(); }
      }
    }
    if (k === 'pine') { trunk(c, 190, 7); for (let j = 0; j < 9; j++) { const y = 26 + j * 24, w = 12 + j * 9; leaves(c, y + 6, w, 17, 60 + j * 14, 8); } }
    if (k === 'top') for (const [x, y, r] of [[c, c, 84], [c - 50, c + 36, 52], [c + 52, c - 30, 54], [c + 30, c + 56, 46], [c - 40, c - 50, 46]]) leaves(x, y, r, r, 230, 12);
    if (k === 'shade') { g.fillStyle = '#4a4a44'; for (let j = 0; j < 60; j++) { const a = rnd() * 6.283, d = rnd() * 74; g.beginPath(); g.arc(c + Math.cos(a) * d, c + Math.sin(a) * d, 18 + rnd() * 18, 0, 7); g.fill(); } }
    g.restore();
  });
  // Clear pixels take a leaf-like grey, so edges do not turn black when the picture is shrunk.
  const d = g.getImageData(0, 0, cv.width, S);
  for (let i = 0; i < d.data.length; i += 4) if (d.data[i + 3] < 8) d.data[i] = d.data[i + 1] = d.data[i + 2] = 120;
  const t = new THREE.DataTexture(new Uint8Array(d.data.buffer), cv.width, S);
  t.flipY = true;
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// One tree, or a loose group of `count`. Trees are 1 high and 1 wide.
function shape(count) {
  const pos = [], uv = [], nor = [], idx = [];
  const quad = (p, u, tile) => { const o = pos.length / 3; p.forEach((v, i) => { pos.push(...v); nor.push(0, 1, 0); uv.push(u[i][0] + (tile ?? 0), u[i][1], tile === undefined ? count : 0); }); idx.push(o, o + 1, o + 2, o, o + 2, o + 3); };
  const UV = [[0, 0], [1, 0], [1, 1], [0, 1]];
  for (let k = 0; k < count; k++) {
    const a = k * 2.4 + 0.3, r = count > 1 ? 1.05 : 0, x = Math.cos(a) * r, z = Math.sin(a) * r, s = count > 1 ? [1, 0.82, 0.7][k] : 1, t = pos.length / 3;
    for (const turn of [0, Math.PI / 2]) { const c = Math.cos(a + turn) * 0.55 * s, d = Math.sin(a + turn) * 0.55 * s; quad([[x - c, 0, z - d], [x + c, 0, z + d], [x + c, s, z + d], [x - c, s, z - d]], UV); }
    for (let i = t; i < pos.length / 3; i++) uv[i * 3 + 2] = k + 1;
    const flat = (y, h, tile) => quad([[x - h, y, z + h], [x + h, y, z + h], [x + h, y, z - h], [x - h, y, z - h]], UV, tile);
    flat(0.6 * s, 0.46 * s, 4);
    flat(0.115, 0.46 * s, 5);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('leaf', new THREE.Float32BufferAttribute(uv, 3));
  g.setIndex(idx);
  return g;
}

let picture = null;
// `climate` is 0 in the tropics, where palms grow, and 1 where conifers do.
export function treeKit(count, climate = { value: 0 }) {
  picture ??= paintTrees();
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide, alphaTest: 0.4 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTrees = { value: picture };
    sh.uniforms.uClimate = climate;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 leaf; uniform float uClimate; varying vec2 vLeaf;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float tile = leaf.x;
        #ifdef USE_INSTANCING
        if (leaf.z > .5) { float r = fract(dot(floor(instanceMatrix[3].xz), vec2(.137, .379)) + leaf.z * .41);
          tile += r < .4 ? 0. : r < .74 ? 1. : uClimate < .5 ? (r < .86 ? 2. : 0.) : 3.; }
        #endif
        vLeaf = vec2(tile / ${N}., leaf.y);`);
    // Both faces of a leaf catch the light from above.
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uTrees; varying vec2 vLeaf;')
      .replace('#include <map_fragment>', 'vec4 tree = texture2D(uTrees, vLeaf); diffuseColor.rgb *= tree.rgb * 1.5; diffuseColor.a *= tree.a;')
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
  };
  mat.customProgramCacheKey = () => 'trees';
  return { geo: shape(count), mat };
}
