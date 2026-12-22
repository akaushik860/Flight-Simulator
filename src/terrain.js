// Procedural world. +X is east, -Z is north, Y is metres above sea level.
export const FIELD_ELEV = 12;
export const RUNWAY = { halfWidth: 23, halfLength: 1500, aim: 1200 };

const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function hash(x, z) {
  let n = Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

// Value noise in -1..1
export function noise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const fx = x - xi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}

// Raw height; negative values are sea bed.
export function terrainHeight(x, z) {
  const ax = Math.abs(x), az = Math.abs(z);
  const away = Math.max(smooth(1300, 4000, ax), smooth(3500, 6500, az));
  if (away === 0) return FIELD_ELEV;
  const hills = (noise(x / 1900, z / 1900) + 0.6) * 38 + noise(x / 700, z / 700) * 10;
  // Mountains stay clear of the approach corridor.
  const clear = Math.max(smooth(5000, 12000, ax), smooth(17000, 26000, az));
  const ridge = 1 - Math.abs(noise(x / 5200 + 9, z / 5200 - 4));
  const mountains = clear * ridge * ridge * (750 + 550 * noise(x / 2300, z / 2300));
  const coast = smooth(3800, 6500, -x + noise(z / 2600, 3) * 1300);
  const island = Math.max(0, noise(x / 4200 + 30, z / 4200)) * 260;
  const land = FIELD_ELEV + away * (hills + mountains);
  return land * (1 - coast) + coast * (island - 70);
}

export const isWater = (x, z) => terrainHeight(x, z) < 0;
export const groundHeight = (x, z) => Math.max(0, terrainHeight(x, z));
export const onRunway = (x, z) =>
  Math.abs(x) <= RUNWAY.halfWidth && Math.abs(z) <= RUNWAY.halfLength;

// Solid airport buildings: centre x, z, then width, depth, height.
export const BUILDINGS = [
  { kind: 'terminal', x: 390, z: 0, w: 55, d: 420, h: 17 },
  { kind: 'tower', x: 350, z: -330, w: 13, d: 13, h: 52 },
  { kind: 'hangar', x: 370, z: 420, w: 75, d: 85, h: 23 },
  { kind: 'hangar', x: 370, z: 540, w: 75, d: 85, h: 23 },
  { kind: 'hangar', x: 370, z: 660, w: 75, d: 85, h: 23 },
];
