// How the daily challenge is scored. The game and the leaderboard server both use this file, so a score
// is worked out the same way in both places and the game's own figure is never trusted.
// Each part takes points away from 100, with almost no margin, so there is always room to beat the leader; `most` is the largest value the game can produce.
const lose = (v, free, per, max) => Math.min(max, Math.max(0, (v - free) * per));
const near = (v) => (v < 10 ? v.toFixed(1) : `${Math.round(v)}`), m = (v) => `${near(v)} m`, ft = (v) => `${near(v)} ft`, s = (v) => `${v.toFixed(1)} s`, kt = (v) => `${near(v)} kt`;

export const PARTS = {
  landing: [
    { key: 'sink', name: 'Touchdown', most: 1477, cost: (v) => lose(v, 20, 0.13, 45), text: (v) => `${Math.round(v)} ft/min` },
    { key: 'aim', name: 'From the aiming point', most: 5000, cost: (v) => lose(v, 0, 0.06, 25), text: m },
    { key: 'off', name: 'From the centre line', most: 60, cost: (v) => lose(v, 0, 1.5, 20), text: m },
    { key: 'away', name: 'Stopped on the runway', most: 1, cost: (v) => (v ? 20 : 0), text: (v) => (v ? 'No' : 'Yes') },
  ],
  takeoff: [
    { key: 'off', name: 'From the centre line', most: 300, cost: (v) => lose(v, 0, 2.5, 25), text: m },
    { key: 'lift', name: 'Nose lifted, off by', most: 200, cost: (v) => lose(v, 1, 1.5, 20), text: kt },
    { key: 'pace', name: 'Climb speed, off by', most: 300, cost: (v) => lose(v, 0, 2, 25), text: kt },
    { key: 'side', name: 'Off course in the climb', most: 20000, cost: (v) => lose(v, 10, 0.12, 25), text: m },
    { key: 'gear', name: 'Gear up after', most: 999, cost: (v) => lose(v, 5, 1, 10), text: s },
  ],
  turbulence: [
    { key: 'high', name: 'Height, off by', most: 20000, cost: (v) => lose(v, 0, 0.4, 45), text: ft },
    { key: 'turn', name: 'Heading, off by', most: 180, cost: (v) => lose(v, 0, 5, 30), text: (v) => `${v.toFixed(1)}°` },
    { key: 'bank', name: 'Wings, off level by', most: 180, cost: (v) => lose(v, 0, 2, 20), text: (v) => `${v.toFixed(1)}°` },
    { key: 'pace', name: 'Speed, off by', most: 500, cost: (v) => lose(v, 0, 1.2, 20), text: kt },
  ],
  goaround: [
    { key: 'power', name: 'Full thrust after', most: 999, cost: (v) => lose(v, 1.5, 4, 20), text: s },
    { key: 'lost', name: 'Height lost', most: 2000, cost: (v) => lose(v, 40, 0.25, 25), text: ft },
    { key: 'pace', name: 'Climb speed, off by', most: 300, cost: (v) => lose(v, 0, 2, 25), text: kt },
    { key: 'side', name: 'Off course in the climb', most: 20000, cost: (v) => lose(v, 10, 0.12, 20), text: m },
    { key: 'gear', name: 'Gear up after', most: 999, cost: (v) => lose(v, 8, 1, 10), text: s },
    { key: 'touch', name: 'Touched the ground', most: 1, cost: (v) => (v ? 25 : 0), text: (v) => (v ? 'Yes' : 'No') },
  ],
};

// The figure shown beside a score, a whole number kept with it on the server.
const MAIN = { landing: 'sink', takeoff: 'side', turbulence: 'high', goaround: 'lost' };
export const detailText = (kind, v) => ({ takeoff: `${v} m off`, turbulence: `${v} ft off`, goaround: `${v} ft lost` })[kind] ?? `${v} ft/min`;

// Checks and scores the figures of one challenge: null when they are not possible. `place` sorts the board,
// lowest first, by the exact score, so equal scores on the screen are still ranked fairly.
export function scoreTask(kind, r) {
  const parts = PARTS[kind];
  if (!parts || !r || parts.some((p) => typeof r[p.key] !== 'number' || !(r[p.key] >= 0 && r[p.key] <= p.most))) return null;
  const exact = Math.max(0, 100 - parts.reduce((sum, p) => sum + p.cost(r[p.key]), 0));
  return { score: Math.floor(exact + 1e-9), place: Math.round((100 - exact) * 1e7), detail: Math.min(9999, Math.round(r[MAIN[kind]])) };
}
export const gradeOf = (score) => (score >= 90 ? 'Outstanding' : score >= 75 ? 'Great flying' : score >= 55 ? 'Good effort' : score >= 35 ? 'Rough ride' : 'Keep practising');
