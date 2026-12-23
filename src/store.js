// Small notes kept in this browser. Private windows may refuse, and the game works without them.
export const load = (key, other) => { try { return JSON.parse(localStorage.getItem(`clearfield-${key}`)) ?? other; } catch { return other; } };
export const save = (key, value) => { try { localStorage.setItem(`clearfield-${key}`, JSON.stringify(value)); } catch { /* Forgotten when the page closes. */ } };
