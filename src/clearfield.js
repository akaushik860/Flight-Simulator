// The invented offline airport, exposed through the same interface as real ones.
import * as T from './terrain.js';
import { makeRunway, runwayAt } from './runway.js';

const airport = { code: 'CLEARFIELD', name: 'Clearfield', elev: T.FIELD_ELEV, x: 0, z: 0 };
const L = T.RUNWAY.halfLength;
airport.runways = [makeRunway(airport,
  { ident: '36', x: 0, z: L, elev: T.FIELD_ELEV }, { ident: '18', x: 0, z: -L, elev: T.FIELD_ELEV }, 46)];

export const clearfield = {
  airport,
  airports: [airport],
  runways: airport.runways,
  groundHeight: T.groundHeight,
  isWater: T.isWater,
  runwayAt: (x, z) => runwayAt(airport.runways, x, z),
  isPaved: (x, z) => x > 0 && x < 362 && Math.abs(z) < L &&
    (Math.abs(x - 180) < 14 || (x > 194 && Math.abs(z) < 330) ||
     (x < 194 && [-1470, 0, 1470].some((t) => Math.abs(z - t) < 16))),
  hitsBuilding: (x, y, z) => T.BUILDINGS.some((b) =>
    Math.abs(x - b.x) < b.w / 2 + 10 && Math.abs(z - b.z) < b.d / 2 + 10 && y < T.FIELD_ELEV + b.h + 2),
  approachDistance: () => 9000,
};
