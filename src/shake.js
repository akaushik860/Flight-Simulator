// Small movements of the aircraft that passengers feel: turbulence, wheels on the runway, the jolt of
// touchdown and braking. Added to the picture only, in real seconds, so faster time never looks frantic.
const wave = (t, a, b, c) => (Math.sin(t * a) + Math.sin(t * b + 1.3) + Math.sin(t * c + 4.1)) / 3;

export class Shake {
  constructor() { this.reset(); }

  reset() {
    this.t = Math.random() * 500;
    this.level = 0;
    this.drop = this.fall = 0;
    this.dive = 0;
    // Air pockets: a sudden drop or lift with a wing dip, springing back slowly.
    this.sink = this.sinking = this.tip = this.tipping = 0;
    this.next = 6;
    this.jolt = 0;
    // Bumps in the pavement: seconds to the next one and the strength of the last.
    this.dip = 1;
    this.knock = 0;
    // Wing bend: tip height in metres for a 34 m span, against the shape at rest in the model.
    this.wing = -0.2;
    this.beat = 0;
    this.was = 0;
    // Some landings are gusty, others calm; bad weather makes gusts more likely.
    this.gust = Math.random();
    // Set from the difficulty: scales the bumps, and adds some in any weather.
    this.scale ??= 1;
    this.base ??= 0;
    this.v = null;
    Object.assign(this, { x: 0, y: 0, pitch: 0, roll: 0, yaw: 0 });
  }

  // How rough the air is now, 0 to 1. Clear air always moves a little, with a bumpy patch about every
  // half minute. `gusty` is the strength of the wind on the way down to a landing, 0 when calm.
  gusty(weather) { return this.gust < 0.45 + weather * 0.55 ? 0.4 + 0.35 * this.gust / (0.45 + weather * 0.55) : 0; }

  air(weather, agl, landing = false) {
    const t = this.t, patch = Math.max(0, wave(t, 0.13, 0.21, 0.34) - 0.05) * 1.5;
    const low = agl < 1200 ? (0.15 + (landing ? this.gusty(weather) : 0)) * (1 - agl / 1200) : 0;
    // A calm landing stays calm: bumpy patches fade out on the way down.
    const calm = landing && !this.gusty(weather) ? Math.min(1, agl / 1200) : 1;
    return Math.min(1, (0.3 * (0.5 + calm / 2) + low + patch * calm + weather * 0.65) * this.scale + this.base);
  }

  touch(sink) { this.fall -= 0.5 + sink * 0.55; this.kick = 1; }

  update(dt, a, weather, rate) {
    if (dt <= 0) return;
    const t = this.t += dt, v = a.speed;
    const want = a.onGround ? 0 : this.air(weather, a.agl, a.hasFlown && a.gearPos > 0.5 && a.vel.y < -0.5);
    this.level += (want - this.level) * Math.min(1, dt * 1.5);
    const k = this.level * (0.8 + 0.4 * Math.sin(t * 0.9)), wheels = a.onGround ? Math.min(1, v / 65) : 0;
    // Close to the ground the picture must stay true, or the wheels would sink into the runway.
    const near = a.onGround ? 0 : Math.min(1, 0.25 + a.agl / 40);
    this.jolt = Math.max(0, this.jolt - dt * 1.6);
    this.next -= dt * (a.onGround ? 0 : this.level);
    if (this.next <= 0) {
      const hit = (0.5 + Math.random() * 0.5) * (0.4 + this.level * 0.8);
      this.next = 1.5 + Math.random() * 4.5;
      this.sinking -= hit * 5 * (Math.random() < 0.75 ? 1 : -1);
      this.tipping += hit * 0.22 * (Math.random() < 0.5 ? 1 : -1);
      this.jolt = Math.max(this.jolt, hit);
    }
    this.sinking += (-this.sink * 14 - this.sinking * 3.2) * dt;
    this.sink += this.sinking * dt;
    this.tipping += (-this.tip * 9 - this.tipping * 3) * dt;
    this.tip += this.tipping * dt;
    // Slow wallowing plus quick chop in the air; a fast rumble on the wheels.
    const paved = a.onGround && v > 1 ? (a.isPaved() ? 1 : 3) : 0, hum = (0.25 * Math.min(1, v / 8) + wheels) * paved;
    this.roll = (k * 0.085 * wave(t, 1.3, 2.9, 5.3) + this.tip) * near + hum * 0.0013 * wave(t, 17, 29, 41);
    this.pitch = (k * 0.03 * wave(t, 1.9, 4.3, 7.1) + this.sinking * 0.004) * near + hum * 0.0009 * wave(t, 23, 37, 31);
    this.yaw = k * near * 0.016 * wave(t, 1.1, 2.3, 3.7);
    this.x = k * near * 0.35 * wave(t, 1.7, 3.1, 6.1);
    this.y = 0;
    if (paved) {
      // Runways are uneven: long dips, felt as heaving and nodding that grow with speed.
      const fast = wheels * wheels;
      this.y += fast * 0.05 * wave(t, 9, 13.7, 21);
      this.pitch += fast * 0.0042 * wave(t, 7, 11.3, 17);
      this.roll += fast * 0.0036 * wave(t, 5.3, 8.9, 14.1);
      this.dip -= dt * (0.35 + wheels * 2.6) * Math.min(1, v / 4);
      if (this.dip <= 0) {
        this.dip = 0.4 + Math.random() * 1.2;
        this.knock = (0.4 + Math.random() * 0.6) * (0.3 + wheels * 0.7);
        this.fall -= this.knock * 0.55;
        this.beat -= (0.6 + Math.random() * 0.6) * (0.8 + wheels * 0.4);
      }
    }
    // The landing gear springs back after touchdown.
    this.fall += (-this.drop * 55 - this.fall * 6.5) * dt;
    this.drop += this.fall * dt;
    this.kick = Math.max(0, (this.kick ?? 0) - dt * 0.7);
    this.y += (k * 0.75 * wave(t, 2.3, 4.9, 8.3) + this.sink) * near + hum * 0.016 * wave(t, 31, 43, 53) + this.drop + this.kick * 0.03 * Math.sin(t * 61);
    // The nose dips under braking and lifts when power comes on.
    const push = this.v === null ? 0 : Math.max(-5, Math.min(5, (v - this.v) / (dt * Math.max(1, rate))));
    this.v = v;
    const dive = ((a.onGround ? push * 0.0022 : 0) - this.dive) * Math.min(1, dt * 3);
    this.dive += dive;
    this.pitch += this.dive + this.drop * 0.02;
    this.#flex(dt, a, dive);
  }

  // The wings are springs on the ground: they hang a little and swing slightly over bumps and when the
  // brakes bite. In the air they settle into one fixed, gently raised shape.
  #flex(dt, a, dive) {
    const lift = a.onGround ? Math.min(1, ((a.ias ?? a.speed) / 72) ** 2) * (a.spoiler ? 0.3 : 0.8) : 1;
    const rest = -0.2 + lift * 0.55;
    if (a.onGround) {
      // The body jumping up leaves the tips behind, and the other way round.
      this.beat -= (this.fall - this.was) * 0.3;
      this.beat += dive * 160;
    }
    this.was = this.fall;
    // In the air the spring is slow and fully damped, so nothing makes it swing.
    const [pull, drag] = a.onGround ? [64, 2.2] : [4, 4];
    // Small steps keep the spring stable when frames are slow.
    const n = Math.ceil(dt / 0.01), h = dt / n;
    for (let i = 0; i < n; i++) {
      this.beat += ((rest - this.wing) * pull - this.beat * drag) * h;
      this.wing += this.beat * h;
    }
    this.wing = Math.max(-0.6, Math.min(0.8, this.wing));
  }
}
