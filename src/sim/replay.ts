import type { Track } from '../world/track';
import type { CarId } from './cars';
import type { Player } from './player';

const EVERY = 12; // Ten samples per second at 120 Hz.
export const CAPACITY = 36000 * 3;
export interface Replay {
  readonly car: CarId;
  readonly speed: number;
  /** Road position in centimetres and heading relative to the road in milliradians. */
  readonly path: readonly number[];
}

export class Recorder {
  private readonly data = new Int32Array(CAPACITY);
  private speed = 0;
  ticks = 0;

  start(player: Player): void {
    this.speed = player.v;
    this.ticks = 0;
    this.write(player, 0);
  }

  step(player: Player): void {
    if (++this.ticks % EVERY === 0) this.write(player, this.ticks / EVERY * 3);
  }

  private write(player: Player, i: number): void {
    if (i >= CAPACITY) return;
    this.data[i] = Math.round(player.s * 100);
    this.data[i + 1] = Math.round(player.d * 100);
    this.data[i + 2] = Math.round(player.psi * 1000);
  }

  save(car: CarId): Replay | undefined {
    if (this.ticks < EVERY) return;
    return { car, speed: this.speed, path: Array.from(this.data.subarray(0, (1 + Math.floor(this.ticks / EVERY)) * 3)) };
  }
}

export interface GhostPose { s: number; d: number; psi: number }

export function replayAt(track: Track, path: readonly number[], ticks: number, out: GhostPose): boolean {
  const u = ticks / EVERY, i = Math.floor(u) * 3, t = u - Math.floor(u);
  if (i + 5 >= path.length) return false;
  const s = path[i]! / 100;
  out.s = track.wrap(s + track.delta(s, path[i + 3]! / 100) * t);
  out.d = (path[i + 1]! * (1 - t) + path[i + 4]! * t) / 100;
  out.psi = (path[i + 2]! * (1 - t) + path[i + 5]! * t) / 1000;
  return true;
}
