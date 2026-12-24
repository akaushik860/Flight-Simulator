// Small notes kept in this browser. Private windows may refuse, and the game works without them.
export const load = (key, other) => { try { return JSON.parse(localStorage.getItem(`clearfield-${key}`)) ?? other; } catch { return other; } };
export const save = (key, value) => { try { localStorage.setItem(`clearfield-${key}`, JSON.stringify(value)); } catch { /* Forgotten when the page closes. */ } };

// Players of the old address arrive with their scores in the link, because browsers keep them per address.
// Links can be edited, so only sensible values are taken, and never over what is already here.
export function arriving(hash) {
  try {
    const { daily: d, landings: n, board: b } = JSON.parse(decodeURIComponent(hash.match(/^#from=(.+)$/)[1])), out = {}, whole = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
    if (d && whole(d.day, 1, 99999) && whole(d.best, 0, 100) && whole(d.streak, 1, 9999)) out.daily = { day: d.day, best: d.best, streak: d.streak };
    if (whole(n, 1, 1e6)) out.landings = n;
    // The leaderboard entry stays the same person's.
    if (b && /^[0-9a-f]{32}$/.test(b.id) && /^[A-Z]{2}$/.test(b.country) && typeof b.name === 'string' && b.name.length <= 32) out.board = { id: b.id, name: b.name, country: b.country };
    return out;
  } catch { return {}; }
}
