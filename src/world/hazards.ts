import { CLOSURES, FORK, LANE } from './corridor';
import { DECK, GORE_D, KENNEDY_SPLIT } from './fork';

/** Solid objects standing in closed lanes. Scenery draws them, the simulation collides with them. Only barrels give way. */
export interface Hazard {
  readonly kind: 'barrel' | 'truck' | 'cushion';
  readonly s: number;
  readonly d: number;
  readonly halfLength: number;
  readonly halfWidth: number;
  /** A flare burning beside it, or a lamp on top that flashes this far through the wave running up the taper, 0 to 1. */
  readonly lamp?: number | 'flare';
}

const barrel = (s: number, d: number, lamp?: Hazard['lamp']): Hazard => ({ kind: 'barrel', s, d, halfLength: 0.32, halfWidth: 0.32, lamp });

/** Barrels and flares on the shoulder ahead of a closure: how many, how far apart and how far off the edge line, metres. */
const LEAD = { count: 9, step: 28, off: 1.15 } as const;
/** Barrels that walk the traffic out of the lane, and the metres between them. */
const TAPER = { count: 12, step: 9 } as const;
const SHUT = TAPER.count * TAPER.step;
/** Times a second the taper's lamps run up it, and the part of a beat each is lit for. */
export const WAVE = 1.15, BLINK = .34;

/**
 * Each closure takes the shoulder first, a quarter of a kilometre early. Then a long taper walks out across the lane to an
 * arrow-board truck, and a line of barrels runs on along the open edge.
 */
const WORKS = CLOSURES.flatMap(({ lane, from, to }) => {
  const leftSide = lane === 0;
  const near = (leftSide ? lane : lane + 1) * LANE, far = (leftSide ? lane + 1 : lane) * LANE;
  const lead = Array.from({ length: LEAD.count }, (_, i) => barrel(from - (i + 1) * LEAD.step, near + (leftSide ? -LEAD.off : LEAD.off), 'flare'));
  const taper = Array.from({ length: TAPER.count }, (_, i) => barrel(from + i * TAPER.step, near + (far - near) * ((i + 0.5) / TAPER.count), i / TAPER.count));
  const inset = leftSide ? -0.45 : 0.45;
  const line = Array.from({ length: Math.floor((to - from - SHUT) / 18) }, (_, i) => barrel(from + SHUT + i * 18, far + inset));
  const truck: Hazard = { kind: 'truck', s: from + SHUT + 14, d: (lane + 0.5) * LANE, halfLength: 4.5, halfWidth: 1.25 };
  return [...lead, ...taper, truck, ...line];
});

/** A line of barrels down the gore, then the cushion on the nose of the divider. */
const NOSE: readonly Hazard[] = [
  ...[KENNEDY_SPLIT, DECK].map(({ from, divider }) => ({
    kind: 'cushion' as const, s: from - 2, d: divider, halfLength: 3, halfWidth: .56,
  })),
  ...Array.from({ length: 8 }, (_, i) => barrel(FORK.from - 98 + i * 12, GORE_D)),
  { kind: 'cushion', s: FORK.from - 2, d: GORE_D, halfLength: 3, halfWidth: 0.7 },
];

export const HAZARDS: readonly Hazard[] = [...WORKS, ...NOSE].sort((a, b) => a.s - b.s);
