// A small window over the menu: opened by its buttons, closed by its cross, Escape or, on small screens,
// a tap beside it. `opening()` lets the game close other windows first.
export class SmallWindow {
  constructor(box, buttons, cross, opening) {
    Object.assign(this, { box, buttons, cross, opening, from: buttons[0] });
    for (const b of buttons) b.addEventListener('click', () => { if (box.hidden) { this.from = b; this.open(); } else this.close(); });
    cross.addEventListener('click', () => this.close());
    // On small screens the window covers the menu: a tap beside it closes it and presses nothing behind it.
    document.addEventListener('click', (e) => {
      if (box.hidden || innerWidth >= 960 || box.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      this.close();
    }, true);
    // Keys pressed in the window stay out of the game.
    for (const t of ['keydown', 'keyup']) box.addEventListener(t, (e) => {
      if (t === 'keydown' && e.key === 'Escape') this.close();
      e.stopPropagation();
    });
  }

  open() {
    this.opening();
    this.box.hidden = false;
    this.box.scrollTop = 0;
    for (const b of this.buttons) b.setAttribute('aria-expanded', 'true');
    this.cross.focus({ preventScroll: true });
  }

  close(back = true) {
    if (this.box.hidden) return;
    this.box.hidden = true;
    for (const b of this.buttons) b.setAttribute('aria-expanded', 'false');
    if (back) this.from.focus({ preventScroll: true });
  }
}
