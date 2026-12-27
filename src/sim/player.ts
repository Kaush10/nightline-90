import { LANE } from '../world/corridor';
import { pavement } from '../world/fork';
import { Fr, makeFrame, makeSection, Sec, sectionAt, type Track } from '../world/track';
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

export const enum Pl {
  S, D, Psi, V, Standing, Slip, YawRate, Steer, Pitch, Roll, Heave, Rpm, Boost, Throttle, Braking,
  Slide, Ay, Ax, Damage, Grace, Draft, Sprawl, PitchV, RollV, HeaveV, ShiftT, Count,
}
const enum P {
  S, D, Psi, V, Standing, Slip, YawRate, Steer, Pitch, Roll, Heave, Rpm, Boost, Throttle, Braking,
  Slide, Ay, Ax, Damage, Grace, Draft, Sprawl, PitchV, RollV, HeaveV, ShiftT, Count,
}
/** Numbers in the car's state. The first is its way along the loop. */
export const STATE: number = P.Count;

/** The hero car in road coordinates: a slip-angle bicycle model with body springs. */
export class Player {
  /** Unboxed scalar state backing the hot 120 Hz physics loop. */
  readonly f = new Float64Array(P.Count);
  gear = 1;
  boosting = false;
  tune: Tune = CARS[0].tune;
  readonly contact: Contact = { wall: 0, side: 0, hit: 0 };

  get s(): number { return this.f[P.S]!; }
  set s(x: number) { this.f[P.S] = x; }
  get d(): number { return this.f[P.D]!; }
  set d(x: number) { this.f[P.D] = x; }
  /** Heading relative to the road, radians, positive to the right. */
  get psi(): number { return this.f[P.Psi]!; }
  set psi(x: number) { this.f[P.Psi] = x; }
  /** Forward speed along the car, m/s. */
  get v(): number { return this.f[P.V]!; }
  set v(x: number) { this.f[P.V] = x; }
  /** 0 to 1 as the tyres begin to ride up on standing water. */
  get standing(): number { return this.f[P.Standing]!; }
  set standing(x: number) { this.f[P.Standing] = x; }
  /** Sideways slip of the body, m/s, positive to the right. */
  get slip(): number { return this.f[P.Slip]!; }
  set slip(x: number) { this.f[P.Slip] = x; }
  get yawRate(): number { return this.f[P.YawRate]!; }
  set yawRate(x: number) { this.f[P.YawRate] = x; }
  get steer(): number { return this.f[P.Steer]!; }
  set steer(x: number) { this.f[P.Steer] = x; }
  get pitch(): number { return this.f[P.Pitch]!; }
  set pitch(x: number) { this.f[P.Pitch] = x; }
  get roll(): number { return this.f[P.Roll]!; }
  set roll(x: number) { this.f[P.Roll] = x; }
  get heave(): number { return this.f[P.Heave]!; }
  set heave(x: number) { this.f[P.Heave] = x; }
  get rpm(): number { return this.f[P.Rpm]!; }
  set rpm(x: number) { this.f[P.Rpm] = x; }
  get boost(): number { return this.f[P.Boost]!; }
  set boost(x: number) { this.f[P.Boost] = x; }
  get throttle(): number { return this.f[P.Throttle]!; }
  set throttle(x: number) { this.f[P.Throttle] = x; }
  get braking(): number { return this.f[P.Braking]!; }
  set braking(x: number) { this.f[P.Braking] = x; }
  /** 0 to 1, how hard the tyres are being pushed past their grip. */
  get slide(): number { return this.f[P.Slide]!; }
  set slide(x: number) { this.f[P.Slide] = x; }
  /** Felt lateral and longitudinal acceleration, m/s2. */
  get ay(): number { return this.f[P.Ay]!; }
  set ay(x: number) { this.f[P.Ay] = x; }
  get ax(): number { return this.f[P.Ax]!; }
  set ax(x: number) { this.f[P.Ax] = x; }
  /** 0 with the chassis whole, 1 when it gives out. */
  get damage(): number { return this.f[P.Damage]!; }
  set damage(x: number) { this.f[P.Damage] = x; }
  /** Seconds of cover left from the last knock. */
  get grace(): number { return this.f[P.Grace]!; }
  set grace(x: number) { this.f[P.Grace] = x; }
  /** Extra acceleration from drafting, set by the scoring engine's slipstream. */
  get draft(): number { return this.f[P.Draft]!; }
  set draft(x: number) { this.f[P.Draft] = x; }
  /** How much further than its own width a spun car reaches across the road, metres each way. */
  get sprawl(): number { return this.f[P.Sprawl]!; }
  set sprawl(x: number) { this.f[P.Sprawl] = x; }

  private readonly frame = makeFrame();
  private readonly section = makeSection();
  private readonly edges = { left: 0, right: 0 };

  constructor(private readonly track: Track) {
    this.f[P.Rpm] = 0.2;
    this.f[P.Boost] = 1;
  }

  reset(s: number, d: number, v: number): void {
    const f = this.f;
    f.fill(0);
    f[P.S] = s;
    f[P.D] = d;
    f[P.V] = v;
    f[P.Boost] = 1;
    this.boosting = false;
    this.gear = 1;
    const { gears } = this.tune;
    while (this.gear < gears.length && v >= gears[this.gear - 1]! * 0.92) this.gear++;
    f[P.Rpm] = Math.max(0.16, Math.min(1.02, v / gears[this.gear - 1]!));
    this.contact.wall = this.contact.hit = 0;
    this.contact.side = 0;
  }

  /** Take a knock. False while still covered from the last one. */
  hurt(amount: number): boolean {
    const f = this.f;
    if (f[P.Grace]! > 0) return false;
    f[P.Grace] = GRACE;
    f[P.Damage] = f[P.Damage]! + amount;
    return true;
  }

  /** The run is over. The speed left is motion along and across the road, and nothing the driver was doing goes on. */
  spill(): void {
    const f = this.f, across = this.lateral;
    f[P.V] = Math.max(0, f[P.V]! * Math.cos(f[P.Psi]!) - f[P.Slip]! * Math.sin(f[P.Psi]!));
    f[P.Slip] = across;
    f[P.YawRate] = f[P.Draft] = f[P.Throttle] = f[P.Standing] = 0;
    f[P.Braking] = 1;
    this.boosting = false;
    this.contact.wall = this.contact.hit = this.contact.side = 0;
  }

  /** Throw the body about on its springs. */
  jar(force: number, side: -1 | 0 | 1): void {
    const f = this.f;
    f[P.PitchV] = f[P.PitchV]! - 1.25 * force;
    f[P.RollV] = f[P.RollV]! + side * 1.1 * force;
    f[P.HeaveV] = f[P.HeaveV]! + 1.3 * force;
  }

  mend(amount: number): void {
    const d = this.f[P.Damage]! - amount;
    this.f[P.Damage] = d > 0 ? d : 0;
  }

  /** Lose whatever speed is carrying the body towards `side`, then rebound away from it. */
  rebound(side: -1 | 1, speed: number): void {
    const f = this.f;
    f[P.Slip] = f[P.Slip]! - side * (Math.max(0, this.lateral * side) / Math.cos(f[P.Psi]!) + speed);
  }

  /** Sideways speed over the ground, m/s, positive to the right. */
  get lateral(): number {
    const f = this.f, psi = f[P.Psi]!;
    return f[P.V]! * Math.sin(psi) + f[P.Slip]! * Math.cos(psi);
  }

  step(dt: number, input: Controls, rain = 1, crosswind = 0): void {
    const f = this.f;
    const s0 = f[P.S]!, d0 = f[P.D]!;
    const road = this.track.sampleAt(s0, d0, this.frame).f;
    const cross = sectionAt(s0, this.section);
    const rKappa = road[Fr.Kappa]!, rBank = road[Fr.Bank]!, rRun = road[Fr.Run]!, rGrade = road[Fr.Grade]!;
    const v = f[P.V]!, { tune } = this;
    // Count the last full step of immunity once, even with fractional seconds.
    const g0 = f[P.Grace]!;
    f[P.Grace] = g0 > 1.5 * dt ? g0 - dt : 0;

    const st0 = f[P.Steer]!;
    const quick = Math.sign(input.steer) !== Math.sign(st0) || Math.abs(input.steer) < Math.abs(st0);
    const rack = dt * tune.turnIn * (quick ? .53 : .37);
    const st = st0 + clamp(input.steer - st0, -rack, rack);
    f[P.Steer] = st;

    const right = cross.f[Sec.Lanes]! * LANE;
    const onShoulder = d0 < 0.4 || d0 > right - 0.4;
    // The tread clears a thin film. At speed the deeper pools between
    // wheel tracks lift one side first. Sample by road position for replays.
    const fast = ramp(v, 50, 96);
    const standing = f[P.Standing] = ramp(rain, .55, 1) * ramp(v, 26, 68);
    const pool = standing * (.5 + .5 * Math.sin(s0 * .37 + d0 * 1.8));
    const lift = tune.wetLoss * (standing * .48 + pool * .76);
    const contact = (1 - tune.wetLoss * rain - lift) * (onShoulder ? .86 : 1);
    const sinBank = Math.sin(rBank);
    const bankLoad = v * v * rKappa * sinBank / G;
    const braking = f[P.Braking] = Math.max(input.brake, input.stabilise ? .35 : 0);
    // ABS leaves steering authority. Cornering also reduces usable braking below.
    const air = 1 + tune.downforce * (v / 89) ** 2;
    const grip = tune.grip * air * (1 + bankLoad) * (.55 + .45 * contact) * (1 - .22 * braking ** 2);

    // Steering lock shrinks with speed so full lock always asks for about the same cornering force.
    const lock = Math.min(0.5, (WHEELBASE * Math.min(LOCK, LOOSE * tune.grip) * air) / Math.max(v * v, 1));
    const psi0 = f[P.Psi]!, slip0 = f[P.Slip]!, slide0 = f[P.Slide]!;
    const cosPsi = Math.cos(psi0), sinPsi = Math.sin(psi0);
    const along = v * cosPsi - slip0 * sinPsi;
    const ds = along / (rRun - rKappa * d0);
    const hands = 1 - Math.min(1, Math.abs(input.steer) * 1.6);
    // Steering into the slide, the way out of it. The nose comes back with the wheel instead of whipping past straight.
    const counter = clamp(input.steer * slip0 * .55, 0, 1) * slide0;
    const settle = (input.stabilise ? 4.6 : 1.5 + .42 * fast) * Math.max(hands, .12 * counter, input.stabilise ? 1 : 0);
    // Drive to the rear wheels swings the tail out of a corner. Drive to the front pulls the nose wide of one.
    const swing = tune.swing * input.throttle;
    const wanted = (v * lock * shape(st) * (1 + swing)) / WHEELBASE + rKappa * ds * 0.93 - psi0 * settle;
    const yawRate = f[P.YawRate]! + (wanted - f[P.YawRate]!) * Math.min(1, dt * tune.turnIn * (1 - .12 * fast));
    f[P.YawRate] = yawRate;

    // Tyres regain bite as the driver unwinds the wheel after a slide, or turns into it.
    const recovery = Math.max(hands, counter) * slide0 * (1 - .5 * input.throttle);
    const stiffness = (input.stabilise ? Math.max(11, tune.bite) : tune.bite * (1 - Math.max(0, swing)) + 3.4 * recovery) * slip0 * (1 - lift * (1 - .6 * recovery));
    const side = -grip * Math.tanh(stiffness / grip);
    f[P.Slide] = Math.max(slide0 - dt * 3, ramp(Math.abs(stiffness), grip * 0.85, grip * 1.6));
    const gravity = G * sinBank;
    const squirm = lift * 4 * Math.sin(s0 * .63 - d0);
    const slip = slip0 + (side - v * yawRate + gravity + squirm + crosswind * v * .0011) * dt;
    const psi = psi0 + (yawRate - rKappa * ds) * dt;
    f[P.Slip] = slip;
    f[P.Psi] = psi;
    f[P.Ay] = side;

    f[P.Throttle] = input.throttle;
    const boost0 = f[P.Boost]!;
    this.boosting = input.boost && input.throttle > 0.1 && boost0 > (this.boosting ? 0 : BOOST_READY);
    f[P.Boost] = this.boosting ? Math.max(0, boost0 - dt / tune.tank) : Math.min(1, boost0 + dt / 26);
    const shiftT = Math.max(0, f[P.ShiftT]! - dt);
    f[P.ShiftT] = shiftT;

    let a = -tune.drag * v * v - ROLLING - G * rGrade;
    if (shiftT === 0) {
      const pull = tune.low + (1 - tune.low) * Math.min(1, f[P.Rpm]! / FULL);
      a += input.throttle * Math.min(tune.traction * (1 - .46 * (1 - contact)), tune.power * pull / Math.max(v, 8));
    }
    if (input.throttle < 0.05) a -= tune.coast;
    if (this.boosting) a += tune.overdrive;
    const brakeLimit = tune.brakes * air * contact * Math.sqrt(1 - .56 * (side / grip) ** 2);
    a += f[P.Draft]! * tune.drag * v * v * tune.tow - braking * Math.min(1, v / 4) * brakeLimit - f[P.Slide]! * 1.8;
    if (onShoulder) a -= Math.min(v * 0.02, 1.3);
    f[P.Ax] = a;
    const nv = Math.max(0, v + a * dt);
    f[P.V] = nv;

    const ns = this.track.wrap(s0 + ds * dt);
    f[P.S] = ns;
    const nd = d0 + (nv * Math.sin(psi) + slip * Math.cos(psi)) * dt;
    f[P.D] = nd;
    const { edges } = this;
    pavement(ns, nd, cross, edges);
    this.touchWalls(dt, edges.left + tune.width / 2 + 0.12, edges.right - tune.width / 2 - 0.12);

    this.shiftGears(dt);
    this.spring(dt);
  }

  /** Between gears, with the drive cut. */
  get shifting(): boolean {
    return this.f[P.ShiftT]! > 0;
  }

  private touchWalls(dt: number, min: number, max: number): void {
    const f = this.f, { contact } = this, d = f[P.D]!;
    const side = d < min ? -1 : d > max ? 1 : 0;
    const sliding = contact.side === side;
    contact.side = side;
    contact.wall = contact.hit = 0;
    if (side === 0) return;
    const into = Math.max(this.lateral * side, 0);
    f[P.D] = side < 0 ? min : max;
    contact.wall = into;
    // Brushing the rail at walking pace is a scrape, not another impact.
    if (sliding || into < 1 || !this.hurt(into > WALL_SLAM ? 1 : 0.035 + into * 0.012)) {
      // The rail straightens the nose. Holding lock against it must not
      // store up sideways slip that launches the car when the wheel unwinds.
      if (f[P.Psi]! * side > 0) {
        f[P.Slip] = side * Math.min(0, this.lateral * side);
        f[P.Psi] = 0;
      } else this.rebound(side, 0);
      if (f[P.YawRate]! * side > 0) f[P.YawRate] = 0;
    } else {
      contact.hit = into;
      f[P.Psi] = f[P.Psi]! * 0.2;
      f[P.Slip] = 0;
      this.rebound(side, into * 0.36);
      f[P.YawRate] = f[P.YawRate]! * 0.3;
      f[P.V] = f[P.V]! - Math.min(into * 0.42, f[P.V]! * 0.14);
    }
    f[P.V] = Math.max(0, f[P.V]! - 5 * dt);
  }

  private shiftGears(dt: number): void {
    const f = this.f, { gears, shift } = this.tune, v = f[P.V]!;
    // The garage swaps cars on the move, and the next one may have fewer.
    this.gear = Math.min(this.gear, gears.length);
    if (v > gears[this.gear - 1]! * 0.97 && this.gear < gears.length) {
      this.gear++;
      f[P.ShiftT] = shift;
    } else if (this.gear > 1 && v < gears[this.gear - 2]! * 0.8) this.gear--;
    const goal = Math.max(0.16, Math.min(1.02, v / gears[this.gear - 1]!)) + (this.boosting ? 0.03 : 0);
    f[P.Rpm] = f[P.Rpm]! + (goal - f[P.Rpm]!) * Math.min(1, dt * 14);
  }

  /** Critically-ish damped springs carry the weight transfer the camera and the body show. */
  spring(dt: number): void {
    const f = this.f, { soft } = this.tune, damp = 13 / Math.sqrt(soft);
    const pitchGoal = clamp(f[P.Ax]!, -13, 10) * .0039 * soft;
    const pitchV = f[P.PitchV]! + ((pitchGoal - f[P.Pitch]!) * 110 / soft - f[P.PitchV]! * damp) * dt;
    f[P.PitchV] = pitchV;
    f[P.Pitch] = f[P.Pitch]! + pitchV * dt;
    const rollGoal = clamp(f[P.Ay]!, -17, 17) * -.0041 * soft;
    const rollV = f[P.RollV]! + ((rollGoal - f[P.Roll]!) * 93 / soft - f[P.RollV]! * damp) * dt;
    f[P.RollV] = rollV;
    f[P.Roll] = f[P.Roll]! + rollV * dt;
    // Slab joints every 6 m come up through the suspension.
    const joint = Math.max(0, Math.sin((f[P.S]! * Math.PI * 2) / 6) - 0.96) * 25;
    const heaveV = f[P.HeaveV]! + (-f[P.Heave]! * 900 - f[P.HeaveV]! * 26 + joint * Math.min(f[P.V]!, 60) * 0.028 / Math.sqrt(soft)) * dt;
    f[P.HeaveV] = heaveV;
    f[P.Heave] = f[P.Heave]! + heaveV * dt;
  }
}

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
const ramp = (x: number, lo: number, hi: number) => clamp((x - lo) / (hi - lo), 0, 1);
/** Softer around centre, full authority at the stops. */
const shape = (x: number) => x * (0.62 + 0.38 * Math.abs(x));
