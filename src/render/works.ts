import { BLINK, HAZARDS, WAVE } from '../world/hazards';
import { LIT } from '../world/layout';
import { makeFrame, type Track } from '../world/track';
import { LIGHT_LOOKS, LIGHT_STRIDE, OMNI } from './lightRecord';
import { spillLight } from './shaders';

/** Lamps are written this far behind and ahead, metres. Up the road that is as far as a glow carries. */
const PAST = 60, AHEAD = 1600;
/** Times a second the arrow board draws itself. Its shader keeps the same time. */
const BOARD = .8;
/** The board on the truck: its height, and how far back from the middle of the truck it faces the traffic. */
const BOARD_UP = 3.3, BOARD_BACK = 1.4;
const enum W { S, X, Y, Z, FootX, FootY, FootZ, Heading, Lamp, Hazard, Stride }
/** Lamps that are not part of a taper, where one would say which of its beats it is lit on. */
const FLARE = -1, ARROW = -2;

/** The lights of the road works: flares along the shoulder, lamps running up the taper into the open lane, and the arrow board. */
export class Works {
  private readonly lamps: Float64Array;
  private readonly positions: Float64Array;
  /** Barrels that have been knocked away, and their lamps with them. */
  private readonly down = new Uint8Array(HAZARDS.length);

  constructor(private readonly track: Track) {
    const f = makeFrame();
    this.lamps = new Float64Array(HAZARDS.flatMap(({ kind, s, d, lamp }, i) => {
      const truck = kind === 'truck';
      if (lamp === undefined && !truck) return [];
      track.sample(s - (truck ? BOARD_BACK : 0), f);
      const x = f.px + f.rx * d, y = f.py + f.ry * d, z = f.pz + f.rz * d, up = truck ? BOARD_UP : lamp === 'flare' ? .2 : 1.08;
      // The lens receives the phase as the fractional part of the packed variant.
      const phase = truck ? ARROW : lamp === 'flare' ? FLARE : Math.fround(LIT.taper + lamp!) - LIT.taper;
      return [s, x, y + up, z, x, y - .02, z, truck ? Math.atan2(f.fx, -f.fz) + Math.PI : OMNI, phase, i];
    }));
    const count = this.lamps.length / W.Stride;
    this.positions = new Float64Array(count);
    for (let i = 0; i < count; i++) this.positions[i] = this.lamps[i * W.Stride + W.S]!;
  }

  knock(hazard: number | null): void {
    if (hazard === null) this.down.fill(0);
    else this.down[hazard] = 1;
  }

  /** Write the lamps in view from `at` on the loop, looking `facing` along it. Returns the next free light slot. */
  write(at: number, facing: 1 | -1, time: number, out: Float32Array, slot: number): number {
    const L = this.track.length, span = PAST + AHEAD;
    let from = at - (facing > 0 ? PAST : AHEAD);
    if (from < 0 || from >= L) {
      from %= L;
      if (from < 0) from += L;
    }
    const to = from + span;
    const { lamps, positions, down } = this, n = positions.length;
    const amber = LIGHT_LOOKS.turn_l!.color, flare = LIGHT_LOOKS.fusee!;
    // Match the lens shader's single-precision clock, including the tick where fract wraps.
    const wave = Math.fround(Math.fround(Math.fround(time % 3600) * Math.fround(WAVE)) + 1);
    const passes = to > L ? 2 : 1;
    for (let pass = 0; pass < passes; pass++) {
      const a = pass === 0 ? from : 0, b = pass === 0 ? (to < L ? to : L) : to - L;
      let lo = 0, hi = n;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (positions[mid]! < a) lo = mid + 1;
        else hi = mid;
      }
      if (lo === n || positions[lo]! > b) continue;
      for (let i = lo; i < n && positions[i]! <= b; i++) {
        const k = i * W.Stride;
        if (down[lamps[k + W.Hazard]!]) continue;
        const lamp = lamps[k + W.Lamp]!, o = slot++ * LIGHT_STRIDE;
        let color = amber, power = 0, halo = 0, width = 0;
        if (lamp === FLARE) {
          color = flare.color;
          power = .8 + .2 * Math.sin(time * 23 + k) * Math.sin(time * 37 + k * 2);
          halo = flare.halo * power;
          width = flare.width;
        } else if (lamp === ARROW) {
          const drawn = Math.floor((time * BOARD % 1) * 5) / 4;
          power = .8 + 4.4 * drawn;
          halo = 5 + 8 * drawn;
          width = 1;
        } else {
          const beat = Math.fround(wave - lamp) % 1;
          let lit = 0;
          if (beat < BLINK) {
            const u = 1 - beat / BLINK;
            lit = u * Math.sqrt(u);
          }
          power = .3 + 6 * lit;
          halo = .9 + 5 * lit;
          width = .26;
        }
        out[o] = lamps[k + W.X]!; out[o + 1] = lamps[k + W.Y]!; out[o + 2] = lamps[k + W.Z]!; out[o + 3] = width;
        out[o + 4] = color[0] * power; out[o + 5] = color[1] * power; out[o + 6] = color[2] * power; out[o + 7] = halo;
        out[o + 8] = lamps[k + W.FootX]!; out[o + 9] = lamps[k + W.FootY]!; out[o + 10] = lamps[k + W.FootZ]!; out[o + 11] = lamps[k + W.Heading]!;
        if (lamp === ARROW) spillLight(out, o, .06, .02);
      }
    }
    return slot;
  }
}
