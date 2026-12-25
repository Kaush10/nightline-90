import { LANE } from '../world/corridor';
import { pavement } from '../world/fork';
import { makeFrame, makeSection, sectionAt, type Track } from '../world/track';
import { CARS, ROLLING, type Tune } from './cars';

/** Everything the driver can ask for, already merged from keyboard, gamepad and touch. */
export interface Controls {
  /** -1 left to 1 right */
  steer: number;
  throttle: number;
  brake: number;
  boost: boolean;
  stabilise: boolean;
}

export const makeControls = (): Controls => ({ steer: 0, throttle: 0, brake: 0, boost: false, stabilise: false });

const G = 9.81;
const WHEELBASE = 2.78;
/** Charge overdrive needs before it fires. Once burning, it runs to empty. */
export const BOOST_READY = 0.08;
/** Sideways speed at which a car meets the wall nose first instead of glancing off, m/s. */
const WALL_SLAM = 17;
/** Seconds after a knock in which nothing else can hurt the car. */
export const GRACE = 1.2;

/** Cornering force full lock asks for, m/s2, so a grippy car keeps some in hand. A loose one asks for this share of what it has. */
const LOCK = 14.5, LOOSE = .92;
/** Share of the revs by which every engine is making all it has. */
const FULL = .75;

export const MPH = 2.236936;

export interface Contact {
  /** Sideways speed into the wall, m/s. 0 when not touching. */
  wall: number;
  side: -1 | 0 | 1;
  /** The same speed on the step the knock cost something, 0 on every other. */
  hit: number;
}

/** The hero car in road coordinates: a slip-angle bicycle model with body springs. */
export class Player {
  s = 0;
  d = 0;
  /** Heading relative to the road, radians, positive to the right. */
  psi = 0;
  /** Forward speed along the car, m/s. */
  v = 0;
  /** 0 to 1 as the tyres begin to ride up on standing water. */
  standing = 0;
  /** Sideways slip of the body, m/s, positive to the right. */
  slip = 0;
  yawRate = 0;
  steer = 0;
  pitch = 0;
  roll = 0;
  heave = 0;
  rpm = 0.2;
  gear = 1;
  boost = 1;
  boosting = false;
  throttle = 0;
  braking = 0;
  /** 0 to 1, how hard the tyres are being pushed past their grip. */
  slide = 0;
  /** Felt lateral and longitudinal acceleration, m/s2. */
  ay = 0;
  ax = 0;
  /** 0 with the chassis whole, 1 when it gives out. */
  damage = 0;
  /** Seconds of cover left from the last knock. */
  grace = 0;
  /** Extra acceleration from drafting, set by the scoring engine's slipstream. */
  draft = 0;
  /** How much further than its own width a spun car reaches across the road, metres each way. */
  sprawl = 0;
  tune: Tune = CARS[0].tune;
  readonly contact: Contact = { wall: 0, side: 0, hit: 0 };

  private pitchV = 0;
  private rollV = 0;
  private heaveV = 0;
  private shiftT = 0;
  private readonly frame = makeFrame();
  private readonly section = makeSection();
  private readonly edges = { left: 0, right: 0 };

  constructor(private readonly track: Track) {}

  reset(s: number, d: number, v: number): void {
    this.s = s;
    this.d = d;
    this.v = v;
    this.psi = this.slip = this.yawRate = this.steer = this.pitch = this.roll = this.heave = 0;
    this.pitchV = this.rollV = this.heaveV = this.shiftT = this.slide = this.ay = this.ax = 0;
    this.damage = this.grace = this.draft = this.throttle = this.braking = this.sprawl = 0;
    this.boost = 1;
    this.boosting = false;
    this.gear = 1;
    const { gears } = this.tune;
    while (this.gear < gears.length && v >= gears[this.gear - 1]! * 0.92) this.gear++;
    this.rpm = Math.max(0.16, Math.min(1.02, v / gears[this.gear - 1]!));
    this.contact.wall = this.contact.hit = 0;
    this.contact.side = 0;
  }

  /** Take a knock. False while still covered from the last one. */
  hurt(amount: number): boolean {
    if (this.grace > 0) return false;
    this.grace = GRACE;
    this.damage += amount;
    return true;
  }

  /** The run is over. The speed left is motion along and across the road, and nothing the driver was doing goes on. */
  spill(): void {
    const across = this.lateral;
    this.v = Math.max(0, this.v * Math.cos(this.psi) - this.slip * Math.sin(this.psi));
    this.slip = across;
    this.yawRate = this.draft = this.throttle = this.standing = 0;
    this.braking = 1;
    this.boosting = false;
    this.contact.wall = this.contact.hit = this.contact.side = 0;
  }

  /** Throw the body about on its springs. */
  jar(force: number, side: -1 | 0 | 1): void {
    this.pitchV -= 1.25 * force;
    this.rollV += side * 1.1 * force;
    this.heaveV += 1.3 * force;
  }

  mend(amount: number): void {
    this.damage = Math.max(0, this.damage - amount);
  }

  /** Lose whatever speed is carrying the body towards `side`, then rebound away from it. */
  rebound(side: -1 | 1, speed: number): void {
    this.slip -= side * (Math.max(0, this.lateral * side) / Math.cos(this.psi) + speed);
  }

  /** Sideways speed over the ground, m/s, positive to the right. */
  get lateral(): number {
    return this.v * Math.sin(this.psi) + this.slip * Math.cos(this.psi);
  }

  step(dt: number, input: Controls, rain = 1, crosswind = 0): void {
    const road = this.track.sampleAt(this.s, this.d, this.frame);
    const cross = sectionAt(this.s, this.section);
    const v = this.v, { tune } = this;
    // Count the last full step of immunity once, even with fractional seconds.
    this.grace = this.grace > 1.5 * dt ? this.grace - dt : 0;

    const quick = Math.sign(input.steer) !== Math.sign(this.steer) || Math.abs(input.steer) < Math.abs(this.steer);
    const rack = dt * tune.turnIn * (quick ? .53 : .37);
    this.steer += clamp(input.steer - this.steer, -rack, rack);

    const right = cross.lanes * LANE;
    const onShoulder = this.d < 0.4 || this.d > right - 0.4;
    // The tread clears a thin film. At speed the deeper pools between
    // wheel tracks lift one side first. Sample by road position for replays.
    const fast = ramp(v, 50, 96);
    const standing = this.standing = ramp(rain, .55, 1) * ramp(v, 26, 68);
    const pool = standing * (.5 + .5 * Math.sin(this.s * .37 + this.d * 1.8));
    const lift = tune.wetLoss * (standing * .48 + pool * .76);
    const contact = (1 - tune.wetLoss * rain - lift) * (onShoulder ? .86 : 1);
    const bankLoad = v * v * road.kappa * Math.sin(road.bank) / G;
    this.braking = Math.max(input.brake, input.stabilise ? .35 : 0);
    // ABS leaves steering authority. Cornering also reduces usable braking below.
    const air = 1 + tune.downforce * (v / 89) ** 2;
    const grip = tune.grip * air * (1 + bankLoad) * (.55 + .45 * contact) * (1 - .22 * this.braking ** 2);

    // Steering lock shrinks with speed so full lock always asks for about the same cornering force.
    const lock = Math.min(0.5, (WHEELBASE * Math.min(LOCK, LOOSE * tune.grip) * air) / Math.max(v * v, 1));
    const along = v * Math.cos(this.psi) - this.slip * Math.sin(this.psi);
    const ds = along / (road.run - road.kappa * this.d);
    const hands = 1 - Math.min(1, Math.abs(input.steer) * 1.6);
    // Steering into the slide, the way out of it. The nose comes back with the wheel instead of whipping past straight.
    const counter = clamp(input.steer * this.slip * .55, 0, 1) * this.slide;
    const settle = (input.stabilise ? 4.6 : 1.5 + .42 * fast) * Math.max(hands, .12 * counter, input.stabilise ? 1 : 0);
    // Drive to the rear wheels swings the tail out of a corner. Drive to the front pulls the nose wide of one.
    const swing = tune.swing * input.throttle;
    const wanted = (v * lock * shape(this.steer) * (1 + swing)) / WHEELBASE + road.kappa * ds * 0.93 - this.psi * settle;
    this.yawRate += (wanted - this.yawRate) * Math.min(1, dt * tune.turnIn * (1 - .12 * fast));

    // Tyres regain bite as the driver unwinds the wheel after a slide, or turns into it.
    const recovery = Math.max(hands, counter) * this.slide * (1 - .5 * input.throttle);
    const stiffness = (input.stabilise ? Math.max(11, tune.bite) : tune.bite * (1 - Math.max(0, swing)) + 3.4 * recovery) * this.slip * (1 - lift * (1 - .6 * recovery));
    const side = -grip * Math.tanh(stiffness / grip);
    this.slide = Math.max(this.slide - dt * 3, ramp(Math.abs(stiffness), grip * 0.85, grip * 1.6));
    const gravity = G * Math.sin(road.bank);
    const squirm = lift * 4 * Math.sin(this.s * .63 - this.d);
    this.slip += (side - v * this.yawRate + gravity + squirm + crosswind * v * .0011) * dt;
    this.psi += (this.yawRate - road.kappa * ds) * dt;
    this.ay = side;

    this.throttle = input.throttle;
    this.boosting = input.boost && input.throttle > 0.1 && this.boost > (this.boosting ? 0 : BOOST_READY);
    this.boost = this.boosting ? Math.max(0, this.boost - dt / tune.tank) : Math.min(1, this.boost + dt / 26);
    this.shiftT = Math.max(0, this.shiftT - dt);

    let a = -tune.drag * v * v - ROLLING - G * road.grade;
    if (this.shiftT === 0) a += input.throttle * Math.min(tune.traction * (1 - .46 * (1 - contact)), tune.power * this.pull / Math.max(v, 8));
    if (input.throttle < 0.05) a -= tune.coast;
    if (this.boosting) a += tune.overdrive;
    const brakeLimit = tune.brakes * air * contact * Math.sqrt(1 - .56 * (side / grip) ** 2);
    a += this.draft * tune.drag * v * v * tune.tow - this.braking * Math.min(1, v / 4) * brakeLimit - this.slide * 1.8;
    if (onShoulder) a -= Math.min(v * 0.02, 1.3);
    this.ax = a;
    this.v = Math.max(0, v + a * dt);

    this.s = this.track.wrap(this.s + ds * dt);
    this.d += this.lateral * dt;
    const { edges } = this;
    pavement(this.s, this.d, cross, edges);
    this.touchWalls(dt, edges.left + tune.width / 2 + 0.12, edges.right - tune.width / 2 - 0.12);

    this.shiftGears(dt);
    this.spring(dt);
  }

  /** Between gears, with the drive cut. */
  get shifting(): boolean {
    return this.shiftT > 0;
  }

  private touchWalls(dt: number, min: number, max: number): void {
    const { contact } = this;
    const side = this.d < min ? -1 : this.d > max ? 1 : 0;
    const sliding = contact.side === side;
    contact.side = side;
    contact.wall = contact.hit = 0;
    if (side === 0) return;
    const into = Math.max(this.lateral * side, 0);
    this.d = side < 0 ? min : max;
    contact.wall = into;
    // Brushing the rail at walking pace is a scrape, not another impact.
    if (sliding || into < 1 || !this.hurt(into > WALL_SLAM ? 1 : 0.035 + into * 0.012)) {
      // The rail straightens the nose. Holding lock against it must not
      // store up sideways slip that launches the car when the wheel unwinds.
      if (this.psi * side > 0) {
        this.slip = side * Math.min(0, this.lateral * side);
        this.psi = 0;
      } else this.rebound(side, 0);
      if (this.yawRate * side > 0) this.yawRate = 0;
    } else {
      contact.hit = into;
      this.psi *= 0.2;
      this.slip = 0;
      this.rebound(side, into * 0.36);
      this.yawRate *= 0.3;
      this.v -= Math.min(into * 0.42, this.v * 0.14);
    }
    this.v = Math.max(0, this.v - 5 * dt);
  }

  /** Share of full power the engine has at these revs. */
  private get pull(): number {
    const { low } = this.tune;
    return low + (1 - low) * Math.min(1, this.rpm / FULL);
  }

  private shiftGears(dt: number): void {
    const { gears, shift } = this.tune;
    // The garage swaps cars on the move, and the next one may have fewer.
    this.gear = Math.min(this.gear, gears.length);
    if (this.v > gears[this.gear - 1]! * 0.97 && this.gear < gears.length) {
      this.gear++;
      this.shiftT = shift;
    } else if (this.gear > 1 && this.v < gears[this.gear - 2]! * 0.8) this.gear--;
    const goal = Math.max(0.16, Math.min(1.02, this.v / gears[this.gear - 1]!)) + (this.boosting ? 0.03 : 0);
    this.rpm += (goal - this.rpm) * Math.min(1, dt * 14);
  }

  /** Critically-ish damped springs carry the weight transfer the camera and the body show. */
  spring(dt: number): void {
    const { soft } = this.tune, damp = 13 / Math.sqrt(soft);
    const pitchGoal = clamp(this.ax, -13, 10) * .0039 * soft;
    this.pitchV += ((pitchGoal - this.pitch) * 110 / soft - this.pitchV * damp) * dt;
    this.pitch += this.pitchV * dt;
    const rollGoal = clamp(this.ay, -17, 17) * -.0041 * soft;
    this.rollV += ((rollGoal - this.roll) * 93 / soft - this.rollV * damp) * dt;
    this.roll += this.rollV * dt;
    // Slab joints every 6 m come up through the suspension.
    const joint = Math.max(0, Math.sin((this.s * Math.PI * 2) / 6) - 0.96) * 25;
    this.heaveV += (-this.heave * 900 - this.heaveV * 26 + joint * Math.min(this.v, 60) * 0.028 / Math.sqrt(soft)) * dt;
    this.heave += this.heaveV * dt;
  }
}

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
const ramp = (x: number, lo: number, hi: number) => clamp((x - lo) / (hi - lo), 0, 1);
/** Softer around centre, full authority at the stops. */
const shape = (x: number) => x * (0.62 + 0.38 * Math.abs(x));
