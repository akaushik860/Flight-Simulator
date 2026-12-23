// All sound is synthesised, so there are no audio files.
import { Music } from './music.js';
import { bark } from './ptu.js';

export class Sound {
  constructor() { this.on = true; }

  start() {
    if (this.ctx) return this.ctx.resume();
    const c = this.ctx = new AudioContext();
    this.music = new Music(c);
    this.master = c.createGain();
    this.master.connect(c.destination);
    // Everything outside the aircraft passes this filter, which closes inside the cabin.
    this.outside = c.createBiquadFilter();
    this.outside.type = 'lowpass'; this.outside.frequency.value = 20000;
    this.outside.connect(this.master);
    // The hydraulic pump sits under the floor, so it is loudest in the cabin.
    this.pump = c.createGain();
    this.pump.connect(this.master);
    const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const noise = (type, freq) => {
      const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      s.buffer = buf; s.loop = true; f.type = type; f.frequency.value = freq; g.gain.value = 0;
      s.connect(f).connect(g).connect(this.outside);
      s.start();
      return { f, g };
    };
    this.roar = noise('lowpass', 200);
    this.wind = noise('bandpass', 900);
    this.roll = noise('lowpass', 90);
    this.rain = noise('highpass', 2400);
    this.noise = buf;
    // One turbine whine per engine, so each start-up can be heard.
    this.whines = [-0.5, 0.5].map((side) => {
      const o = c.createOscillator(), g = c.createGain(), p = c.createStereoPanner();
      o.type = 'triangle'; g.gain.value = 0; p.pan.value = side;
      o.connect(g).connect(p).connect(this.outside);
      o.start();
      return { o, g };
    });
    // The rush of air through the fans, the main sound at idle.
    this.rush = noise('bandpass', 700);
    // Fan buzz: a rough low note that grows with power.
    this.buzz = c.createOscillator(); this.buzzGain = c.createGain();
    this.buzz.type = 'sawtooth'; this.buzzGain.gain.value = 0;
    const bf = c.createBiquadFilter(); bf.type = 'lowpass'; bf.frequency.value = 420;
    this.buzz.connect(bf).connect(this.buzzGain).connect(this.outside);
    this.buzz.start();
    this.air = noise('bandpass', 420);
    this.motor = c.createOscillator(); this.motorGain = c.createGain();
    this.motor.type = 'triangle'; this.motor.frequency.value = 210; this.motorGain.gain.value = 0;
    this.motor.connect(this.motorGain).connect(this.master);
    this.motor.start();
    this.nextBeep = 0;
  }

  // `inside`: 0 outside, 1 on the flight deck, 2 in the cabin.
  update(a, silent, wet = 0, inside = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const set = (p, v) => p.setTargetAtTime(v, t, 0.08);
    set(this.master.gain, this.on && !silent ? 0.5 * (this.duck ?? 1) : 0);
    set(this.pump.gain, a.onGround && !a.crashed ? [0.5, 0.4, 0.75][inside] : 0);
    const e = a.crashed ? 0 : a.engine, v = a.speed;
    const rev = a.reversing ? 0.35 : 0;
    const run = a.crashed ? 0 : (a.spool[0] + a.spool[1]) / 2;
    set(this.roar.g.gain, run * (0.75 + e * 0.55 + rev));
    set(this.roar.f.frequency, 120 + run * 160 + e * 700 + rev * 500);
    set(this.rush.g.gain, run * (0.55 + e * 0.4 + rev * 0.5));
    set(this.rush.f.frequency, 250 + run * 380 + e * 700);
    this.whines.forEach(({ o, g }, i) => {
      const s = a.crashed ? 0 : a.spool[i];
      set(o.frequency, 60 + s ** 1.4 * 460 * (1 + i * 0.012) + e * 800);
      set(g.gain, Math.min(1, s * 3) * (0.09 + e * 0.02));
    });
    set(this.wind.g.gain, Math.min(0.22, (v / 200) ** 2 * 0.35));
    set(this.outside.frequency, [20000, 3000, 1300][inside]);
    set(this.buzz.frequency, 30 + run * 24 + e * 62);
    set(this.buzzGain.gain, run * (0.03 + e * e * 0.16));
    set(this.air.g.gain, inside && !a.crashed ? 0.16 : 0);
    const flaps = Math.abs(a.flapPos - a.flaps) > 0.01, gear = a.gearPos > 0.01 && a.gearPos < 0.99;
    set(this.motorGain.gain, !a.crashed && (flaps || gear) ? (inside ? 0.05 : 0.02) : 0);
    set(this.motor.frequency, gear ? 130 : 230);
    if (this.gearWas !== undefined && gear !== this.gearWas) this.thump(gear ? 0.6 : 1.6);
    this.gearWas = gear;
    // Runway joints and lights under the wheels.
    if (a.onGround && v > 3 && !silent) { this.joint = (this.joint ?? 0) + v * Math.min(0.1, t - (this.last ?? t)); if (this.joint > 15) { this.joint = 0; this.beep(58, 0.09, Math.min(0.22, 0.05 + v * 0.0024), 'sine'); } }
    this.last = t;
    set(this.rain.g.gain, wet * 0.11);
    set(this.roll.g.gain, a.onGround ? Math.min(0.5, v / 90) : 0);
    if (a.stallWarn && t > this.nextBeep && !silent) { this.beep(640, 0.12); this.nextBeep = t + 0.24; }
  }

  beep(freq, len, vol = 0.12, type = 'square') {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + len);
  }

  // Thunder arrives after the flash; `metres` sets the delay, loudness and depth.
  thunder(metres) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime + Math.min(7, metres / 700), near = 1 - metres / 11000, len = 3.5 + Math.random() * 2;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; s.loop = true; f.type = 'lowpass';
    f.frequency.setValueAtTime(120 + near * 500, t);
    f.frequency.exponentialRampToValueAtTime(60, t + len);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.35 + near * 0.9, t + 0.08);
    g.gain.linearRampToValueAtTime(0.2 + near * 0.3, t + 0.6);
    g.gain.linearRampToValueAtTime(0.3 + near * 0.6, t + 0.9);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    s.connect(f).connect(g).connect(this.outside);
    s.start(t); s.stop(t + len);
  }

  // The power transfer unit of the A320.
  ptu(barks) { if (this.ctx) bark(this.ctx, this.pump, barks, this.noise); }

  // The two-tone cabin bell.
  chime() {
    this.beep(659, 0.9, 0.16, 'sine');
    setTimeout(() => this.beep(523, 1.2, 0.16, 'sine'), 380);
  }

  radio() { this.#hiss(2600, 0.09, 0.1); }

  // Tyres meeting the runway, one main wheel after the other.
  screech(speed) {
    const loud = Math.min(1, speed / 70);
    this.#hiss(1500, 0.32, 0.55 * loud, 7);
    setTimeout(() => this.#hiss(1750, 0.26, 0.42 * loud, 7), 140);
  }

  applause() {
    if (!this.ctx) return;
    for (let i = 0; i < 130; i++) setTimeout(() => this.#hiss(1100 + Math.random() * 1300, 0.03, 0.09 * Math.sin(Math.PI * Math.min(1, i / 130 + 0.12)), 1.5), i * 26 + Math.random() * 60);
  }

  #hiss(freq, len, vol, q = 1) {
    if (!this.ctx || !this.on) return;
    const c = this.ctx, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random()); s.stop(t + len);
  }

  thump(strength) { this.beep(70, 0.35, Math.min(0.9, 0.3 + strength * 0.12), 'sine'); }
}
