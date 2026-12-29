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
const BYRNE = [leg(360), leg(840, -76), leg(380), leg(900, 60), leg(400)];
const LOOP = [leg(480), leg(720, 64), leg(600), leg(460, 44), leg(460)];
const WACKER = [
  leg(260), leg(560, 74), leg(50), leg(400, -44), leg(60), leg(520, 82), leg(50), leg(400, -40), leg(60), leg(430, 56),
];
// Oak Street reverses through two 52 degree bends. The long tangent carries the main bridge span.
const LAKE = [leg(300), leg(785, -98), leg(580, -72), leg(920), leg(490, 52), leg(130), leg(490, -52), leg(2068), leg(1140, 90), leg(1558)];
const SKYWAY = [leg(1080, 90), leg(3409), leg(1300, 90), leg(1720), leg(1710, -180), leg(270)];
export const LEGS: readonly Leg[] = [...ADDAMS, ...OHARE, ...KENNEDY, ...BYRNE, ...LOOP, ...WACKER, ...LAKE, ...SKYWAY];

const total = (legs: readonly Leg[]) => legs.reduce((sum, l) => sum + l.len, 0);
/** One lap, metres. */
export const LOOP_LENGTH = total(LEGS);
const OHARE_START = total(ADDAMS);
const KENNEDY_START = OHARE_START + total(OHARE);
const BYRNE_START = KENNEDY_START + total(KENNEDY);
const LOOP_START = BYRNE_START + total(BYRNE);
const WACKER_START = LOOP_START + total(LOOP);
/** The last 220 metres of the approach are still under the city. */
export const LAKE_START = WACKER_START + total(WACKER) + 220;
export const LAKE_LEVEL = -1.5;

export type DistrictId = 'addams' | 'ohare' | 'kennedy' | 'byrne' | 'loop' | 'wacker' | 'lake' | 'skyway';
export interface District {
  readonly id: DistrictId;
  readonly name: string;
  /** On a route strip, where space is short. */
  readonly short: string;
  readonly detail: string;
  readonly start: number;
}
export const DISTRICTS: readonly District[] = [
  { id: 'addams', name: 'Jane Addams Tollway', short: 'Jane Addams', detail: 'I-90, Schaumburg', start: 0 },
  { id: 'ohare', name: "O'Hare Approach", short: 'O’Hare', detail: 'I-90 and I-190', start: OHARE_START },
  { id: 'kennedy', name: 'Kennedy Expressway', short: 'Kennedy', detail: 'I-90 and I-94', start: KENNEDY_START },
  { id: 'byrne', name: 'Jane Byrne Interchange', short: 'Jane Byrne', detail: 'I-90/94 and I-290', start: BYRNE_START },
  { id: 'loop', name: 'The Loop', short: 'The Loop', detail: 'Downtown Chicago', start: LOOP_START },
  { id: 'wacker', name: 'Lower Wacker Drive', short: 'Lower Wacker', detail: 'Clearance 13 ft 6 in', start: WACKER_START },
  { id: 'lake', name: 'Lake Shore Drive', short: 'Lake Shore', detail: 'DuSable • Stormfront Causeway', start: LAKE_START },
  { id: 'skyway', name: 'Calumet Skyway', short: 'Calumet Skyway', detail: 'I-90 • Industrial Horizon', start: LAKE_START - 220 + total(LAKE) },
];

/** Where the tall lighting outside the tunnel gives way to the tollway's. */
export const RETURN_LIGHTS = 36700;
/** Whose street lamps stand here. The tollway's begin before the lap does. */
export const lampsAt = (s: number): DistrictId => (s > RETURN_LIGHTS ? 'addams' : districtAt(s).id);
/** Districts relit with LED luminaires. The others still burn sodium. */
export const LED_LIT: ReadonlySet<DistrictId> = new Set<DistrictId>(['addams', 'ohare', 'loop']);

export function districtAt(s: number): District {
  let i = DISTRICTS.length - 1;
  while (i > 0 && s < DISTRICTS[i]!.start) i--;
  return DISTRICTS[i]!;
}

/** Elevation keys [s, metres]. The spline smooths between them. */
export const ELEVATION: readonly (readonly [number, number])[] = [
  [0, 0], [900, 0.5], [1550, 6.5], [2300, -1.5], [3150, 5], [3900, 0], [4500, 1],
  [5300, 9], [6150, 2], [7000, 3], [7600, 12], [8500, 3], [9500, 0],
  [10100, -3], [11000, -6], [12400, -5], [13400, -3], [14300, 8], [15100, 19], [15900, 24], [16700, 13],
  [17500, 8], [18400, 10], [19150, 8], [20150, -12], [21200, -9], [22000, -12], [22900, 2], [23600, 4],
  [24400, 2], [25600, 3], [26700, 1], [27900, 4], [29200, 2], [30100, 3], [30900, 8],
  [31900, 28], [33100, 58], [34100, 61], [35000, 49], [36300, 15], [37300, 4], [38200, 9], [39500, 0],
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
  /** How high the road stands above the ground, in storeys of 8 m. */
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
  { at: 14060, over: 320, lanes: 6, shoulderL: 2.6, shoulderR: 3.2, median: 3, oncoming: 3, trench: 0, raised: 2 },
  // Six lanes run on well past the fork, so nobody coming down off the flyover meets a lane that ends.
  { at: 16600, over: 300, lanes: 6, shoulderL: 2.4, shoulderR: 2.6, median: 9.4, oncoming: 3, trench: 0, raised: 0 },
  { at: 17400, over: 240, lanes: 5, shoulderL: 2.4, shoulderR: 2.6, median: 9.4, oncoming: 3, trench: 0, raised: 0 },
  { at: 19260, over: 260, lanes: 4, shoulderL: 1.5, shoulderR: 1.8, median: 3.6, oncoming: 3, trench: 1, raised: 0 },
  { at: 22480, over: 260, lanes: 4, shoulderL: 2.6, shoulderR: 3.2, median: 3, oncoming: 3, trench: 0, raised: 0 },
  { at: 22860, over: 260, lanes: 4, shoulderL: 2.6, shoulderR: 3.2, median: 3, oncoming: 3, trench: 0, raised: 1 },
  { at: 24500, over: 260, ...D1, lanes: 4, median: 3, oncoming: 4, raised: 1 },
  { at: 30400, over: 280, ...D1, lanes: 4, oncoming: 4, raised: 1 },
  { at: 36600, over: 400, ...D1, lanes: 4, oncoming: 4 },
  { at: 38500, over: 320, ...D1 },
];

/** Lower Wacker: the stretch under the city, and where its lights turn from sodium to emerald. */
export const TUNNEL = { from: 19728, to: 22404, emerald: 22044, bay: 12, wearStep: .61803399 } as const;
/** Its cross-section: walls and light tubes by offset d, column rows down the median, ceiling height and depth of the beams. */
export const TUNNEL_SHAPE = { left: -19.95, right: 17.05, ceiling: 6.1, beam: 1, tubes: [3.7, 11.1, -10.3, -14], columns: [-2.75, -4.35] } as const;
/** 0 in the storm, 1 once the tunnel's roof is `over` metres behind the car. */
export const indoors = (s: number, over = 30) => Math.max(0, Math.min(1, Math.min(s - TUNNEL.from, TUNNEL.to - s) / over));

/** Lanes shut for road works, shown as a red X on the gantries upstream. Lane 0 is the leftmost. */
export interface Closure { readonly lane: number; readonly from: number; readonly to: number }
export const CLOSURES: readonly Closure[] = [
  { lane: 0, from: 2050, to: 2420 },
  { lane: 4, from: 3560, to: 3900 },
  { lane: 0, from: 5950, to: 6250 },
  { lane: 4, from: 9000, to: 9330 },
  { lane: 0, from: 10950, to: 11300 },
  { lane: 4, from: 12050, to: 12400 },
  { lane: 4, from: 18180, to: 18480 },
  { lane: 0, from: 23900, to: 24200 },
];

/**
 * The fork at the Jane Byrne. Lane `gore` ends in a crash cushion at `from`. The lanes to its left stay on the
 * expressway. The lanes to its right peel off onto a flyover that rises `lift` metres and swings `spread` metres
 * out, and come back down beside the expressway at `to`.
 */
export const FORK = { from: 15240, to: 16560, gore: 3, spread: 58, lift: 11 } as const;
