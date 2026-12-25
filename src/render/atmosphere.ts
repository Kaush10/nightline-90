import { DISTRICTS, type DistrictId, RETURN_LIGHTS, TUNNEL } from '../world/corridor';
import type { Track } from '../world/track';
import { shared } from './shaders';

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
  addams: { fogLow: [.092, .092, .098], fogHigh: [.030, .037, .053], glow: [.120, .072, .038], density: .00128, lamp: [1.06, 1.08, 1.06] },
  ohare: { fogLow: [.080, .095, .112], fogHigh: [.027, .038, .056], glow: [.070, .066, .058], density: .00120, lamp: [1.00, 1.09, 1.16] },
  kennedy: { fogLow: [.122, .088, .072], fogHigh: [.044, .040, .051], glow: [.190, .100, .054], density: .00138, lamp: [1.42, .75, .28] },
  byrne: { fogLow: [.100, .094, .096], fogHigh: [.034, .040, .057], glow: [.190, .106, .066], density: .00110, lamp: [1.24, 1.08, .84] },
  loop: { fogLow: [.088, .080, .092], fogHigh: [.034, .037, .054], glow: [.088, .046, .048], density: .00142, lamp: [1.06, 1.05, 1.00] },
  wacker: { fogLow: [.070, .038, .015], fogHigh: [.054, .030, .012], glow: [0, 0, 0], density: .00215, lamp: [1.50, .75, .22] },
  emerald: { fogLow: [.018, .068, .038], fogHigh: [.015, .052, .030], glow: [0, 0, 0], density: .00205, lamp: [.16, 1.30, .56] },
  lake: { fogLow: [.050, .094, .130], fogHigh: [.016, .030, .056], glow: [.060, .086, .116], density: .00116, lamp: [1.40, .80, .33] },
  skyway: { fogLow: [.120, .078, .062], fogHigh: [.027, .034, .055], glow: [.230, .078, .036], density: .00130, lamp: [1.46, .77, .30] },
};
/** Where each mood starts to take over, and how far that takes. Under the roof it is quick. */
const KEYS = [
  ...DISTRICTS.map(({ id, start }) => (id === 'wacker' ? { at: TUNNEL.from - 40, over: 130, mood: MOODS.wacker } : { at: start, over: id === 'lake' ? 130 : 420, mood: MOODS[id] })),
  { at: TUNNEL.emerald - 30, over: 90, mood: MOODS.emerald },
  { at: RETURN_LIGHTS, over: 420, mood: MOODS.addams },
].sort((a, b) => a.at - b.at);

function mix(a: Rgb, b: Rgb, t: number, out: { set(x: number, y: number, z: number): unknown }): void {
  out.set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
}

/** Blend the mood for the player's position into the shared shader inputs. */
export function setAtmosphere(track: Track, s: number, storm: number, upper: boolean): void {
  let k = 0;
  while (k + 1 < KEYS.length && s >= KEYS[k + 1]!.at) k++;
  const { at, over, mood } = KEYS[k]!, previous = KEYS[(k + KEYS.length - 1) % KEYS.length]!.mood;
  const to = upper && (mood === MOODS.wacker || mood === MOODS.emerald) ? MOODS.loop : mood;
  const from = upper && (previous === MOODS.wacker || previous === MOODS.emerald) ? MOODS.loop : previous;
  const x = Math.min(1, track.delta(at, s) / over), t = track.delta(at, s) < 0 ? 1 : x * x * (3 - 2 * x);
  mix(from.fogLow, to.fogLow, t, shared.uFogLow.value);
  mix(from.fogHigh, to.fogHigh, t, shared.uFogHigh.value);
  mix(from.glow, to.glow, t, shared.uGlowColor.value);
  mix(from.lamp, to.lamp, t, shared.uLampColor.value);
  shared.uStorm.value = storm;
  shared.uFogDensity.value = (from.density + (to.density - from.density) * t) * (1 + .32 * (1 - storm));
}
