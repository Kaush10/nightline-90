import type { DistrictId } from './corridor';

/** A speed camera over the road. Only a car doing at least `mph` sets it off. */
export interface Trap { readonly district: DistrictId; readonly s: number; readonly mph: number }

/** One in every district, in the order of DISTRICTS. Each hangs on a lane-signal gantry with room to build speed before it. */
export const TRAPS: readonly Trap[] = [
  { district: 'addams', s: 1240, mph: 130 },
  { district: 'ohare', s: 8740, mph: 135 },
  { district: 'kennedy', s: 10600, mph: 140 },
  { district: 'byrne', s: 16610, mph: 130 },
  { district: 'loop', s: 17940, mph: 130 },
  // The gantry stands in the open approach, before Upper and Lower Wacker part.
  { district: 'wacker', s: 19480, mph: 140 },
  { district: 'lake', s: 26300, mph: 145 },
  { district: 'skyway', s: 38000, mph: 160 },
];
