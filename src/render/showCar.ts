import { Pl, type Player } from '../sim/player';

/** How fast the revs climb and fall, per second, and the least time the gas stays down, so a tap is a blip. */
const CLIMB = 7, FALL = 2.6, BLIP = .16;

/** Rev is how far the engine has been taken from the revs of the road to the top, 0 to 1. Rpm and Throttle are what the driver sees and hears. */
export const enum Sc { Rev, Blip, Rpm, Throttle, Count }

/** Somebody in the seat of the car in the garage, with a foot on the gas and a hand on the light stalk. The car itself drives on as it was. */
export class ShowCar {
  /** High beams held on. */
  beams = false;
  private pedal = false;
  /** Unboxed, because it moves every frame. */
  readonly f = new Float64Array(Sc.Count);

  press(): void {
    this.pedal = true;
    this.f[Sc.Blip] = BLIP;
  }

  lift(): void {
    this.pedal = false;
  }

  /** Off the gas with the revs already back down, for another car or an empty garage. */
  still(): void {
    this.pedal = false;
    this.f[Sc.Rev] = this.f[Sc.Blip] = 0;
  }

  /** `red` is where the car's rev counter turns red. The shift lights flash past it, so calm motion stops short. */
  step(dt: number, { f: plf }: Player, red: number, calm: boolean): void {
    const { f } = this, down = this.pedal || f[Sc.Blip]! > 0;
    f[Sc.Blip] = Math.max(0, f[Sc.Blip]! - dt);
    const goal = down ? 1 : 0, rev = goal + (f[Sc.Rev]! - goal) * Math.exp(-(down ? CLIMB : FALL) * dt);
    f[Sc.Rev] = down || rev > .003 ? rev : 0;
    const road = plf[Pl.Rpm]!, top = calm ? red - .03 : Math.min(1.02, red + .06);
    f[Sc.Rpm] = road + Math.max(0, top - road) * f[Sc.Rev]!;
    f[Sc.Throttle] = down ? 1 : plf[Pl.Throttle]! * (1 - f[Sc.Rev]!);
  }
}
