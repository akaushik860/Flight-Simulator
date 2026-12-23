import { phone } from './touch.js';

// Cabin crew, flight deck and tower voices, with captions. Uses the voices built into the browser.
// Each entry gives the sentences to say. `f` holds line, city and here.
const CABIN = {
  boarding: (f) => [`Good day, and welcome aboard this ${f.line} flight${f.city ? ` to ${f.city}` : ''}.`, 'Please place your bags in the overhead bins, or under the seat in front of you.'],
  doors: () => ['Cabin crew, doors to automatic, and cross-check.'],
  safety: () => ['Your attention, please. Fasten your seat belt, and pull it tight.', 'Keep your seat upright, your tray table closed, and your window shade open.', 'Please switch your phone to flight mode.', 'Smoking is not allowed anywhere on board.', 'If cabin pressure drops, oxygen masks will fall from above. Put on your own mask before helping others.', 'Your life jacket is under your seat. Inflate it only after you leave the aircraft.', 'Look for the exit nearest to you. It may be behind you.'],
  depart: () => ['Cabin crew, please take your seats for departure.'],
  climb: () => ['The seat belt sign is now off. While seated, please keep your belt fastened.', 'We will shortly come through the cabin with snacks and drinks.'],
  bumps: () => ['We are passing through some turbulence. Please return to your seat and fasten your seat belt.'],
  descent: (f) => [`We have started our descent${f.city ? ` into ${f.city}` : ''}.`, 'Please bring your seat upright, close your tray table, and open your window shade.'],
  landing: () => ['Cabin crew, please be seated for landing.'],
  parked: () => ['Cabin crew, doors to manual, and cross-check.', 'The seat belt sign is now off. Please check around your seat for your belongings.'],
  arrived: (f) => [`Welcome${f.here ? ` to ${f.here}` : ''}.`, 'Please stay seated until the seat belt sign is switched off, and open the overhead bins with care.', `Thank you for flying with ${f.line}.`],
};

export class Crew {
  constructor(caption, sound) {
    this.box = caption;
    this.sound = sound;
    this.queue = [];
    this.now = null;
    this.talk = typeof speechSynthesis === 'undefined' ? null : speechSynthesis;
    this.facts = { line: '', city: '', here: '' };
    if (this.talk) { this.talk.getVoices(); this.talk.addEventListener?.('voiceschanged', () => { this.found = null; }); }
  }

  // iPhones stay silent until speech has first been started by a tap, and drop it again after a visit to
  // another app. Called on taps: says a silent full stop until one has really been spoken.
  unlock() {
    if (!phone || !this.talk || this.open || this.now) return;
    this.talk.resume();
    const u = this.key = new SpeechSynthesisUtterance('.');
    u.volume = 0; u.rate = 2;
    u.onstart = u.onend = () => { this.open = true; };
    this.talk.speak(u);
  }

  set(facts) {
    this.facts = facts;
    this.said = new Set();
  }

  // Facts about where the aircraft has landed.
  place(here) { return { here }; }

  #voices() {
    const all = this.talk?.getVoices() ?? [];
    if (this.found || !all.length) return this.found ?? {};
    // Voices on this computer first: they start at once and work offline.
    const list = [...all].sort((a, b) => b.localService - a.localService);
    const joke = /albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|ralph|kathy|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley/i;
    const by = (tag, name) => list.find((v) => v.lang.replace('_', '-').startsWith(tag) && (!name || name.test(v.name)) && !joke.test(v.name));
    const en = by('en-IN', /tara|veena|neerja|heera/i) ?? by('en-IN') ?? by('en-GB', /female|kate|serena|hazel/i) ?? by('en-US', /samantha|zira|female/i) ?? by('en');
    // The tower must not sound like the cabin crew.
    const other = [by('en-IN', /rishi|aman|ravi|prabhat/i), by('en-AU'), by('en-ZA'), by('en-GB')].find((v) => v && v !== en) ?? en;
    this.found = {
      en,
      deck: by('en-GB', /daniel|male|george/i) ?? by('en-US', /alex|david|male/i) ?? by('en'),
      tower: other,
    };
    return this.found;
  }

  // A cabin announcement, once per flight.
  cabin(name) {
    if (this.said?.has(name)) return;
    this.said?.add(name);
    const out = CABIN[name](this.facts).map((text) => ({ who: 'Cabin crew', voice: 'en', text, rate: 1.04 }));
    out[0].chime = true;
    this.queue.push(...out);
    this.#next();
  }

  // The captain speaks to the cabin before anyone else does.
  captain(lines) {
    this.queue.unshift(...lines.map((text, i) => ({ who: 'Captain', voice: 'deck', text, rate: 1, chime: !i })));
    this.#next();
  }

  // Tower messages wait for the crew's current sentence, then go first.
  tower(text, spoken = text) {
    this.queue.unshift({ who: 'Tower', voice: 'tower', text, spoken, rate: 1.16, radio: true });
    this.#next();
  }

  // Short flight deck calls interrupt everything and need no caption.
  call(text) {
    if (!this.sound.on || !this.talk) return;
    this.hush();
    const say = () => this.#speak({ voice: 'deck', text, rate: 1.25, pitch: 0.9 }, () => {});
    // Phones lose words spoken in the same moment as a cancel.
    if (phone) setTimeout(say, 60); else say();
  }

  #next() {
    if (this.now || !this.queue.length) return;
    const item = this.now = this.queue.shift();
    this.box.querySelector('b').textContent = item.who;
    const span = this.box.querySelector('span');
    span.textContent = item.text;
    this.box.hidden = false;
    if (item.chime) this.sound.chime();
    if (item.radio) this.sound.radio();
    let ended = false;
    const done = () => { if (ended || this.now !== item) return; ended = true; clearTimeout(this.timer); this.now = null; this.box.hidden = !this.queue.length; setTimeout(() => this.#next(), item.radio ? 500 : 220); };
    // Captions still advance when there is no voice or the browser never reports the end.
    const read = 1400 + item.text.length * 75;
    this.timer = setTimeout(() => {
      const spoke = this.sound.on && this.#speak(item, done);
      this.timer = setTimeout(done, spoke ? read * 1.9 + 2500 : read);
    }, item.chime ? 1100 : 0);
  }

  #speak(item, done) {
    if (!this.talk) return false;
    const voice = this.#voices()[item.voice];
    // Phones may list their voices late or not at all, but still speak with their standard one.
    if (!voice && !phone) return false;
    // Kept on the object: some browsers drop speech that nothing refers to.
    const u = this.line = new SpeechSynthesisUtterance(item.spoken ?? item.text);
    if (voice) u.voice = voice; u.lang = voice?.lang ?? 'en-IN'; u.rate = item.rate; u.pitch = item.pitch ?? 1; u.volume = phone || item.voice === 'deck' ? 1 : 0.85;
    // A voice that fails must not make the caption vanish, so captions keep their reading time.
    const began = performance.now(), least = item.voice === 'deck' ? 0 : 1100 + item.text.length * 60, finish = () => setTimeout(done, Math.max(0, least - (performance.now() - began)));
    let started = false;
    u.onstart = () => { started = true; };
    u.onend = () => (started ? done() : finish());
    u.onerror = finish;
    if (phone) this.talk.resume();
    this.talk.speak(u);
    return true;
  }

  hush() {
    this.queue = [];
    clearTimeout(this.timer);
    this.now = null;
    this.box.hidden = true;
    this.talk?.cancel();
  }

  pause(on) {
    if (on) { this.held = [this.now, ...this.queue].filter(Boolean); this.hush(); } else if (this.held?.length) { this.queue = this.held; this.held = null; this.#next(); }
  }

  get busy() { return !!this.now || this.queue.length > 0; }
}
