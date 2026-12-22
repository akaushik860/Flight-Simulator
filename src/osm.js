// OpenStreetMap airport layouts: query and conversion to a compact form.
// Data is (c) OpenStreetMap contributors, ODbL.
export const OSM_URL = 'https://overpass-api.de/api/interpreter';

// A bounding box is far cheaper for the server than a radius search.
export function layoutQuery({ lat, lon }, radius) {
  const dy = radius / 111195, dx = dy / Math.cos(lat * Math.PI / 180);
  const box = [lat - dy, lon - dx, lat + dy, lon + dx].map((v) => v.toFixed(5)).join(',');
  return `[out:json][timeout:25][bbox:${box}];(way[aeroway~"^(taxiway|taxilane|apron|terminal|hangar|control_tower|tower)$"];` +
    'relation[aeroway~"^(apron|terminal|hangar)$"];node[aeroway=control_tower];);out tags geom;';
}

// Joins the separate outer ways of a relation into closed rings.
function rings(members) {
  const left = members.filter((m) => m.role !== 'inner' && m.geometry?.length > 1).map((m) => m.geometry.map((p) => [p.lat, p.lon]));
  const same = (a, b) => a[0] === b[0] && a[1] === b[1], out = [];
  while (left.length) {
    const r = left.pop();
    for (let i = 0; i < left.length && !same(r[0], r.at(-1)); i++) {
      const s = left[i];
      if (same(s[0], r.at(-1))) r.push(...s.slice(1));
      else if (same(s.at(-1), r.at(-1))) r.push(...s.reverse().slice(1));
      else continue;
      left.splice(i, 1);
      i = -1;
    }
    if (r.length > 3 && same(r[0], r.at(-1))) out.push(r);
  }
  return out;
}

const num = (v) => { const n = parseFloat(v); return n > 0 ? n : 0; };

export function compact(elements) {
  const out = [];
  for (const e of elements) {
    const t = e.tags ?? {}, a = t.aeroway;
    const kind = a === 'taxilane' ? 'taxiway' : a === 'control_tower' || a === 'tower' || t.service === 'aircraft_control' ? 'tower' : a;
    const lines = e.type === 'node' ? [[[e.lat, e.lon]]] : e.type === 'relation' ? rings(e.members ?? []) : [(e.geometry ?? []).filter(Boolean).map((p) => [p.lat, p.lon])];
    const low = { terminal: 15, hangar: 13, tower: 40 }[kind];
    for (const line of lines) {
      if (!line.length) continue;
      const pts = line.map((p) => p.map((v) => +v.toFixed(6)));
      if (kind === 'taxiway') out.push({ kind, pts, width: Math.min(60, num(t.width) || (a === 'taxilane' ? 14 : 22)) });
      else if (kind === 'apron') out.push({ kind, pts });
      else if (low) out.push({ kind, pts: pts.length > 1 ? pts.slice(0, -1) : pts, height: Math.min(140, num(t.height) || num(t['building:levels']) * 4.2 || low) });
    }
  }
  return out;
}
