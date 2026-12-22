// Rain streaks, the cloud layer they fall from, and lightning.
import * as THREE from 'three';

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

export function cloudDeck() {
  const cv = document.createElement('canvas'), N = 512;
  cv.width = cv.height = N;
  const g = cv.getContext('2d');
  g.fillStyle = '#c9ced3'; g.fillRect(0, 0, N, N);
  for (let i = 0; i < 420; i++) {
    const x = Math.random() * N, y = Math.random() * N, r = 14 + Math.random() * 62, v = Math.random() > 0.45 ? 255 : 150;
    // Drawn nine times so the pattern repeats without seams.
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      const s = g.createRadialGradient(x + ox, y + oy, 1, x + ox, y + oy, r);
      s.addColorStop(0, `rgba(${v},${v},${v},.22)`); s.addColorStop(1, `rgba(${v},${v},${v},0)`);
      g.fillStyle = s; g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    }
  }
  const map = new THREE.CanvasTexture(cv);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(24, 24);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(240000, 240000).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide }));
  m.frustumCulled = false;
  return m;
}
export const DECK_TILE = 10000;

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
    if (!amount) return 0;
    this.wait -= dt;
    if (this.wait > 0) return 0;
    this.wait = 5 + Math.random() * 9;
    const dist = 2500 + Math.random() * 6000;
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
