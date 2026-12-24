import { CLOSURES, LANE } from './corridor';

/** Solid objects standing in closed lanes. Scenery draws them, the simulation collides with them. */
export interface Hazard {
  readonly kind: 'barrel' | 'truck';
  readonly s: number;
  readonly d: number;
  readonly halfLength: number;
  readonly halfWidth: number;
}

/** Each closure gets a barrel taper, an arrow-board truck and a barrel line along its open edge. */
export const HAZARDS: readonly Hazard[] = CLOSURES.flatMap(({ lane, from, to }) => {
  const leftSide = lane === 0;
  const near = (leftSide ? lane : lane + 1) * LANE, far = (leftSide ? lane + 1 : lane) * LANE;
  const barrel = (s: number, d: number): Hazard => ({ kind: 'barrel', s, d, halfLength: 0.32, halfWidth: 0.32 });
  const taper = Array.from({ length: 7 }, (_, i) => barrel(from + i * 7, near + (far - near) * ((i + 0.5) / 7)));
  const inset = leftSide ? -0.45 : 0.45;
  const line = Array.from({ length: Math.floor((to - from - 60) / 18) }, (_, i) => barrel(from + 60 + i * 18, far + inset));
  const truck: Hazard = { kind: 'truck', s: from + 75, d: (lane + 0.5) * LANE, halfLength: 4.5, halfWidth: 1.25 };
  return [...taper, truck, ...line];
}).sort((a, b) => a.s - b.s);
