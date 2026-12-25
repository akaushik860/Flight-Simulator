// The daily challenge leaderboard: a Cloudflare Worker with a D1 database bound as DB.
// Cloudflare takes one file: `npm run build` joins this one and what it imports into server/upload.js.
// It keeps a nickname, a country and the best score of each day, and nothing that says who someone is.
// It also adds up how much the game is played, for the private page at /stats/ on our site. Those are totals
// only: no ID, address or country goes with them.
import { challenge } from '../src/daily.js';
import { scoreTask } from '../src/scoring.js';

const ORIGINS = ['https://clearfield-flight.netlify.app', 'https://tinygamepad.com', 'https://www.tinygamepad.com', 'http://localhost:8124'];
const TOP = 50, KEEP_DAYS = 30, FPM = 196.85;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const dayOf = (ms) => Math.floor(ms / 864e5);

// The same sum as scoreLanding() in src/physics.js. The game's own figure is never trusted.
export function scoreOf(l) {
  let score = 100;
  score -= clamp((l.sink * FPM - 150) / 9, 0, 50);
  score -= clamp((l.fromAim - 200) / 25, 0, 20);
  score -= clamp((Math.abs(l.x) - 3) * 1.2, 0, 20);
  if (!l.stopped) score -= 20;
  return Math.round(clamp(score, 0, 100));
}

// Only landings the game's physics allows. For days before the challenges of src/scoring.js.
export function possible(l) {
  const within = (v, a, b) => typeof v === 'number' && v >= a && v <= b;
  return !!l && within(l.sink, 0.02, 7.5) && within(l.fromAim, 0, 5000) && within(l.x, -60, 60) && within(l.speed, 35, 120) && typeof l.stopped === 'boolean';
}

// Order on the board, lowest first: score, then softer touchdown, then nearer the aiming point.
export const placeOf = (score, l) => (100 - score) * 1e7 + Math.min(9999, Math.round(l.sink * FPM)) * 1e3 + Math.min(999, Math.round(l.fromAim));

// Score, order and main figure of what a player sent for a day, or null when it cannot be true.
function judge(day, b) {
  const c = challenge(day);
  if (c.task) return scoreTask(c.kind, b.task);
  if (!possible(b.landing)) return null;
  const score = scoreOf(b.landing);
  return { score, place: placeOf(score, b.landing), detail: Math.round(b.landing.sink * FPM) };
}

const BLOCKED = ['fuck', 'fuk', 'bullshit', 'bitch', 'cunt', 'nigg', 'fagg', 'porno', 'pornh', 'pornst', 'pussy', 'penis', 'vagina', 'whore', 'slut', 'hitler', 'kkk', 'terrorist', 'asshole', 'bastard', 'dickhead', 'cocksuck',
  'chutiy', 'chutia', 'madarch', 'behench', 'bhench', 'bhosd', 'bhosad', 'gaand', 'harami', 'kutiya', 'bhadw', 'jhant',
  'चूति', 'मादरच', 'बहनच', 'भोसड', 'गांड', 'गाँड', 'लंड', 'लौड', 'रंडी', 'हराम', 'tinygamepad'];
// Blocked only as a word of their own, because real names contain them: Harshit, Kshitij, Aparna, Nazia, Lundgren.
const WHOLE = ['shit', 'shitt', 'shitty', 'sex', 'sexy', 'dick', 'cock', 'anal', 'mc', 'bc', 'ass', 'lund', 'loda', 'lauda', 'lawda', 'randi', 'gandu', 'rape', 'rapist', 'porn', 'nazi', 'tatti', 'admin', 'moderator'];

// A tidy nickname, or null when it cannot be shown to everyone.
export function cleanName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if ([...name].length < 2 || [...name].length > 16 || !/^[\p{L}\p{M}\p{N} _'-]+$/u.test(name) || !/[\p{L}\p{N}]/u.test(name)) return null;
  // At most two accent marks on a letter, so a name cannot spill over its neighbours.
  if (/\p{M}{4,}/u.test(name)) return null;
  const plain = name.toLowerCase().replace(/[013457]/g, (c) => ({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't' })[c]);
  const words = plain.split(/[ _'-]+/).filter(Boolean), joined = words.join('');
  // Spaced-out letters, as in "s h i t", are read together.
  const whole = words.every((w) => [...w].length === 1) ? [joined] : words;
  if (whole.some((w) => WHOLE.includes(w)) || BLOCKED.some((b) => joined.includes(b)) || /f+u+c+k/.test(joined)) return null;
  // Long runs of digits are phone numbers more often than names.
  if (/\d{7,}/.test(joined.replace(/[a-z]/g, '')) || /\d{7,}/.test(name.replace(/[ _'-]/g, ''))) return null;
  return name;
}

const hash = async (id) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id)))].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');

// The board is read far more often than it changes, so each server keeps it for a few seconds.
const kept = new Map(), HOLD = 10e3;
async function board(db, day, now) {
  const old = kept.get(day);
  if (old && now - old.now < HOLD && now >= old.now) return old.value;
  const { results } = await db.prepare('SELECT name, country, score, sink FROM scores WHERE day = ? AND hidden = 0 ORDER BY place, at LIMIT ?').bind(day, TOP).all();
  kept.clear();
  kept.set(day, { now, value: results });
  return results;
}

async function standing(db, day, player) {
  const mine = await db.prepare('SELECT name, country, score, sink, place, at, hidden FROM scores WHERE day = ? AND player = ?').bind(day, player).first();
  if (!mine) return null;
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM scores WHERE day = ?1 AND hidden = 0 AND (place < ?2 OR (place = ?2 AND at < ?3))').bind(day, mine.place, mine.at).first();
  return { rank: n + 1, name: mine.name, country: mine.country, score: mine.score, sink: mine.sink };
}

// Weeks run from Monday to Sunday. Day 0, 1 January 1970, was a Thursday.
export const mondayOf = (day) => day - ((day + 3) % 7);

// Everyone's best score of each day of a week, added up. Ties go to fewer days, then to who got there first.
// It reads a whole week of rows, so it is kept longer than a day's board, and ranks are taken from the same list.
const weeks = new Map(), WEEK_HOLD = 60e3, PAST_HOLD = 600e3;
async function week(db, from, now, hold = WEEK_HOLD) {
  const old = weeks.get(from);
  if (old && now - old.now < hold && now >= old.now) return old.value;
  // With a single MAX, SQLite takes the name and country from that same row: the player's latest day.
  // Someone hidden on any day stays off the whole week.
  const { results } = await db.prepare('SELECT player, name, country, SUM(score) AS score, COUNT(*) AS days, MAX(at) AS at FROM scores WHERE day BETWEEN ?1 AND ?1 + 6 GROUP BY player HAVING SUM(hidden) = 0 ORDER BY SUM(score) DESC, COUNT(*), MAX(at)').bind(from).all();
  for (const k of weeks.keys()) if (k < from - 7) weeks.delete(k);
  weeks.set(from, { now, value: results });
  return results;
}
const shown = ({ name, country, score, days }) => ({ name, country, score, days });

async function weekBoard(db, today, now, player) {
  const from = mondayOf(today);
  let all = await week(db, from, now), me = null;
  if (player) {
    const mine = await db.prepare('SELECT SUM(score) AS score, COUNT(*) AS days FROM scores WHERE player = ?1 AND day IN (?2, ?2 + 1, ?2 + 2, ?2 + 3, ?2 + 4, ?2 + 5, ?2 + 6)').bind(player, from).first();
    const find = () => all.findIndex((t) => t.player === player);
    let i = find();
    // The kept list may be older than the player's last landing.
    if (mine?.days && (all[i]?.score !== mine.score || all[i].days !== mine.days)) { all = await week(db, from, now, 0); i = find(); }
    if (i >= 0) me = { rank: i + 1, ...shown(all[i]) };
  }
  const [last] = await week(db, from - 7, now, PAST_HOLD);
  return { week: from, top: all.slice(0, TOP).map(shown), last: last ? shown(last) : null, ...(player && { me }) };
}

// Slows down anyone who sends without pause. Kept in memory only.
const recent = new Map();
function tooFast(who, now, most = 20) {
  if (recent.size > 5000) recent.clear();
  const r = recent.get(who);
  if (!r || now - r.from > 60e3) { recent.set(who, { from: now, n: 1 }); return false; }
  return ++r.n > most;
}

// What the game reports (src/stats.js). Every five minutes has one row of totals, so a message costs one write.
const COUNTED = ['opens', 'flights', 'landings', 'crashes', 'daily', 'boards', 'homes', 'instas', 'sent', 'links', 'duels'];
const SLOT = 300e3, PER_DAY = 864e5 / SLOT, BEAT = 120e3, IST = 66; // IST: slots between UTC and Indian time.
// The free plan allows 100,000 requests and writes a day for everything here. Counting stops well before
// that, so that it can never stop scores from being saved.
const MOST = 60e3;
let spent = { at: -Infinity, day: 0, n: 0 };
async function full(db, now) {
  if (now - spent.at > SLOT || now < spent.at || spent.day !== dayOf(now)) {
    const from = dayOf(now) * PER_DAY;
    const { n } = await db.prepare('SELECT COALESCE(SUM(messages), 0) AS n FROM activity WHERE slot >= ?').bind(from).first();
    spent = { at: now, day: dayOf(now), n };
  }
  return spent.n >= MOST;
}

async function count(db, b, now) {
  if (await full(db, now)) return { again: false };
  // A message holds what one player did since the last one, so large numbers are not real.
  const n = COUNTED.map((k) => (Number.isInteger(b[k]) ? clamp(b[k], 0, 20) : 0));
  await db.prepare(`INSERT INTO activity (slot, messages, beats, ${COUNTED.join(', ')}) VALUES (?, 1, ?${', ?'.repeat(COUNTED.length)}) ON CONFLICT (slot) DO UPDATE SET messages = messages + 1, beats = beats + excluded.beats, ${COUNTED.map((k) => `${k} = ${k} + excluded.${k}`).join(', ')}`).bind(Math.floor(now / SLOT), b.beat ? 1 : 0, ...n).run();
  spent.n++;
  return { again: true };
}

// Totals by hour for a day and by day for a month, both in Indian time.
let month = { at: -Infinity };
async function activity(db, now) {
  const slot = Math.floor(now / SLOT), sums = COUNTED.map((k) => `SUM(${k}) AS ${k}`).join(', ');
  const by = async (size, from) => (await db.prepare(`SELECT (slot + ${IST}) / ${size} AS t, ${sums} FROM activity WHERE slot >= ? GROUP BY t ORDER BY t`).bind(from).all()).results;
  const today = Math.floor((slot + IST) / PER_DAY), hour = Math.floor((slot + IST) / 12);
  // The month is read again every ten minutes; today is always fresh.
  if (now - month.at > 600e3 || now < month.at || month.today !== today) month = { at: now, today, rows: (await by(PER_DAY, (today - 29) * PER_DAY - IST)).filter((d) => d.t < today) };
  const days = [...month.rows, ...await by(PER_DAY, today * PER_DAY - IST)];
  // Every open game sends a beat each two minutes, so beats tell how many are open.
  const { n } = await db.prepare('SELECT COALESCE(SUM(beats), 0) AS n FROM activity WHERE slot >= ?').bind(slot - 1).first();
  const { m } = await db.prepare('SELECT COALESCE(SUM(messages), 0) AS m FROM activity WHERE slot >= ?').bind(dayOf(now) * PER_DAY).first();
  return { online: Math.round(n * BEAT / (SLOT + now % SLOT)), today, hour, hours: await by(12, (hour - 23) * 12 - IST), days, used: m, most: MOST };
}

export async function handle(request, env, now = Date.now()) {
  const url = new URL(request.url), origin = request.headers.get('Origin'), known = ORIGINS.includes(origin);
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin', ...(known && { 'Access-Control-Allow-Origin': origin }) } });
  const today = dayOf(now), db = env.DB;

  if (request.method === 'GET' && url.pathname === '/board') {
    if (url.searchParams.get('day') === 'week') return reply(await weekBoard(db, today, now));
    const day = url.searchParams.get('day') === 'yesterday' ? today - 1 : today;
    const here = request.cf?.country;
    return reply({ day, top: await board(db, day, now), here: /^[A-Z]{2}$/.test(here ?? '') && here !== 'XX' ? here : null });
  }
  if (request.method !== 'POST') return reply({ error: 'not found' }, 404);
  if (!known) return reply({ error: 'not allowed' }, 403);
  // Many phones share one address, so counting has a wide limit of its own and never uses up the leaderboard's.
  const who = request.headers.get('CF-Connecting-IP') ?? '', path = url.pathname;
  const [kind, most] = path === '/count' ? ['count ', 300] : path === '/stats' ? ['stats ', 10] : ['', 40];
  if (tooFast(kind + who, now, most)) return reply({ error: 'slow down' }, 429);
  const text = await request.text();
  let b;
  try { b = text.length < 2000 && JSON.parse(text); } catch { b = null; }
  if (path === '/count') return b && typeof b === 'object' ? reply(await count(db, b, now)) : reply({ error: 'bad request' }, 400);
  if (path === '/stats') {
    if (!env.STATS_KEY) return reply({ error: 'not set up' }, 503);
    if (typeof b?.key !== 'string' || await hash(b.key) !== await hash(env.STATS_KEY)) return reply({ error: 'password' }, 401);
    return reply(await activity(db, now));
  }
  if (!b || typeof b.id !== 'string' || !/^[0-9a-f]{32}$/.test(b.id)) return reply({ error: 'bad request' }, 400);
  const player = await hash(b.id);

  if (url.pathname === '/me' && b.day === 'week') return reply(await weekBoard(db, today, now, player));
  if (url.pathname === '/me') return reply({ me: await standing(db, b.day === today - 1 ? today - 1 : today, player) });
  if (url.pathname === '/delete') {
    await db.prepare('DELETE FROM scores WHERE player = ?').bind(player).run();
    kept.clear();
    weeks.clear();
    return reply({ deleted: true });
  }
  if (url.pathname !== '/score') return reply({ error: 'not found' }, 404);

  // A flight that began just before midnight may still count for its own day.
  const day = b.day === today || (b.day === today - 1 && now % 864e5 < 30 * 60e3) ? b.day : null;
  if (day === null) return reply({ error: 'day over' }, 409);
  const name = cleanName(b.name);
  if (!name) return reply({ error: 'name' }, 422);
  if (!/^[A-Z]{2}$/.test(b.country ?? '')) return reply({ error: 'country' }, 422);
  const flown = judge(day, b);
  if (!flown) return reply({ error: 'landing' }, 422);
  // The column `sink` holds the main figure of the day's kind of challenge.
  const { score, place, detail: sink } = flown;
  // Keeps the better flight; the name and country always follow the latest choice.
  await db.prepare(`INSERT INTO scores (day, player, name, country, score, sink, place, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT (day, player) DO UPDATE SET name = excluded.name, country = excluded.country, score = CASE WHEN excluded.place < place THEN excluded.score ELSE score END, sink = CASE WHEN excluded.place < place THEN excluded.sink ELSE sink END, at = CASE WHEN excluded.place < place THEN excluded.at ELSE at END, place = MIN(excluded.place, place)`).bind(day, player, name, b.country, score, sink, place, now).run();
  kept.clear();
  // Old days are cleared now and then, along with a new score.
  if (Math.random() < 0.02) await db.prepare('DELETE FROM scores WHERE day < ?').bind(today - KEEP_DAYS).run();
  return reply({ me: await standing(db, day, player), top: await board(db, day, now) });
}

export default {
  async fetch(request, env) {
    try { return await handle(request, env); } catch (e) {
      console.error(e);
      const origin = request.headers.get('Origin');
      return new Response('{"error":"busy"}', { status: 503, headers: { 'Content-Type': 'application/json', ...(ORIGINS.includes(origin) && { 'Access-Control-Allow-Origin': origin }) } });
    }
  },
};
