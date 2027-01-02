import type { DistrictId } from './corridor';
import type { Track } from './track';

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

/** The trap a car at `s` reaches within `notice` metres, by its place in TRAPS, or -1. One it is under or past is a whole lap off. */
export function trapAhead(track: Track, s: number, notice: number): number {
  const L = track.length;
  for (let i = 0; i < TRAPS.length; i++) {
    let away = TRAPS[i]!.s - s;
    if (away < 0 || away >= L) {
      away %= L;
      if (away < 0) away += L;
    }
    if (away > 0 && away <= notice) return i;
  }
  return -1;
}

/** The camera records tenths of a mile per hour, before conversion to display units. */
export const trapMph = (mph: number): number => Math.round(mph * 10) / 10;

/** A trap goes off at its own speed. Only a faster reading beats a record. */
export const clears = (trap: Trap, best: number, mph: number): boolean => best ? trapMph(mph) > trapMph(best) : mph >= trap.mph;
