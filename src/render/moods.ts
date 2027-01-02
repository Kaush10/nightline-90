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
export const MOODS: Record<DistrictId | 'emerald' | 'mills', Mood> = {
  addams: { fogLow: [.092, .092, .098], fogHigh: [.030, .037, .053], glow: [.120, .072, .038], density: .00128, lamp: [.88, .90, .89] },
  ohare: { fogLow: [.066, .096, .124], fogHigh: [.020, .037, .064], glow: [.128, .092, .064], density: .00112, lamp: [1.00, 1.09, 1.16] },
  kennedy: { fogLow: [.122, .088, .072], fogHigh: [.044, .040, .051], glow: [.190, .100, .054], density: .00138, lamp: [1.42, .75, .28] },
  byrne: { fogLow: [.100, .094, .096], fogHigh: [.034, .040, .057], glow: [.190, .106, .066], density: .00110, lamp: [1.24, 1.08, .84] },
  loop: { fogLow: [.088, .080, .092], fogHigh: [.034, .037, .054], glow: [.088, .046, .048], density: .00142, lamp: [1.06, 1.05, 1.00] },
  wacker: { fogLow: [.072, .050, .031], fogHigh: [.031, .025, .018], glow: [0, 0, 0], density: .00240, lamp: [1.50, .75, .22] },
  emerald: { fogLow: [.026, .112, .080], fogHigh: [.018, .072, .054], glow: [0, 0, 0], density: .00230, lamp: [.24, 1.22, .72] },
  lake: { fogLow: [.050, .094, .130], fogHigh: [.016, .030, .056], glow: [.170, .100, .052], density: .00116, lamp: [1.40, .80, .33] },
  skyway: { fogLow: [.120, .078, .062], fogHigh: [.027, .034, .055], glow: [.230, .078, .036], density: .00130, lamp: [1.46, .77, .30] },
  mills: { fogLow: [.108, .084, .074], fogHigh: [.030, .034, .050], glow: [.250, .098, .046], density: .00130, lamp: [.88, .90, .89] },
};
