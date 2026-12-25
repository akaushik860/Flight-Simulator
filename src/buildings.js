// Airport buildings from their ground plans: glass terminals with slab roofs and white fins, control
// towers with a glazed cab, and metal hangars. `list` holds { kind, pts, base, h }.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { night, ground, NOISE } from './conditions.js';
import { hash } from './terrain.js';

const inside = (pts, x, z) => {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const p = pts[i], q = pts[j];
    if (p.z > z !== q.z > z && x < (q.x - p.x) * (z - p.z) / (q.z - p.z) + p.x) hit = !hit;
  }
  return hit;
};
const areaOf = (pts) => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p.x * q.z - q.x * p.z; }, 0) / 2;

// The outline moved outwards by `d` metres. Sharp corners are cut short.
function grow(pts, d) {
  const sign = areaOf(pts) > 0 ? 1 : -1, n = pts.length;
  return pts.map((p, i) => {
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n], u = Math.hypot(p.x - a.x, p.z - a.z) || 1, v = Math.hypot(b.x - p.x, b.z - p.z) || 1;
    const nx = ((p.z - a.z) / u + (b.z - p.z) / v) * sign, nz = -((p.x - a.x) / u + (b.x - p.x) / v) * sign, l = Math.hypot(nx, nz);
    if (l < 0.2) return { x: p.x, z: p.z };
    const k = Math.min(2 / l, 1.8) * d / l;
    return { x: p.x + nx * k, z: p.z + nz * k };
  });
}

const slab = (pts, from, to) => new THREE.ExtrudeGeometry(new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, -p.z))), { depth: to - from, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, from, 0);
const bare = (g, hex) => {
  const c = new THREE.Color(hex), out = g.index ? g.toNonIndexed() : g, n = out.attributes.position.count, a = new Float32Array(n * 3);
  for (const k of Object.keys(out.attributes)) if (k !== 'position' && k !== 'normal') out.deleteAttribute(k);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return out;
};
// Height above the foot and below the top of the wall, for the pattern on it.
const measured = (g, base, h) => {
  const p = g.attributes.position, a = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) a.set([p.getY(i) - base, base + h - p.getY(i)], i * 2);
  g.setAttribute('level', new THREE.BufferAttribute(a, 2));
  g.deleteAttribute('uv');
  return g;
};

// Wall patterns: `glass` is a curtain wall that mirrors the sky, `metal` a ribbed hangar wall with doors.
const WALLS = {
  glass: `float bay = 1.5, floorH = 4.2;
    vec2 g = vec2(s / bay, vLevel.x / floorH), f = fract(g), w = max(fwidth(g), 1e-4);
    float far = clamp(max(w.x, w.y) * 1.5 - .35, 0., 1.);
    float post = 1. - smoothstep(.035, .035 + w.x, min(f.x, 1. - f.x)), beam = 1. - smoothstep(.12, .12 + w.y, f.y);
    float frame = mix(max(post * .75, beam), .2, far);
    vec3 view = normalize(vEye), mirror = reflect(-view, normalize(vFace));
    float shine = .12 + .75 * pow(1. - abs(dot(view, normalize(vFace))), 3.);
    vec3 room = vec3(.035, .06, .075) + .05 * lh(floor(g / vec2(3., 1.))) + .05 * smoothstep(.55, .95, f.y);
    vec3 sky = mix(uSky * .85, uHigh * 1.3 + .06, clamp(mirror.y * 1.4 + .25 * lh(floor(g)), 0., 1.));
    // Panes are never quite even, so clouds and sun wobble in them.
    vec3 pane = normalize(mirror + (vec3(lh(floor(g)), lh(floor(g) + 3.), lh(floor(g) + 7.)) - .5) * .06);
    sky += .3 * uSky * smoothstep(.52, .75, ln(mirror.xz / max(mirror.y + .25, .1) * 2.4 + vSpot.xz / 90.)) + uShine * pow(max(dot(pane, uSun), 0.), 160.) * 2.;
    vec3 c = mix(mix(room, sky, shine + .2), vec3(.62, .66, .69), frame);
    c = mix(c, vec3(.2, .22, .24), step(vLevel.x, .7));
    c = mix(vec3(.8, .82, .83), c, step(1.7, vLevel.y));
    diffuseColor.rgb = c;
    lit = step(.7, vLevel.x) * step(1.7, vLevel.y) * mix((1. - max(post, beam)) * (.35 + .65 * lh(floor(g / vec2(2., 1.)) + 9.)), .42, far);`,
  metal: `float ribs = clamp(fwidth(s) * 1.6 - .2, 0., 1.);
    diffuseColor.rgb *= 1. - .16 * mix(step(.5, fract(s / .9)), .5, ribs);
    float leaf = fract(s / 11.), door = step(vLevel.x, max(4., (vLevel.x + vLevel.y) * .72));
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.7, .76, .82), door * .8);
    diffuseColor.rgb *= 1. - .5 * door * (1. - smoothstep(.012, .012 + fwidth(s / 11.), min(leaf, 1. - leaf)));
    lit = .05 * step(.82, lh(vec2(floor(s / 11.), 3.))) * door;`,
};

function wall(kind, color) {
  const m = new THREE.MeshLambertMaterial({ color });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uNight: night, uSky: ground.sky, uHigh: ground.high, uSun: ground.sun, uShine: ground.shine });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 level; varying vec2 vLevel; varying vec3 vSpot, vFace, vEye;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLevel = level; vFace = mat3(modelMatrix) * normal; vSpot = (modelMatrix * vec4(position, 1.)).xyz; vEye = cameraPosition - vSpot;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uNight; uniform vec3 uSky, uHigh, uSun, uShine; varying vec2 vLevel; varying vec3 vSpot, vFace, vEye; float lit = 0.;\n${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (abs(vFace.y) < .5) { float s = dot(vSpot.xz, normalize(vec2(-vFace.z, vFace.x))); ${WALLS[kind]} }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1., .78, .5) * lit * uNight * 1.15;');
  };
  m.customProgramCacheKey = () => `wall ${kind}`;
  return m;
}

export function dressBuildings(list) {
  const group = new THREE.Group(), walls = { glass: [], metal: [] }, solid = [], fins = [];
  const box = (w, h, d, x, y, z, hex, turn = 0) => solid.push(bare(new THREE.BoxGeometry(w, h, d).rotateY(turn).translate(x, y + h / 2, z), hex));
  for (const { kind, pts, base, h } of list) {
    const area = Math.abs(areaOf(pts)), top = base + h;
    const mid = pts.reduce((s, p) => ({ x: s.x + p.x / pts.length, z: s.z + p.z / pts.length }), { x: 0, z: 0 });
    if (kind === 'tower' && area < 600) {
      const r = Math.min(6, Math.max(3.6, Math.sqrt(area / Math.PI) * 0.8)), cab = Math.min(4.2, h * 0.16), y = top - cab - 1;
      const tube = (a, b, height, from, hex) => solid.push(bare(new THREE.CylinderGeometry(a, b, height, 20).translate(mid.x, from + height / 2, mid.z), hex));
      tube(r * 0.72, r, y - base + 1, base - 1, 0xd9d6cc);
      for (const k of [0.35, 0.6, 0.85]) tube(r * (1.02 - 0.28 * k), r * (1.02 - 0.28 * k), 0.5, base + (y - base) * k, 0xaeb2b1);
      tube(r * 1.3, r * 0.76, 1.8, y - 1.8, 0xc5c7c4);
      walls.glass.push(measured(new THREE.CylinderGeometry(r * 1.55, r * 1.24, cab, 12, 1, true).translate(mid.x, y + cab / 2, mid.z).toNonIndexed(), y - 1, cab + 3));
      tube(r * 1.62, r * 1.62, 0.7, y + cab, 0xeceeec);
      tube(0.12, 0.16, 6, y + cab + 0.7, 0xc2453a);
      box(1.8, 1.1, 1.8, mid.x + 1, y + cab + 0.7, mid.z, 0x9aa2a6);
      continue;
    }
    const metal = kind === 'hangar';
    walls[metal ? 'metal' : 'glass'].push(measured(slab(pts, base - 1.5, top), base, h));
    // The roof stands out over the walls and carries plant, skylights and vents.
    solid.push(bare(slab(grow(pts, metal ? 0.5 : Math.min(2.4, h * 0.14)), top, top + (metal ? 0.5 : 0.9)), metal ? 0xb9c0c4 : 0xe3e6e6));
    if (!metal) solid.push(bare(slab(grow(pts, -1.2), top + 0.9, top + 1), 0xa3a8a9));
    const xs = pts.map((p) => p.x), zs = pts.map((p) => p.z), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs), gap = Math.max(22, Math.sqrt(area) / 9);
    let n = 0;
    for (let x = x0 + gap / 2; x < x1 && n < 90; x += gap) for (let z = z0 + gap / 2; z < z1 && n < 90; z += gap) {
      const k = hash(Math.round(x), Math.round(z)), q = hash(Math.round(z), Math.round(x));
      const w = metal ? 1.6 : 3 + q * 5, d = metal ? 1.6 : 2.4 + k * 4;
      if (k < 0.3 || ![[w, d], [-w, d], [w, -d], [-w, -d]].every(([a, b]) => inside(pts, x + a, z + b))) continue;
      n++;
      if (metal) box(1.6, 0.9, 1.6, x, top + 0.5, z, 0x8f989d);
      else if (q > 0.72) box(w * 1.4, 0.5, d * 1.4, x, top + 1, z, 0x5d7683);
      else { box(w, 1.7 + k, d, x, top + 1, z, 0xbcc2c3); box(w * 0.5, 0.35, d * 0.5, x, top + 2.7 + k, z, 0x767e82); }
    }
    if (!metal) {
      const out = grow(pts, 0.55);
      pts.forEach((_, i) => {
        const a = out[i], b = out[(i + 1) % out.length], l = Math.hypot(b.x - a.x, b.z - a.z);
        if (l < 14) return;
        const c = Math.round(l / 9), yaw = Math.atan2(b.x - a.x, b.z - a.z);
        for (let k = 0; k <= c; k++) fins.push([a.x + (b.x - a.x) * k / c, base, a.z + (b.z - a.z) * k / c, yaw, h]);
      });
    }
  }
  const add = (m) => { m.castShadow = m.receiveShadow = true; group.add(m); };
  for (const [kind, l] of Object.entries(walls)) if (l.length) { add(new THREE.Mesh(mergeGeometries(l), wall(kind, kind === 'metal' ? 0xa9b4bb : 0xffffff))); l.forEach((g) => g.dispose()); }
  if (solid.length) { add(new THREE.Mesh(mergeGeometries(solid), new THREE.MeshLambertMaterial({ vertexColors: true }))); solid.forEach((g) => g.dispose()); }
  if (fins.length) {
    const some = fins.length > 1400 ? fins.filter((_, i) => i % Math.ceil(fins.length / 1400) === 0) : fins;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.9, 1, 0.28).translate(0, 0.5, 0), new THREE.MeshLambertMaterial({ color: 0xe9ebea }), some.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    some.forEach(([x, y, z, yaw, h], i) => mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, y - 1, z), q.setFromAxisAngle(up, yaw), new THREE.Vector3(1, h + 1.2, 1))));
    mesh.computeBoundingSphere();
    add(mesh);
  }
  return group;
}
