// Real-world ground: Web Mercator projection, elevation tiles and airport levelling.
import { makeRunway, runwayAt, distanceTo, along, profile } from './runway.js';

const R = 6378137, RAD = Math.PI / 180;
export const EARTH = 2 * Math.PI * R;
export const ELEV_MAX_ZOOM = 12;

// Metres around an origin. Mercator tiles stay square, true to scale near the origin.
export class Projection {
  constructor(lat, lon) { this.centre(lat, lon); }

  centre(lat, lon) {
    this.lat = lat;
    this.lon = lon;
    this.k = Math.cos(lat * RAD);
    this.span = EARTH * this.k;
    [this.u0, this.v0] = Projection.norm(lat, lon);
  }

  static norm(lat, lon) {
    return [(lon + 180) / 360, (1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2];
  }

  toXZ(lat, lon) {
    const [u, v] = Projection.norm(lat, lon);
    let du = u - this.u0;
    du -= Math.round(du);
    return { x: du * this.span, z: (v - this.v0) * this.span };
  }

  toLatLon(x, z) {
    const u = this.u0 + x / this.span, v = this.v0 + z / this.span;
    return { lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * v))) / RAD, lon: ((u * 360) % 360 + 360) % 360 - 180 };
  }

  tileBox(z, x, y) {
    const n = 2 ** z;
    return { x: (x / n - this.u0) * this.span, z: (y / n - this.v0) * this.span, size: this.span / n };
  }

  tileAt(z, px, pz) {
    const n = 2 ** z;
    return [Math.floor((this.u0 + px / this.span) * n), Math.floor((this.v0 + pz / this.span) * n)];
  }
}

// Decodes an 8-bit RGB(A) PNG directly. Reading heights through a canvas is unsafe:
// privacy settings in some browsers alter canvas pixels, and one step of red is 256 m.
export async function decodePng(buffer) {
  const data = new Uint8Array(buffer), view = new DataView(buffer);
  let w = 0, h = 0, bpp = 0;
  const parts = [];
  for (let p = 8; p < data.length;) {
    const len = view.getUint32(p), type = String.fromCharCode(...data.subarray(p + 4, p + 8));
    if (type === 'IHDR') {
      w = view.getUint32(p + 8); h = view.getUint32(p + 12);
      bpp = { 2: 3, 6: 4 }[data[p + 17]];
      if (data[p + 16] !== 8 || !bpp || data[p + 20]) throw new Error('Unsupported elevation tile');
    } else if (type === 'IDAT') parts.push(data.subarray(p + 8, p + 8 + len));
    p += len + 12;
  }
  const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const row = w * bpp, out = new Uint8Array(row * h);
  for (let y = 0, s = 0; y < h; y++) {
    const filter = raw[s++], o = y * row;
    for (let i = 0; i < row; i++, s++) {
      const a = i >= bpp ? out[o + i - bpp] : 0, b = y ? out[o + i - row] : 0, c = y && i >= bpp ? out[o + i - row - bpp] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const q = a + b - c, da = Math.abs(q - a), db = Math.abs(q - b), dc = Math.abs(q - c);
        add = da <= db && da <= dc ? a : db <= dc ? b : c;
      }
      out[o + i] = raw[s] + add;
    }
  }
  return { w, h, bpp, data: out };
}

export async function decodeElevation(buffer) {
  const { w, h, bpp, data } = await decodePng(buffer);
  const out = new Float32Array(w * h);
  for (let i = 0, p = 0; i < out.length; i++, p += bpp) out[i] = data[p] * 256 + data[p + 1] + data[p + 2] / 256 - 32768;
  return out;
}

export class Elevation {
  constructor(projection, fetchTile) {
    this.pr = projection;
    this.fetchTile = fetchTile;
    this.tiles = new Map();
    this.loading = new Map();
  }

  load(z, x, y) {
    const key = `${z}/${x}/${y}`;
    const have = this.tiles.get(key);
    if (have) {
      this.tiles.delete(key);
      this.tiles.set(key, have);
      return Promise.resolve();
    }
    if (!this.loading.has(key)) {
      const n = 2 ** z;
      this.loading.set(key, this.fetchTile(z, ((x % n) + n) % n, y).then((d) => {
        this.tiles.set(key, d);
        // Oldest first; tiles in use are re-inserted by load().
        while (this.tiles.size > 260) this.tiles.delete(this.tiles.keys().next().value);
      }).finally(() => this.loading.delete(key)));
    }
    return this.loading.get(key);
  }

  // Loads full detail around a point.
  loadAround(px, pz, radius) {
    const [x0, y0] = this.pr.tileAt(ELEV_MAX_ZOOM, px - radius, pz - radius);
    const [x1, y1] = this.pr.tileAt(ELEV_MAX_ZOOM, px + radius, pz + radius);
    const jobs = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push(this.load(ELEV_MAX_ZOOM, x, y));
    return Promise.all(jobs);
  }

  at(px, pz, maxZoom = ELEV_MAX_ZOOM) {
    const u = this.pr.u0 + px / this.pr.span, v = this.pr.v0 + pz / this.pr.span;
    for (let z = maxZoom; z >= 5; z--) {
      const n = 2 ** z, tx = Math.floor(u * n), ty = Math.floor(v * n);
      const d = this.tiles.get(`${z}/${tx}/${ty}`);
      if (!d) continue;
      const fx = Math.min(254.999, Math.max(0, (u * n - tx) * 256 - 0.5)), fy = Math.min(254.999, Math.max(0, (v * n - ty) * 256 - 0.5));
      const i = Math.floor(fx), j = Math.floor(fy), a = fx - i, b = fy - j, o = j * 256 + i;
      return (d[o] * (1 - a) + d[o + 1] * a) * (1 - b) + (d[o + 256] * (1 - a) + d[o + 257] * a) * b;
    }
    return null;
  }
}

const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Airport rows: code, iata, name, city, country, lat, lon, elevation, large, runways.
export class AirportIndex {
  constructor(rows) {
    this.rows = rows;
    this.grid = new Map();
    for (const r of rows) {
      const key = `${Math.floor(r[5])},${Math.floor(r[6])}`;
      if (!this.grid.has(key)) this.grid.set(key, []);
      this.grid.get(key).push(r);
    }
  }

  find(code) { return this.rows.find((r) => r[0] === code); }

  near(lat, lon, km) {
    const dLat = km / 111, dLon = Math.min(180, dLat / Math.max(0.1, Math.cos(lat * RAD))), out = [];
    for (let a = Math.floor(lat - dLat); a <= Math.floor(lat + dLat); a++) {
      for (let o = Math.floor(lon - dLon); o <= Math.floor(lon + dLon); o++) {
        out.push(...this.grid.get(`${a},${((o + 180) % 360 + 360) % 360 - 180}`) ?? []);
      }
    }
    return out;
  }

  search(text) {
    const q = fold(text.trim());
    if (!q) return [];
    const hits = [];
    for (const r of this.rows) {
      const name = fold(r[2]), city = fold(r[3]);
      let s = 0;
      if (fold(r[0]) === q || fold(r[1]) === q) s = 100;
      else if (city.startsWith(q)) s = 60;
      else if (name.startsWith(q)) s = 55;
      else if (` ${name} ${city}`.includes(` ${q}`)) s = 40;
      else if (fold(r[0]).startsWith(q)) s = 30;
      else if (q.length > 3 && name.includes(q)) s = 15;
      if (s) hits.push([s + r[8] * 20, r]);
    }
    return hits.sort((a, b) => b[0] - a[0]).slice(0, 7).map((h) => h[1]);
  }
}

const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function placeAirport(row, pr) {
  const [code, iata, name, city, country, lat, lon, elev, , list] = row;
  const a = { code, iata, name, city, country, lat, lon, elev, ...pr.toXZ(lat, lon) };
  a.runways = list.map(([i1, i2, la1, lo1, la2, lo2, e1, e2, width, d1, d2]) => makeRunway(a,
    { ident: i1, ...pr.toXZ(la1, lo1), elev: e1, displaced: d1 },
    { ident: i2, ...pr.toXZ(la2, lo2), elev: e2, displaced: d2 }, width));
  return a;
}

const CELL = 2000, LEVEL = 250, BLEND = 1400;
// Wheels rest on the drawn runway surface, which sits this far above the levelled ground.
export const SURFACE = 0.2;

const NEAR = [[0, 0], ...[25, 60].flatMap((d) => [[d, 0], [-d, 0], [0, d], [0, -d]])];

export class RealGround {
  constructor(index, row, fetchTile) {
    this.index = index;
    this.pr = new Projection(row[5], row[6]);
    this.elevation = new Elevation(this.pr, fetchTile);
    this.built = new Map();
    this.cells = new Map();
    this.layouts = new Map();
    this.useAirport(row);
    this.update(this.airport.x, this.airport.z);
  }

  #airport(row) {
    if (!this.built.has(row[0])) this.built.set(row[0], placeAirport(row, this.pr));
    return this.built.get(row[0]);
  }

  // Moves the origin, so distances stay true and positions precise on long flights.
  recentre(lat, lon) {
    this.pr.centre(lat, lon);
    this.built.clear();
    this.cells.clear();
    this.airport = this.#airport(this.row);
  }

  useAirport(row) {
    this.row = row;
    this.airport = this.#airport(row);
    this.belowSea = this.airport.elev < -8;
    this.fallback = this.airport.elev;
  }

  airportsNear(x, z, radius) {
    const { lat, lon } = this.pr.toLatLon(x, z);
    return this.index.near(lat, lon, radius / 1000 + 5).map((r) => this.#airport(r))
      .filter((a) => Math.hypot(a.x - x, a.z - z) < radius);
  }

  // Refreshes the airports used for guidance and the map.
  update(x, z) {
    this.airports = this.airportsNear(x, z, 45000)
      .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
    this.runways = this.airports.flatMap((a) => a.runways);
    // Used only where terrain has not arrived yet.
    this.fallback = this.airports[0]?.elev ?? this.fallback;
    if (this.cells.size > 4000) this.cells.clear();
  }

  #runwaysFor(x, z) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), key = cx * 100003 + cz;
    let list = this.cells.get(key);
    if (!list) {
      const mx = (cx + 0.5) * CELL, mz = (cz + 0.5) * CELL;
      list = this.airportsNear(mx, mz, 9000).flatMap((a) => a.runways)
        .filter((rw) => distanceTo(rw, mx, mz) < BLEND + CELL);
      this.cells.set(key, list);
    }
    return list;
  }

  // Terrain height, with the land around runways levelled to their published elevations.
  // Leaves the distance to the nearest runway in `this.nearest`.
  height(x, z, maxZoom) {
    let dem = this.elevation.at(x, z, maxZoom);
    this.raw = dem;
    if (dem === null) dem = this.fallback;
    else if (dem < 0 && !this.belowSea) dem = 0;
    let best = Infinity, sum = 0, weights = 0;
    for (const rw of this.#runwaysFor(x, z)) {
      const d = distanceTo(rw, x, z);
      if (d < best) best = d;
      const w = 1 / (d + 40) ** 2;
      sum += w * profile(rw, along(rw, x, z));
      weights += w;
    }
    this.nearest = best;
    if (best >= BLEND) return dem;
    const t = smooth(LEVEL, BLEND, best);
    return (sum / weights) * (1 - t) + dem * t;
  }

  groundHeight = (x, z) => this.height(x, z) + SURFACE;

  // The elevation data has false pits below sea level at some airports by the sea, such as Dubai, Doha and
  // Hong Kong. So paving, and the grass within 60 m of it, is never water.
  isWater = (x, z) => {
    this.height(x, z);
    if (this.belowSea || this.raw === null || this.raw > Math.min(0, this.airport.elev - 4) || this.nearest <= 300) return false;
    return !NEAR.some(([dx, dz]) => this.isPaved(x + dx, z + dz));
  };

  runwayAt = (x, z) => runwayAt(this.#runwaysFor(x, z), x, z);

  isPaved = (x, z) => {
    for (const l of this.layouts.values()) if (l.paved(x, z)) return true;
    return false;
  };

  // Inside an airport's fence.
  isFenced = (x, z) => {
    for (const l of this.layouts.values()) if (l.within?.(x, z)) return true;
    return false;
  };

  hitsBuilding = (x, y, z) => {
    for (const l of this.layouts.values()) if (l.hits(x, y, z)) return true;
    return false;
  };

  // Longest final approach, up to 9 km, whose 3 degree path clears the terrain.
  approachDistance = (end) => {
    let clear = 0;
    for (let d = 400; d <= 9000; d += 100) {
      const path = end.aim.elev + d * Math.tan(3 * RAD);
      const h = this.height(end.aim.x - end.dx * d, end.aim.z - end.dz * d);
      if (h > path - Math.min(40, d * 0.02)) break;
      clear = d;
    }
    return Math.max(2500, clear === 9000 ? 9000 : clear - 300);
  };
}
