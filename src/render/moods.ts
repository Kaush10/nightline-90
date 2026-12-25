import type { DistrictId } from '../world/corridor';

/** How the storm and the street lighting look in one part of the route. */
interface Mood {
  readonly fogLow: Rgb;
  readonly fogHigh: Rgb;
  readonly glow: Rgb;
  readonly density: number;
  readonly lamp: Rgb;
}
type Rgb = readonly [number, number, number];

/** Lamp colours match the luminaires: LED on the tollway and downtown, sodium everywhere else. */
export const MOODS: Record<DistrictId | 'emerald', Mood> = {
  addams: { fogLow: [.092, .092, .098], fogHigh: [.030, .037, .053], glow: [.120, .072, .038], density: .00128, lamp: [.88, .90, .89] },
  ohare: { fogLow: [.080, .095, .112], fogHigh: [.027, .038, .056], glow: [.070, .066, .058], density: .00120, lamp: [1.00, 1.09, 1.16] },
  kennedy: { fogLow: [.122, .088, .072], fogHigh: [.044, .040, .051], glow: [.190, .100, .054], density: .00138, lamp: [1.42, .75, .28] },
  byrne: { fogLow: [.100, .094, .096], fogHigh: [.034, .040, .057], glow: [.190, .106, .066], density: .00110, lamp: [1.24, 1.08, .84] },
  loop: { fogLow: [.088, .080, .092], fogHigh: [.034, .037, .054], glow: [.088, .046, .048], density: .00142, lamp: [1.06, 1.05, 1.00] },
  wacker: { fogLow: [.070, .038, .015], fogHigh: [.054, .030, .012], glow: [0, 0, 0], density: .00215, lamp: [1.50, .75, .22] },
  emerald: { fogLow: [.018, .068, .038], fogHigh: [.015, .052, .030], glow: [0, 0, 0], density: .00205, lamp: [.16, 1.30, .56] },
  lake: { fogLow: [.050, .094, .130], fogHigh: [.016, .030, .056], glow: [.060, .086, .116], density: .00116, lamp: [1.40, .80, .33] },
  skyway: { fogLow: [.120, .078, .062], fogHigh: [.027, .034, .055], glow: [.230, .078, .036], density: .00130, lamp: [1.46, .77, .30] },
};
