import { CLOSURES, FORK, LANE } from './corridor';
import { DECK, GORE_D, KENNEDY_SPLIT } from './fork';

/** Solid objects standing in closed lanes. Scenery draws them, the simulation collides with them. Only barrels give way. */
export interface Hazard {
  readonly kind: 'barrel' | 'truck' | 'cushion';
  readonly s: number;
  readonly d: number;
  readonly halfLength: number;
  readonly halfWidth: number;
}

const barrel = (s: number, d: number): Hazard => ({ kind: 'barrel', s, d, halfLength: 0.32, halfWidth: 0.32 });

/** Each closure gets a barrel taper, an arrow-board truck and a barrel line along its open edge. */
const WORKS = CLOSURES.flatMap(({ lane, from, to }) => {
  const leftSide = lane === 0;
  const near = (leftSide ? lane : lane + 1) * LANE, far = (leftSide ? lane + 1 : lane) * LANE;
  const taper = Array.from({ length: 7 }, (_, i) => barrel(from + i * 7, near + (far - near) * ((i + 0.5) / 7)));
  const inset = leftSide ? -0.45 : 0.45;
  const line = Array.from({ length: Math.floor((to - from - 60) / 18) }, (_, i) => barrel(from + 60 + i * 18, far + inset));
  const truck: Hazard = { kind: 'truck', s: from + 75, d: (lane + 0.5) * LANE, halfLength: 4.5, halfWidth: 1.25 };
  return [...taper, truck, ...line];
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
