// Weather that changes during a flight: showers and thunderstorms with a place on the map, so they can
// be seen from afar, warned about, flown around or flown through.
import { mixWeather } from './conditions.js';

export const WARN = 40000;                 // the crew speaks up this far from a storm, m
const CORE = 3000, EDGE = 8500;            // full storm inside, clear air outside
export const ROOM = 20500, AROUND = 9800;  // distance needed before a storm to go around it, and how far to the side
const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Sky {
  constructor() { this.start({}); }

  // Decides the weather of one flight: a third each clear, showers and storm. `skilled` players have
  // landed safely before; only they meet rain on the way down to a runway.
  start({ route = null, approach = false, skilled = false, pr = null, random = Math.random, kind }) {
    const roll = random();
    this.kind = kind ?? (roll < 1 / 3 ? 'storm' : roll < 2 / 3 ? 'rain' : 'clear');
    this.random = random;
    this.cells = [];
    this.base = 0;
    this.pending = false;
    this.storm = null;
    this.outcome = null;
    this.peak = 0;
    this.least = Infinity;
    this.wait = 0;
    if (approach) this.base = skilled && this.kind === 'rain' ? 0.9 : 0;
    else if (!route) this.pending = this.kind !== 'clear';
    else {
      const { total } = route;
      if (this.kind === 'storm' && total < 94000) this.kind = 'rain';
      if (this.kind === 'storm') this.#onRoute(route, pr, 52000 + random() * (Math.min(80000, total - 42000) - 52000), 'storm', CORE, EDGE);
      if (this.kind === 'rain') {
        const s = total * 0.45, edge = Math.min(13000, total - 20000 - s);
        if (edge > 3000) this.#onRoute(route, pr, s, 'rain', edge * 0.4, edge);
      }
      if (skilled && this.kind !== 'clear' && random() < 0.5) this.#onRoute(route, pr, total, 'rain', 14000, 22000);
    }
  }

  #onRoute(route, pr, s, kind, core, edge) {
    const { x, z } = route.at(s, pr);
    this.#add(x, z, pr, kind, core, edge).s = s;
  }

  // Kept as latitude and longitude, because the origin of the scenery moves on long flights.
  #add(x, z, pr, kind, core, edge) {
    const cell = { kind, core, edge, ...(pr ? pr.toLatLon(x, z) : { x, z }) };
    this.cells.push(cell);
    return cell;
  }

  // After skipping to the arrival the storm is left behind, but a shower still shows the weather.
  skip(route, pr) {
    this.cells = this.cells.filter((c) => c.s === route.total);
    this.storm = null;
    this.outcome = 'skipped';
    if (this.kind !== 'clear') this.#onRoute(route, pr, route.total - 20000, 'rain', 2500, 6000);
  }

  // Returns the weather at the aircraft.
  step(dt, craft, pr) {
    const { x, z } = craft.pos;
    if (this.pending && craft.hasFlown && craft.agl > 250 && (this.wait += dt) > 15) {
      this.pending = false;
      const far = this.kind === 'storm' ? 26000 : 15000, side = (this.random() - 0.5) * 3000, { y } = craft.euler;
      this.#add(x - Math.sin(y) * far + Math.cos(y) * side, z - Math.cos(y) * far - Math.sin(y) * side, pr, this.kind, ...(this.kind === 'storm' ? [CORE, EDGE] : [5000, 12000]));
    }
    let wet = this.base, rage = 0;
    for (const c of this.cells) {
      const p = pr && c.lat !== undefined ? pr.toXZ(c.lat, c.lon) : c;
      c.at = { x: p.x, z: p.z };
      const d = Math.hypot(p.x - x, p.z - z), k = 1 - smooth(c.core, c.edge, d);
      c.far = d;
      wet = Math.max(wet, k);
      if (c.kind !== 'storm') continue;
      rage = Math.max(rage, k);
      this.storm = { d, k, at: c.at, s: c.s };
      this.peak = Math.max(this.peak, k);
      this.least = Math.min(this.least, d);
      // Behind the aircraft now: was it flown through or around?
      if (!this.outcome && this.least < 22000 && d > this.least + 3000 && k < 0.15) this.outcome = this.peak > 0.6 ? 'through' : 'around';
    }
    return mixWeather(wet, rage, this.cells.length > 0);
  }

  // Weather close enough that time must not run too fast.
  get near() { return this.cells.some((c) => c.far < 30000); }

  // A storm the crew should talk about.
  get ahead() { return this.storm && !this.outcome && this.storm.d < WARN ? this.storm : null; }
}
