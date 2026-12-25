import type { Vector3 } from 'three';
import { type Post, SKYWAYS, traceSkyway } from '../world/skyways';
import type { Track } from '../world/track';
import { LIGHT_LOOKS, LIGHT_STRIDE } from './lightRecord';

const SPEED = 27;
/** Middle of a lane from the middle of the deck, and half the space between a car's lamps. */
const LANE_MID = 2.2, LAMPS = 0.7;
const AHEAD = 1500, BEHIND = 160;
/** Closer than this a car shows two lamps instead of one. */
const PAIR = 170;

interface Way { readonly posts: readonly Post[]; readonly gap: number; readonly length: number; readonly from: number; readonly to: number }

/** Stable random number for the nth car on a road. */
const scatter = (n: number) => {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

/** Live traffic on the flyovers of the interchange. The parapets hide all of a car but its lamps, so lamps are all there is. */
export class SkywayTraffic {
  private readonly ways: readonly Way[];

  constructor(track: Track) {
    this.ways = SKYWAYS.map((skyway) => {
      const posts = traceSkyway(track, skyway), at = posts.map((p) => p.s);
      return { posts, gap: skyway.gap, length: posts[posts.length - 1]!.run, from: Math.min(...at), to: Math.max(...at) };
    });
  }

  write(playerS: number, time: number, camera: Vector3, lights: Float32Array, slot: number): number {
    for (const { posts, gap, length, from, to } of this.ways) {
      if (playerS < from - AHEAD || playerS > to + BEHIND) continue;
      for (let side = -1; side <= 1; side += 2) {
        const moved = time * SPEED * side, first = Math.ceil(-moved / gap) - 1;
        for (let n = first, j = 0; ; n++) {
          const run = moved + (n + scatter(n + side * 0.37) * 0.8) * gap;
          if (run >= length) break;
          if (run < 0) continue;
          while (posts[j + 1]!.run < run) j++;
          const a = posts[j]!, b = posts[j + 1]!, t = (run - a.run) / (b.run - a.run);
          const rx = a.rx + (b.rx - a.rx) * t, ry = a.ry + (b.ry - a.ry) * t, rz = a.rz + (b.rz - a.rz) * t;
          const x = a.x + (b.x - a.x) * t + rx * LANE_MID * side, y = a.y + (b.y - a.y) * t + ry * LANE_MID * side + 1.05, z = a.z + (b.z - a.z) * t + rz * LANE_MID * side;
          // Forward along the skyway is (rz, -rx). Cars on the left side come the other way.
          const fx = rz * side, fz = -rx * side, tx = camera.x - x, tz = camera.z - z, coming = tx * fx + tz * fz > 0;
          const look = coming ? LIGHT_LOOKS.head! : LIGHT_LOOKS.tail!, heading = Math.atan2(fx, -fz) + (coming ? 0 : Math.PI), power = coming ? 1 : 1.5;
          const pair = tx * tx + tz * tz < PAIR * PAIR;
          for (let k = pair ? -1 : 0; k <= 1; k += 2) {
            const o = pair ? k * LAMPS : 0;
            const i = slot++ * LIGHT_STRIDE;
            lights[i] = x + rx * o; lights[i + 1] = y; lights[i + 2] = z + rz * o; lights[i + 3] = 0;
            lights[i + 4] = look.color[0] * power; lights[i + 5] = look.color[1] * power; lights[i + 6] = look.color[2] * power;
            lights[i + 7] = look.halo * (pair ? 1 : 1.35);
            lights[i + 8] = x; lights[i + 9] = y - 1; lights[i + 10] = z; lights[i + 11] = heading;
          }
        }
      }
    }
    return slot;
  }
}
