import { Pl } from '../sim/player';
import { Po, type Sim } from '../sim/sim';

/** How sharply a boost comes on and how slowly it lets go, the same for the start of a near miss, and how closely the rest follows the speed, per second. */
const ATTACK = 9.5, RELEASE = 4.6, STARTLE = 24, RECOVER = 3.6, FOLLOW = 3.6;

const enum R { Surge, Rate, Thrill, Fright, Pace, Wind, Haste, Count }

const paceOf = (sim: Sim): number => Math.min(1.1, sim.pose.f[Po.V]! / 94) ** 1.8 + .15 * sim.player.f[Pl.Draft]!;

/**
 * How fast it feels. The lens, the film, the air, the car's own lights and the display all read these few numbers,
 * so a boost swells through all of them together and none of them starts or stops on a single frame.
 * Two colours go with them: the street lamps light the speed, and the driver's accent lights the boost.
 */
export class Rush {
  private readonly f = new Float64Array(R.Count);
  constructor() { this.clear(); }
  /** The boost, from 0 to 1. It eases in and out like something with weight. */
  get surge(): number { return this.f[R.Surge]!; }
  /** How fast the boost is swelling, or dying away below 0, per second. The shove in the back. */
  get rate(): number { return this.f[R.Rate]!; }
  /** How hard the pipes burn: a bang as the boost lights, then a steady flame. */
  get burn(): number { return this.f[R.Surge]! + .16 * Math.max(0, this.f[R.Rate]!); }
  /** The air a boost drives through. It is what opens the lens, so with less motion wanted there is less of both. */
  get wind(): number { return this.f[R.Wind]!; }
  /** How recently something went past close, 1 falling to 0. */
  get thrill(): number { return this.f[R.Thrill]!; }
  /** What speed, slipstream and boost do to the picture between them: about .4 at a cruise and 1.3 flat out. */
  get haste(): number { return this.f[R.Haste]!; }

  /** Something went past, this close. */
  startle(close: number): void {
    this.f[R.Fright] = Math.max(this.f[R.Fright]!, close);
  }

  /** Start again, from whatever speed the car is found doing. */
  clear(): void {
    this.f.fill(0);
    this.f[R.Pace] = -1;
  }

  boost(boosting: boolean, dt: number): void {
    const { f } = this, goal = Number(boosting), w = goal ? ATTACK : RELEASE;
    // A critically damped spring, solved exactly, so it takes the same path at any frame rate.
    const away = f[R.Surge]! - goal, lead = f[R.Rate]! + w * away, fall = Math.exp(-w * dt);
    f[R.Surge] = goal + (away + lead * dt) * fall;
    f[R.Rate] = (f[R.Rate]! - w * lead * dt) * fall;
  }

  /** With less motion wanted, a boost keeps its light and gives up most of its wind. */
  step(sim: Sim, dt: number, calm: boolean): void {
    this.boost(sim.player.boosting, dt);
    const { f } = this;
    const fright = f[R.Fright] = f[R.Fright]! * Math.exp(-dt * RECOVER);
    f[R.Thrill] = fright + (f[R.Thrill]! - fright) * Math.exp(-dt * STARTLE);
    const pace = paceOf(sim), last = f[R.Pace]!;
    f[R.Pace] = last < 0 ? pace : pace + (last - pace) * Math.exp(-dt * FOLLOW);
    f[R.Wind] = f[R.Surge]! * (calm ? .3 : 1);
    f[R.Haste] = f[R.Pace]! + .34 * f[R.Wind]!;
  }
}
