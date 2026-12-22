// Saves OpenStreetMap layouts of the featured airports into src/data/layouts.json.
// Usage: node tools/layouts.mjs [codes...]   Airports already saved are skipped.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { compact, layoutQuery, OSM_URL } from '../src/osm.js';

const file = new URL('../src/data/layouts.json', import.meta.url);
const rows = JSON.parse(readFileSync(new URL('../src/data/airports.json', import.meta.url)));
const saved = existsSync(file) ? JSON.parse(readFileSync(file)) : {};
const codes = process.argv.length > 2 ? process.argv.slice(2) : ['LOWI', 'VABB', 'KSFO', 'NZQN', 'EGLL'];
const wait = (s) => new Promise((ok) => setTimeout(ok, s * 1000));

for (const code of codes) {
  if (saved[code]) continue;
  const r = rows.find((a) => a[0] === code);
  for (let i = 0; i < 6; i++) {
    await wait(i ? 25 : 8);
    try {
      const res = await fetch(OSM_URL, {
        method: 'POST', headers: { 'User-Agent': 'flight-sim-prototype/0.2' },
        body: new URLSearchParams({ data: layoutQuery({ lat: r[5], lon: r[6] }, 4200) }), signal: AbortSignal.timeout(40000),
      });
      if (!res.ok) throw new Error(res.status);
      const items = compact((await res.json()).elements);
      if (!items.length) throw new Error('empty answer');
      saved[code] = items;
      writeFileSync(file, JSON.stringify(saved));
      console.log(code, items.length, 'items');
      break;
    } catch (e) { console.log(code, 'try', i + 1, e.message); }
  }
}
console.log('saved:', Object.keys(saved).join(' '));
