// The route drawn in the sky: gates to fly through, a guide strip and a destination beacon.
import * as THREE from 'three';

const GATES = 14, STRIP = 110, WIDE = 170, HIGH = 95;

function gateGeometry() {
  const t = 5, parts = [[WIDE, t, 0, HIGH / 2], [WIDE, t, 0, -HIGH / 2], [t, HIGH + t, WIDE / 2, 0], [t, HIGH + t, -WIDE / 2, 0]];
  const pos = [], idx = [];
  for (const [w, h, x, y] of parts) {
    const g = new THREE.BoxGeometry(w, h, t).translate(x, y, 0), o = pos.length / 3;
    pos.push(...g.attributes.position.array);
    idx.push(...Array.from(g.index.array, (i) => i + o));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

function chevrons() {
  const cv = document.createElement('canvas');
  cv.width = 64; cv.height = 128;
  const g = cv.getContext('2d');
  g.fillStyle = 'rgba(60,220,255,.28)'; g.fillRect(0, 0, 64, 128);
  g.strokeStyle = 'rgba(225,250,255,.95)'; g.lineWidth = 13;
  g.beginPath(); g.moveTo(4, 84); g.lineTo(32, 44); g.lineTo(60, 84); g.stroke();
  const t = new THREE.CanvasTexture(cv);
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Pathway {
  constructor() {
    this.group = new THREE.Group();
    this.group.visible = false;
    const flat = { transparent: true, fog: false, toneMapped: false, depthWrite: false };
    this.gates = new THREE.InstancedMesh(gateGeometry(), new THREE.MeshBasicMaterial({ ...flat, opacity: 0.9 }), GATES);
    this.gates.frustumCulled = false;
    this.gates.renderOrder = 6;

    const g = new THREE.BufferGeometry(), idx = [];
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(STRIP * 6), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(STRIP * 4), 2).setUsage(THREE.DynamicDrawUsage));
    for (let i = 0; i < STRIP - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setIndex(idx);
    this.strip = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ ...flat, map: chevrons(), side: THREE.DoubleSide }));
    this.strip.frustumCulled = false;
    this.strip.renderOrder = 5;

    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 20, 1, true).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ ...flat, color: 0xff63e6, opacity: 0.32, side: THREE.DoubleSide }));
    this.beam.renderOrder = 4;
    this.canvas = document.createElement('canvas');
    this.canvas.width = 512; this.canvas.height = 128;
    this.label = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(this.canvas), ...flat, depthTest: false, sizeAttenuation: false }));
    this.label.material.map.colorSpace = THREE.SRGBColorSpace;
    this.label.scale.set(0.24, 0.06, 1);
    this.label.renderOrder = 8;
    this.group.add(this.gates, this.strip, this.beam, this.label);
    this.dummy = new THREE.Object3D();
    this.near = new THREE.Color(0xffd23c);
    this.far = new THREE.Color(0x35dcff);
  }

  setRoute(route) {
    this.route = route;
    this.group.visible = !!route;
    this.text = '';
  }

  update(craft, at, pr) {
    if (!this.route || !at) return;
    const { route, dummy } = this, fast = craft.speed > 170, gap = fast ? 2000 : 1000;
    const lead = 120, first = Math.ceil((at.s + lead) / gap);
    const base = route.points[0].h, end = route.end.aim.elev;
    let n = 0;
    for (let i = first; n < GATES; i++) {
      const s = i * gap;
      if (s > route.total - 900) break;
      const p = route.at(s, pr);
      // No gates on or just above the runways.
      if (p.h < (s < route.total / 2 ? base : end) + 48) { if (s > at.s + gap * 40) break; continue; }
      dummy.position.set(p.x, p.h + 3.4, p.z);
      dummy.rotation.set(0, -p.th - Math.PI / 2, 0);
      dummy.scale.setScalar(p.h - end < 330 && s > route.total / 2 ? 0.55 : 1);
      dummy.updateMatrix();
      this.gates.setMatrixAt(n, dummy.matrix);
      this.gates.setColorAt(n, n ? this.far : this.near);
      n++;
    }
    this.gates.count = n;
    this.gates.instanceMatrix.needsUpdate = true;
    if (this.gates.instanceColor) this.gates.instanceColor.needsUpdate = true;

    const pos = this.strip.geometry.attributes.position, uv = this.strip.geometry.attributes.uv;
    const reach = fast ? 26000 : 13000;
    for (let i = 0; i < STRIP; i++) {
      // Points crowd together near the aircraft, where the bend shows most.
      const s = Math.min(route.total, at.s + 60 + reach * (i / (STRIP - 1)) ** 1.6), p = route.at(s, pr);
      const w = 13, y = p.h - 16, side = [-Math.sin(p.th) * w, Math.cos(p.th) * w];
      // Below the ground at the runway, so it only appears once the path climbs away.
      pos.setXYZ(i * 2, p.x - side[0], y, p.z - side[1]);
      pos.setXYZ(i * 2 + 1, p.x + side[0], y, p.z + side[1]);
      uv.setXY(i * 2, 0, s / 90 % 1000);
      uv.setXY(i * 2 + 1, 1, s / 90 % 1000);
    }
    // Keep the pattern continuous where it wraps.
    for (let i = 1; i < STRIP; i++) if (uv.getY(i * 2) < uv.getY(i * 2 - 2)) for (const k of [0, 1]) uv.setY(i * 2 + k, uv.getY(i * 2 + k) + 1000);
    pos.needsUpdate = uv.needsUpdate = true;

    const b = route.xz({ u: route.prB.u0, v: route.prB.v0 }, pr), d = Math.hypot(b.x - craft.pos.x, b.z - craft.pos.z);
    this.beam.visible = this.label.visible = d < 85000;
    if (this.beam.visible) {
      const r = Math.max(18, d * 0.0022);
      this.beam.position.set(b.x, end, b.z);
      this.beam.scale.set(r, Math.max(900, d * 0.07), r);
      this.beam.material.opacity = Math.min(0.34, d / 14000);
      this.label.position.set(b.x, end + Math.max(900, d * 0.07) * 1.04, b.z);
      const text = `${route.to[3] || route.to[0]}  ${(d / 1852).toFixed(d < 18520 ? 1 : 0)} NM`;
      if (text !== this.text) {
        this.text = text;
        const g = this.canvas.getContext('2d');
        g.clearRect(0, 0, 512, 128);
        g.font = '600 46px "Avenir Next", "Segoe UI", sans-serif';
        const w = Math.min(500, g.measureText(text).width + 44);
        g.fillStyle = 'rgba(12,19,24,.85)'; g.beginPath(); g.roundRect(256 - w / 2, 24, w, 80, 12); g.fill();
        g.fillStyle = '#ff9bef'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 66, 480);
        this.label.material.map.needsUpdate = true;
      }
    }
  }
}
