// One landing a day, the same for everyone. All of these airports have their maps saved with the game.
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

// Days change at midnight UTC, so everyone has the same challenge at the same moment.
export const dayOf = (ms = Date.now()) => Math.floor(ms / 864e5);
export function challenge(day) {
  const [name, level, from, type, livery, time, weather] = LIST[day % LIST.length];
  return { day, name, level, from, type, livery, time, weather };
}
export const CHALLENGES = LIST.length;

// The player's record after a safe landing. The streak counts days in a row.
export function record(old, day, score) {
  if (old?.day === day) return { ...old, best: Math.max(old.best, score) };
  return { day, best: score, streak: old?.day === day - 1 ? old.streak + 1 : 1 };
}
// The record as it stands today: yesterday's streak still counts, older ones have ended.
export const standing = (old, day) => ({ best: old?.day === day ? old.best : null, streak: old && old.day >= day - 1 ? old.streak : 0 });
