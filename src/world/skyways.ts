import { makeFrame, type Track } from './track';

/**
 * The flyovers that wind over, under and beside the interchange. Each is a line of [s, d, h] points in road
 * coordinates, so a crossing is stated as what matters: where it meets the road, and how far above or below.
 */
type Knot = readonly [s: number, d: number, h: number];
interface Skyway {
  readonly knots: readonly Knot[];
  /** Metres between cars in each lane. */
  readonly gap: number;
}

/** A helix beside the road between two heights, joined to a road leading in and one leading out. */
const spiral = (into: readonly Knot[], s: number, d: number, radius: number, turns: number, from: number, to: number, way: 1 | -1, out: readonly Knot[]): Knot[] => {
  const n = Math.round(turns * 12);
  return [...into, ...Array.from({ length: n + 1 }, (_, i): Knot => {
    const a = way * (i / n) * turns * Math.PI * 2;
    return [s + Math.sin(a) * radius, d + Math.cos(a) * radius, from + ((to - from) * i) / n];
  }), ...out];
};

export const SKYWAYS: readonly Skyway[] = [
  // Over the approach, low and close, one from either side.
  { gap: 46, knots: [[14160, 230, -9], [14230, 150, 0], [14310, 70, 9.5], [14390, 8, 12], [14480, -60, 12], [14580, -140, 8], [14690, -240, 0]] },
  { gap: 52, knots: [[14760, -260, 4], [14790, -160, 11], [14830, -65, 15.5], [14890, 10, 16.5], [14970, 90, 15], [15060, 180, 10], [15160, 290, 3]] },
  // Under the road at the fork: the Eisenhower running west.
  { gap: 30, knots: [[15100, 330, -14], [15180, 200, -13.5], [15260, 80, -13], [15330, -30, -13], [15400, -140, -13.5], [15480, -300, -14]] },
  { gap: 34, knots: [[15440, -310, -14], [15365, -145, -13.5], [15296, -34, -13], [15226, 76, -13], [15146, 196, -13.5], [15066, 326, -14]] },
  // The top deck, over both roads of the fork.
  { gap: 40, knots: [[15520, -300, 9], [15580, -190, 20], [15660, -90, 30], [15760, 0, 35], [15870, 100, 35], [15980, 200, 30], [16090, 310, 20]] },
  { gap: 48, knots: [[15760, 330, 8], [15850, 230, 17], [15960, 140, 24], [16080, 60, 27], [16200, -20, 25], [16310, -110, 18], [16420, -230, 8]] },
  // Two spirals: ground to sky on the left, and a second up to the shoulder of the flyover on the right.
  { gap: 42, knots: spiral([[14900, -96, -14], [14990, -89, -13.8]], 15080, -150, 62, 1.75, -13, 24, 1, [[15030, -60, 26.5], [15075, 30, 27.5], [15160, 120, 27], [15280, 220, 23], [15420, 320, 15]]) },
  { gap: 44, knots: spiral([[16460, 276, -14], [16370, 268, -13]], 16280, 205, 60, 1.5, -12, 20, -1, [[16350, 141, 19], [16440, 126, 14], [16540, 119, 8], [16660, 132, 0]]) },
];

/** One cross-section of a skyway: its middle and the direction to its right, in the world. */
export interface Post {
  readonly s: number; readonly d: number; readonly h: number;
  readonly x: number; readonly y: number; readonly z: number;
  readonly rx: number; readonly ry: number; readonly rz: number;
  /** Distance along the skyway. */
  readonly run: number;
}

const FINE = 24;
const LEAN = 0.06;

/** Road coordinates to the world. Beyond the road's own banked width the offset runs level, as the scenery does. */
export function beside(track: Track, s: number, d: number, h: number, f = makeFrame()): { x: number; y: number; z: number } {
  track.sample(track.wrap(s), f);
  const flat = Math.hypot(f.fx, f.fz);
  return { x: f.px - (f.fz / flat) * d, y: f.py + h, z: f.pz + (f.fx / flat) * d };
}

const spline = (a: number, b: number, c: number, d: number, t: number) =>
  0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

/** Posts along a skyway, close together where it turns tightly. */
export function traceSkyway(track: Track, { knots }: Skyway): Post[] {
  const fine: { s: number; d: number; h: number; x: number; y: number; z: number }[] = [];
  const at = (i: number) => knots[Math.max(0, Math.min(knots.length - 1, i))]!;
  for (let i = 0; i + 1 < knots.length; i++) {
    for (let k = 0; k < FINE || (i + 2 === knots.length && k === FINE); k++) {
      const [s, d, h] = [0, 1, 2].map((c) => spline(at(i - 1)[c]!, at(i)[c]!, at(i + 1)[c]!, at(i + 2)[c]!, k / FINE)) as [number, number, number];
      fine.push({ s, d, h, ...beside(track, s, d, h) });
    }
  }
  const posts: Post[] = [];
  let run = 0, kept = -Infinity, last = 0;
  fine.forEach((p, i) => {
    const a = fine[Math.max(0, i - 1)]!, b = fine[Math.min(fine.length - 1, i + 1)]!;
    if (i) run += Math.hypot(p.x - a.x, p.y - a.y, p.z - a.z);
    const heading = Math.atan2(b.x - a.x, a.z - b.z), swing = Math.atan2(Math.sin(heading - last), Math.cos(heading - last));
    if (i && i < fine.length - 1 && run - kept < 13 && Math.abs(swing) < 0.09) return;
    const lean = Math.max(-LEAN, Math.min(LEAN, (i ? swing / Math.max(1, run - kept) : 0) * 8)), flat = Math.cos(lean);
    posts.push({ ...p, run, rx: Math.cos(heading) * flat, ry: -Math.sin(lean), rz: Math.sin(heading) * flat });
    kept = run;
    last = heading;
  });
  return posts;
}
