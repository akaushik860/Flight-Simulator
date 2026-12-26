// On-screen controls for phones and tablets: a thrust lever, a control stick and buttons.
// Pure sums first, so they can be tested without a page.

// Stick position from the finger's offset in pixels: a dead centre, then gentle at first and firm at the edge.
export function stickAt(dx, dy, radius) {
  const d = Math.hypot(dx, dy), reach = Math.min(1, d / radius);
  if (reach < 0.1) return { x: 0, y: 0, reach };
  const pull = ((reach - 0.1) / 0.9) ** 1.4;
  return { x: dx / d * pull, y: dy / d * pull, reach };
}

// Turns round what a hint says about lifting and lowering the nose, for players who swap up and down.
export const swapped = (words) => words.replace(/[↑↓]|\bstick (?:up|down)\b/g, (w) => ({ '↑': '↓', '↓': '↑', 'stick up': 'stick down', 'stick down': 'stick up' })[w]);

// Lever position, 0 at the bottom to 1 at the top, with a little room at both ends to reach the stops.
export const leverAt = (y, top, height) => Math.max(0, Math.min(1, 1 - ((y - top) / height - 0.08) / 0.84));

// -1 to 1: which way, and how hard, to move a lever that is at `now` towards `want`.
// Idle is reached exactly, because the reversers open only there.
export const towards = (now, want) => (want === 0 && now > 0 ? -1 : Math.abs(want - now) < 0.004 ? 0 : Math.max(-1, Math.min(1, (want - now) * 12)));

// Phones and tablets start with touch controls and lighter graphics.
export const phone = typeof matchMedia !== 'undefined' && matchMedia('(hover: none) and (pointer: coarse)').matches;

export class Touch {
  // `press(code)` runs a key's action. `grab()` is called when a finger takes the stick or the lever.
  constructor({ root, stick, lever, brake, press, grab }) {
    Object.assign(this, { on: false, pitch: 0, roll: 0, brake: false, lever: null });
    const knob = stick.firstElementChild;
    const move = (e) => {
      const r = stick.getBoundingClientRect(), radius = r.width * 0.36;
      const dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2, s = stickAt(dx, dy, radius);
      const k = Math.min(1, radius / (Math.hypot(dx, dy) || 1));
      this.roll = s.x; this.pitch = s.y;
      if (s.x || s.y) grab();
      knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    };
    this.#hold(stick, move, move, () => { this.roll = this.pitch = 0; knob.style.transform = ''; });
    const pull = (e) => { const r = lever.getBoundingClientRect(); this.lever = leverAt(e.clientY, r.top, r.height); grab(); };
    this.#hold(lever, pull, (e) => { if (this.lever !== null) pull(e); }, () => { this.lever = null; });
    this.#hold(brake, () => { this.brake = true; brake.classList.add('held'); }, null, () => { this.brake = false; brake.classList.remove('held'); });
    for (const b of root.querySelectorAll('[data-key]')) b.addEventListener('click', () => { press(b.dataset.key); b.blur(); });
    // A long press must not open the browser's menu over the controls.
    root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // Each control follows its own finger, so stick, lever and brake work at the same time.
  #hold(el, down, move, up) {
    let id = null;
    el.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      e.preventDefault();
      id = e.pointerId;
      try { el.setPointerCapture(id); } catch { /* The finger is already gone. */ }
      down(e);
    });
    if (move) el.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
    const end = (e) => { if (!e || e.pointerId === id) { id = null; up(); } };
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, end);
    (this.ends ??= []).push(end);
  }

  // Lets go of the lever: it must be moved again to have an effect.
  drop() { this.lever = null; }
  release() { for (const end of this.ends) end(); }
}
