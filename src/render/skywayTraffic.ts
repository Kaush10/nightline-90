import type { Vector3 } from 'three';
import { SKYWAYS, traceSkyway } from '../world/skyways';
import type { Track } from '../world/track';
import { LIGHT_LOOKS, LIGHT_STRIDE } from './lightRecord';

const SPEED = 27;
/** Middle of a lane from the middle of the deck, and half the space between a car's lamps. */
const LANE_MID = 2.2, LAMPS = 0.7;
const AHEAD = 1500, BEHIND = 160;
/** Closer than this a car shows two lamps instead of one. */
const PAIR = 170;

interface Way { readonly data: Float64Array; readonly count: number; readonly gap: number; readonly length: number; readonly from: number; readonly to: number }

const enum W { Run, X, Y, Z, Rx, Ry, Rz, Stride }

/** Live traffic on the flyovers of the interchange. The parapets hide all of a car but its lamps, so lamps are all there is. */
export class SkywayTraffic {
  private readonly ways: readonly Way[];

  constructor(track: Track) {
    this.ways = SKYWAYS.map((skyway) => {
      const posts = traceSkyway(track, skyway), at = posts.map((p) => p.s);
      const data = new Float64Array(posts.length * W.Stride);
      for (let i = 0; i < posts.length; i++) {
        const p = posts[i]!, o = i * W.Stride;
        data[o] = p.run; data[o + 1] = p.x; data[o + 2] = p.y; data[o + 3] = p.z;
        data[o + 4] = p.rx; data[o + 5] = p.ry; data[o + 6] = p.rz;
      }
      return { data, count: posts.length, gap: skyway.gap, length: posts[posts.length - 1]!.run, from: Math.min(...at), to: Math.max(...at) };
    });
  }

  write(playerS: number, time: number, camera: Vector3, lights: Float32Array, slot: number): number {
    const cx = camera.x, cz = camera.z;
    const headLook = LIGHT_LOOKS.head!, tailLook = LIGHT_LOOKS.tail!;
    for (let w = 0; w < this.ways.length; w++) {
      const { data, gap, length, from, to } = this.ways[w]!;
      if (playerS < from - AHEAD || playerS > to + BEHIND) continue;
      for (let side = -1; side <= 1; side += 2) {
        const moved = time * SPEED * side, first = Math.ceil(-moved / gap) - 1;
        for (let n = first, j = 0; ; n++) {
          const sx = Math.sin((n + side * 0.37) * 12.9898) * 43758.5453;
          const run = moved + (n + (sx - Math.floor(sx)) * 0.8) * gap;
          if (run >= length) break;
          if (run < 0) continue;
          while (data[(j + 1) * W.Stride]! < run) j++;
          const a = j * W.Stride, b = a + W.Stride;
          const aRun = data[a]!, t = (run - aRun) / (data[b]! - aRun);
          const rx = data[a + W.Rx]! + (data[b + W.Rx]! - data[a + W.Rx]!) * t;
          const ry = data[a + W.Ry]! + (data[b + W.Ry]! - data[a + W.Ry]!) * t;
          const rz = data[a + W.Rz]! + (data[b + W.Rz]! - data[a + W.Rz]!) * t;
          const x = data[a + W.X]! + (data[b + W.X]! - data[a + W.X]!) * t + rx * LANE_MID * side;
          const y = data[a + W.Y]! + (data[b + W.Y]! - data[a + W.Y]!) * t + ry * LANE_MID * side + 1.35;
          const z = data[a + W.Z]! + (data[b + W.Z]! - data[a + W.Z]!) * t + rz * LANE_MID * side;
          // Forward along the skyway is (rz, -rx). Cars on the left side come the other way.
          const fx = rz * side, fz = -rx * side, tx = cx - x, tz = cz - z, coming = tx * fx + tz * fz > 0;
          const look = coming ? headLook : tailLook, heading = Math.atan2(fx, -fz) + (coming ? 0 : Math.PI), power = coming ? 1.8 : 2.6;
          const pair = tx * tx + tz * tz < PAIR * PAIR;
          for (let k = pair ? -1 : 0; k <= 1; k += 2) {
            const o = pair ? k * LAMPS : 0;
            const i = slot++ * LIGHT_STRIDE;
            lights[i] = x + rx * o; lights[i + 1] = y; lights[i + 2] = z + rz * o; lights[i + 3] = 0;
            lights[i + 4] = look.color[0] * power; lights[i + 5] = look.color[1] * power; lights[i + 6] = look.color[2] * power;
            lights[i + 7] = look.halo * (pair ? 1.35 : 2);
            lights[i + 8] = x; lights[i + 9] = y - 1; lights[i + 10] = z; lights[i + 11] = heading;
          }
        }
      }
    }
    return slot;
  }
}
