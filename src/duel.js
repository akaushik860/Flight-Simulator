// "Challenge a friend": a flight and its score inside a link, so the friend can fly the same one.
// Everything travels in the address; nothing is kept on a server. Links can be edited, so whatever comes
// out of one is checked, and these scores never count for the leaderboard by themselves.
export const PARAM = 'beat';

// A name of at most 16 letters, numbers and simple marks, or '' when there is none that can be shown.
export function plainName(raw) {
  const name = [...String(raw ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()].slice(0, 16).join('').trim();
  return /^[\p{L}\p{M}\p{N} _'-]+$/u.test(name) && /[\p{L}\p{N}]/u.test(name) && !/\p{M}{4,}/u.test(name) ? name : '';
}

// `d` is a day of the daily challenge ({ score, day, name }) or a landing ({ score, from, runway, type,
// livery, time, weather, level, side, name }), where `side` is 1 for wind from the left and -1 from the right.
export function pack(d) {
  const name = plainName(d.name), parts = d.day !== undefined ? ['d' + d.day, d.score] : [d.from, d.runway, d.type, d.livery, d.time, d.weather, d.level, d.side > 0 ? 'l' : 'r', d.score];
  return [...parts, ...(name ? [name] : [])].map((p) => encodeURIComponent(p).replace(/'/g, '%27')).join('.');
}

// Null for anything that is not a flight this game has. `sets` are the game's own lists, `today` the day number.
export function unpack(text, sets, today) {
  const p = String(text ?? '').split('.'), score = (v) => (/^\d{1,3}$/.test(v) && +v <= 100 ? +v : null), has = (set, key) => Object.hasOwn(sets[set], key);
  const day = /^d(\d{5})$/.exec(p[0]);
  if (day) return p.length <= 3 && score(p[1]) !== null && +day[1] <= today ? { day: +day[1], score: score(p[1]), name: plainName(p[2]) } : null;
  const [from, runway, type, livery, time, weather, level, side, points, name] = p;
  if (p.length > 10 || score(points) === null || !/^[lr]$/.test(side)) return null;
  if (!has('types', type) || !has('liveries', livery) || !has('times', time) || !has('weathers', weather) || weather === 'changing' || !has('levels', level)) return null;
  if (!sets.runways(from).includes(runway)) return null;
  return { from, runway, type, livery, time, weather, level, side: side === 'l' ? 1 : -1, score: score(points), name: plainName(name) };
}

// The words above both scores.
export const verdict = (mine, theirs, name) => (mine > theirs ? `You beat ${name}!` : mine === theirs ? `It’s a draw with ${name}` : `${name} is still ahead`);
