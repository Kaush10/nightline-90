import { type DistrictId, LANE } from '../world/corridor';
import { makeFrame, makeSection, sectionAt, type Track } from '../world/track';
import { TRAPS } from '../world/traps';
import { LIGHT_LOOKS, writeLight } from './lightRecord';

/** Lamps are written this far either side of the lens, metres. */
const SEEN = 1600;
/** The flash units stand on the barriers this far past the gantry, so they go off in front of the car. */
const UNITS = 34;
/** Seconds a flash takes to die away. */
const FADE = .11;

/** The lamps of the speed traps: a blue frame round each sign, and the flash that goes off when a car sets one off. */
export class TrapLights {
  /** Six lamps to a trap, each written as x, y, z and the road under it. Four frame the sign and two flash. */
  private readonly lamps: Float64Array;
  /** The trap that went off last, and when. */
  private tripped = -1;
  private readonly at = new Float64Array(1);

  constructor(private readonly track: Track) {
    const f = makeFrame(), section = makeSection();
    this.lamps = new Float64Array(TRAPS.flatMap(({ s }) => {
      const { lanes, shoulderL, shoulderR } = sectionAt(s, section), left = -shoulderL, right = lanes * LANE + shoulderR, middle = (left + right) / 2;
      const spots = [[-1.5, middle - 3.35, 7.05], [-1.5, middle + 3.35, 7.05], [-1.5, middle - 3.35, 9.95], [-1.5, middle + 3.35, 9.95], [UNITS, left - .42, 1.25], [UNITS, right + .35, 1.25]] as const;
      return spots.flatMap(([ds, d, h]) => {
        track.sample(s + ds, f);
        const x = f.px + f.rx * d, y = f.py + f.ry * d, z = f.pz + f.rz * d;
        return [x + f.ux * h, y + f.uy * h, z + f.uz * h, x, y, z];
      });
    }));
  }

  trip(district: DistrictId, time: number): void {
    this.tripped = TRAPS.findIndex((trap) => trap.district === district);
    this.at[0] = time;
  }

  /** How bright the flash still is, 1 falling to 0. It hangs on the clock of the world shown, so a replay can run over it any way it likes. */
  pop(time: number): number {
    const since = time - this.at[0]!;
    return this.tripped < 0 || since < 0 || since > 1 ? 0 : Math.exp(-since / FADE);
  }

  /** Write the lamps in view from `at` on the loop. Returns the next free light slot. */
  write(at: number, time: number, out: Float32Array, slot: number): number {
    const { lamps, track } = this, blue = LIGHT_LOOKS.blue!, strobe = LIGHT_LOOKS.strobe!, pop = this.pop(time);
    for (let i = 0; i < TRAPS.length; i++) {
      if (Math.abs(track.delta(at, TRAPS[i]!.s)) > SEEN) continue;
      const lit = i === this.tripped && pop > .01 ? pop : 0;
      for (let k = 0; k < (lit ? 6 : 4); k++) {
        const o = (i * 6 + k) * 6, look = k < 4 ? blue : strobe, power = k < 4 ? 1.5 + .4 * Math.sin(time * 2.4 + k) : 2.6 * lit;
        writeLight(out, slot++, lamps[o]!, lamps[o + 1]!, lamps[o + 2]!, lamps[o + 3]!, lamps[o + 4]!, lamps[o + 5]!,
          look.width, look.color[0] * power, look.color[1] * power, look.color[2] * power, look.halo * (k < 4 ? 1 : .4 + .8 * lit), null);
      }
    }
    return slot;
  }
}
