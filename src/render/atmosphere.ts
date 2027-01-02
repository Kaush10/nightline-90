import { DISTRICTS, RETURN_LIGHTS, TUNNEL } from '../world/corridor';
import type { Track } from '../world/track';
import { shared } from './shaders';
import { MOODS } from './moods';

/** Where each mood starts to take over, and how far that takes. Under the roof it is quick. */
const KEYS = [
  ...DISTRICTS.map(({ id, start }) => (id === 'wacker' ? { at: TUNNEL.from - 40, over: 130, mood: MOODS.wacker } : { at: start, over: id === 'lake' ? 130 : 420, mood: MOODS[id] })),
  { at: TUNNEL.emerald - 30, over: 90, mood: MOODS.emerald },
  { at: RETURN_LIGHTS, over: 420, mood: MOODS.mills },
  { at: 39200, over: 700, mood: MOODS.addams },
].sort((a, b) => a.at - b.at);

/** Blend the mood for the player's position into the shared shader inputs. */
export function setAtmosphere(track: Track, s: number, storm: number, upper: boolean): void {
  let k = 0;
  while (k + 1 < KEYS.length && s >= KEYS[k + 1]!.at) k++;
  const { at, over, mood } = KEYS[k]!, previous = KEYS[(k + KEYS.length - 1) % KEYS.length]!.mood;
  const to = upper && (mood === MOODS.wacker || mood === MOODS.emerald) ? MOODS.loop : mood;
  const from = upper && (previous === MOODS.wacker || previous === MOODS.emerald) ? MOODS.loop : previous;
  const L = track.length, half = L * 0.5;
  let d = s - at;
  if (d > half) d -= L;
  else if (d < -half) d += L;
  const raw = d / over, x = raw < 1 ? raw : 1, t = d < 0 ? 1 : x * x * (3 - 2 * x);
  const frame = shared.uFrame.value;
  let a = from.fogLow, b = to.fogLow;
  frame[8] = a[0] + (b[0] - a[0]) * t; frame[9] = a[1] + (b[1] - a[1]) * t; frame[10] = a[2] + (b[2] - a[2]) * t;
  a = from.fogHigh; b = to.fogHigh;
  frame[12] = a[0] + (b[0] - a[0]) * t; frame[13] = a[1] + (b[1] - a[1]) * t; frame[14] = a[2] + (b[2] - a[2]) * t;
  a = from.glow; b = to.glow;
  frame[16] = a[0] + (b[0] - a[0]) * t; frame[17] = a[1] + (b[1] - a[1]) * t; frame[18] = a[2] + (b[2] - a[2]) * t;
  a = from.lamp; b = to.lamp;
  frame[40] = a[0] + (b[0] - a[0]) * t; frame[41] = a[1] + (b[1] - a[1]) * t; frame[42] = a[2] + (b[2] - a[2]) * t;
  frame[15] = storm;
  frame[11] = (from.density + (to.density - from.density) * t) * (1 + .32 * storm);
}
