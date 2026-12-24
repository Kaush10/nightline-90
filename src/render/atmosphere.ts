import { DISTRICTS, type DistrictId, TUNNEL } from '../world/corridor';
import type { Track } from '../world/track';
import { shared } from './shaders';

/** How the storm and the street lighting look in one part of the route. */
interface Mood {
  readonly fogLow: Rgb;
  readonly fogHigh: Rgb;
  readonly glow: Rgb;
  readonly density: number;
  readonly lamp: Rgb;
  /** Lamp spacing, distance to the opposite row, strength of the opposite row. */
  readonly row: Rgb;
}
type Rgb = readonly [number, number, number];

const MOODS: Record<DistrictId | 'emerald', Mood> = {
  addams: { fogLow: [0.205, 0.148, 0.102], fogHigh: [0.088, 0.077, 0.075], glow: [0.12, 0.072, 0.036], density: 0.00140, lamp: [1.30, 0.78, 0.36], row: [52, 24, 0.5] },
  ohare: { fogLow: [0.144, 0.156, 0.163], fogHigh: [0.063, 0.075, 0.091], glow: [0.075, 0.075, 0.068], density: 0.00125, lamp: [1.18, 0.94, 0.66], row: [52, 30, 0.4] },
  kennedy: { fogLow: [0.220, 0.139, 0.090], fogHigh: [0.105, 0.077, 0.079], glow: [0.24, 0.130, 0.075], density: 0.00145, lamp: [1.34, 0.74, 0.32], row: [36, 34, 0.35] },
  byrne: { fogLow: [0.178, 0.150, 0.128], fogHigh: [0.080, 0.078, 0.090], glow: [0.25, 0.135, 0.085], density: 0.00112, lamp: [1.24, 1.06, 0.78], row: [105, 60, 0.5] },
  loop: { fogLow: [0.186, 0.124, 0.112], fogHigh: [0.094, 0.070, 0.088], glow: [0.10, 0.050, 0.048], density: 0.00150, lamp: [1.28, 0.90, 0.52], row: [44, 34, 0.5] },
  wacker: { fogLow: [0.118, 0.066, 0.026], fogHigh: [0.098, 0.054, 0.021], glow: [0, 0, 0], density: 0.00230, lamp: [1.45, 0.74, 0.24], row: [8, 7.4, 1] },
  emerald: { fogLow: [0.030, 0.104, 0.056], fogHigh: [0.026, 0.086, 0.048], glow: [0, 0, 0], density: 0.00210, lamp: [0.16, 1.30, 0.56], row: [8, 7.4, 1] },
  lake: { fogLow: [.076, .155, .213], fogHigh: [.028, .050, .092], glow: [.078, .114, .154], density: .00118, lamp: [.72, 1.02, 1.35], row: [52, 42, .6] },
  skyway: { fogLow: [.176, .106, .090], fogHigh: [.042, .054, .087], glow: [.28, .096, .048], density: .00136, lamp: [1.44, .75, .32], row: [32, 30, .55] },
};
/** Where each mood starts to take over, and how far that takes. Under the roof it is quick. */
const KEYS = [
  ...DISTRICTS.map(({ id, start }) => (id === 'wacker' ? { at: TUNNEL.from - 40, over: 130, mood: MOODS.wacker } : { at: start, over: id === 'lake' ? 130 : 420, mood: MOODS[id] })),
  { at: TUNNEL.emerald - 30, over: 90, mood: MOODS.emerald },
].sort((a, b) => a.at - b.at);

function mix(a: Rgb, b: Rgb, t: number, out: { set(x: number, y: number, z: number): unknown }): void {
  out.set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
}

/** Blend the mood for the player's position into the shared shader inputs. */
export function setAtmosphere(track: Track, s: number, storm: number): void {
  let k = 0;
  while (k + 1 < KEYS.length && s >= KEYS[k + 1]!.at) k++;
  const { at, over, mood: to } = KEYS[k]!, from = KEYS[(k + KEYS.length - 1) % KEYS.length]!.mood;
  const x = Math.min(1, track.delta(at, s) / over), t = track.delta(at, s) < 0 ? 1 : x * x * (3 - 2 * x);
  mix(from.fogLow, to.fogLow, t, shared.uFogLow.value);
  mix(from.fogHigh, to.fogHigh, t, shared.uFogHigh.value);
  mix(from.glow, to.glow, t, shared.uGlowColor.value);
  mix(from.lamp, to.lamp, t, shared.uLampColor.value);
  mix(from.row, to.row, t, shared.uLampRow.value);
  shared.uStorm.value = storm;
  shared.uFogDensity.value = (from.density + (to.density - from.density) * t) * (1 + .32 * (1 - storm));
}

/** Rain builds from lake mist into a squall. The second pulse lights the same cloud bank. */
export class Storm {
  intensity = 1;
  private phase = 36;

  step(dt: number, sky: number): boolean {
    const previous = this.phase;
    const t = this.phase = (previous + dt) % 64;
    const rain = Math.max(0, Math.min(1, (t - 7) / 28, (64 - t) / 13));
    this.intensity = .2 + .8 * rain * rain * (3 - 2 * rain);
    const age = t - 47;
    const flash = age < 0 || age > 1 ? 0 : age < .18 ? .4 * Math.exp(-age * 15) : .55 * Math.exp(-8 * (age - .18));
    shared.uFlash.value = sky * flash;
    return previous < 47 && age >= 0 && sky > 0;
  }
}
