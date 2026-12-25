// The daily challenge leaderboard: the strip in the menu, the panel, and the form after a landing.
// The server (server/worker.js) works out the score again; this file only shows and sends.
import { load, save } from './store.js';
import { track } from './stats.js';
import { detailText } from './scoring.js';

const CODES = 'AF AX AL DZ AS AD AO AI AG AR AM AW AU AT AZ BS BH BD BB BY BE BZ BJ BM BT BO BA BW BR BN BG BF BI KH CM CA CV KY CF TD CL CN CO KM CG CD CK CR CI HR CU CW CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FK FO FJ FI FR GF PF GA GM GE DE GH GI GR GL GD GP GU GT GG GN GW GY HT HN HK HU IS IN ID IR IQ IE IM IL IT JM JP JE JO KZ KE KI KP KR XK KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MQ MR MU MX FM MD MC MN ME MS MA MZ MM NA NR NP NL NC NZ NI NE NG MK NO OM PK PW PS PA PG PY PE PH PL PT PR QA RE RO RU RW KN LC VC WS SM ST SA SN RS SC SL SG SX SK SI SB SO ZA SS ES LK SD SR SE CH SY TW TJ TZ TH TL TG TO TT TN TR TM TC TV UG UA AE GB US UY UZ VU VA VE VN VI YE ZM ZW'.split(' ');
const names = (() => { try { return new Intl.DisplayNames('en', { type: 'region' }); } catch { return null; } })();
export const countryName = (code) => { try { return names?.of(code) ?? code; } catch { return code; } };
export const countries = () => CODES.map((c) => [c, countryName(c)]).sort((a, b) => a[1].localeCompare(b[1], 'en'));
// Windows has no flag pictures and shows the country's two letters instead, which reads well too.
export const flag = (code) => (/^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((c) => c.charCodeAt(0) + 127397)) : '');
export const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
export const untilNext = (ms = Date.now()) => { const m = Math.max(1, Math.ceil((864e5 - (ms % 864e5)) / 6e4)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };

// Weeks start on Monday, when the daily challenge changes.
export const untilWeek = (ms = Date.now()) => { const day = Math.floor(ms / 864e5), h = Math.ceil(((day - ((day + 3) % 7) + 7) * 864e5 - ms) / 36e5); return h >= 48 ? `${Math.floor(h / 24)} days` : h > 1 ? `${h} hours` : 'less than an hour'; };

// What the server needs to know about a touchdown.
export const report = (l) => ({ sink: Math.max(0.02, l.sink), fromAim: l.fromAim, x: l.x, speed: l.speed, stopped: !!l.stoppedOnRunway });
// The rank a landing would take, or null when that is below the names shown.
export function wouldRank(top, score, feet) {
  const better = top.filter((t) => t.score > score || (t.score === score && t.sink < feet)).length;
  return better < 50 ? better + 1 : null;
}
export const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };

const TABS = [['bToday', 'today'], ['bYesterday', 'yesterday'], ['bWeek', 'week']];

export class Board {
  // `today()` is the day's challenge; `ranked(rank)` hears about the player's place.
  constructor(url, today, ranked, kindOf = () => 'landing') {
    this.kindOf = kindOf;
    const $ = this.$ = (id) => document.getElementById(id);
    this.url = url; this.today = today; this.ranked = ranked;
    this.view = 'today';
    $('bOpen').hidden = !url;
    if (!url) return;
    $('bOpen').addEventListener('click', () => ($('board').hidden ? this.open($('bOpen')) : this.close()));
    $('jOpen').addEventListener('click', () => this.open($('jOpen')));
    $('bClose').addEventListener('click', () => this.close());
    for (const [id, view] of TABS) $(id).addEventListener('click', () => { this.view = view; this.fill(); });
    $('bRemove').addEventListener('click', () => this.remove());
    $('jCountry').append(new Option('Choose', ''), ...countries().map(([c, n]) => new Option(n, c)));
    $('join').addEventListener('submit', (e) => { e.preventDefault(); this.join(); });
    $('jNo').addEventListener('click', () => { save('board', { no: true }); this.landed(); });
    $('jAsk').addEventListener('click', () => { save('board', null); this.landed(); });
    // Typing a name must never reach the flight controls.
    for (const t of ['keydown', 'keyup']) for (const box of [$('join'), $('board')]) box.addEventListener(t, (e) => {
      if (t === 'keydown' && e.key === 'Escape' && !$('board').hidden) this.close();
      e.stopPropagation();
    });
  }

  get player() { const p = load('board', null); return p && /^[0-9a-f]{32}$/.test(p.id) ? p : null; }

  async #ask(path, body) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 9000);
    try {
      const r = await fetch(this.url + path, { signal: stop.signal, ...(body && { method: 'POST', body: JSON.stringify(body) }) });
      return { ...(await r.json()), ok: r.ok };
    } catch { return { ok: false, error: 'offline' }; } finally { clearTimeout(timer); }
  }

  // The strip under the daily challenge: today's leader, or yesterday's winner while today is empty.
  async strip() {
    if (!this.url) return;
    let r = await this.#ask('/board'), word = ['Leading', el('i', '', ' today'), ': '];
    if (r.here) this.here = r.here;
    if (r.ok && !r.top.length) { r = await this.#ask('/board?day=yesterday'); word = ['Yesterday: ']; }
    const [first] = r.top ?? [];
    $text(this.$('bLead'), ...(first ? [el('span', '', ...word), el('strong', '', first.name), el('span', '', `, ${first.score}`)] : ['Who flies best today?']));
  }

  open(from) {
    // Only a button press names a button; opening by itself beside a result does not count.
    if (from) track('leaderboard-opened', { from: from.id === 'bOpen' ? 'menu' : 'after flight' });
    this.from = from;
    this.view = 'today';
    this.$('board').hidden = false;
    this.$('bOpen').setAttribute('aria-expanded', 'true');
    this.fill();
    if (from) this.$('bClose').focus({ preventScroll: true });
  }

  close() {
    if (this.$('board').hidden) return;
    this.$('board').hidden = true;
    this.$('bOpen').setAttribute('aria-expanded', 'false');
    this.from?.focus({ preventScroll: true });
    this.from = null;
  }

  async fill() {
    const { $, view } = this, y = view === 'yesterday', c = this.today(), turn = this.turn = {};
    for (const [id, v] of TABS) $(id).setAttribute('aria-pressed', v === view);
    $('bTitle').textContent = view === 'week' ? 'Weekly leaderboard' : 'Daily leaderboard';
    $('bWhat').textContent = view === 'week' ? `Best score of each day, added up. New week in ${untilWeek()}` : y ? 'Yesterday’s final result' : `${c.name}. New challenge in ${untilNext()}`;
    $('bRemove').hidden = !this.player;
    $('bNote').textContent = 'Loading…';
    if (view === 'week') {
      const p = this.player, r = await (p ? this.#ask('/me', { id: p.id, day: 'week' }) : this.#ask('/board?day=week'));
      if (turn !== this.turn) return;
      if (r.last) $('bWhat').append(el('br'), 'Last week’s winner: ', el('b', '', r.last.name), `, ${r.last.score}`);
      return this.show(r.ok && r.week ? r.top : null, r.me);
    }
    const p = this.player, [r, m] = await Promise.all([this.#ask(y ? '/board?day=yesterday' : '/board'), p && this.#ask('/me', { id: p.id, day: c.day - (y ? 1 : 0) })]);
    // A later click has asked for something else.
    if (turn !== this.turn) return;
    this.show(r.ok ? r.top : null, m?.me);
  }

  show(top, me) {
    const { $, view } = this;
    const day = this.today().day - (view === 'yesterday' ? 1 : 0), feet = (t) => (view === 'week' ? `${t.days} ${t.days === 1 ? 'day' : 'days'}` : detailText(this.kindOf(day), t.sink));
    const mark = (t) => { const f = el('span', 'flag', flag(t.country)); f.title = countryName(t.country); return f; };
    $('bNote').textContent = !top ? 'The leaderboard cannot be reached. Check your connection and open it again.' : top.length ? '' : view === 'yesterday' ? 'Nobody joined yesterday.' : view === 'week' ? 'Nobody has a score yet this week. Be the first!' : 'Nobody has a score yet today. Be the first!';
    $('podium').replaceChildren(...(top ?? []).slice(0, 3).map((t, i) => el('li', `p${i + 1}`,
      el('strong', '', t.name), el('span', 'where', mark(t), el('span', '', countryName(t.country))),
      el('div', '', el('b', '', `${t.score}`), el('small', '', `${nth(i + 1)}, ${feet(t)}`)))));
    const row = (rank, t, words, cls) => el('li', cls, el('span', 'rank', `${rank}`), el('span', 'who', mark(t), el('span', '', words)), el('span', 'soft', feet(t)), el('strong', '', `${t.score}`));
    $('ranks').replaceChildren(...(top ?? []).slice(3).map((t, i) => row(i + 4, t, t.name, me?.rank === i + 4 ? 'me' : '')));
    $('mine').replaceChildren(...(me ? [row(me.rank, me, `You (${me.name})`, 'me')] : []));
  }

  // After a daily challenge. Without arguments: draws the same result again.
  // `done` holds what to send, `landing` or `task`, with `score`, `detail` and `day`.
  async landed(done) {
    if (!this.url) return;
    if (done) this.last = done;
    const { $ } = this, p = this.player, no = !p && load('board', null)?.no;
    $('jBox').hidden = false;
    $('join').hidden = !!p || no;
    $('jAsk').hidden = !no;
    $('jNote').hidden = true;
    $('jTitle').textContent = p ? 'Sending your score…' : 'Daily leaderboard';
    if (done && innerWidth >= 960 && !document.body.classList.contains('touch')) this.open();
    if (p) return this.send(p);
    const { last } = this, r = await this.#ask('/board');
    if (last !== this.last || this.player) return;
    if (r.here) this.here = r.here;
    if (this.here && !$('jCountry').value) $('jCountry').value = this.here;
    const rank = r.ok ? wouldRank(r.top, last.score, last.detail) : null;
    if (rank) $('jTitle').textContent = `You would be ${nth(rank)} in the world today`;
  }

  join() {
    const { $ } = this, name = $('jName').value.trim(), country = $('jCountry').value;
    if ([...name].length < 2) return this.#fail('Enter a name of 2 to 16 letters.');
    if (!country) return this.#fail('Choose your country.');
    // The same ID for every try, so a slow answer never leaves two entries.
    this.send({ id: this.fresh ??= newId(), name, country });
  }

  #fail(words) { this.$('jNote').textContent = words; this.$('jNote').hidden = false; }

  async send(p) {
    const { $, last } = this, go = $('jGo');
    if (go.disabled) return;
    go.disabled = true;
    const r = await this.#ask('/score', { ...p, day: last.day, landing: last.landing, task: last.task });
    go.disabled = false;
    if (last !== this.last) { if (r.ok) save('board', p); return; }
    if (!r.ok) {
      if (this.player) $('jTitle').textContent = r.error === 'day over' ? 'This challenge has ended, so the score was not added' : 'Your score could not be sent. Your next try will send it again';
      else this.#fail({ name: 'Choose another name: 2 to 16 letters or numbers, and nothing rude.', 'day over': 'This challenge has ended. Fly the new one to join.', landing: 'This score cannot be added.', country: 'Choose your country.', 'slow down': 'Too many tries. Wait a minute, then try again.' }[r.error] ?? 'The leaderboard cannot be reached. Check your connection and try again.');
      return;
    }
    save('board', p);
    $('join').hidden = $('jAsk').hidden = $('jNote').hidden = true;
    $('jTitle').textContent = r.me ? `You are ${nth(r.me.rank)} in the world today` : 'Your score is saved';
    if (r.me) this.ranked(r.me.rank);
    $('bRemove').hidden = false;
    if (!$('board').hidden && this.view === 'today') { this.turn = {}; this.show(r.top, r.me); }
  }

  async remove() {
    const { $ } = this, p = this.player;
    if (!p || !confirm('Remove your name and all your scores from the leaderboard? This cannot be undone.')) return;
    const r = await this.#ask('/delete', { id: p.id });
    if (!r.ok) { $('bNote').textContent = 'This did not work. Check your connection and try again.'; return; }
    save('board', { no: true });
    this.fresh = null;
    if (this.last) this.landed();
    this.fill();
  }

  // The result page of any flight starts without the form.
  reset() { this.last = null; if (this.url) this.$('jBox').hidden = true; }
}

function $text(box, ...parts) { box.replaceChildren(...parts); }
