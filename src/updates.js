// The "New updates" button in the menu and the small window it opens. Only the latest changes are listed:
// replace them with the next update and raise the number, and the dot shows again for everyone.
import { load, save } from './store.js';
import { SmallWindow } from './window.js';

const LATEST = 6;
export const UPDATES = [
  ['Swap up and down', 'Prefer to push up to climb? Choose Inverted in Settings. It works for the joystick and the arrow keys.'],
  ['Challenge a friend', 'After a landing, send your score as a link. Your friend flies the same landing and tries to beat it.'],
  ['Fly the A380 class', 'Two decks, four engines and 22 wheels. It is heavy: start your flare early and turn gently.'],
  ['Better looking planes', 'Shinier paint that mirrors the sky, panel lines, sharper windows, detailed wings, engines and landing gear.'],
  ['Full screen on phones', 'Hold the phone sideways and tap Full screen in the menu or while paused.'],
  ['Better airports', 'Airport fences, runway signs, windsocks, patrol cars, car parks and more ground vehicles.'],
  ['Real runway surface', 'Cracks, tyre marks and paved edges. Rain leaves it wet and shiny, and grass grows beside it.'],
  ['New sky and clouds', 'Fuller clouds lit by the sun, better sunsets and high thin cloud.'],
  ['Graphics choice', 'Low, Medium or High. Find it in the new Settings, with music, difficulty and pace.'],
  ['More daily challenges', 'Take-offs, go-arounds and turbulence, as well as landings.'],
  ['Four new aircraft', 'A321, ATR 72, a charter propeller plane and a private jet.'],
  ['Difficulty levels', 'Easy, Medium, Hard and Legend. Hard and Legend add a real crosswind.'],
  ['Engine sounds', 'Airliners, the 787, private jets and propeller planes now sound different.'],
  ['Reset view', 'On phones, one tap brings the normal view back.'],
];

const el = (tag, text, ...kids) => { const e = document.createElement(tag); e.textContent = text; e.append(...kids); return e; };

export class Updates extends SmallWindow {
  constructor(opening) {
    const $ = (id) => document.getElementById(id);
    super($('updates'), [$('uOpen')], $('uClose'), opening);
    $('uList').append(...UPDATES.map(([name, text]) => el('li', '', el('strong', name), el('span', text))));
    $('uDot').hidden = load('updates', 0) >= LATEST;
  }

  open() {
    super.open();
    document.getElementById('uList').scrollTop = 0;
    document.getElementById('uDot').hidden = true;
    save('updates', LATEST);
  }
}
