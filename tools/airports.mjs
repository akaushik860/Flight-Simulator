// Builds src/data/airports.json from the public-domain OurAirports CSV files.
// Usage: node tools/airports.mjs <airports.csv> <runways.csv>
import { readFileSync, writeFileSync } from 'node:fs';

function parse(path) {
  const text = readFileSync(path, 'utf8'), rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift();
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const FT = 0.3048, RAD = Math.PI / 180, R = 6378137;
const num = (s) => (s === '' || Number.isNaN(+s) ? null : +s);
const round = (v, d) => (v === null ? null : +v.toFixed(d));
const SOFT = /TURF|GRASS|GRS|DIRT|GRAVEL|GRVL|GVL|SAND|WATER|SNOW|ICE|EARTH|CLAY|SOIL|LATERITE|CORAL|SHELL/i;

const byAirport = new Map();
let guessed = 0;
for (const r of parse(process.argv[3])) {
  if (r.closed === '1' || SOFT.test(r.surface) || !/^\d\d?[LRC]?$/.test(r.le_ident) || !/^\d\d?[LRC]?$/.test(r.he_ident)) continue;
  const length = num(r.length_ft);
  if (!length || length < 2500) continue;
  if (!byAirport.has(r.airport_ident)) byAirport.set(r.airport_ident, []);
  byAirport.get(r.airport_ident).push(r);
}

const out = [];
for (const a of parse(process.argv[2])) {
  if (!/^(large|medium)_airport$/.test(a.type)) continue;
  const list = byAirport.get(a.ident);
  if (!list || !list.some((r) => num(r.length_ft) >= 5000)) continue;
  const lat = +a.latitude_deg, lon = +a.longitude_deg, elev = (num(a.elevation_ft) ?? 0) * FT;
  // Antarctic runways are numbered from grid north, not true north.
  if (Math.abs(lat) > 80 || a.iso_country === 'AQ') continue;
  const runways = [];
  let unplaced = 0;
  for (const r of list) {
    const len = num(r.length_ft) * FT;
    let ends = [num(r.le_latitude_deg), num(r.le_longitude_deg), num(r.he_latitude_deg), num(r.he_longitude_deg)];
    if (ends.every((v) => v !== null)) {
      const dy = (ends[2] - ends[0]) * RAD * R, dx = (ends[3] - ends[1]) * RAD * R * Math.cos(lat * RAD);
      const surveyed = Math.hypot(dx, dy), far = Math.hypot(ends[0] - lat, (ends[1] - lon) * Math.cos(lat * RAD)) * RAD * R;
      const want = parseInt(r.le_ident, 10) * 10, got = Math.atan2(dx, dy) / RAD;
      const off = Math.abs(((got - want + 540) % 360) - 180);
      if (surveyed < len * 0.7 || surveyed > len * 1.35 || far > 8000 || off > 50) ends = [null];
    }
    if (ends.some((v) => v === null)) {
      // Without surveyed ends only one runway can be centred on the airport.
      if (unplaced++) continue;
      guessed++;
      const painted = parseInt(r.le_ident, 10) * 10, given = num(r.le_heading_degT);
      const agrees = given !== null && Math.abs(((given - painted + 540) % 360) - 180) < 50;
      const h = (agrees ? given : painted) * RAD;
      const dLat = Math.cos(h) * len / 2 / R / RAD, dLon = Math.sin(h) * len / 2 / R / RAD / Math.cos(lat * RAD);
      ends = [lat - dLat, lon - dLon, lat + dLat, lon + dLon];
    }
    const end = (v) => { const e = num(v); return e === null || Math.abs(e * FT - elev) > 120 ? elev : e * FT; };
    const width = Math.min(80, Math.max(18, (num(r.width_ft) || 148) * FT));
    const shift = (v) => { const d = (num(v) ?? 0) * FT; return d > 0 && d < len / 3 ? Math.round(d) : 0; };
    runways.push([r.le_ident, r.he_ident, ...ends.map((v) => round(v, 6)), round(end(r.le_elevation_ft), 1),
      round(end(r.he_elevation_ft), 1), Math.round(width), shift(r.le_displaced_threshold_ft), shift(r.he_displaced_threshold_ft)]);
  }
  if (!runways.length) continue;
  const code = a.icao_code || a.gps_code || a.ident;
  out.push([code, a.iata_code, a.name, a.municipality, a.iso_country, round(lat, 5), round(lon, 5), round(elev, 1),
    a.type === 'large_airport' ? 1 : 0, runways]);
}
out.sort((a, b) => b[8] - a[8] || (a[0] < b[0] ? -1 : 1));
writeFileSync(new URL('../src/data/airports.json', import.meta.url), JSON.stringify(out));
console.log(`${out.length} airports, ${out.reduce((n, a) => n + a[9].length, 0)} runways, ${guessed} placed from heading only`);
