import { CLOSURES, FORK, LANE } from './corridor';
import { makeSection, sectionAt, type Track } from './track';

const CELL = 10;
/** Every reason a lane is shut: road works, and the gore between the two roads of the fork. */
export const SHUT = [...CLOSURES, { lane: FORK.gore, from: FORK.from, to: FORK.to }] as const;
export const MAX_LANES = 6;
const FAR = 4000;

/** Which lanes can be driven where. Traffic, spawning, the gap solver and the lane signals all read this. */
export class LaneSchedule {
  private readonly open: Uint16Array;
  private readonly openMask: Uint8Array;
  private readonly cells: number;

  constructor(private readonly track: Track) {
    this.cells = Math.ceil(track.length / CELL);
    this.open = new Uint16Array(this.cells * MAX_LANES);
    this.openMask = new Uint8Array(this.cells);
    const section = makeSection(), shut = new Uint8Array(this.cells);
    for (let lane = 0; lane < MAX_LANES; lane++) {
      let anyShut = false;
      for (let c = 0; c < this.cells; c++) {
        const s = c * CELL;
        let closed = sectionAt(s, section).lanes < lane + 0.97;
        if (!closed) {
          for (let k = 0; k < SHUT.length; k++) {
            const rule = SHUT[k]!;
            if (rule.lane === lane && s >= rule.from - CELL && s <= rule.to) {
              closed = true;
              break;
            }
          }
        }
        shut[c] = closed ? 1 : 0;
        if (closed) anyShut = true;
      }
      let run = anyShut ? 0 : FAR;
      const bit = 1 << lane;
      for (let c = this.cells * 2 - 1; c >= 0; c--) {
        const cell = c % this.cells;
        run = shut[cell] ? 0 : Math.min(FAR, run + CELL);
        this.open[lane * this.cells + cell] = run;
        if (run > 0) this.openMask[cell] = this.openMask[cell]! | bit;
      }
    }
  }

  openAhead(lane: number, s: number): number {
    if (lane < 0 || lane >= MAX_LANES) return 0;
    const L = this.track.length;
    let w = s;
    if (w < 0 || w >= L) {
      w %= L;
      if (w < 0) w += L;
    }
    return this.open[lane * this.cells + ((w * 0.1) | 0)]!;
  }

  maskAt(s: number): number {
    const L = this.track.length;
    let w = s;
    if (w < 0 || w >= L) {
      w %= L;
      if (w < 0) w += L;
    }
    return this.openMask[(w * 0.1) | 0]!;
  }
}

export const laneCentre = (lane: number) => (lane + 0.5) * LANE;
export const laneAt = (d: number) => Math.max(0, Math.min(MAX_LANES - 1, Math.floor(d / LANE)));
