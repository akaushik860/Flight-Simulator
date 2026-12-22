// The power transfer unit of the A320 family: a hydraulic pump under the cabin floor that starts and
// stops in quick bursts and sounds like a barking dog.

// Decides when it runs: once per flight, a little after the aircraft starts to taxi. That is normally on
// the way to the runway, or on the way to the stand when the first taxi was skipped.
export class Ptu {
  constructor() { this.reset(); }

  reset() { this.wait = 8; this.done = false; }

  // Seconds are real ones. Returns how many barks to play now, usually 0.
  update(dt, phase, speed) {
    if (this.done || phase !== 'taxi' || speed < 1) return 0;
    this.wait -= dt;
    if (this.wait > 0) return 0;
    this.done = true;
    return BARKS;
  }
}

// Seconds from one bark to the next; eight of them last a little under six seconds.
export const BEAT = 0.7, BARKS = 8;

// Plays `barks` barks into `out`, each a rasping tone that jumps up and falls away.
export function bark(c, out, barks, noise) {
  const t0 = c.currentTime + 0.05, end = t0 + barks * BEAT + 0.5;
  const saw = c.createOscillator(), sub = c.createOscillator(), rasp = c.createOscillator(), depth = c.createGain();
  const body = c.createBiquadFilter(), nose = c.createBiquadFilter(), amp = c.createGain(), mix = c.createGain();
  const air = c.createBufferSource(), airF = c.createBiquadFilter(), airG = c.createGain();
  saw.type = 'sawtooth'; sub.type = 'square'; rasp.type = 'sawtooth';
  rasp.frequency.value = 52; depth.gain.value = 0.3; mix.gain.value = 0.7;
  body.type = 'bandpass'; body.Q.value = 1.6; nose.type = 'lowpass'; nose.frequency.value = 2400;
  air.buffer = noise; air.loop = true; airF.type = 'bandpass'; airF.frequency.value = 900; airG.gain.value = 0.35;
  amp.gain.setValueAtTime(0, t0);
  for (let i = 0; i < barks; i++) {
    // Never perfectly regular; the last barks slow down and drop in pitch.
    const late = Math.max(0, i - barks + 3), t = t0 + i * BEAT + late * 0.05 + (Math.random() - 0.5) * 0.03, k = 1 - late * 0.06;
    for (const [o, f] of [[saw, 1], [sub, 0.5]]) {
      o.frequency.setValueAtTime(170 * k * f, t);
      o.frequency.exponentialRampToValueAtTime(440 * k * f, t + 0.1);
      o.frequency.exponentialRampToValueAtTime(330 * k * f, t + 0.24);
      o.frequency.exponentialRampToValueAtTime(140 * k * f, t + 0.44);
    }
    body.frequency.setValueAtTime(420, t);
    body.frequency.exponentialRampToValueAtTime(1150 * k, t + 0.11);
    body.frequency.exponentialRampToValueAtTime(380, t + 0.42);
    amp.gain.setValueAtTime(0.03, t);
    amp.gain.linearRampToValueAtTime(1, t + 0.07);
    amp.gain.setValueAtTime(1, t + 0.2);
    amp.gain.exponentialRampToValueAtTime(0.03, t + 0.46);
  }
  amp.gain.setTargetAtTime(0, end - 0.3, 0.08);
  rasp.connect(depth).connect(mix.gain);
  saw.connect(mix); sub.connect(mix);
  air.connect(airF).connect(airG).connect(mix);
  mix.connect(body).connect(nose).connect(amp).connect(out);
  for (const o of [saw, sub, rasp, air]) { o.start(t0); o.stop(end + 0.4); }
}
