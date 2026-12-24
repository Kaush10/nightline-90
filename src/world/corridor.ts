/**
 * The authored route: where the road goes, how wide it is and which lanes are open.
 * Everything here is data. Track geometry, traffic, scenery and signs all derive from it.
 *
 * Road coordinates used across the game:
 *   s  metres along the loop
 *   d  metres to the right of the left edge of the driver's leftmost lane
 *   h  metres above the pavement
 */

export const LANE = 3.7;

/** Path legs in driving order. `turn` is the heading change in degrees, positive to the right. */
export interface Leg { readonly len: number; readonly turn: number }

const leg = (len: number, turn = 0): Leg => ({ len, turn });

const ADDAMS = [leg(636), leg(700, 18), leg(191), leg(800, -30), leg(303), leg(650, 24), leg(426), leg(750, 16)];
const OHARE = [
  leg(700, 60), leg(197), leg(700, 62), leg(409), leg(650, -54), leg(750, 66), leg(486), leg(700, 50), leg(574),
];
const KENNEDY = [leg(700, 22), leg(650, -16), leg(970), leg(600, 14), leg(600, -12), leg(668)];
/** The interchange home. New districts go before it, and it changes so that the loop still turns 360 degrees and closes. */
const RETURN = [leg(1450, 200), leg(180), leg(650, -60), leg(191)];
export const LEGS: readonly Leg[] = [...ADDAMS, ...OHARE, ...KENNEDY, ...RETURN];

const total = (legs: readonly Leg[]) => legs.reduce((sum, l) => sum + l.len, 0);
const OHARE_START = total(ADDAMS);
const KENNEDY_START = OHARE_START + total(OHARE);
/** Where the Kennedy trench climbs out into the interchange that closes the loop. */
export const INTERCHANGE_START = KENNEDY_START + total(KENNEDY) + 112;

export type DistrictId = 'addams' | 'ohare' | 'kennedy';
export interface District {
  readonly id: DistrictId;
  readonly name: string;
  readonly detail: string;
  readonly start: number;
}
export const DISTRICTS: readonly District[] = [
  { id: 'addams', name: 'Jane Addams Tollway', detail: 'I-90, Schaumburg', start: 0 },
  { id: 'ohare', name: "O'Hare Approach", detail: 'I-90 and I-190', start: OHARE_START },
  { id: 'kennedy', name: 'Kennedy Expressway', detail: 'I-90 and I-94', start: KENNEDY_START },
];

export function districtAt(s: number): District {
  let found = DISTRICTS[0]!;
  for (const district of DISTRICTS) if (s >= district.start) found = district;
  return found;
}

/** Elevation keys [s, metres]. The spline smooths between them. */
export const ELEVATION: readonly (readonly [number, number])[] = [
  [0, 0], [900, 0.5], [1550, 6.5], [2300, -1.5], [3150, 5], [3900, 0], [4500, 1],
  [5300, 9], [6150, 2], [7000, 3], [7600, 12], [8500, 3], [9500, 0],
  [10100, -3], [11000, -6], [12400, -5], [13400, -3], [14250, 10], [15000, 17], [15700, 8],
];

/** Cross-section of the corridor. Each key ramps from the previous values over `over` metres. */
export interface Section {
  /** Driver's lanes. Fractional while a lane tapers in or out. */
  lanes: number;
  shoulderL: number;
  shoulderR: number;
  /** Width between the two carriageways. */
  median: number;
  oncoming: number;
  /** 1 where the road runs between retaining walls. */
  trench: number;
  /** 1 where the road is on a structure above the ground. */
  raised: number;
}
interface SectionKey extends Section { readonly at: number; readonly over: number }

const D1: Section = { lanes: 5, shoulderL: 2.4, shoulderR: 3.6, median: 2.4, oncoming: 5, trench: 0, raised: 0 };
export const SECTIONS: readonly SectionKey[] = [
  { at: 0, over: 260, ...D1 },
  { at: 700, over: 220, ...D1, lanes: 6 },
  { at: 1300, over: 120, ...D1, lanes: 6, raised: 1 },
  { at: 1700, over: 160, ...D1, lanes: 6 },
  { at: 2900, over: 260, ...D1 },
  { at: 4300, over: 240, ...D1, median: 9, oncoming: 4 },
  { at: 4900, over: 200, ...D1, median: 9, oncoming: 4, raised: 1 },
  { at: 5700, over: 200, ...D1, median: 9, oncoming: 4 },
  { at: 6500, over: 260, ...D1, lanes: 4, median: 3, oncoming: 4 },
  { at: 7150, over: 180, ...D1, lanes: 4, median: 3, oncoming: 4, raised: 1 },
  { at: 8050, over: 180, ...D1, lanes: 4, median: 3, oncoming: 4 },
  { at: 8500, over: 240, ...D1, lanes: 5, median: 3, oncoming: 4 },
  { at: 9450, over: 300, lanes: 5, shoulderL: 3, shoulderR: 3, median: 13, oncoming: 4, trench: 0, raised: 0 },
  { at: 9750, over: 260, lanes: 5, shoulderL: 3, shoulderR: 3, median: 13, oncoming: 4, trench: 1, raised: 0 },
  { at: 12650, over: 240, lanes: 4, shoulderL: 3, shoulderR: 3, median: 13, oncoming: 4, trench: 1, raised: 0 },
  { at: 13250, over: 320, lanes: 4, shoulderL: 2.6, shoulderR: 3.2, median: 3, oncoming: 3, trench: 0, raised: 0 },
  { at: 13750, over: 240, lanes: 4, shoulderL: 2.6, shoulderR: 3.2, median: 3, oncoming: 3, trench: 0, raised: 1 },
  { at: 15750, over: 260, ...D1, lanes: 4, median: 3, oncoming: 4 },
];

/** Lanes shut for road works, shown as a red X on the gantries upstream. Lane 0 is the leftmost. */
export interface Closure { readonly lane: number; readonly from: number; readonly to: number }
export const CLOSURES: readonly Closure[] = [
  { lane: 0, from: 2050, to: 2420 },
  { lane: 4, from: 3560, to: 3900 },
  { lane: 0, from: 5950, to: 6250 },
  { lane: 4, from: 9000, to: 9330 },
  { lane: 0, from: 10950, to: 11300 },
  { lane: 4, from: 12050, to: 12400 },
];
