import { DISTRICTS, INTERCHANGE_START, type DistrictId } from '../world/corridor';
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

const MOODS: Record<DistrictId | 'interchange', Mood> = {
  addams: { fogLow: [0.205, 0.148, 0.102], fogHigh: [0.088, 0.077, 0.075], glow: [0.12, 0.072, 0.036], density: 0.00140, lamp: [1.30, 0.78, 0.36], row: [52, 24, 0.5] },
  ohare: { fogLow: [0.144, 0.156, 0.163], fogHigh: [0.063, 0.075, 0.091], glow: [0.075, 0.075, 0.068], density: 0.00125, lamp: [1.18, 0.94, 0.66], row: [52, 30, 0.4] },
  kennedy: { fogLow: [0.220, 0.139, 0.090], fogHigh: [0.105, 0.077, 0.079], glow: [0.24, 0.130, 0.075], density: 0.00145, lamp: [1.34, 0.74, 0.32], row: [36, 34, 0.35] },
  interchange: { fogLow: [0.183, 0.139, 0.110], fogHigh: [0.088, 0.075, 0.081], glow: [0.19, 0.110, 0.066], density: 0.00118, lamp: [1.28, 0.80, 0.42], row: [52, 26, 0.45] },
};
const RAMP = 420;
const KEYS = [...DISTRICTS.map((d) => ({ at: d.start, mood: MOODS[d.id] })), { at: INTERCHANGE_START, mood: MOODS.interchange }].sort((a, b) => a.at - b.at);

/** Blend the mood for the player's position into the shared shader inputs. */
export function setAtmosphere(track: Track, s: number): void {
  let k = 0;
  while (k + 1 < KEYS.length && s >= KEYS[k + 1]!.at) k++;
  const to = KEYS[k]!.mood, from = KEYS[(k + KEYS.length - 1) % KEYS.length]!.mood;
  const x = Math.min(1, track.delta(KEYS[k]!.at, s) / RAMP), t = track.delta(KEYS[k]!.at, s) < 0 ? 1 : x * x * (3 - 2 * x);
  const mix = (a: Rgb, b: Rgb, out: { set(x: number, y: number, z: number): unknown }) =>
    out.set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
  mix(from.fogLow, to.fogLow, shared.uFogLow.value);
  mix(from.fogHigh, to.fogHigh, shared.uFogHigh.value);
  mix(from.glow, to.glow, shared.uGlowColor.value);
  mix(from.lamp, to.lamp, shared.uLampColor.value);
  mix(from.row, to.row, shared.uLampRow.value);
  shared.uFogDensity.value = from.density + (to.density - from.density) * t;
}

/** Sheet lightning: rare double flashes that light the whole cloud deck. */
export class Lightning {
  private wait = 9;
  private level = 0;
  private second = 0;

  /** Returns true on the frame a new strike begins. */
  step(dt: number, random: () => number): boolean {
    this.wait -= dt;
    this.level *= Math.exp(-dt * 7);
    let struck = false;
    if (this.wait < 0) {
      this.wait = 17 + random() * 26;
      this.level = 0.5 + random() * 0.5;
      this.second = 0.11 + random() * 0.12;
      struck = true;
    }
    if (this.second > 0) {
      this.second -= dt;
      if (this.second <= 0) this.level = 1;
    }
    shared.uFlash.value = this.level < 0.004 ? 0 : this.level * 0.55;
    return struck;
  }
}
