// Runway geometry shared by the invented and the real airports.
const AIM = 300;

// Endpoints are the paved ends: `a` carries ident a.ident for take-offs from a towards b.
export function makeRunway(airport, a, b, width) {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const dx = (b.x - a.x) / len, dz = (b.z - a.z) / len;
  const rw = { airport, x: a.x, z: a.z, dx, dz, len, width, e1: a.elev, e2: b.elev, d1: a.displaced ?? 0, d2: b.displaced ?? 0 };
  const end = (p, s, disp) => {
    const ux = dx * s, uz = dz * s;
    const aim = disp + Math.min(AIM, len * 0.2);
    const at = s > 0 ? aim : len - aim;
    return {
      ident: p.ident, rw, x: p.x, z: p.z, dx: ux, dz: uz, displaced: disp,
      yaw: Math.atan2(-ux, -uz),
      aim: { x: p.x + ux * aim, z: p.z + uz * aim, elev: profile(rw, at) },
    };
  };
  rw.ends = [end(a, 1, rw.d1), end(b, -1, rw.d2)];
  return rw;
}

export const along = (rw, x, z) => (x - rw.x) * rw.dx + (z - rw.z) * rw.dz;
// Positive is right of centreline when looking from the first end to the second.
export const across = (rw, x, z) => -(x - rw.x) * rw.dz + (z - rw.z) * rw.dx;

export function profile(rw, s) {
  const t = Math.min(1, Math.max(0, s / rw.len));
  return rw.e1 + (rw.e2 - rw.e1) * t;
}

export function distanceTo(rw, x, z) {
  const s = along(rw, x, z), c = Math.max(0, Math.abs(across(rw, x, z)) - rw.width / 2);
  return Math.hypot(c, Math.max(0, -s, s - rw.len));
}

export const runwayAt = (list, x, z) => list.find((rw) => distanceTo(rw, x, z) === 0) ?? null;
