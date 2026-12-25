import * as THREE from 'three';
import { terrainHeight, noise, hash, FIELD_ELEV, BUILDINGS } from './terrain.js';
import { clearfield } from './clearfield.js';
import { TIMES, WEATHER, night, ground, litWindows, worn } from './conditions.js';
import { Rain, Lightning, StormCloud, cloudDeck, DECK_TILE } from './weather.js';
import { Airfield } from './airfield.js';
import { dressBuildings } from './buildings.js';
import { treeKit } from './foliage.js';
import { blockShape } from './scatter.js';
import { Ramp } from './ramp.js';
import { buildRunway, disposeTree } from './runway-mesh.js';
import { phone } from './touch.js';
import { Clouds, tileNoise } from './clouds.js';
import { gfx } from './graphics.js';
import { Grass } from './grass.js';

const CHUNK = 4000, SEGS = 40, RADIUS = 6;
const col = (hex) => new THREE.Color(hex);
const C = {
  sand: col(0xc9b98a), grass: col(0x6f8f4a), grass2: col(0x86a058), crop: col(0xb9a862), field: col(0x587a3c),
  forest: col(0x3f6137), rock: col(0x7c766d), snow: col(0xf2f5f8), bed: col(0x3b6a78),
};

const lambert = (color, extra) => new THREE.MeshLambertMaterial({ color, ...extra });

function groundColor(x, z, h, slope, out) {
  if (h < 0) return out.copy(C.bed);
  if (h < 5) return out.copy(C.sand);
  const n = noise(x / 420, z / 420);
  out.copy(C.grass).lerp(C.grass2, n * 0.5 + 0.5);
  const nearField = Math.abs(x) < 1100 && Math.abs(z) < 2600;
  if (!nearField && h < 130 && slope < 0.12) {
    const p = hash(Math.floor(x / 400), Math.floor(z / 300));
    if (p > 0.72) out.lerp(C.crop, 0.75);
    else if (p > 0.45) out.lerp(C.field, 0.7);
  }
  if (h > 130) out.lerp(C.forest, Math.min(1, (h - 130) / 150));
  if (slope > 0.4) out.lerp(C.rock, Math.min(1, (slope - 0.4) * 3));
  if (h > 750) out.lerp(C.rock, Math.min(1, (h - 750) / 200));
  if (h > 1050 + n * 90) out.lerp(C.snow, Math.min(1, (h - 1000) / 160));
  return out;
}

const trees3 = treeKit(phone ? 1 : 2, { value: 1 });
const terrainMat = worn(new THREE.MeshLambertMaterial({ vertexColors: true }), 'grass');

function buildChunk(cx, cz) {
  const n = SEGS + 1, step = CHUNK / SEGS;
  const pos = new Float32Array(n * n * 3), nor = new Float32Array(n * n * 3), color = new Float32Array(n * n * 3);
  const x0 = cx * CHUNK, z0 = cz * CHUNK, c = new THREE.Color(), v = new THREE.Vector3();
  // One extra ring of samples gives seamless normals between chunks.
  const w = n + 2, hs = new Float32Array(w * w);
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) hs[j * w + i] = terrainHeight(x0 + (i - 1) * step, z0 + (j - 1) * step);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = (j * n + i) * 3, q = (j + 1) * w + i + 1, h = hs[q];
    const dx = (hs[q + 1] - hs[q - 1]) / (2 * step), dz = (hs[q + w] - hs[q - w]) / (2 * step);
    pos.set([i * step, h, j * step], k);
    v.set(-dx, 1, -dz).normalize().toArray(nor, k);
    groundColor(x0 + i * step, z0 + j * step, h, Math.hypot(dx, dz), c).toArray(color, k);
  }
  const idx = [];
  for (let j = 0; j < SEGS; j++) for (let i = 0; i < SEGS; i++) {
    const a = j * n + i;
    idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, terrainMat);
  mesh.position.set(x0, 0, z0);
  mesh.receiveShadow = true;

  const m = new THREE.Matrix4(), spots = [];
  for (let t = 0; t < 700; t++) {
    const x = hash(cx * 911 + t, cz * 337) * CHUNK, z = hash(cx * 577, cz * 773 + t) * CHUNK;
    const wx = x0 + x, wz = z0 + z;
    if (Math.abs(wx) < 650 && Math.abs(wz) < 2300) continue;
    if (Math.abs(wx) < 120 && Math.abs(wz) < 5000) continue;
    if (noise(wx / 500 + 50, wz / 500) < 0.05) continue;
    const h = terrainHeight(wx, wz);
    if (h < 8 || h > 800) continue;
    const s = 9 + hash(t, cx + cz) * 8;
    spots.push(m.clone().makeScale(s, s, s).setPosition(x, h - 1, z));
  }
  if (spots.length) {
    const trees = new THREE.InstancedMesh(trees3.geo, trees3.mat, spots.length), leaf = new THREE.Color();
    spots.forEach((s, i) => { trees.setMatrixAt(i, s); trees.setColorAt(i, leaf.setHSL(0.25 + hash(i, cx) * 0.06, 0.34, 0.24 + hash(i, cz) * 0.1)); });
    trees.computeBoundingSphere();
    mesh.add(trees);
    mesh.userData.trees = trees;
  }
  return mesh;
}

const rect = (x0, x1, z0, z1) => [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }];

function flat(w, l, x, z, y, mat) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, FIELD_ELEV + y, z);
  m.receiveShadow = true;
  return m;
}

function buildAirport() {
  const a = new THREE.Group();
  const tarmac = worn(lambert(0x5b5d60), 'asphalt'), concrete = worn(lambert(0x8f918f), 'concrete'), yellow = lambert(0xd9b13a);
  a.add(buildRunway(clearfield.runways[0], () => FIELD_ELEV, 0.12, 0));
  a.add(flat(28, 2968, 180, 0, 0.06, tarmac), flat(0.6, 2968, 180, 0, 0.1, yellow));
  for (const z of [-1470, 0, 1470]) a.add(flat(150, 32, 98, z, 0.05, tarmac), flat(157, 0.6, 101.5, z, 0.09, yellow));
  a.add(flat(168, 660, 278, 0, 0.05, concrete), flat(130, 460, 262, 540, 0.045, concrete));

  a.add(dressBuildings(BUILDINGS.map((b) => ({ ...b, base: FIELD_ELEV, pts: rect(b.x - b.w / 2, b.x + b.w / 2, b.z - b.d / 2, b.z + b.d / 2) }))));

  const p = [], blue = [];
  for (let z = -1470; z <= 1470; z += 60) for (const x of [165, 195]) { p.push(x, FIELD_ELEV + 0.6, z); blue.push(...col(0x4b7bff).toArray()); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(blue, 3));
  a.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true, fog: false })));
  return a;
}

function buildTown() {
  const mats = [0xc9c4ba, 0xb8a894, 0x9fb0bb, 0xd9d6cf, 0x8796a1];
  const mesh = new THREE.InstancedMesh(blockShape(), litWindows(lambert(0xffffff, { vertexColors: true }), 0.45, true), 900);
  const m = new THREE.Matrix4();
  let n = 0;
  for (let i = -15; i < 15; i++) for (let j = -15; j < 15; j++) {
    const x = 4300 + i * 95 + (i % 5 === 0 ? 20 : 0), z = -3600 + j * 95;
    const r = Math.hypot(i, j) / 15, k = hash(i + 100, j + 100);
    if (r > 0.95 || k < 0.18) continue;
    const tall = r < 0.3 ? 40 + k * 110 : 9 + k * 16;
    m.makeScale(38 + k * 22, tall + 12, 38 + hash(j, i) * 22).setPosition(x, terrainHeight(x, z) - 12, z);
    mesh.setMatrixAt(n, m);
    mesh.setColorAt(n++, col(mats[Math.floor(hash(i, j) * mats.length)]));
  }
  mesh.count = n;
  mesh.computeBoundingSphere();
  return mesh;
}

export class ClearfieldScenery {
  constructor() {
    this.env = clearfield;
    this.group = new THREE.Group();
    this.chunks = new Map();
    this.fog = [6000, 20000];
    this.cloudBase = 0;
    this.drop = 0;
    this.sea = new THREE.Mesh(new THREE.PlaneGeometry(70000, 70000).rotateX(-Math.PI / 2),
      new THREE.MeshPhongMaterial({ color: 0x2c6480, specular: 0x8899a0, shininess: 60 }));
    this.airport = buildAirport();
    this.group.add(this.sea, this.airport, buildTown());
    this.field = new Airfield(clearfield.airport, layout(), clearfield.isPaved);
    this.ramp = new Ramp(this.field, () => FIELD_ELEV, '');
    this.group.add(this.ramp.group);
  }

  layoutOf() { return this; }

  tone(x, z, out) {
    groundColor(x, z, FIELD_ELEV, 0, out);
    return 1;
  }

  progress() { return this.chunks.size >= 20 ? 1 : this.chunks.size / 20; }

  update(plane, camera, budget = 2) {
    const cx = Math.floor(plane.x / CHUNK), cz = Math.floor(plane.z / CHUNK);
    const missing = [];
    for (let i = -RADIUS; i <= RADIUS; i++) for (let j = -RADIUS; j <= RADIUS; j++) {
      const key = `${cx + i},${cz + j}`;
      if (i * i + j * j <= RADIUS * RADIUS && !this.chunks.has(key)) missing.push([i * i + j * j, key, cx + i, cz + j]);
    }
    missing.sort((a, b) => a[0] - b[0]);
    for (const [, key, x, z] of missing.slice(0, budget)) {
      const mesh = buildChunk(x, z);
      this.chunks.set(key, mesh);
      this.group.add(mesh);
    }
    for (const [key, mesh] of this.chunks) {
      const [x, z] = key.split(',').map(Number);
      const d = Math.hypot(x - cx, z - cz);
      if (mesh.userData.trees) mesh.userData.trees.visible = d < 2.5;
      if (d > RADIUS + 1.5) {
        this.group.remove(mesh);
        mesh.geometry.dispose();
        mesh.userData.trees?.dispose();
        this.chunks.delete(key);
      }
    }
    this.sea.position.set(plane.x, 0, plane.z);
    for (const c of this.airport.children) c.userData.update?.(plane, camera);
  }

  dispose() {
    for (const mesh of this.chunks.values()) { mesh.geometry.dispose(); mesh.userData.trees?.dispose(); }
    disposeTree(this.airport);
    this.ramp.dispose();
  }
}

// Clearfield's taxiways and buildings as a layout, matching what buildAirport draws.
function layout() {
  const line = (a, b, width) => ({ kind: 'taxiway', width, pts: Array.from({ length: 50 }, (_, i) => ({ x: a[0] + (b[0] - a[0]) * i / 49, z: a[1] + (b[1] - a[1]) * i / 49 })) });
  return [line([180, -1470], [180, 0], 28), line([180, 0], [180, 1470], 28), ...[-1470, 0, 1470].map((z) => line([180, z], [0, z], 32)),
    { kind: 'apron', pts: rect(194, 362, -330, 330) },
    ...BUILDINGS.map((b) => ({ kind: b.kind, height: b.h, pts: rect(b.x - b.w / 2, b.x + b.w / 2, b.z - b.d / 2, b.z + b.d / 2) }))];
}

// The picture that high thin cloud is made from.
function wisps() {
  const N = 256, map = new THREE.DataTexture(Uint8Array.from(tileNoise(N, 4, 6, 5), (v) => Math.min(1, Math.max(0, (v - 0.2) * 1.7)) * 255), N, N, THREE.RedFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = map.needsUpdate = true;
  return map;
}

const STILL = new THREE.Vector3();

// Sky, sun and clouds, plus whichever scenery is loaded.
export class World {
  constructor(scene) {
    this.scene = scene;
    scene.fog = new THREE.Fog(0xffffff, 6000, 20000);
    this.sunDir = new THREE.Vector3();
    this.exposure = 1;
    this.u = { haze: { value: new THREE.Color() }, zenith: { value: new THREE.Color() }, sun: { value: this.sunDir }, glow: { value: new THREE.Color() }, disc: { value: 1 }, stars: { value: 0 }, flash: { value: 0 }, band: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, open: { value: 1 }, thin: { value: 0 }, wisp: { value: wisps() } };

    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false,
      uniforms: this.u,
      vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `uniform vec3 haze, zenith, sun, glow, band, mid; uniform float disc, stars, flash, open, thin; uniform sampler2D wisp; varying vec3 d;
        float h3(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
        void main(){ vec3 n = normalize(d);
          // The horizon stays the colour of the fog, so far ground melts into it.
          float up = clamp((n.y - .03) / .97, 0., 1.), s = max(dot(n, sun), 0.);
          vec3 c = mix(haze, mix(haze, mid, open), smoothstep(0., .22, up));
          c = mix(c, zenith, smoothstep(.02, .85, pow(up, .72)));
          vec2 flat2 = n.xz / max(length(n.xz), 1e-3), sunward = sun.xz / max(length(sun.xz), 1e-3);
          float side = pow(max(dot(flat2, sunward) * .5 + .5, 0.), 5.);
          c = mix(c, band, open * side * .8 * smoothstep(-.02, .03, n.y) * exp(-max(n.y, 0.) * 7.5));
          float veil = 0.;
          if (thin > .01 && n.y > .03) {
            // High thin cloud: long streaks, stretched one way and torn by a second layer.
            vec2 q = n.xz / (n.y + .12);
            float a = texture2D(wisp, q * vec2(.07, .2) + .3).r, b = texture2D(wisp, q.yx * vec2(.23, .11) + a * .12).r;
            veil = smoothstep(.5, .95, a * .62 + b * .55) * smoothstep(.03, .22, n.y) * thin;
            c = mix(c, mix(c, haze * 1.08 + glow * disc * pow(s, 5.) * .35, .8), veil * .75);
          }
          c += glow * disc * (smoothstep(.99955, .9998, s) * 3. + pow(s, 1400.) * .9 + pow(s, 180.) * .28 + pow(s, 14.) * .15) * (1. - veil * .4);
          if (stars > .01 && n.y > 0.) {
            vec3 q = n * 190., i = floor(q); float r = h3(i);
            c += stars * (1. - veil) * smoothstep(.03, .3, n.y) * step(.988, r) * (1. - smoothstep(.1, .42, distance(fract(q), vec3(.5)))) * (r - .985) * 70.;
          }
          c += vec3(.6, .68, .9) * flash * (.35 + .3 * n.y);
          gl_FragColor = vec4(c, 1.);
          #include <colorspace_fragment>
          // A trace of grain hides colour steps.
          gl_FragColor.rgb += (h3(vec3(gl_FragCoord.xy, 1.)) - .5) / 255.;
        }`,
    }));
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    scene.add(this.sky);

    this.fill = new THREE.HemisphereLight();
    scene.add(this.fill);
    this.sun = new THREE.DirectionalLight();
    this.sun.castShadow = true;
    Object.assign(this.sun.shadow.camera, { near: 1, far: 2500 });
    this.sun.shadow.normalBias = 0.15;
    scene.add(this.sun, this.sun.target);

    this.clouds = new Clouds();
    scene.add(this.clouds.mesh);
    this.grass = new Grass();
    scene.add(this.grass.mesh);

    this.rain = new Rain();
    this.lightning = new Lightning();
    this.deck = cloudDeck(this.sunDir);
    this.tower = new StormCloud();
    // Landing lights shine on the ground after dark.
    this.lamp = new THREE.SpotLight(0xfff1d6, 0, 1000, 0.3, 0.8, 1);
    scene.add(this.tower.group, this.rain.mesh, this.lightning.mesh, this.deck, this.lamp, this.lamp.target);
    this.setConditions('day', 'clear');
    this.setGraphics();
  }

  // Takes over the graphics level in use, also in the middle of a flight.
  setGraphics() {
    const { shadow } = this.sun, r = gfx.reach;
    ground.fine.value = gfx.fine;
    this.grass.clear();
    shadow.mapSize.setScalar(gfx.shade);
    Object.assign(shadow.camera, { left: -r, right: r, top: r, bottom: -r });
    shadow.camera.updateProjectionMatrix();
    shadow.map?.dispose();
    shadow.map = null;
    this.clouds.build();
  }

  setConditions(time, weather) {
    this.time = TIMES[time];
    const { time: t } = this;
    this.exposure = t.exposure;
    this.sunDir.set(...t.sun).normalize();
    this.sun.color.set(t.light);
    this.fill.color.set(t.above);
    this.fill.groundColor.set(t.below);
    this.u.glow.value.set(t.glow);
    this.soaked = undefined;
    this.u.band.value.set(t.band);
    this.u.mid.value.set(t.mid);
    this.clouds.uniforms.sun.value.copy(this.sunDir);
    this.setWeather(WEATHER[weather]);
  }

  // Also called during flight, with weather between the presets.
  setWeather(w) {
    const { time: t } = this;
    this.weather = w;
    night.value = Math.max(t.night, w.cover * (0.2 + 0.2 * w.storm));
    const tint = 1 - w.cover * (1 - 0.5 * w.dim), c = this.clouds.uniforms;
    // Under a closed sky no sun reaches the clouds, so both sides look alike.
    c.shade.value.set(t.under).multiplyScalar(tint);
    c.lit.value.set(t.cloud).multiplyScalar(1.25 * tint).lerp(c.shade.value, w.cover * 0.6);
    c.rim.value.set(t.glow).multiplyScalar(t.disc * 0.7 * (1 - w.cover));
  }

  // Blends clear air above the clouds with the weather below them.
  #air(camera, dt) {
    const { time: t, weather: w, u, scene } = this, y = camera.position.y;
    const smooth = (a, b, v) => { const k = Math.min(1, Math.max(0, (v - a) / (b - a))); return k * k * (3 - 2 * k); };
    // Follows the land below, so high airports are not above their own weather.
    const base = Math.max(this.scenery.cloudBase, this.scenery.env.fallback ?? 0) + 1700;
    this.deckY = this.deckY === undefined || Math.abs(base - this.deckY) > 1500 ? base : this.deckY + (base - this.deckY) * Math.min(1, dt * 0.1);
    const above = smooth(this.deckY - 60, this.deckY + 160, y), under = w.cover * (w.tall ? 1 : 1 - above);
    const within = w.cover * (1 - smooth(40, 260, Math.abs(y - this.deckY)));
    this.wet = under * w.rain;
    // Rain soaks the ground in seconds; it dries over a few minutes.
    const soak = Math.min(1, this.wet * 2.2), wet = ground.wet;
    wet.value = this.soaked === undefined ? soak : soak > wet.value ? Math.min(soak, wet.value + dt * 0.12) : Math.max(soak, wet.value - dt * 0.006);
    this.soaked = true;
    ground.sky.value.copy(u.haze.value);
    ground.high.value.copy(u.zenith.value);
    ground.sun.value.copy(this.sunDir);
    ground.shine.value.copy(this.sun.color).multiplyScalar(t.power * (1 - under) * 0.8);
    const strike = this.lightning.update(camera, w.tall ? Math.max(this.deckY, y + 900) : this.deckY, w.storm, dt), { flash } = this.lightning;
    const grey = col(t.grey).multiplyScalar(w.dim);
    u.haze.value.set(t.haze).lerp(grey, Math.max(under, within));
    u.zenith.value.set(t.zenith).lerp(grey.clone().multiplyScalar(0.72), Math.max(under, within));
    u.disc.value = t.disc * (1 - under);
    u.stars.value = t.stars * (1 - under);
    u.open.value = 1 - Math.max(under, within);
    u.thin.value = gfx.cirrus * u.open.value * (1 - 0.75 * t.night);
    u.flash.value = flash * under;
    scene.fog.color.copy(u.haze.value).add(col(0x8a9ac8).multiplyScalar(flash * under * 0.35));
    const [near, far] = this.scenery.fog, thick = w.fog ?? [near, far], mix = (a, b, k) => a + (b - a) * k;
    scene.fog.near = mix(mix(near, thick[0], under), 5, within);
    scene.fog.far = mix(mix(far, Math.min(far, thick[1]), under), 420, within);
    this.sun.intensity = t.power * gfx.sun * (1 - under * (0.85 + 0.08 * w.storm));
    this.fill.intensity = t.fill * (gfx.fill + (1 - gfx.fill) * Math.min(1, t.night * 1.5)) * (1 - under * (0.2 + 0.22 * w.storm)) + flash * under * 1.6;
    this.deck.visible = w.cover > 0.01;
    this.deck.material.opacity = w.cover;
    this.deck.position.set(Math.round(camera.position.x / DECK_TILE) * DECK_TILE, this.deckY, Math.round(camera.position.z / DECK_TILE) * DECK_TILE);
    this.deck.material.color.set(y > this.deckY ? t.cloud : t.grey).multiplyScalar(y > this.deckY ? 0.9 : 0.95 * w.dim).addScalar(flash * 0.3);
    this.clouds.uniforms.haze.value.copy(scene.fog.color);
    this.clouds.uniforms.fog.value.set(scene.fog.near, Math.max(scene.fog.far, this.clouds.span * (1 - under) * 0.55));
    this.clouds.mesh.visible = w.cover < 0.6 || y < this.deckY;
    this.tower.update(camera, t, w.storm, dt);
    return strike;
  }

  // `craft` supplies speed for the rain and gear position for the landing lights. Returns the
  // distance of a new lightning strike, or 0.
  weatherStep(camera, craft, follow, dt) {
    const strike = this.#air(camera, dt), { x, y, z } = craft.pos, e = craft.euler;
    this.rain.update(camera, follow ? craft.vel : STILL, this.wet, 0.3 + 0.62 * (1 - this.time.night), dt);
    const fx = -Math.sin(e.y), fz = -Math.cos(e.y);
    this.lamp.intensity = craft.gearPos > 0.9 && craft.agl < 700 ? 260 * night.value : 0;
    // Ahead of the nose, so it never lights the flight deck from inside.
    const nose = craft.type.length / 2 + 1;
    this.lamp.position.set(x + fx * nose, y, z + fz * nose);
    this.lamp.target.position.set(x + fx * 100, y - 11 + Math.sin(e.x) * 60, z + fz * 100);
    return strike;
  }

  setScenery(scenery) {
    if (this.scenery) {
      this.scene.remove(this.scenery.group);
      this.scenery.dispose();
    }
    this.scenery = scenery;
    this.scene.add(scenery.group);
    this.deckY = undefined;
    this.grass.clear();
    this.clouds.base = scenery.cloudBase;
    this.clouds.wait = 0;
  }

  shiftClouds(dx, dz) { this.clouds.shift(dx, dz); this.grass.clear(); }

  update(plane, camera, budget) {
    this.scenery.update(plane, camera, budget);
    this.sky.position.copy(camera.position);
    this.sun.position.copy(plane).addScaledVector(this.sunDir, 500);
    this.sun.target.position.copy(plane);
    this.clouds.update(plane, camera.position);
    this.grass.update(camera.position, this.scenery);
  }
}
