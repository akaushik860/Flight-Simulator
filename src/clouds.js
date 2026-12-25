// Heaped clouds made of many soft puffs, drawn in one go. Each puff is a flat picture that faces the camera
// but knows its own bulges, so the sun lights one side and leaves the other in shade.
import * as THREE from 'three';
import { hash } from './terrain.js';
import { gfx } from './graphics.js';

// Noise that repeats without seams, from 0 to 1.
export function tileNoise(size, cells, octaves, seed) {
  const out = new Float32Array(size * size);
  let total = 0;
  for (let o = 0, n = cells, w = 1; o < octaves; o++, n *= 2, w *= 0.5) {
    total += w;
    const at = (i, j) => hash((i % n) + seed * 31 + o * 97, (j % n) + seed * 17);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = x / size * n, v = y / size * n, i = Math.floor(u), j = Math.floor(v), s = (k) => k * k * (3 - 2 * k), a = s(u - i), b = s(v - j);
      out[y * size + x] += w * ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b);
    }
  }
  return out.map((v) => v / total);
}

// Four puffs in one picture: which way the surface faces in red and green, how much light gets through in
// blue, and how solid it is in alpha.
let atlas = null;
export function puffs() {
  if (atlas) return atlas;
  const P = 128, N = P * 2, data = new Uint8Array(N * N * 4), noise = tileNoise(P, 5, 5, 3), field = new Float32Array(P * P);
  for (let k = 0; k < 4; k++) {
    const balls = Array.from({ length: 34 }, (_, i) => {
      const a = hash(i, k * 7 + 1) * 6.283, r = Math.sqrt(hash(i, k * 7 + 2)) * 0.62, size = 0.36 - r * 0.24 + hash(i, k * 7 + 3) * 0.1;
      return [Math.cos(a) * r, Math.sin(a) * r * 0.86, size * size];
    });
    for (let y = 0; y < P; y++) for (let x = 0; x < P; x++) {
      // Pushing the picture about with noise turns round balls into curls.
      const n = noise[y * P + x] - 0.5, m = noise[((y + 47) % P) * P + (x + 71) % P] - 0.5;
      const u = (x + 0.5) / P * 2 - 1 + n * 0.34, v = (y + 0.5) / P * 2 - 1 + m * 0.34;
      let d = 0;
      for (const [bx, by, rr] of balls) { const q = 1 - ((u - bx) ** 2 + (v - by) ** 2) / rr; if (q > 0) d += q * q; }
      const px = (x + 0.5) / P * 2 - 1, py = (y + 0.5) / P * 2 - 1, edge = Math.min(1, Math.max(0, (1 - Math.hypot(px, py)) * 5));
      field[y * P + x] = Math.max(0, d + n * 1.5) * edge;
    }
    const lift = (x, y) => Math.sqrt(field[Math.min(P - 1, Math.max(0, y)) * P + Math.min(P - 1, Math.max(0, x))]);
    for (let y = 0; y < P; y++) for (let x = 0; x < P; x++) {
      const d = field[y * P + x], gx = (lift(x + 2, y) - lift(x - 2, y)) * 1.05, gy = (lift(x, y + 2) - lift(x, y - 2)) * 1.05, l = Math.hypot(gx, gy, 1);
      const o = ((y + (k >> 1) * P) * N + x + (k & 1) * P) * 4;
      data[o] = 127.5 - gx / l * 127; data[o + 1] = 127.5 - gy / l * 127; data[o + 2] = Math.exp(-d * 0.6) * 255; data[o + 3] = (1 - Math.exp(-d * 1.15)) * 255;
    }
  }
  atlas = new THREE.DataTexture(data, N, N);
  atlas.magFilter = THREE.LinearFilter;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.generateMipmaps = true;
  atlas.needsUpdate = true;
  return atlas;
}

export class Clouds {
  constructor() {
    this.uniforms = {
      map: { value: puffs() }, sun: { value: new THREE.Vector3(0, 1, 0) }, lit: { value: new THREE.Color() }, shade: { value: new THREE.Color() },
      rim: { value: new THREE.Color() }, haze: { value: new THREE.Color() }, fog: { value: new THREE.Vector2(1, 2) }, span: { value: 1 },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      vertexShader: `#include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec4 at, kind; varying vec2 vUv; varying vec3 vSide, vUp, vOut, vPos; varying vec4 vKind; varying float vFade; uniform float span;
        void main(){
          vec3 to = at.xyz - cameraPosition; float far = length(to); vOut = -to / far;
          vSide = normalize(cross(vec3(0., 1., 0.), vOut) + vec3(1e-4, 0., 0.)); vUp = cross(vOut, vSide);
          vec2 p = position.xy * 2.;
          vPos = at.xyz + (vSide * p.x + vUp * p.y * .8) * at.w;
          p.x *= kind.y; vSide *= kind.y;
          vUv = (p * .5 + .5) * .492 + .004 + .5 * vec2(mod(kind.x, 2.), floor(kind.x / 2.));
          vKind = kind;
          vFade = smoothstep(.1, .9, far / at.w) * (1. - smoothstep(.4, .49, length(to.xz) / span));
          gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.);
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `#include <logdepthbuf_pars_fragment>
        uniform sampler2D map; uniform vec3 sun, lit, shade, rim, haze; uniform vec2 fog;
        varying vec2 vUv; varying vec3 vSide, vUp, vOut, vPos; varying vec4 vKind; varying float vFade;
        void main(){
          #include <logdepthbuf_fragment>
          vec4 t = texture2D(map, vUv);
          float h = (vPos.y - vKind.z) / vKind.w;
          // Heaped clouds have a flat, dark base.
          float a = t.a * vFade * smoothstep(-.16, .14, h + (t.b - .5) * .12);
          if (a < .004) discard;
          vec2 n = t.rg * 2. - 1.;
          vec3 N = vSide * n.x + vUp * n.y + vOut * sqrt(max(0., 1. - dot(n, n)));
          float day = dot(N, sun) * .5 + .5, toward = max(dot(-vOut, sun), 0.);
          vec3 c = mix(shade, lit, smoothstep(.12, .98, day * .68 + clamp(h, 0., 1.) * .42));
          c += rim * (pow(toward, 6.) * (.12 + t.b * .38) + pow(toward, 40.) * .45);
          float d = length(cameraPosition - vPos), f = smoothstep(fog.x, fog.y, d);
          gl_FragColor = vec4(mix(c, haze, f), a * (1. - f * f * .85));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -0.5;
    this.base = 0;
    this.build();
  }

  // Heaps the puffs for the chosen graphics level: wide and flat below, narrower on top.
  build() {
    const { clouds, puffs: each, span } = gfx, list = this.list = [];
    this.uniforms.span.value = this.span = span;
    for (let i = 0; i < clouds; i++) {
      const size = 330 + hash(i, 4) ** 2 * 800, tall = size * (0.5 + hash(i, 6) * 0.75), long = 0.75 + hash(i, 7) * 0.9, turn = hash(i, 8) * 3.14, parts = [];
      for (let k = 0; k < each; k++) {
        const a = k * 2.4 + hash(i, k + 90), r = Math.sqrt((k + 0.4) / each), up = (1 - r) ** 0.8 * (0.25 + 0.75 * hash(i, k + 30)), wide = size * (0.72 - 0.26 * r) * (0.75 + 0.5 * hash(k, i)) * (each < 12 ? 1.15 : 1);
        const x = Math.cos(a) * r * size * 1.25 * long, z = Math.sin(a) * r * size * 0.9;
        parts.push([x * Math.cos(turn) - z * Math.sin(turn), wide * 0.24 + up * tall, x * Math.sin(turn) + z * Math.cos(turn), wide, Math.floor(hash(k, i + 7) * 4), hash(i + 3, k) < 0.5 ? -1 : 1]);
      }
      list.push({ x: (hash(i, 1) - 0.5) * span, y: 1500 + hash(i, 2) * 900, z: (hash(i, 3) - 0.5) * span, tall: tall + size * 0.45, parts });
    }
    this.mesh.geometry.dispose();
    const g = this.mesh.geometry = new THREE.InstancedBufferGeometry(), n = clouds * each;
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('at', this.at = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('kind', this.kind = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = n;
    this.wait = 0;
  }

  shift(dx, dz) { for (const c of this.list) { c.x += dx; c.z += dz; } this.wait = 0; }

  // Clouds that fall behind come back ahead, out of sight. Puffs are drawn from far to near, so they are put
  // in order again a few times a second.
  update(plane, eye) {
    if (this.wait-- > 0) return;
    this.wait = 8;
    const { span } = this, order = [];
    for (const c of this.list) {
      c.x -= Math.round((c.x - plane.x) / span) * span;
      c.z -= Math.round((c.z - plane.z) / span) * span;
      const y = c.y + this.base;
      for (const p of c.parts) order.push([(c.x + p[0] - eye.x) ** 2 + (y + p[1] - eye.y) ** 2 + (c.z + p[2] - eye.z) ** 2, c, p, y]);
    }
    order.sort((a, b) => b[0] - a[0]);
    order.forEach(([, c, p, y], i) => {
      this.at.setXYZW(i, c.x + p[0], y + p[1], c.z + p[2], p[3]);
      this.kind.setXYZW(i, p[4], p[5], y, c.tall);
    });
    this.at.needsUpdate = this.kind.needsUpdate = true;
  }
}
