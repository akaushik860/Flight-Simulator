import { KT, FT, FPM, DEG, FLAPS } from './physics.js';

const FONT = '"SF Mono", Menlo, Consolas, monospace';
const W = 460, H = 230;

export class Hud {
  // `slim` makes the low, see-through version for phones.
  constructor(pfd, map, slim = false) {
    this.slim = slim;
    this.h = slim ? 140 : H;
    this.g = this.#fit(pfd, W, this.h);
    this.m = this.#fit(map, 170, this.h);
  }

  #fit(cv, w, h) {
    const r = Math.min(2, devicePixelRatio || 1) * 1.25;
    cv.width = w * r; cv.height = h * r;
    const g = cv.getContext('2d');
    g.scale(r, r);
    return g;
  }

  // nav: { route, at, guide, active } when guidance is available.
  // `cells` are the showers and storms on the weather radar.
  draw(a, nav, cells = []) {
    this.#pfd(a, nav);
    this.#map(a, nav, cells);
  }

  #pfd(a, nav) {
    const g = this.g, { slim } = this;
    g.clearRect(0, 0, W, this.h);
    if (!slim) { g.fillStyle = '#0c1318'; g.fillRect(0, 0, W, H); }
    const cx = 215, cy = slim ? 57 : 98, half = slim ? 54 : 88, ppd = 4.2, arc = half - 8;

    g.save();
    g.beginPath(); g.rect(cx - 115, cy - half, 230, half * 2); g.clip();
    g.translate(cx, cy); g.rotate(-a.bank); g.translate(0, a.pitch / DEG * ppd);
    g.globalAlpha = slim ? 0.5 : 1;
    g.fillStyle = '#2f7fc0'; g.fillRect(-400, -900, 800, 900);
    g.fillStyle = '#7d5a35'; g.fillRect(-400, 0, 800, 900);
    g.globalAlpha = 1;
    g.strokeStyle = g.fillStyle = '#fff'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(-400, 0); g.lineTo(400, 0); g.stroke();
    g.font = `10px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let p = -90; p <= 90; p += 5) {
      if (!p || Math.abs(p - a.pitch / DEG) > (slim ? 9 : 19)) continue;
      const w = p % 10 ? 14 : 30;
      g.beginPath(); g.moveTo(-w, -p * ppd); g.lineTo(w, -p * ppd); g.stroke();
      if (p % 10 === 0) { g.fillText(Math.abs(p), -w - 12, -p * ppd); g.fillText(Math.abs(p), w + 12, -p * ppd); }
    }
    g.restore();

    g.save(); g.translate(cx, cy);
    g.strokeStyle = '#fff'; g.lineWidth = 1.5;
    for (const b of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      g.save(); g.rotate(b * DEG); g.beginPath(); g.moveTo(0, -arc); g.lineTo(0, -arc - (b % 30 ? 4 : 7)); g.stroke(); g.restore();
    }
    g.rotate(-a.bank); g.fillStyle = '#ffd23c';
    g.beginPath(); g.moveTo(0, 1 - arc); g.lineTo(-5, 10 - arc); g.lineTo(5, 10 - arc); g.fill();
    g.restore();
    g.strokeStyle = '#ffd23c'; g.lineWidth = 3;
    g.beginPath();
    g.moveTo(cx - 48, cy); g.lineTo(cx - 20, cy); g.lineTo(cx - 20, cy + 7);
    g.moveTo(cx + 48, cy); g.lineTo(cx + 20, cy); g.lineTo(cx + 20, cy + 7);
    g.moveTo(cx - 2, cy); g.lineTo(cx + 2, cy); g.stroke();

    // Command bars: steer until they cross at the yellow centre mark.
    if (nav?.active && !a.onGround) {
      const lim = (v, m) => Math.max(-m, Math.min(m, v));
      g.strokeStyle = '#ff63e6'; g.lineWidth = 2.6;
      const y = cy - lim((nav.guide.pitch - a.pitch) / DEG * ppd, slim ? 40 : 60), x = cx + lim((nav.guide.bank - a.bank) / DEG * 2.2, 62);
      g.beginPath(); g.moveTo(cx - 42, y); g.lineTo(cx + 42, y); g.moveTo(x, cy - 42); g.lineTo(x, cy + 42); g.stroke();
    }

    const kt = a.ias * KT, alt = Math.max(0, a.pos.y - 3.4) * FT;
    this.#tape(4, 72, cy, half, kt, 10, 20, 2.3, 'SPD', a.stallWarn || kt > 340 ? '#ff5a4a' : '#fff', 1);
    this.#tape(346, 74, cy, half, alt, 100, 500, 0.23, 'ALT', '#fff', 0);

    if (nav?.active) {
      g.fillStyle = '#ff63e6';
      const bug = (edge, dir, v, now, px) => {
        const yy = cy - Math.max(-half + 4, Math.min(half - 4, (v - now) * px));
        g.beginPath(); g.moveTo(edge, yy); g.lineTo(edge + dir * 9, yy - 6); g.lineTo(edge + dir * 9, yy + 6); g.fill();
      };
      bug(76, 1, nav.guide.speed, kt, 2.3);
      if (nav.at) bug(346, -1, nav.at.h * FT, alt, 0.23);
    }

    if (a.wind.x || a.wind.z) {
      // Wind: strength, and an arrow for where it blows to as seen from the seat.
      const y = cy + half + (slim ? 25 : 29), to = Math.atan2(a.wind.x, -a.wind.z) + a.euler.y;
      g.fillStyle = '#7fd4e8'; g.font = `11px ${FONT}`; g.textAlign = 'left'; g.textBaseline = 'middle';
      g.fillText(`WIND ${Math.round(Math.hypot(a.wind.x, a.wind.z) * KT)}`, slim ? 4 : 10, y);
      g.save(); g.translate(slim ? 64 : 70, y); g.rotate(to); g.beginPath(); g.moveTo(0, -7); g.lineTo(5, 5); g.lineTo(0, 2); g.lineTo(-5, 5); g.fill(); g.restore();
    }

    // Vertical speed
    const vs = a.onGround ? 0 : a.vel.y * FPM;
    g.fillStyle = slim ? '#1a242b80' : '#1a242b'; g.fillRect(426, cy - half, 30, half * 2);
    g.strokeStyle = '#6d7d87'; g.lineWidth = 1;
    const vk = slim ? 23 : 38;
    for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(426, cy - i * vk); g.lineTo(433, cy - i * vk); g.stroke(); }
    const vy = cy - Math.max(-2.2, Math.min(2.2, vs / 1000)) * vk;
    g.strokeStyle = '#5dff8f'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(456, cy); g.lineTo(428, vy); g.stroke();
    g.fillStyle = '#5dff8f'; g.font = `10px ${FONT}`; g.textAlign = 'right'; g.textBaseline = 'middle';
    if (Math.abs(vs) > 100) g.fillText(Math.round(vs / 50) * 50, 457, vs > 0 ? cy - half + 7 : cy + half - 7);

    // Radio altitude
    if (!a.onGround && a.agl * FT < 2500) {
      g.font = `bold 15px ${FONT}`; g.textAlign = 'center';
      g.fillText(Math.max(0, Math.round(a.agl * FT)), cx, cy + (slim ? 32 : 60));
    }

    // Localizer and glideslope
    const guide = a.approachGuide();
    if (guide && !a.onGround) {
      const dot = slim ? 20 : 26;
      g.strokeStyle = '#fff'; g.lineWidth = 1.2;
      for (const o of [-2, -1, 1, 2]) {
        g.beginPath(); g.arc(cx + o * 26, cy + half - 8, 2.5, 0, 7); g.stroke();
        g.beginPath(); g.arc(cx + 104, cy + o * dot, 2.5, 0, 7); g.stroke();
      }
      g.fillStyle = '#ff63e6';
      const lim = (v) => Math.max(-2.4, Math.min(2.4, v));
      this.#diamond(cx - lim(guide.lateral / 1.2) * 26, cy + half - 8);
      this.#diamond(cx + 104, cy + lim(guide.vertical / 0.35) * dot);
      g.font = `11px ${FONT}`; g.textAlign = 'left';
      g.fillText(`RWY ${guide.runway}`, cx - 110, cy - half + 10);
      g.fillText(`${(guide.dist / 1852).toFixed(1)} NM`, cx - 110, cy - half + 24);
    }

    // Heading
    const hy = slim ? 124 : 206;
    g.save(); g.beginPath(); g.rect(cx - 115, hy - 14, 230, 32); g.clip();
    g.fillStyle = slim ? '#1a242b80' : '#1a242b'; g.fillRect(cx - 115, hy - 14, 230, 32);
    g.strokeStyle = g.fillStyle = '#d5dee4'; g.lineWidth = 1; g.font = `11px ${FONT}`; g.textAlign = 'center';
    const hd = a.heading;
    for (let d = Math.ceil((hd - 30) / 5) * 5; d <= hd + 30; d += 5) {
      const x = cx + (d - hd) * 4;
      g.beginPath(); g.moveTo(x, hy - 14); g.lineTo(x, hy - (d % 10 ? 10 : 7)); g.stroke();
      const n = (d + 360) % 360;
      if (d % 10 === 0) g.fillText({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[n] ?? n / 10, x, hy + 3);
    }
    g.restore();
    g.fillStyle = '#ffd23c'; g.beginPath(); g.moveTo(cx, hy - 12); g.lineTo(cx - 5, hy - 19); g.lineTo(cx + 5, hy - 19); g.fill();
  }

  #diamond(x, y) {
    const g = this.g;
    g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x + 5, y); g.lineTo(x, y + 6); g.lineTo(x - 5, y); g.fill();
  }

  #tape(x, w, cy, half, value, tick, label, px, name, color, left) {
    const g = this.g;
    g.save(); g.beginPath(); g.rect(x, cy - half, w, half * 2); g.clip();
    g.fillStyle = this.slim ? '#1a242b80' : '#1a242b'; g.fillRect(x, cy - half, w, half * 2);
    g.strokeStyle = '#8c9aa3'; g.fillStyle = '#c4ced5'; g.lineWidth = 1;
    g.font = `12px ${FONT}`; g.textBaseline = 'middle'; g.textAlign = left ? 'right' : 'left';
    const edge = left ? x + w : x, dir = left ? -1 : 1;
    for (let v = Math.max(0, Math.ceil((value - half / px) / tick) * tick); v <= value + half / px; v += tick) {
      const y = cy - (v - value) * px;
      g.beginPath(); g.moveTo(edge, y); g.lineTo(edge + dir * 7, y); g.stroke();
      if (v % label === 0) g.fillText(v, edge + dir * 12, y);
    }
    g.fillStyle = '#05090c'; g.strokeStyle = color; g.lineWidth = 1.5;
    g.fillRect(x + 2, cy - 13, w - 4, 26); g.strokeRect(x + 2, cy - 13, w - 4, 26);
    g.fillStyle = color; g.font = `bold 18px ${FONT}`; g.textAlign = 'center';
    g.fillText(Math.round(value), x + w / 2, cy + 1);
    g.restore();
    g.fillStyle = '#9fb0ba'; g.font = `11px ${FONT}`; g.textAlign = 'center';
    g.fillText(left ? `${name} kt` : `${name} ft`, x + w / 2, cy + half + 13);
  }

  #map(a, nav, cells) {
    const g = this.m, w = 170, { h, slim } = this, ox = w / 2, oy = slim ? 66 : 112;
    const { x: px, z: pz } = a.pos, list = a.env.airports;
    g.clearRect(0, 0, w, h);
    if (!slim) { g.fillStyle = '#0c1318'; g.fillRect(0, 0, w, h); }
    // Zoom so the nearest airport stays in view, out to 40 km.
    const near = nav?.route && nav.at.toGo < nav.route.total / 2 ? list.find((p) => p.code === nav.route.to[0]) ?? list[0] : list[0], d = near ? Math.hypot(px - near.x, pz - near.z) : Infinity;
    const range = [2500, 5000, 10000, 20000, 40000].find((r) => r > d * 1.1) ?? 40000;
    const k = (slim ? 58 : 95) / range, c = Math.cos(a.euler.y), s = Math.sin(a.euler.y);
    const at = (x, z) => [ox + ((x - px) * c - (z - pz) * s) * k, oy + ((x - px) * s + (z - pz) * c) * k];
    const line = (x1, z1, x2, z2) => { g.beginPath(); g.moveTo(...at(x1, z1)); g.lineTo(...at(x2, z2)); g.stroke(); };
    g.save(); g.beginPath(); g.rect(0, 0, w, h - 22); g.clip();
    g.font = `10px ${FONT}`; g.textAlign = 'left'; g.textBaseline = 'middle';
    if (nav?.route) {
      const { route, at: here } = nav, pr = a.env.pr;
      g.strokeStyle = '#35dcff'; g.lineWidth = 2.2; g.beginPath();
      const from = Math.max(0, here.s - range * 2), to = Math.min(route.total, here.s + range * 3), n = 90;
      for (let i = 0; i <= n; i++) { const p = route.at(from + (to - from) * i / n, pr); g.lineTo(...at(p.x, p.z)); }
      g.stroke();
    }
    // Weather radar: green for rain, yellow and red for a storm.
    for (const c of cells) {
      if (!c.at) continue;
      const [cx, cy] = at(c.at.x, c.at.z), rings = c.kind === 'storm' ? [[c.edge, '#3fae5a66'], [c.edge * 0.68, '#ffd23c77'], [c.core * 1.1, '#ff3b30aa']] : [[c.edge * 0.8, '#3fae5a55']];
      for (const [r, fill] of rings) { g.fillStyle = fill; g.beginPath(); g.arc(cx, cy, r * k, 0, 7); g.fill(); }
    }
    for (const ap of list) {
      if (Math.hypot(ap.x - px, ap.z - pz) > range * 1.7) continue;
      for (const rw of ap.runways) {
        if (ap === near) {
          g.strokeStyle = 'rgba(255,99,230,.75)'; g.lineWidth = 1.1; g.setLineDash([5, 4]);
          for (const e of rw.ends) line(e.x, e.z, e.x - e.dx * 15000, e.z - e.dz * 15000);
          g.setLineDash([]);
        }
        g.strokeStyle = '#fff'; g.lineWidth = Math.max(2.5, rw.width * k);
        line(rw.ends[0].x, rw.ends[0].z, rw.ends[1].x, rw.ends[1].z);
      }
      if (range >= 5000) {
        const [lx, ly] = at(ap.x, ap.z);
        g.fillStyle = '#7fd4e8'; g.fillText(ap.code, lx + 8, ly - 8);
      }
    }
    g.restore();
    g.fillStyle = '#ffd23c';
    g.beginPath(); g.moveTo(ox, oy - 8); g.lineTo(ox + 6, oy + 7); g.lineTo(ox, oy + 3); g.lineTo(ox - 6, oy + 7); g.fill();
    g.fillStyle = '#c4ced5'; g.font = `11px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.fillText(near ? `${near.code} ${(d / 1852).toFixed(1)} NM` : 'No airport within 24 NM', ox, h - 8);
  }
}

export const flapName = (i) => FLAPS[i].name;
