// Streams real terrain, imagery and airports around the aircraft.
import * as THREE from 'three';
import { RealGround, decodeElevation } from './geo.js';
import { buildRunway, disposeTree } from './runway-mesh.js';
import { compact, layoutQuery, OSM_URL } from './osm.js';
import { Airfield, inventLayout, resample } from './airfield.js';
import { Ramp } from './ramp.js';
import { Scatter } from './scatter.js';
import { night, worn } from './conditions.js';
import { dressBuildings } from './buildings.js';
import { phone } from './touch.js';
import { gfx } from './graphics.js';
import savedLayouts from './data/layouts.json';

const ELEV_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
// The 2016 layer is the CC BY 4.0 edition; later years are non-commercial only.
const IMAGE_URL = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g';
const ROOT_ZOOM = 8, MAX_ZOOM = 14, VIEW = 95000, PARALLEL = 14;

async function get(url, type) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${r.status} from map server`);
  return r[type]();
}

export const fetchElevation = async (z, x, y) => decodeElevation(await get(`${ELEV_URL}/${z}/${x}/${y}.png`, 'arrayBuffer'));

// Adds fine grain close to the camera, where 10 m imagery turns soft.
function addDetail(shader) {
  shader.uniforms.uNight = night;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vGround; varying float vFlat;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(position, 1.)).xz; vFlat = normal.y;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying vec2 vGround; varying float vFlat; uniform float uNight;
      float gh(vec2 p){ p = mod(p, 512.); vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float gn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(gh(i), gh(i + vec2(1, 0)), f.x), mix(gh(i + vec2(0, 1)), gh(i + vec2(1, 1)), f.x), f.y); }
      // Scattered street lights: one per square, wider with distance so they do not flicker.
      float lamps(vec2 p, float size, float d){ vec2 i = floor(p / size), f = fract(p / size), c = .2 + .6 * vec2(gh(i + 7.), gh(i + 91.));
        return step(.42, gh(i + 31.)) * (1. - smoothstep(0., max(2.6, d * .0019) / size, distance(f, c))); }`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      if (uNight > .01) {
        float hi = max(photo.r, max(photo.g, photo.b)), lo = min(photo.r, min(photo.g, photo.b));
        float town = (1. - smoothstep(.34, .6, (hi - lo) / max(hi, .001))) * smoothstep(.04, .085, hi) * (1. - smoothstep(.45, .6, hi)) * smoothstep(.975, .992, vFlat);
        float far = smoothstep(4000., 9000., gd);
        float glow = lamps(vGround, 48., gd) * (1. - far) + lamps(vGround, 230., gd) * far * (1. - smoothstep(26000., 60000., gd)) + .012;
        totalEmissiveRadiance += mix(vec3(1., .62, .28), vec3(1., .88, .7), gn(vGround / 90.)) * town * glow * uNight * uNight * 1.7;
      }`)
    .replace('#include <map_fragment>', `#include <map_fragment>
      vec3 photo = diffuseColor.rgb;
      float grey = dot(diffuseColor.rgb, vec3(.3, .6, .1));
      diffuseColor.rgb = pow(max(mix(vec3(grey), diffuseColor.rgb, .82), 0.), vec3(.74)) * 1.1;
      float gd = length(vViewPosition);
      float fine = (gn(vGround / 3.) - .5) * (1. - smoothstep(150., 900., gd));
      float mid = (gn(vGround / 23.) - .5) * (1. - smoothstep(1500., 6000., gd));
      float blade = (gn(vGround * 1.9) - .5) * (1. - smoothstep(30., 220., gd));
      float green = smoothstep(.0, .05, photo.g - max(photo.r, photo.b) + .02);
      diffuseColor.rgb *= 1. + fine * .3 + mid * .26 + blade * (.16 + .26 * green);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.14, 1.03, .76), smoothstep(.0, .4, mid + fine) * .5 * green);`);
}

class Tile {
  constructor(s, z, x, y) {
    Object.assign(this, { s, zoom: z, tx: x, ty: y });
    this.place();
    this.state = 'idle';
    this.tries = 0;
    this.retryAt = 0;
    this.used = 0;
  }

  // Sets world position; called again whenever the origin moves.
  place() {
    const box = this.s.ground.pr.tileBox(this.zoom, this.tx, this.ty);
    this.x0 = box.x; this.z0 = box.z; this.size = box.size;
    if (this.mesh) {
      this.mesh.position.set(box.x, 0, box.z);
      this.mesh.scale.set(box.size / this.builtSize, 1, box.size / this.builtSize);
    }
    for (const c of this.children ?? []) c.place();
  }

  distance(p) {
    const dx = Math.max(this.x0 - p.x, 0, p.x - this.x0 - this.size);
    const dz = Math.max(this.z0 - p.z, 0, p.z - this.z0 - this.size);
    return Math.hypot(dx, dz, this.s.above);
  }

  async load() {
    this.state = 'loading';
    const z = this.zoom, e = Math.min(12, Math.max(5, z - 2)), f = 2 ** (z - e), n = 2 ** z;
    const jobs = [
      this.s.ground.elevation.load(e, Math.floor(this.tx / f), Math.floor(this.ty / f)),
      get(`${IMAGE_URL}/${z}/${this.ty}/${((this.tx % n) + n) % n}.jpg`, 'blob')
        .then((b) => createImageBitmap(b, { colorSpaceConversion: 'none' })),
    ];
    try {
      const [, image] = await Promise.all(jobs);
      if (this.dead) return image.close();
      this.image = image;
      this.state = 'loaded';
    } catch {
      this.s.failures++;
      this.tries++;
      this.retryAt = performance.now() + Math.min(30000, 1500 * 2 ** this.tries);
      this.state = 'idle';
    }
  }

  build() {
    const { ground } = this.s, z = this.zoom, e = Math.min(12, Math.max(5, z - 2));
    const segs = z >= MAX_ZOOM ? 64 : 32, n = segs + 1, w = n + 2, step = this.size / segs;
    // Terrain drops slightly near runways so coarse triangles never cover them.
    const dip = [0.7, 1.6, 4, 8][MAX_ZOOM - z] ?? 15;
    const hs = new Float32Array(w * w);
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
      const h = ground.height(this.x0 + (i - 1) * step, this.z0 + (j - 1) * step, e);
      hs[j * w + i] = h - dip * Math.min(1, Math.max(0, (1500 + step - ground.nearest) / 400));
    }
    const count = n * n + n * 4;
    const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2), idx = [];
    const v = new THREE.Vector3();
    const put = (k, i, j, drop) => {
      const q = (j + 1) * w + i + 1;
      pos.set([i * step, hs[q] - drop, j * step], k * 3);
      v.set(hs[q - 1] - hs[q + 1], 2 * step, hs[q - w] - hs[q + w]).normalize().toArray(nor, k * 3);
      uv.set([i / segs, j / segs], k * 2);
    };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) put(j * n + i, i, j, 0);
    for (let j = 0; j < segs; j++) for (let i = 0; i < segs; i++) {
      const a = j * n + i;
      idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
    // Skirts hide gaps between neighbouring levels of detail.
    let k = n * n;
    const edges = [[(t) => [t, 0], 1], [(t) => [t, segs], 0], [(t) => [0, t], 0], [(t) => [segs, t], 1]];
    for (const [f, flip] of edges) {
      for (let t = 0; t < n; t++, k++) {
        const [i, j] = f(t);
        put(k, i, j, this.size * 0.03);
        if (!t) continue;
        const a = (() => { const [p, q] = f(t - 1); return q * n + p; })(), b = j * n + i;
        if (flip) idx.push(a, b, k - 1, b, k, k - 1); else idx.push(a, k - 1, b, b, k - 1, k);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const map = new THREE.Texture(this.image);
    map.flipY = false;
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    map.needsUpdate = true;
    const mat = new THREE.MeshLambertMaterial({ map });
    mat.onBeforeCompile = addDetail;
    this.mesh = new THREE.Mesh(geo, mat);
    this.builtSize = this.size;
    this.mesh.position.set(this.x0, 0, this.z0);
    this.mesh.receiveShadow = z >= 13;
    this.mesh.visible = false;
    this.s.terrain.add(this.mesh);
    this.state = 'ready';
  }

  dispose() {
    this.dead = true;
    for (const c of this.children ?? []) c.dispose();
    this.children = null;
    if (this.mesh) {
      this.s.terrain.remove(this.mesh);
      disposeTree(this.mesh);
    }
    this.image?.close();
  }
}

const failed = new Set();

// Paving, buildings, stands and traffic of one airport.
class Layout {
  constructor(s, airport) {
    this.s = s;
    this.airport = airport;
    this.group = new THREE.Group();
    this.buildings = [];
    this.mask = null;
  }

  async load() {
    const { ground } = this.s, a = this.airport;
    const reach = Math.max(1200, ...a.runways.flatMap((r) => r.ends.map((e) => Math.hypot(e.x - a.x, e.z - a.z))));
    // Without map data the airport still gets a plausible taxiway, apron and terminal.
    const [found] = await Promise.all([this.#fetch(Math.min(5000, Math.round(reach + 600))).catch(() => null), ground.elevation.loadAround(a.x, a.z, reach + 1500)]);
    if (this.dead) return;
    let items = (found ?? []).map((i) => ({ ...i, pts: i.pts.map(([la, lo]) => ground.pr.toXZ(la, lo)) }));
    if (!items.some((i) => i.kind === 'taxiway')) { items = inventLayout(a, a.runways[this.s.prefer?.[a.code] ?? -1]); this.invented = true; }
    this.#paving(items);
    this.#structures(items);
    const height = (x, z) => ground.height(x, z);
    this.field = new Airfield(a, items, (x, z) => this.paved(x, z));
    this.ramp = new Ramp(this.field, height, a.city || a.name, { drop: 0.7, dry: (x, z) => !ground.isWater(x, z) });
    this.group.add(this.ramp.group);
    ground.layouts.set(a.code, this);
  }

  async #fetch(radius) {
    if (savedLayouts[this.airport.code]) return savedLayouts[this.airport.code];
    const key = `osm2:${this.airport.code}`;
    try {
      const hit = localStorage.getItem(key);
      if (hit) return JSON.parse(hit);
    } catch { /* storage may be blocked */ }
    const body = new URLSearchParams({ data: layoutQuery(this.airport, radius) });
    // One try per airport and visit: this is a free, shared server.
    if (failed.has(this.airport.code)) throw new Error('not available');
    failed.add(this.airport.code);
    const r = await fetch(OSM_URL, { method: 'POST', body, signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error(`OpenStreetMap server answered ${r.status}`);
    const items = compact((await r.json()).elements);
    failed.delete(this.airport.code);
    try { localStorage.setItem(key, JSON.stringify(items)); } catch { /* full or blocked */ }
    return items;
  }

  // Sharp taxiway surfaces and centre lines on top of the painted paving, with blue edge lights.
  #taxiways(list) {
    const { ground } = this.s, make = (color, order, up, half) => {
      const pos = [], idx = [];
      for (const i of list) {
        if (i.pts.length < 2) continue;
        const pts = resample(i.pts, 9), w = half(i), first = pos.length / 3;
        pts.forEach((p, k) => {
          const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)], l = Math.hypot(b.x - a.x, b.z - a.z) || 1, nx = -(b.z - a.z) / l * w, nz = (b.x - a.x) / l * w;
          for (const s of [-1, 1]) pos.push(p.x + nx * s, ground.height(p.x + nx * s, p.z + nz * s) + up, p.z + nz * s);
          if (k) { const o = first + k * 2; idx.push(o - 2, o - 1, o, o - 1, o + 1, o); }
          if (order === 1 && k % 4 === 2) for (const s of [-1, 1]) {
            const x = p.x + nx * s * 1.12, z = p.z + nz * s * 1.12;
            if (!this.mask(x, z) && !this.s.env.runwayAt(x, z)) blue.push(x, ground.height(x, z) + 0.4, z);
          }
        });
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      g.setIndex(idx);
      const m = new THREE.Mesh(g, order === 1 ? worn(new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, transparent: true, depthWrite: false }), 'asphalt') : new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
      m.receiveShadow = true;
      m.renderOrder = order;
      this.group.add(m);
    };
    const blue = [];
    make(0x5d6063, 1, 0.11, (i) => i.width / 2);
    make(0xe0b62f, 1.5, 0.13, () => 0.2);
    if (!blue.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(blue, 3));
    this.edge = new THREE.Points(g, new THREE.PointsMaterial({ color: 0x3f6dff, size: 3, sizeAttenuation: false, fog: true, transparent: true, depthWrite: false }));
    this.group.add(this.edge);
  }

  #paving(items) {
    const { ground } = this.s;
    const paved = items.filter((i) => i.kind === 'taxiway' || i.kind === 'apron');
    if (!paved.length) return;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const i of paved) for (const p of i.pts) {
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
    }
    x0 -= 40; z0 -= 40; x1 += 40; z1 += 40;
    const w = x1 - x0, d = z1 - z0;
    const draw = (size, read) => {
      const cv = document.createElement('canvas'), k = size / Math.max(w, d);
      cv.width = Math.ceil(w * k); cv.height = Math.ceil(d * k);
      const g = cv.getContext('2d', { willReadFrequently: read });
      g.scale(cv.width / w, cv.height / d); g.translate(-x0, -z0);
      g.lineJoin = g.lineCap = 'round';
      const trace = (pts) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z))); };
      g.fillStyle = '#85878a';
      for (const i of paved) if (i.kind === 'apron') { trace(i.pts); g.fill(); }
      g.strokeStyle = '#5d6063';
      for (const i of paved) if (i.kind === 'taxiway') { trace(i.pts); g.lineWidth = i.width; g.stroke(); }
      return [cv, g, k];
    };
    const [cv] = draw(phone ? 2048 : 4096, false);
    const map = new THREE.CanvasTexture(cv);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const n = 110, geo = new THREE.PlaneGeometry(w, d, n, n).rotateX(-Math.PI / 2).translate(x0 + w / 2, 0, z0 + d / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, ground.height(p.getX(i), p.getZ(i)) + 0.09);
    const mesh = new THREE.Mesh(geo, worn(new THREE.MeshLambertMaterial({ map, transparent: true, depthWrite: false }), 'mixed'));
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    this.group.add(mesh);

    const [mc, mg] = draw(1024, true);
    const px = mg.getImageData(0, 0, mc.width, mc.height).data;
    this.mask = (x, z) => {
      const i = Math.floor((x - x0) / w * mc.width), j = Math.floor((z - z0) / d * mc.height);
      return i >= 0 && j >= 0 && i < mc.width && j < mc.height && px[(j * mc.width + i) * 4 + 3] > 100;
    };
    this.#taxiways(paved.filter((i) => i.kind === 'taxiway'));
  }

  #structures(items) {
    const { ground } = this.s, list = [];
    for (const i of items) {
      if (!['terminal', 'hangar', 'tower'].includes(i.kind)) continue;
      let pts = i.pts;
      if (pts.length === 1) {
        const [c] = pts;
        pts = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({ x: c.x + 6 * Math.cos(k * Math.PI / 4), z: c.z + 6 * Math.sin(k * Math.PI / 4) }));
      }
      // Skip anything that overlaps a runway because the two data sets disagree slightly.
      if (pts.length < 3 || pts.some((p) => { ground.height(p.x, p.z); return ground.nearest < 25; })) continue;
      const base = Math.min(...pts.map((p) => ground.height(p.x, p.z))), h = i.height;
      list.push({ kind: i.kind, pts, base, h });
      const xs = pts.map((p) => p.x), zs = pts.map((p) => p.z);
      this.buildings.push({ pts, top: base + h, x0: Math.min(...xs) - 6, x1: Math.max(...xs) + 6, z0: Math.min(...zs) - 6, z1: Math.max(...zs) + 6 });
    }
    if (list.length) this.group.add(dressBuildings(list));
  }

  paved(x, z) { return !!this.mask?.(x, z); }

  within(x, z) { return !!this.ramp?.airside.edge.inside(x, z); }

  hits(x, y, z) {
    return this.buildings.some((b) => {
      if (y > b.top + 2 || x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) return false;
      let inside = false;
      for (let i = 0, j = b.pts.length - 1; i < b.pts.length; j = i++) {
        const p = b.pts[i], q = b.pts[j];
        if (p.z > z !== q.z > z && x < (q.x - p.x) * (z - p.z) / (q.z - p.z) + p.x) inside = !inside;
      }
      return inside;
    });
  }

  dispose() {
    this.dead = true;
    this.s.ground.layouts.delete(this.airport.code);
    this.s.group.remove(this.group);
    if (this.ramp) { this.group.remove(this.ramp.group); this.ramp.dispose(); }
    disposeTree(this.group);
  }
}

export class RealScenery {
  constructor(index, row) {
    this.ground = new RealGround(index, row, fetchElevation);
    this.env = this.ground;
    this.group = new THREE.Group();
    this.terrain = new THREE.Group();
    this.scatter = new Scatter(this);
    this.group.add(this.terrain, this.scatter.group);
    this.roots = new Map();
    this.runways = new Map();
    this.details = new Map();
    this.frame = 0;
    this.failures = 0;
    this.built = 0;
    this.above = 0;
    this.nextSurvey = 0;
    this.drop = 0.7 + 0.2;
    this.fog = [14000, 90000];
    this.cloudBase = this.ground.airport.elev;
  }

  // Share of the ground needed for a safe start that has arrived, 0 to 1.
  progress(plane) {
    const { pr, elevation } = this.ground;
    const [x, y] = pr.tileAt(12, plane.x, plane.z);
    let have = 0;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) have += elevation.tiles.has(`12/${x + i}/${y + j}`) ? 1 : 0;
    const local = [...this.roots.values()].some((r) => this.#fineAt(r, plane));
    if (have === 9 && local) return 1;
    return Math.min(0.95, have / 9 * 0.4 + Math.min(1, this.built / 60) * 0.5);
  }

  #fineAt(t, p) {
    if (p.x < t.x0 || p.z < t.z0 || p.x > t.x0 + t.size || p.z > t.z0 + t.size) return false;
    if (t.zoom === MAX_ZOOM || t.distance(p) >= t.size * gfx.split) return t.state === 'ready';
    return !!t.children?.some((c) => this.#fineAt(c, p));
  }

  // The dressed airport with this code once it is there: its layout has `field` and `ramp`.
  layoutOf(code) {
    for (const l of this.details.values()) if (l.airport.code === code && l.ramp) return l;
    return null;
  }

  // Colour of the photo at a point as [r, g, b], or null until close-up imagery is there.
  pixelAt(x, z) {
    const { pr } = this.ground, [rx, ry] = pr.tileAt(ROOT_ZOOM, x, z);
    let t = this.roots.get(`${rx}/${ry}`), best = null;
    while (t) {
      if (t.state === 'ready') best = t;
      t = t.children?.find((c) => x >= c.x0 && z >= c.z0 && x < c.x0 + c.size && z < c.z0 + c.size);
    }
    if (!best || best.zoom < 13) return null;
    if (!best.pixels) {
      const cv = new OffscreenCanvas(128, 128), g = cv.getContext('2d', { willReadFrequently: true });
      g.drawImage(best.image, 0, 0, 128, 128);
      best.pixels = g.getImageData(0, 0, 128, 128).data;
    }
    const i = Math.min(127, Math.floor((x - best.x0) / best.size * 128)), j = Math.min(127, Math.floor((z - best.z0) / best.size * 128)), o = (j * 128 + i) * 4;
    return [best.pixels[o], best.pixels[o + 1], best.pixels[o + 2]];
  }

  // For grass: the ground's colour as it is drawn, and how thickly it grows. Null until the picture is there.
  tone(x, z, out) {
    const p = this.pixelAt(x, z);
    if (!p) return null;
    const [red, green, blue] = p, wide = Math.max(red, green, blue) - Math.min(red, green, blue);
    out.setRGB(red / 255, green / 255, blue / 255, THREE.SRGBColorSpace);
    const grey = out.r * 0.3 + out.g * 0.6 + out.b * 0.1;
    for (const k of ['r', 'g', 'b']) out[k] = Math.max(0, grey + (out[k] - grey) * 0.82) ** 0.74 * 1.1;
    if (red + green + blue > 480 || blue > green + 4) return 0;
    return green >= red ? 1 : wide > 22 ? 0.5 : 0.22;
  }

  recentre(lat, lon) {
    this.ground.recentre(lat, lon);
    this.scatter.clear();
    for (const t of this.roots.values()) t.place();
    for (const l of this.details.values()) l.dispose();
    for (const g of this.runways.values()) { this.group.remove(g); disposeTree(g); }
    this.details.clear();
    this.runways.clear();
    this.nextSurvey = 0;
  }

  update(plane, camera, budget = 2) {
    this.frame++;
    const { pr, elevation } = this.ground;
    this.above = Math.max(0, plane.y - this.ground.height(plane.x, plane.z));
    const [ex, ey] = pr.tileAt(12, plane.x, plane.z);
    if (this.frame % 20 === 1) {
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) elevation.load(12, ex + i, ey + j).catch(() => { this.failures++; });
    }
    this.wanted = [];
    const [x0, y0] = pr.tileAt(ROOT_ZOOM, plane.x - VIEW, plane.z - VIEW), [x1, y1] = pr.tileAt(ROOT_ZOOM, plane.x + VIEW, plane.z + VIEW);
    for (let x = x0; x <= x1; x++) for (let y = Math.max(0, y0); y <= Math.min(2 ** ROOT_ZOOM - 1, y1); y++) {
      const key = `${x}/${y}`;
      if (!this.roots.has(key)) this.roots.set(key, new Tile(this, ROOT_ZOOM, x, y));
    }
    for (const [key, t] of this.roots) {
      if (t.distance(plane) > VIEW * 1.3) { t.dispose(); this.roots.delete(key); }
      else { this.#want(t, plane); this.#visit(t, plane); }
    }
    this.#pump(budget);

    const now = performance.now();
    if (now > this.nextSurvey) {
      this.nextSurvey = now + 1000;
      this.#survey(plane);
    }
    for (const g of this.runways.values()) g.userData.update(plane, camera);
    this.scatter.update(plane);
  }

  #want(t, plane) {
    t.used = this.frame;
    if (t.state === 'loaded' || (t.state === 'idle' && performance.now() > t.retryAt)) {
      // Nearest ground first, measured against tile size so distant hills still arrive early.
      const d = Math.max(0, t.distance(plane) - this.above);
      this.wanted.push([d / t.size + (d > 4000 ? 1 + d / 20000 : 0), t]);
    }
  }

  #visit(t, plane) {
    const d = t.distance(plane);
    t.used = this.frame;
    if (t.zoom < (this.hurry ? 11 : MAX_ZOOM) && d < t.size * gfx.split) {
      if (!t.children) t.children = [0, 1, 2, 3].map((i) => new Tile(this, t.zoom + 1, t.tx * 2 + (i & 1), t.ty * 2 + (i >> 1)));
      const near = t.children.filter((c) => c.distance(plane) < VIEW);
      if (near.every((c) => c.state === 'ready')) {
        if (t.mesh) t.mesh.visible = false;
        for (const c of t.children) if (!near.includes(c)) this.#hide(c);
        for (const c of near) this.#visit(c, plane);
        return;
      }
      for (const c of near) this.#want(c, plane);
      // Keep the parent on screen until all four children can replace it.
      if (t.mesh) for (const c of t.children) this.#hide(c);
    } else if (t.children) {
      for (const c of t.children) this.#hide(c);
      if (this.frame - Math.max(...t.children.map((c) => c.used)) > 900) {
        for (const c of t.children) c.dispose();
        t.children = null;
      }
    }
    if (t.mesh) t.mesh.visible = true;
  }

  #hide(t) {
    if (t.mesh) t.mesh.visible = false;
    for (const c of t.children ?? []) this.#hide(c);
  }

  #pump(budget) {
    this.wanted.sort((a, b) => a[0] - b[0]);
    for (const [, t] of this.wanted) {
      if (t.state === 'loaded' && budget > 0) { t.build(); this.built++; budget--; }
      else if (t.state === 'idle' && (this.active ?? 0) < PARALLEL) {
        this.active = (this.active ?? 0) + 1;
        t.load().finally(() => { this.active--; });
      }
    }
  }

  // Adds and removes airports as the aircraft moves.
  #survey(plane) {
    const { ground } = this;
    ground.update(plane.x, plane.z);
    let added = 0;
    const dist = (a) => Math.hypot(a.x - plane.x, a.z - plane.z);
    for (const a of ground.airports) {
      if (dist(a) < 28000) for (const rw of a.runways) {
        if (this.runways.has(rw)) continue;
        // One per pass: drawing a runway texture takes a few milliseconds.
        if (added++) { this.nextSurvey = 0; break; }
        const g = buildRunway(rw, (x, z) => ground.height(x, z));
        this.runways.set(rw, g);
        this.group.add(g);
      }
      if (dist(a) < (a === ground.airport || a.code === this.target ? 17000 : 6000) && !this.details.has(a) && this.details.size < 3) {
        const l = new Layout(this, a);
        this.details.set(a, l);
        this.group.add(l.group);
        l.load().catch((e) => console.info(`Airport layout for ${a.code} unavailable: ${e.message}`));
      }
    }
    for (const [rw, g] of this.runways) if (dist(rw.airport) > 34000) {
      this.group.remove(g); disposeTree(g); this.runways.delete(rw);
    }
    for (const [a, l] of this.details) if (dist(a) > 22000) { l.dispose(); this.details.delete(a); }
  }

  dispose() {
    for (const t of this.roots.values()) t.dispose();
    for (const l of this.details.values()) l.dispose();
    for (const g of this.runways.values()) disposeTree(g);
    this.scatter.dispose();
    this.roots.clear(); this.details.clear(); this.runways.clear();
  }
}
