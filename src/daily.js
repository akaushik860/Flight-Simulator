import { LEVELS } from './levels.js';

// One challenge a day, the same for everyone. All of these airports have their maps saved with the game.
const LIST = [
  ['Land between the mountains at Innsbruck', 'Medium', 'LOWI', 'a320', 'lufthansa', 'day', 'clear'],
  ['Bring a big jet into Mumbai on a rainy night', 'Medium', 'VABB', 'b787', 'airindia', 'night', 'rain'],
  ['Touch down in Queenstown at sunset', 'Medium', 'NZQN', 'a320', 'qantas', 'evening', 'clear'],
  ['Land by the bay in San Francisco', 'Easy', 'KSFO', 'b737', 'united', 'day', 'clear'],
  ['Beat a thunderstorm in Chennai', 'Hard', 'VOMM', 'a320', 'indigo', 'evening', 'storm'],
  ['Find the runway lights of Hyderabad', 'Easy', 'VOHS', 'b737', 'akasa', 'night', 'clear'],
  ['Fly a 787 into San Francisco at sunset', 'Medium', 'KSFO', 'b787', 'british', 'evening', 'clear'],
  ['Reach Queenstown in the rain', 'Hard', 'NZQN', 'a320', 'jetblue', 'day', 'rain'],
  ['Land in a Mumbai monsoon storm', 'Hard', 'VABB', 'a320', 'spicejet', 'day', 'storm'],
  ['Slip into Innsbruck after dark', 'Hard', 'LOWI', 'a320', 'airfrance', 'night', 'clear'],
  ['Bring a Singapore jet to Chennai', 'Easy', 'VOMM', 'b787', 'singapore', 'day', 'clear'],
  ['Land on a wet runway in Hyderabad', 'Medium', 'VOHS', 'a320', 'emirates', 'evening', 'rain'],
  ['Night storm over San Francisco', 'Hard', 'KSFO', 'b737', 'delta', 'night', 'storm'],
  ['Mumbai at sunset, clear skies', 'Easy', 'VABB', 'b737', 'akasa', 'evening', 'clear'],
];

// From this day on challenges are more than a landing from a perfect approach. Everyone changes over at the
// same moment, and the leaderboard server uses the same list.
export const START = 20813; // 26 December 2026
// `wind` is the crosswind in knots, + from the left. A start can be `side` metres right of the runway line,
// `high` metres above the path, turned `turn` degrees right, `fast` knots too fast, and `clean`: gear up.
const NEXT = [
  { name: 'Take off from San Francisco in a crosswind', kind: 'takeoff', stars: 2, from: 'KSFO', type: 'b737', livery: 'united', time: 'day', weather: 'clear', wind: 16 },
  { name: 'Find your way back to the runway in Innsbruck', kind: 'landing', stars: 2, from: 'LOWI', type: 'a320', livery: 'lufthansa', time: 'day', weather: 'clear', wind: 0, side: 450, high: 70, turn: 14 },
  { name: 'Go around in the Mumbai rain', kind: 'goaround', stars: 2, from: 'VABB', type: 'a320', livery: 'indigo', time: 'day', weather: 'rain', wind: -8 },
  { name: 'Hold on through a storm over Chennai', kind: 'turbulence', stars: 3, from: 'VOMM', type: 'a320', livery: 'airindia', time: 'evening', weather: 'storm', wind: 0 },
  { name: 'Crosswind landing in San Francisco', kind: 'landing', stars: 3, from: 'KSFO', type: 'b787', livery: 'british', time: 'evening', weather: 'clear', wind: -18, side: -350, high: 40, turn: -8 },
  { name: 'Take an ATR 72 out of Queenstown', kind: 'takeoff', stars: 2, from: 'NZQN', type: 'atr', livery: 'clearfield', time: 'day', weather: 'clear', wind: -14 },
  { name: 'Too high and too fast into Hyderabad', kind: 'landing', stars: 3, from: 'VOHS', type: 'a321', livery: 'indigo', time: 'evening', weather: 'clear', wind: 8, side: 200, high: 130, turn: 0, fast: 30, clean: true },
  { name: 'Night go-around in San Francisco', kind: 'goaround', stars: 3, from: 'KSFO', type: 'b737', livery: 'delta', time: 'night', weather: 'clear', wind: 15 },
  { name: 'Charter plane into windy Queenstown', kind: 'landing', stars: 2, from: 'NZQN', type: 'charter', livery: 'private', time: 'day', weather: 'clear', wind: 20, side: -300, high: 50, turn: -12 },
  { name: 'Bumpy night in a private jet', kind: 'turbulence', stars: 3, from: 'VOHS', type: 'jet', livery: 'private', time: 'night', weather: 'storm', wind: 0 },
  { name: 'Mumbai monsoon landing, off the path', kind: 'landing', stars: 3, from: 'VABB', type: 'a320', livery: 'spicejet', time: 'day', weather: 'storm', wind: 14, side: 400, high: -40, turn: 10 },
  { name: 'Heavy 787 take-off on a wet night', kind: 'takeoff', stars: 3, from: 'VABB', type: 'b787', livery: 'airindia', time: 'night', weather: 'rain', wind: 20 },
  { name: 'Late go-around in Hyderabad', kind: 'goaround', stars: 3, from: 'VOHS', type: 'b787', livery: 'emirates', time: 'evening', weather: 'clear', wind: -16, call: 32 },
  { name: 'Wet runway, strong wind in Chennai', kind: 'landing', stars: 3, from: 'VOMM', type: 'b737', livery: 'akasa', time: 'night', weather: 'rain', wind: -18, side: 300, high: 60, turn: 12 },
];
export const KINDS = { landing: 'Landing', takeoff: 'Take-off', turbulence: 'Turbulence', goaround: 'Go-around' };

// Days change at midnight UTC, so everyone has the same challenge at the same moment.
export const dayOf = (ms = Date.now()) => Math.floor(ms / 864e5);
export function challenge(day) {
  // `task` marks the new challenges, with a start and a score of their own.
  if (day >= START) return { day, task: true, side: 0, high: 0, turn: 0, fast: 0, clean: false, ...NEXT[(day - START) % NEXT.length] };
  const [name, level, from, type, livery, time, weather] = LIST[day % LIST.length];
  return { day, name, kind: 'landing', stars: { Easy: 1, Medium: 2, Hard: 3 }[level], from, type, livery, time, weather };
}
export const CHALLENGES = NEXT.length;

// The player's record after a safe landing. The streak counts days in a row.
export function record(old, day, score) {
  if (old?.day === day) return { ...old, best: Math.max(old.best, score) };
  return { day, best: score, streak: old?.day === day - 1 ? old.streak + 1 : 1 };
}
// The record as it stands today: yesterday's streak still counts, older ones have ended.
export const standing = (old, day) => ({ best: old?.day === day ? old.best : null, streak: old && old.day >= day - 1 ? old.streak : 0 });

// How the air and the aircraft behave in a challenge. The flare help is weaker than in an easy free flight.
export const dailyLevel = (c) => (c.task ? { ...LEVELS.medium, name: 'Challenge', help: 0.3, wind: Math.abs(c.wind), veer: 0.15, tips: false, gates: false } : LEVELS.medium);
