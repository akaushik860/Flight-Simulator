// Anonymous counts of what players do. Does nothing unless the page has loaded the Umami tracker,
// which only the web version does; a blocked or broken tracker never disturbs the game.
// Umami's free plan has a monthly limit, so for now only feedback is sent. Set to null to count everything again,
// together with `umamiCounts` in web.config.json, which turns page visits back on.
const ONLY = ['feedback'];
export function track(event, data) {
  if (ONLY && !ONLY.includes(event)) return;
  try { Promise.resolve(globalThis.umami?.track?.(event, data)).catch(() => {}); } catch { /* Not worth stopping a flight for. */ }
}
