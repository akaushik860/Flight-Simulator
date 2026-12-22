// Anonymous counts of what players do. Does nothing unless the page has loaded the Umami tracker,
// which only the web version does; a blocked or broken tracker never disturbs the game.
export function track(event, data) {
  try { Promise.resolve(globalThis.umami?.track?.(event, data)).catch(() => {}); } catch { /* Not worth stopping a flight for. */ }
}
