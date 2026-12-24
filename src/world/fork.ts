import { FORK, LANE, type Section } from './corridor';
import type { Frame } from './track';

/** The line between the two roads, down the middle of the gore lane. */
export const GORE_D = (FORK.gore + 0.5) * LANE;
/** Pavement stops this far short of that line on both roads, at the foot of a barrier. */
export const GORE_HALF = 0.55;
/** Centre line of the ramp. */
export const RAMP_MID = 19.5;
/** This close to the nose it is too late to cross over. */
const COMMIT = 260;
/** Share of the fork spent swinging out, and again coming back. */
const SWING = 0.42;
/** The ramp turns about its own middle. */
const PIVOT = (FORK.gore + 2) * LANE;

export type Branch = 'expressway' | 'flyover';

export const inFork = (s: number) => s > FORK.from && s < FORK.to;
/** Is the pavement at (s, d) on the ramp? Land beyond the ramp's far edge belongs to the main road again. */
export const onRamp = (s: number, d: number) => inFork(s) && d > GORE_D && d < (FORK.gore + 3) * LANE + 6;
/** Lanes on the same road as offset d, one bit each. */
export const branchMask = (d: number) => (d > GORE_D ? ~((2 << FORK.gore) - 1) : (1 << FORK.gore) - 1);
/** Which road offset d leads to. */
export const branchAt = (d: number): Branch => (d > GORE_D ? 'flyover' : 'expressway');
/** Lanes a careful driver at (s, d) can still choose from. */
export const lanesInReach = (s: number, d: number) => (s > FORK.from - COMMIT && s < FORK.to ? branchMask(d) : ~0);

/** Traffic sorts itself out for the fork this far ahead of the nose. */
const SORTING = 1500;
export const nearFork = (s: number) => s > FORK.from - SORTING && s < FORK.to;
/** How far across its own road a lane lies: 0 in the fast lane, 1 in the slowest. */
export function laneRank(s: number, lane: number, lanes: number): number {
  const split = nearFork(s) && lanes > FORK.gore + 1, right = split && lane > FORK.gore;
  const first = right ? FORK.gore + 1 : 0, last = split && !right ? FORK.gore - 1 : Math.round(lanes) - 1;
  return Math.min(1, (lane - first) / Math.max(1, last - first));
}

/** Left and right limits of the pavement a car at (s, d) is driving on. */
export function pavement(s: number, d: number, c: Section, out: { left: number; right: number }): typeof out {
  const forked = inFork(s);
  out.left = forked && d > GORE_D ? GORE_D + GORE_HALF : -c.shoulderL;
  out.right = forked && d <= GORE_D ? GORE_D - GORE_HALF : c.lanes * LANE + c.shoulderR;
  return out;
}

const swing = { x: 0, slope: 0, bend: 0 };
/** Quintic ease out to 1 and back over the fork, with its first and second derivatives by distance. */
function swingAt(s: number): typeof swing {
  const length = FORK.to - FORK.from, over = length * SWING, u = s - FORK.from, away = u < length / 2;
  const t = Math.min(1, (away ? u : length - u) / over);
  swing.x = t * t * t * (t * (t * 6 - 15) + 10);
  swing.slope = ((30 * t * t * (t - 1) * (t - 1)) / over) * (away ? 1 : -1);
  swing.bend = (60 * t * (t - 1) * (2 * t - 1)) / (over * over);
  return swing;
}

/** How far out along its swing the ramp is at (s, d): 0 anywhere on the main road, 1 at its widest and highest. */
export const peeled = (s: number, d: number) => (onRamp(s, d) ? swingAt(s).x : 0);

/** Move a frame of the main road onto the ramp at the same s. */
export function peelOff(s: number, f: Frame): void {
  const { x, slope, bend } = swingAt(s);
  const aside = slope * FORK.spread, turned = Math.hypot(1, aside), cos = 1 / turned, sin = aside / turned;
  const { fx, fy, fz, rx, ry, rz, kappa } = f, level = Math.hypot(fx, fz), out = x * FORK.spread;
  // Out along the level, so the main road's banking does not sink the ramp.
  const px = f.px + rx * PIVOT - (fz / level) * out, py = f.py + ry * PIVOT + x * FORK.lift, pz = f.pz + rz * PIVOT + (fx / level) * out;
  // Forward, climbing with the ramp.
  f.fx = fx * cos + rx * sin; f.fy = fy * cos + ry * sin + slope * FORK.lift * cos; f.fz = fz * cos + rz * sin;
  const n = 1 / Math.hypot(f.fx, f.fy, f.fz);
  f.fx *= n; f.fy *= n; f.fz *= n;
  // Right, leaning into the extra turn.
  const extra = (bend * FORK.spread) / (turned * turned), flat = Math.hypot(f.fx, f.fz), hx = -f.fz / flat, hz = f.fx / flat;
  const lean = f.bank + Math.max(-0.05, Math.min(0.05, extra * 55)), cb = Math.cos(lean), sb = Math.sin(lean);
  const vx = -hz * f.fy, vy = hz * f.fx - hx * f.fz, vz = hx * f.fy;
  f.rx = hx * cb - vx * sb; f.ry = -vy * sb; f.rz = hz * cb - vz * sb;
  f.ux = vx * cb + hx * sb; f.uy = vy * cb; f.uz = vz * cb + hz * sb;
  f.px = px - f.rx * PIVOT; f.py = py - f.ry * PIVOT; f.pz = pz - f.rz * PIVOT;
  f.kappa = kappa + extra;
  f.bank = lean;
  f.grade = f.fy;
  f.run = Math.hypot(1 - kappa * (out + PIVOT), aside) + f.kappa * PIVOT;
}
