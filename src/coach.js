// Landing guidance: tells the player what to do next on the way down. It never touches the controls.
import { DEG, KT, steady } from './physics.js';

const SLOPE = Math.tan(3 * DEG);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// Thrust to ask for now, in steps of 5%: the steady setting, less when too fast and more when too slow.
// `memo` keeps the last figure until the right one has clearly moved, so it does not flicker.
export function thrustFor(craft, memo = {}) {
  const { type } = craft, kt = craft.ias * KT, aim = type.vref + 3;
  const base = steady(type, craft.density, aim / KT / Math.sqrt(craft.density)).thrust;
  const off = aim - kt;
  const right = clamp(base + Math.sign(off) * clamp((Math.abs(off) - 3) * 0.015, 0, 0.3), 0, 1);
  if (memo.thrust === undefined || Math.abs(right - memo.thrust) > 0.045) memo.thrust = Math.round(right * 20) / 20;
  return memo.thrust;
}

// What the player should do next, or null when no runway is ahead. `g` is the craft's approachGuide().
// Judged by where the aircraft is heading, not only where it is, so the advice stops before it is overdone.
export function advise(craft, g = craft.approachGuide(), memo = {}) {
  if (!g || craft.onGround) return null;
  const kt = craft.ias * KT, { vref } = craft.type, close = g.dist < 2000;
  const height = (Math.tan((g.vertical + 3) * DEG) - SLOPE) * g.dist;
  if (g.dist < 1500 && height > 110) return { do: 'again' };
  // Gear, flaps and landing speed are for the last 9 km; further out only the way to the runway counts.
  const final = g.dist < 9000;
  if (final && !craft.gearDown) return { do: 'gear', urgent: close };
  if (final && craft.flaps < 3) return kt > 200 ? { do: 'slow', thrust: 0 } : { do: 'flaps', urgent: close };

  const thrust = thrustFor(craft, memo), gap = craft.throttle - thrust;
  // Once a change is asked for, it stays asked for until the lever is there.
  if (Math.abs(gap) > 0.06) memo.move = Math.sign(gap);
  else if (memo.move && gap * memo.move < 0.012) memo.move = 0;
  const power = final && memo.move ? { thrust, less: memo.move > 0 } : { thrust };

  // Sideways: the bank that brings the nose onto a line to the runway.
  const cross = Math.tan(g.lateral * DEG) * (g.dist + 2700);
  const wantTurn = clamp(-cross / Math.max(300, g.dist * 0.25), -0.35, 0.35) - g.track;
  const wantBank = clamp(wantTurn * 3, -18 * DEG, 18 * DEG) * (craft.agl < 60 ? 0.4 : 1), roll = wantBank - craft.bank;
  if (Math.abs(craft.bank) > 8 * DEG && (craft.agl < 60 || Math.abs(craft.bank) > 25 * DEG) && craft.bank * roll < 0) return { do: 'level', right: roll > 0, ...power };
  if (Math.abs(roll) > 4 * DEG) return Math.abs(wantBank) < 3 * DEG ? { do: 'level', right: roll > 0, ...power } : { do: 'turn', right: roll > 0, ...power };

  // Up and down: the climb or descent this nose position leads to, against the one that meets the path.
  const v = craft.speed, { alpha } = steady(craft.type, craft.density, Math.max(v, Math.min(50, craft.type.vref / KT * 0.72)), craft.flapPos);
  const heading = v * Math.sin(craft.pitch - alpha), want = clamp(-v * SLOPE - height / 7, -8, 1);
  const lift = want - (heading * 0.7 + craft.vel.y * 0.3);
  if (Math.abs(lift) > 1.3) return { do: lift > 0 ? 'up' : 'down', height, ...power };
  if (power.less !== undefined) return { do: 'thrust', ...power };
  return { do: 'hold', back: Math.abs(height) > 14, final, ...power };
}
