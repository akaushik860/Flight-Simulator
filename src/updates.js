// The "New updates" button in the menu and the small window it opens. Only the latest changes are listed:
// replace them with the next update and raise the number, and the dot shows again for everyone.
import { load, save } from './store.js';

const LATEST = 1;
export const UPDATES = [
  ['Four new aircraft', 'A321, ATR 72, a charter propeller plane and a private jet.'],
  ['Difficulty levels', 'Easy, Medium, Hard and Legend. Hard and Legend add a real crosswind.'],
  ['Engine sounds', 'Airliners, the 787, private jets and propeller planes now sound different.'],
  ['A new look', 'Redrawn aircraft, terminals, towers, houses, trees and runways.'],
  ['Reset view', 'On phones, one tap brings the normal view back.'],
];

const el = (tag, text, ...kids) => { const e = document.createElement(tag); e.textContent = text; e.append(...kids); return e; };

export class Updates {
  // `opening()` lets the game close other windows first.
  constructor(opening) {
    const $ = this.$ = (id) => document.getElementById(id);
    this.opening = opening;
    $('uList').append(...UPDATES.map(([name, text]) => el('li', '', el('strong', name), el('span', text))));
    $('uDot').hidden = load('updates', 0) >= LATEST;
    $('uOpen').addEventListener('click', () => ($('updates').hidden ? this.open() : this.close()));
    $('uClose').addEventListener('click', () => this.close());
    // On small screens the window covers the menu: a tap beside it closes it and presses nothing behind it.
    document.addEventListener('click', (e) => {
      if ($('updates').hidden || innerWidth >= 960 || $('updates').contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      this.close();
    }, true);
    // Keys pressed in the window stay out of the game.
    for (const t of ['keydown', 'keyup']) $('updates').addEventListener(t, (e) => {
      if (t === 'keydown' && e.key === 'Escape') this.close();
      e.stopPropagation();
    });
  }

  open() {
    const { $ } = this;
    this.opening();
    $('updates').hidden = false;
    $('uList').scrollTop = 0;
    $('uOpen').setAttribute('aria-expanded', 'true');
    $('uDot').hidden = true;
    save('updates', LATEST);
    $('uClose').focus({ preventScroll: true });
  }

  close(back = true) {
    const { $ } = this;
    if ($('updates').hidden) return;
    $('updates').hidden = true;
    $('uOpen').setAttribute('aria-expanded', 'false');
    if (back) $('uOpen').focus({ preventScroll: true });
  }
}
