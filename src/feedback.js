// A star rating and an idea from the player, sent to Umami as a `feedback` event.
import { track } from './stats.js';

// Umami keeps 500 characters per answer. The stars go in front of the idea too, because its
// dashboard lists the answers to each question separately.
export function feedbackData(stars, text, facts = {}) {
  const idea = text.trim().replace(/\s+/g, ' ');
  return { stars, ...facts, ...(idea && { idea: `${stars}★ ${idea}`.slice(0, 500) }) };
}

const WORDS = ['', 'Poor', 'Not great', 'OK', 'Good', 'Great'];

// `facts()` tells which kind of device is in use. Buttons with data-feedback open the form;
// the attribute's value says from where.
export class Feedback {
  constructor(box, facts) {
    const $ = (q) => box.querySelector(q), form = $('form'), text = $('textarea'), note = $('#fbNote'), done = $('#fbDone');
    const stars = () => +(form.querySelector('input:checked')?.value ?? 0);
    const paint = () => {
      const n = stars();
      form.querySelectorAll('.stars label').forEach((l, i) => l.classList.toggle('lit', i < n));
      $('#fbWord').textContent = WORDS[n];
      if (n) note.hidden = true;
    };
    let from = 'menu';
    for (const b of document.querySelectorAll('[data-feedback]')) b.addEventListener('click', () => {
      from = b.dataset.feedback;
      form.hidden = false; done.hidden = note.hidden = true;
      box.showModal();
    });
    for (const b of box.querySelectorAll('[data-close]')) b.addEventListener('click', () => box.close());
    // Typing must never reach the flight controls behind the form.
    for (const t of ['keydown', 'keyup']) box.addEventListener(t, (e) => e.stopPropagation());
    form.addEventListener('change', paint);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const fail = (words) => { note.textContent = words; note.hidden = false; };
      if (!stars()) return fail('Choose 1 to 5 stars first.');
      if (!navigator.onLine) return fail('You are offline. Your words are still here: try again once you are connected.');
      if (!globalThis.umami) return fail('This could not be sent. An ad blocker may be stopping it: allow this page and reload, then try again.');
      track('feedback', feedbackData(stars(), text.value, { ...facts(), from }));
      form.reset();
      paint();
      form.hidden = true; done.hidden = false;
      done.querySelector('button').focus();
    });
  }
}
