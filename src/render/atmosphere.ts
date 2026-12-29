import { DISTRICTS, RETURN_LIGHTS, TUNNEL } from '../world/corridor';
import type { Track } from '../world/track';
import { shared } from './shaders';
import { MOODS } from './moods';

type Rgb = readonly [number, number, number];

/** Where each mood starts to take over, and how far that takes. Under the roof it is quick. */
const KEYS = [
  ...DISTRICTS.map(({ id, start }) => (id === 'wacker' ? { at: TUNNEL.from - 40, over: 130, mood: MOODS.wacker } : { at: start, over: id === 'lake' ? 130 : 420, mood: MOODS[id] })),
  { at: TUNNEL.emerald - 30, over: 90, mood: MOODS.emerald },
  { at: RETURN_LIGHTS, over: 420, mood: MOODS.mills },
  { at: 39200, over: 700, mood: MOODS.addams },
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
  shared.uFrame.value[15] = storm;
  shared.uFrame.value[11] = (from.density + (to.density - from.density) * t) * (1 + .32 * (1 - storm));
}
