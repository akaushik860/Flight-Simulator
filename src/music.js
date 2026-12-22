// Calm music for the menu and pause screens, played live from a few soft tones: slow chords,
// a low root note and sparse bell notes with a long echo. No recordings are used.
const hz = (note) => 440 * 2 ** ((note - 69) / 12);
// Chords as MIDI notes, low root first, with the notes the melody may choose from.
const CHORDS = [
  { root: 38, pad: [57, 61, 64, 66], tune: [74, 76, 78, 81, 85] },
  { root: 35, pad: [54, 57, 61, 62], tune: [74, 76, 78, 81, 83] },
  { root: 43, pad: [55, 59, 62, 66], tune: [74, 78, 79, 81, 83] },
  { root: 33, pad: [57, 59, 62, 64], tune: [71, 74, 76, 78, 81] },
];
const BAR = 8;

export class Music {
  constructor(ctx) {
    this.ctx = ctx;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(ctx.destination);
    const soft = ctx.createBiquadFilter();
    soft.type = 'lowpass'; soft.frequency.value = 2200;
    soft.connect(this.gain);
    // Echo of a large room: noise that dies away over four seconds.
    const n = ctx.sampleRate * 4, room = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = room.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3; }
    const echo = ctx.createConvolver(), wet = ctx.createGain();
    echo.buffer = room; wet.gain.value = 0.55;
    echo.connect(wet).connect(soft);
    this.input = ctx.createGain();
    this.input.connect(soft); this.input.connect(echo);
    this.bar = 0;
    this.next = 0;
  }

  // Call every frame; the music fades in and out by itself.
  update(play) {
    const t = this.ctx.currentTime;
    if (play !== this.playing) {
      this.playing = play;
      this.gain.gain.cancelScheduledValues(t);
      this.gain.gain.setTargetAtTime(play ? 0.5 : 0, t, play ? 1.2 : 0.35);
    }
    if (!play) return;
    if (this.next < t) this.next = t + 0.1;
    if (this.next < t + 1.5) { this.#bar(this.next, CHORDS[this.bar++ % CHORDS.length]); this.next += BAR; }
  }

  #bar(t, { root, pad, tune }) {
    pad.forEach((note, i) => {
      this.#tone('triangle', hz(note) * (1 + (i % 2 ? 1 : -1) * 0.0012), t + i * 0.12, 2.6, BAR + 2.5, 0.05, (i - 1.5) * 0.4);
    });
    this.#tone('sine', hz(root), t, 1.6, BAR + 1.5, 0.13, 0);
    // Two to four melody notes, never on a strict beat.
    for (let k = 0, at = 0.8 + Math.random(); at < BAR - 0.6 && k < 4; k++, at += 1.3 + Math.random() * 1.7) {
      const f = hz(tune[Math.floor(Math.random() * tune.length)]), side = Math.random() - 0.5;
      this.#tone('sine', f, t + at, 0.02, 3.2, 0.075, side);
      this.#tone('sine', f * 2, t + at, 0.01, 1.4, 0.014, side);
    }
  }

  // One note that swells for `rise` seconds and then dies away until `len`.
  #tone(type, freq, t, rise, len, vol, side) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(), p = c.createStereoPanner();
    o.type = type; o.frequency.value = freq; p.pan.value = side;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + rise);
    g.gain.setTargetAtTime(0, t + Math.max(rise, len > BAR ? BAR - 1.5 : rise), len > BAR ? 1 : len / 5);
    o.connect(g).connect(p).connect(this.input);
    o.start(t); o.stop(t + len + 2);
  }
}
