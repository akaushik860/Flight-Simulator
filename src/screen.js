// Phones only: asks for the phone to be held sideways, and offers full screen.
import { phone } from './touch.js';

// How this device can fill its screen. 'done': it already does, opened from the home screen. 'api': the browser
// can. 'home': an iPhone, where only a game opened from the home screen loses the browser's bars.
// 'app': the page is open inside another app, which must hand it to a real browser first.
export function fullWay({ standalone, enabled, agent }) {
  if (standalone) return 'done';
  if (enabled) return 'api';
  if (/Instagram|FBAN|FBAV|FB_IAB|Line\/|Snapchat|Twitter/.test(agent)) return 'app';
  return /iPhone|iPod/.test(agent) ? 'home' : 'none';
}

export class Screen {
  // `upright()` is called when the phone is held upright and the request to turn it appears.
  constructor(upright) {
    const $ = (id) => document.getElementById(id);
    Object.assign(this, { box: $('turn'), upright, skipped: false });
    this.way = fullWay({
      standalone: navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches && !document.fullscreenElement,
      enabled: !!document.fullscreenEnabled, agent: navigator.userAgent,
    });
    this.buttons = [...document.querySelectorAll('[data-full]')];
    for (const b of this.buttons) b.addEventListener('click', () => this.full());
    document.addEventListener('fullscreenchange', () => this.#label());
    this.#label();
    $('homeApp').hidden = this.way !== 'app';
    $('homeSteps').hidden = this.way === 'app';
    $('homeClose').addEventListener('click', () => $('homeHelp').close());
    $('turnLock').hidden = this.way === 'api';
    $('turnFull').hidden = this.way !== 'api';
    $('turnFull').addEventListener('click', () => { if (!document.fullscreenElement) this.full(); else this.#sideways(); });
    $('turnSkip').addEventListener('click', () => { this.skipped = true; this.check(); });
    this.check();
  }

  #label() {
    const on = !!document.fullscreenElement;
    for (const b of this.buttons) {
      b.hidden = this.way === 'none' || this.way === 'done' || (on && b.dataset.full === 'menu');
      b.lastElementChild.textContent = on ? 'Exit full screen' : 'Full screen';
    }
  }

  async #sideways() { try { await screen.orientation.lock('landscape'); } catch { /* The player turns the phone instead. */ } }

  async full() {
    if (this.way !== 'api') {
      const help = document.getElementById('homeHelp');
      help.showModal();
      // Focus goes to the button at the end; reading starts at the top.
      help.scrollTop = 0;
      return;
    }
    if (document.fullscreenElement) return document.exitFullscreen();
    try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch { return; }
    await this.#sideways();
  }

  // Tablets are large enough to be held either way.
  check() {
    const ask = phone && !this.skipped && innerHeight > innerWidth && Math.min(innerWidth, innerHeight) < 600;
    if (this.box.hidden !== ask) return;
    this.box.hidden = !ask;
    if (ask) this.upright();
  }

  get asking() { return !this.box.hidden; }
}
