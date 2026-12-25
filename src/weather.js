// Rain streaks, the cloud layer they fall from, and lightning.
import * as THREE from 'three';
import { puffs, tileNoise } from './clouds.js';
import { hash } from './terrain.js';

const BOX = 48, DROPS = 9000;

export class Rain {
  constructor() {
    // Each drop is a thin strip facing the camera, because plain lines are only one pixel wide.
    const seed = new Float32Array(DROPS * 12), end = new Float32Array(DROPS * 8), idx = [];
    for (let i = 0; i < DROPS; i++) {
      const s = [Math.random(), Math.random(), Math.random()], o = i * 4;
      for (let k = 0; k < 4; k++) { seed.set(s, (o + k) * 3); end.set([k >> 1, (k & 1) * 2 - 1], (o + k) * 2); }
      idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(seed, 3));
    g.setAttribute('end', new THREE.BufferAttribute(end, 2));
    g.setIndex(idx);
    this.uniforms = { shift: { value: new THREE.Vector3() }, streak: { value: new THREE.Vector3() }, eye: { value: new THREE.Vector3() }, tint: { value: new THREE.Color() }, alpha: { value: 0 } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `#include <common>
        #include <logdepthbuf_pars_vertex>
        uniform vec3 shift, streak, eye; attribute vec2 end; varying float vFade;
        void main(){ vec3 p = mod(position * ${BOX}. + shift, ${BOX}.) - ${BOX / 2}.;
          vFade = (1. - smoothstep(12., ${BOX / 2}., length(p))) * smoothstep(3.5, 6., length(p)) * mix(.2, 1., end.x);
          vec3 q = p + streak * end.x, side = normalize(cross(streak, q) + 1e-5);
          gl_Position = projectionMatrix * viewMatrix * vec4(eye + q + side * end.y * (.006 + length(q) * .0014), 1.);
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `#include <logdepthbuf_pars_fragment>
        uniform vec3 tint; uniform float alpha; varying float vFade;
        void main(){
          #include <logdepthbuf_fragment>
          gl_FragColor = vec4(tint, alpha * vFade); }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
    this.fall = new THREE.Vector3();
  }

  // `moving` is the camera's own velocity.
  update(camera, moving, amount, bright, dt) {
    this.mesh.visible = amount > 0.02;
    if (!this.mesh.visible) return;
    const u = this.uniforms, f = this.fall.set(2.5, -10, 1).sub(moving);
    u.shift.value.addScaledVector(f, dt);
    for (const k of ['x', 'y', 'z']) u.shift.value[k] = ((u.shift.value[k] % BOX) + BOX) % BOX;
    u.streak.value.copy(f).multiplyScalar(Math.min(0.07, 3 / f.length()));
    u.eye.value.copy(camera.position);
    u.alpha.value = 0.16 + 0.3 * amount;
    u.tint.value.setScalar(bright);
  }
}

// The closed cloud layer. Two sizes of the same bumpy picture move against each other so it never looks
// tiled, and the side of each bump away from the sun is darker.
export function cloudDeck(sun) {
  const N = 256, h = tileNoise(N, 5, 6, 9), data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) { data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = Math.min(1, Math.max(0, (h[i] - 0.25) * 2)) * 255; data[i * 4 + 3] = 255; }
  const map = new THREE.DataTexture(data, N, N);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(24, 24);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;
  const material = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, transparent: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSun = { value: sun };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_pars_fragment>', `#include <map_pars_fragment>
        uniform vec3 uSun;
        float bump(vec2 p){ return texture2D(map, p).r * .6 + texture2D(map, p.yx * 3. + .37).r * .28 + texture2D(map, p * 9. + .11).r * .12; }`)
      .replace('#include <map_fragment>', `float b0 = bump(vMapUv), b1 = bump(vMapUv + vec2(uSun.x, -uSun.z) * .012);
        diffuseColor.rgb *= clamp(.58 + b0 * .42 + (b0 - b1) * 1.5, .35, 1.15);`);
  };
  const m = new THREE.Mesh(new THREE.PlaneGeometry(240000, 240000).rotateX(-Math.PI / 2), material);
  m.frustumCulled = false;
  m.renderOrder = -1;
  return m;
}
export const DECK_TILE = 10000;

// A thunderstorm seen from outside: a dark tower with a flat top, lit from within by lightning.
export class StormCloud {
  constructor() {
    // The same puffs as the small clouds, lit from above.
    const from = puffs().image, half = from.width / 2, maps = [0, 1, 2, 3].map((k) => {
      const data = new Uint8Array(half * half * 4);
      for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
        const i = ((y + (k >> 1) * half) * from.width + x + (k & 1) * half) * 4, o = (y * half + x) * 4;
        data[o] = data[o + 1] = data[o + 2] = 130 + from.data[i + 1] * 0.49;
        data[o + 3] = from.data[i + 3];
      }
      const map = new THREE.DataTexture(data, half, half);
      map.magFilter = THREE.LinearFilter;
      map.minFilter = THREE.LinearMipmapLinearFilter;
      map.generateMipmaps = map.needsUpdate = true;
      return map;
    });
    this.group = new THREE.Group();
    this.group.visible = false;
    for (let i = 0; i < 34; i++) {
      const h = i / 33, top = h > 0.8, wide = top ? 6200 : 3600 - 900 * h, a = i * 2.4;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: maps[i % 4], depthWrite: false, transparent: true, fog: false }));
      s.position.set(Math.cos(a) * wide * (0.2 + 0.75 * ((i * 0.618) % 1)), 900 + h * 8200, Math.sin(a) * wide * (0.2 + 0.75 * ((i * 0.382) % 1)));
      s.scale.set(top ? 8200 : 5200, top ? 2300 : 3600, 1);
      s.userData.shade = 0.42 + 0.95 * h * h;
      s.material.rotation = (hash(i, 5) - 0.5) * 0.7;
      this.group.add(s);
    }
    this.spot = 0;
    this.dark = new THREE.Color();
    this.pale = new THREE.Color();
    this.flash = 0;
    this.wait = 3;
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // `at` is the storm's place in the scenery and its ground height, or null.
  place(at, ground = 0) {
    this.group.visible = !!at;
    if (at) this.group.position.set(at.x, ground, at.z);
  }

  // `inside` is how deep the aircraft is in the storm: the tower gives way to grey air.
  update(camera, time, inside, dt) {
    if (!this.group.visible) return;
    this.flash *= Math.exp(-dt * 6);
    if ((this.wait -= dt) < 0) { this.wait = 1.5 + Math.random() * 5; this.flash = this.calm ? 0.15 : 0.9; this.spot = Math.floor(Math.random() * 26); }
    // Dark below and paler at the top, in the colours of the hour, with some haze from the distance.
    this.dark.set(time.under);
    this.pale.set(time.haze);
    this.group.children.forEach((s, i) => {
      const lit = Math.max(0, 1 - Math.abs(i - this.spot) / 6) * this.flash;
      s.material.color.copy(this.dark).multiplyScalar(s.userData.shade).lerp(this.pale, 0.16);
      s.material.color.r += lit * 0.9; s.material.color.g += lit * 0.92; s.material.color.b += lit;
      s.material.opacity = 0.9 * Math.max(0, 1 - inside * 2.5);
    });
  }
}

export class Lightning {
  constructor() {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0xdfe8ff, fog: false, transparent: true, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.flash = 0;
    this.wait = 4;
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // Returns the distance of a new strike in metres, or 0.
  update(camera, top, amount, dt) {
    this.flash *= Math.exp(-dt * 5);
    this.mesh.material.opacity = Math.min(1, this.flash * 1.6);
    this.mesh.visible = this.flash > 0.03;
    if (amount < 0.1) return 0;
    this.wait -= dt * amount;
    if (this.wait > 0) return 0;
    this.wait = 5 + Math.random() * 9;
    const dist = 1500 + Math.random() * 7000;
    this.flash = this.calm ? 0.15 : 1 - dist / 14000;
    if (camera.position.y < top) this.#bolt(camera, top, dist);
    else this.mesh.geometry.setIndex([]);
    return dist;
  }

  #bolt(camera, top, dist) {
    const view = camera.getWorldDirection(new THREE.Vector3());
    const a = Math.atan2(view.z, view.x) + (Math.random() - 0.5) * 1.3, side = [-Math.sin(a), Math.cos(a)];
    const x = camera.position.x + Math.cos(a) * dist, z = camera.position.z + Math.sin(a) * dist, pos = [], idx = [];
    const run = (off, y, end, wide) => {
      const step = (y - end) / 16;
      for (let i = 0; i <= 16; i++) {
        const w = wide * (1 - i / 24), o = pos.length / 3;
        pos.push(x + side[0] * (off - w), y - i * step, z + side[1] * (off - w), x + side[0] * (off + w), y - i * step, z + side[1] * (off + w));
        if (i) idx.push(o - 2, o - 1, o, o - 1, o + 1, o);
        if (wide > 5 && i > 3 && i < 13 && Math.random() < 0.22) run(off, y - i * step, y - i * step - step * 5, wide * 0.4);
        off += (Math.random() - 0.5) * step * 1.5;
      }
    };
    run(0, top, top - 2400, dist * 0.0018);
    const g = this.mesh.geometry;
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
  }
}
