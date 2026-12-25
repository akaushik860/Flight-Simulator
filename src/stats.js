// Anonymous counts of what players do. Feedback goes to Umami, whose free plan has a monthly limit.
// Everything else goes to our own server (server/worker.js) as plain totals, with nothing about who is playing.
const ONLY = ['feedback'];
const OURS = { 'flight-started': 'flights', landing: 'landings', crashed: 'crashes', 'daily-challenge': 'daily', 'leaderboard-opened': 'boards', 'home-clicked': 'homes', 'instagram-clicked': 'instas', 'challenge-sent': 'sent', 'challenge-opened': 'links', 'challenge-played': 'duels' };
export const BEAT = 120e3;
let waiting = {}, server = null;

export function track(event, data) {
  if (server && OURS[event]) waiting[OURS[event]] = (waiting[OURS[event]] ?? 0) + 1;
  if (ONLY && !ONLY.includes(event)) return;
  try { Promise.resolve(globalThis.umami?.track?.(event, data)).catch(() => {}); } catch { /* Not worth stopping a flight for. */ }
}

// One message now and one every two minutes while the page is in view: they also tell how many are playing.
// What happened in between travels along, and leaves early when the player goes away.
export function startCounting(url, page = globalThis) {
  // Only the real site counts, or a test server on this computer.
  if (!url || (page.location.protocol !== 'https:' && !url.startsWith('http://localhost'))) return;
  server = `${url}/count`;
  const take = (more) => { const body = JSON.stringify({ ...waiting, ...more }); waiting = {}; return body; };
  const send = async (more) => {
    if (!server) return;
    try {
      const r = await page.fetch(server, { method: 'POST', body: take(more), keepalive: true });
      // The server has counted enough for today.
      if (r.ok && (await r.json()).again === false) { server = null; waiting = {}; clearInterval(timer); }
    } catch { /* Offline or blocked: the game goes on. */ }
  };
  const timer = setInterval(() => { if (!page.document.hidden) send({ beat: 1 }); }, BEAT);
  timer.unref?.();
  page.document.addEventListener('visibilitychange', () => {
    if (!page.document.hidden || !server || !Object.keys(waiting).length) return;
    try { page.navigator.sendBeacon(server, take()); } catch { /* As above. */ }
  });
  send({ beat: 1, opens: 1 });
}
