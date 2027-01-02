import { type District, districtAt, FORK, indoors, LANE, type Section, TUNNEL } from './corridor';
import { type Frame, Sec, type SectionData } from './track';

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

export const KENNEDY_SPLIT = { from: 11480, to: 12580, divider: 2 * LANE, left: 'express', right: 'local' } as const;
export const DECK = { from: 19520, to: 22612, divider: 2 * LANE, left: 'lower', right: 'upper' } as const;
const BYRNE = { ...FORK, divider: GORE_D, left: 'expressway', right: 'flyover' } as const;
export type Split = typeof KENNEDY_SPLIT | typeof DECK | typeof BYRNE;
export type Branch = Split['left' | 'right'];
export const ROUTES = {
  express: { name: 'Express', detail: '2 lanes, ×1.5', factor: 1.5 },
  local: { name: 'Local', detail: '3 lanes', factor: 1 },
  expressway: { name: 'The Loop', detail: '3 lanes, ×1.25', factor: 1.25 },
  flyover: { name: 'Skyline Flyover', detail: '2 lanes, boost', factor: 1 },
  lower: { name: 'Lower Wacker', detail: 'Tunnel, ×1.5', factor: 1.5 },
  upper: { name: 'Upper Wacker', detail: 'Open deck', factor: 1 },
} as const;

/** A positive lead includes the approach. All consumers use the same divider. */
export function splitAt(s: number, lead = 0): Split | undefined {
  if (s > KENNEDY_SPLIT.from - lead && s < KENNEDY_SPLIT.to) return KENNEDY_SPLIT;
  if (s > BYRNE.from - lead && s < BYRNE.to) return BYRNE;
  if (s > DECK.from - lead && s < DECK.to) return DECK;
}

export const branchAt = (split: Split, d: number): Branch => d > split.divider ? split.right : split.left;
export const upperDeck = (s: number, d: number) => s > DECK.from && s < DECK.to && d > DECK.divider && d < 21;
export const tunnelAt = (s: number, d: number) => upperDeck(s, d) ? 0 : indoors(s);

const UPPER: District = { id: 'wacker', name: 'Upper Wacker Drive', short: 'Upper Wacker', detail: 'Open deck', start: DECK.from };
export function routeDistrict(s: number, d: number): District {
  const district = districtAt(s);
  return district.id === 'wacker' && upperDeck(s, d) ? UPPER : district;
}

/** Climb and descend over the portals with a level tangent at each join. */
const CLIMB = TUNNEL.from - DECK.from, HEIGHT = 18;
export function deckHeight(s: number): number {
  const t = Math.min(1, Math.max(0, Math.min(s - DECK.from, DECK.to - s) / CLIMB));
  return HEIGHT * t * t * (3 - 2 * t);
}

export function raiseDeck(s: number, f: Frame): void {
  f.py += deckHeight(s);
  const t = Math.min(s - DECK.from, DECK.to - s) / CLIMB;
  if (t >= 1) return;
  const slope = 6 * HEIGHT * t * (1 - t) / CLIMB * (s < TUNNEL.from ? 1 : -1);
  const cos = 1 / Math.sqrt(1 + slope * slope), sin = slope * cos;
  const { fx, fy, fz, ux, uy, uz } = f;
  f.fx = fx * cos + ux * sin; f.fy = fy * cos + uy * sin; f.fz = fz * cos + uz * sin;
  f.ux = ux * cos - fx * sin; f.uy = uy * cos - fy * sin; f.uz = uz * cos - fz * sin;
  f.grade = f.fy;
  f.run = 1 / cos;
}

export const inFork = (s: number) => s > FORK.from && s < FORK.to;
/** Is the pavement at (s, d) on the ramp? Land beyond the ramp's far edge belongs to the main road again. */
export const onRamp = (s: number, d: number) => inFork(s) && d > GORE_D && d < (FORK.gore + 3) * LANE + 6;
/** Lanes on the same road as offset d, one bit each. */
export function branchMask(split: Split, d: number): number {
  const right = d > split.divider;
  if (split === BYRNE) return right ? ~((2 << FORK.gore) - 1) : (1 << FORK.gore) - 1;
  const left = (1 << (split.divider / LANE)) - 1;
  return right ? ~left : left;
}
export function lanesInReach(s: number, d: number): number {
  const split = splitAt(s, COMMIT);
  return split ? branchMask(split, d) : ~0;
}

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
  const split = splitAt(s);
  out.left = split && d > split.divider ? split.divider + GORE_HALF : -c.shoulderL;
  out.right = split && d <= split.divider ? split.divider - GORE_HALF : c.lanes * LANE + c.shoulderR;
  return out;
}

export function pavementInto(s: number, d: number, c: SectionData, out: Float64Array): void {
  const split = splitAt(s), cf = c.f;
  out[0] = split && d > split.divider ? split.divider + GORE_HALF : -cf[Sec.ShoulderL]!;
  out[1] = split && d <= split.divider ? split.divider - GORE_HALF : cf[Sec.Lanes]! * LANE + cf[Sec.ShoulderR]!;
}

const swing = new Float64Array(3);
/** Quintic ease out to 1 and back over the fork, with its first and second derivatives by distance. */
function swingAt(s: number): Float64Array {
  const length = FORK.to - FORK.from, over = length * SWING, u = s - FORK.from, away = u < length / 2;
  const t = Math.min(1, (away ? u : length - u) / over);
  swing[0] = t * t * t * (t * (t * 6 - 15) + 10);
  swing[1] = ((30 * t * t * (t - 1) * (t - 1)) / over) * (away ? 1 : -1);
  swing[2] = (60 * t * (t - 1) * (2 * t - 1)) / (over * over);
  return swing;
}

/** How far out along its swing the ramp is at (s, d): 0 anywhere on the main road, 1 at its widest and highest. */
export function peeled(s: number, d: number): number {
  if (!(s > FORK.from && s < FORK.to && d > GORE_D && d < (FORK.gore + 3) * LANE + 6)) return 0;
  const length = FORK.to - FORK.from, over = length * SWING, u = s - FORK.from;
  const t = Math.min(1, (u < length * 0.5 ? u : length - u) / over);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Move a frame of the main road onto the ramp at the same s. */
export function peelOff(s: number, f: Frame): void {
  const sw = swingAt(s), x = sw[0]!, slope = sw[1]!, bend = sw[2]!;
  const aside = slope * FORK.spread, turned = Math.sqrt(1 + aside * aside), cos = 1 / turned, sin = aside / turned;
  const { fx, fy, fz, rx, ry, rz, kappa } = f, level = Math.sqrt(fx * fx + fz * fz), out = x * FORK.spread;
  // Out along the level, so the main road's banking does not sink the ramp.
  const px = f.px + rx * PIVOT - (fz / level) * out, py = f.py + ry * PIVOT + x * FORK.lift, pz = f.pz + rz * PIVOT + (fx / level) * out;
  // Forward, climbing with the ramp.
  f.fx = fx * cos + rx * sin; f.fy = fy * cos + ry * sin + slope * FORK.lift * cos; f.fz = fz * cos + rz * sin;
  const n = 1 / Math.sqrt(f.fx * f.fx + f.fy * f.fy + f.fz * f.fz);
  f.fx *= n; f.fy *= n; f.fz *= n;
  // Right, leaning into the extra turn.
  const extra = (bend * FORK.spread) / (turned * turned), flat = Math.sqrt(f.fx * f.fx + f.fz * f.fz), hx = -f.fz / flat, hz = f.fx / flat;
  const lean = f.bank + Math.max(-0.05, Math.min(0.05, extra * 55)), cb = Math.cos(lean), sb = Math.sin(lean);
  const vx = -hz * f.fy, vy = hz * f.fx - hx * f.fz, vz = hx * f.fy;
  f.rx = hx * cb - vx * sb; f.ry = -vy * sb; f.rz = hz * cb - vz * sb;
  f.ux = vx * cb + hx * sb; f.uy = vy * cb; f.uz = vz * cb + hz * sb;
  f.px = px - f.rx * PIVOT; f.py = py - f.ry * PIVOT; f.pz = pz - f.rz * PIVOT;
  f.kappa = kappa + extra;
  f.bank = lean;
  f.grade = f.fy;
  const dr = 1 - kappa * (out + PIVOT);
  f.run = Math.sqrt(dr * dr + aside * aside) + f.kappa * PIVOT;
}
