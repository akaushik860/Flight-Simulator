// Difficulty. Medium is how the game flew before levels existed, and the daily challenge starts from it
// (dailyLevel in daily.js), the same for everyone, so its leaderboard stays fair.
// `help` scales the assistance in the flare; `sink` (m/s) and `bank` (degrees) are the hardest touchdown
// that survives; `air` scales bumps and `base` adds rough air in any weather; `gusts` scales storm gusts;
// `wind` is the crosswind in knots and `veer` how much it comes and goes; `tips` and `gates` are the
// landing advice and the gates in the sky.
export const LEVELS = {
  easy: { name: 'Easy', note: 'Calm air, strong landing help, forgiving wheels', help: 1.7, sink: 9.5, bank: 15, air: 0.45, base: 0, gusts: 0.4, wind: 0, veer: 0, tips: true, gates: true },
  medium: { name: 'Medium', note: 'Some bumps, with landing help and tips', help: 1, sink: 7.5, bank: 12, air: 1, base: 0, gusts: 1, wind: 0, veer: 0, tips: true, gates: true },
  hard: { name: 'Hard', note: 'Crosswind, rougher air, little help, no landing tips', help: 0.35, sink: 4.8, bank: 10, air: 1.25, base: 0.18, gusts: 1.2, wind: 13, veer: 0.15, tips: false, gates: true },
  legend: { name: 'Legend', note: 'Strong gusty crosswind, no help, no tips, no gates', help: 0, sink: 3.5, bank: 8, air: 1.5, base: 0.38, gusts: 1.4, wind: 22, veer: 0.25, tips: false, gates: false },
};

const KT = 1.94384;

// Wind over a runway end as { x, z } in m/s: mostly across it, partly against. `side` is 1 from the left, -1 from the right.
// Slow aircraft get less, because the same wind pushes them much further off.
export const windFor = (level, type) => Math.round(level.wind * Math.min(1, type.vref / 135));
export function windOver(end, level, side, type) {
  const kt = windFor(level, type), across = kt / KT * 0.92 * side, against = kt / KT * 0.39;
  return { x: -end.dz * across - end.dx * against, z: end.dx * across - end.dz * against };
}

// How much of that wind blows now; gusts are smooth, and strongest near the ground.
export const gustiness = (t, veer, agl) => 1 + veer * (agl < 400 ? 1 : 0.5) * (Math.sin(t * 0.53) + Math.sin(t * 1.13 + 2) + Math.sin(t * 2.3 + 4)) / 2;
