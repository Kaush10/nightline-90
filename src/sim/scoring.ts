import type { DistrictId } from '../world/corridor';
import { trapMph } from '../world/traps';
import { MPH } from './player';

/** Speed tiers multiply everything that scores. */
export const TIERS = [
  { mph: 0, factor: 1, name: '' },
  { mph: 120, factor: 1.5, name: 'Fast lane' },
  { mph: 150, factor: 2, name: 'Express' },
  { mph: 180, factor: 3, name: 'Redline' },
  { mph: 205, factor: 4, name: 'Nightline' },
] as const;

export type NearGrade = 'near' | 'close' | 'razor';
export type ScoreEvent =
  | { readonly kind: 'near-miss'; readonly grade: NearGrade; readonly side: -1 | 1; readonly points: number; readonly combo: number; /** Clear air between the two bodies, metres. */ readonly room: number }
  | { readonly kind: 'needle'; readonly points: number }
  | { readonly kind: 'slipstream'; readonly points: number }
  | { readonly kind: 'flyover'; readonly points: number }
  /** Took the lead from a rival without touching anything since it was last lost. */
  | { readonly kind: 'overtake'; readonly points: number }
  /** Beat a rival. `clear` when it was left standing, and not settled at the end of the sector. */
  | { readonly kind: 'beaten'; readonly points: number; readonly clear: boolean }
  /** Went through the lane a flashed driver has just opened. */
  | { readonly kind: 'clear-lane'; readonly points: number }
  /** Set off a district's speed trap. */
  | { readonly kind: 'trap'; readonly district: DistrictId; readonly mph: number; readonly points: number }
  | { readonly kind: 'tier'; readonly tier: number };

/** Seconds a chain lasts without another link. */
export const COMBO_TIME = 6;
/** Seconds between passing something on one side and on the other for the pair to count as threading a gap. */
const NEEDLE_WINDOW = 0.9;
/** A three-wide squeeze leaves less free space than this in total, metres: about two cars' width. */
export const NEEDLE_ROOM = 3.96;
const MIN_CLOSING = 6;
/** Seconds before a tier already called out may be called out again. */
const TIER_FACTOR = Float64Array.from(TIERS, (t) => t.factor);
const TIER_MPH = Float64Array.from(TIERS, (t) => t.mph);
const GRADES: readonly { readonly grade: NearGrade; readonly under: number; readonly points: number }[] = [
  { grade: 'razor', under: 0.65, points: 400 },
  { grade: 'close', under: 1.15, points: 200 },
  { grade: 'near', under: 1.72, points: 100 },
];

export const enum Sc { Score, Distance, TopSpeed, ComboT, Drafted, Draft, RouteFactor, LastGap, SinceLast, DraftHeld, CalledT, Count }

/** Score, combo and slipstream for one run. Fed by passes, drained through `events`. */
export class Scoring {
  /** Unboxed per-step scalars: 0=score, 1=distance, 2=topSpeed, 3=comboT, 4=drafted, 5=draft, 6=routeFactor, 7=lastGap, 8=sinceLast, 9=draftHeld, 10=calledT. */
  readonly f = new Float64Array([0, 0, 0, 0, 0, 0, 1, 0, 99, 0, 0]);
  get score(): number { return this.f[0]!; } set score(v: number) { this.f[0] = v; }
  get distance(): number { return this.f[1]!; } set distance(v: number) { this.f[1] = v; }
  get topSpeed(): number { return this.f[2]!; } set topSpeed(v: number) { this.f[2] = v; }
  combo = 0;
  bestCombo = 0;
  get comboT(): number { return this.f[3]!; } set comboT(v: number) { this.f[3] = v; }
  nearMisses = 0;
  needles = 0;
  /** Seconds spent in a slipstream. */
  get drafted(): number { return this.f[4]!; } set drafted(v: number) { this.f[4] = v; }
  /** Knocks taken. */
  hits = 0;
  tier = 0;
  /** Fastest pass through each speed trap set off, MPH. */
  clocked: Partial<Record<DistrictId, number>> = {};
  get routeFactor(): number { return this.f[6]!; } set routeFactor(v: number) { this.f[6] = v; }
  /** 0 to 1 while tucked in behind another vehicle. */
  get draft(): number { return this.f[5]!; } set draft(v: number) { this.f[5] = v; }
  readonly events: ScoreEvent[] = [];
  private lastSide: -1 | 0 | 1 = 0;
  private calledTier = 0;

  reset(): void {
    this.f.fill(0);
    this.f[6] = 1;
    this.f[8] = 99;
    this.combo = this.bestCombo = this.nearMisses = this.needles = this.hits = this.tier = this.calledTier = 0;
    this.clocked = {};
    this.lastSide = 0;
    this.events.length = 0;
  }

  /** 1, then one step up for every three links in the chain, up to 8. */
  get multiplier(): number {
    return this.f[6]! * Math.min(8, 1 + Math.floor(this.combo / 3));
  }

  step(dt: number, speed: number, tucked: boolean): void {
    const f = this.f;
    f[1] = f[1]! + speed * dt;
    if (speed > f[2]!) f[2] = speed;
    f[8] = f[8]! + dt;
    const chain = 1 + ((this.combo / 3) | 0);
    const mult = f[6]! * (chain < 8 ? chain : 8);
    f[0] = f[0]! + speed * dt * 0.5 * TIER_FACTOR[this.tier]! * mult;

    const mph = speed * MPH;
    let tier = this.tier;
    while (tier + 1 < TIER_MPH.length && mph >= TIER_MPH[tier + 1]!) tier++;
    while (tier > 0 && mph < TIER_MPH[tier]! - 6) tier--;
    const calledT = f[10] = f[10]! - dt;
    if (tier > this.tier && (tier > this.calledTier || calledT <= 0)) {
      this.calledTier = tier;
      f[10] = 14;
      this.events.push({ kind: 'tier', tier });
    }
    this.tier = tier;

    if (this.combo > 0) {
      const ct = f[3] = f[3]! - dt;
      if (ct <= 0) this.breakCombo();
    }

    const dk = dt * (tucked ? 1.4 : 4);
    f[5] = f[5]! + ((tucked ? 1 : 0) - f[5]!) * (dk < 1 ? dk : 1);
    if (tucked) {
      f[9] = f[9]! + dt;
      f[4] = f[4]! + dt;
    } else {
      if (f[9]! > 1) {
        const held = f[9]!;
        const points = this.award(120 * (held < 4 ? held : 4));
        this.events.push({ kind: 'slipstream', points });
      }
      f[9] = 0;
    }
  }

  /**
   * The player drew level with a vehicle. `clearance` is the air between the bodies in metres,
   * `closing` the speed difference in m/s and `side` where the other vehicle was.
   */
  pass(clearance: number, closing: number, side: -1 | 1, heavy: boolean): void {
    if (closing < MIN_CLOSING || clearance < 0) return;
    if (clearance >= NEEDLE_ROOM) return;
    if (clearance < GRADES[2]!.under) {
      const found = GRADES[clearance < GRADES[0]!.under ? 0 : clearance < GRADES[1]!.under ? 1 : 2]!;
      this.nearMisses++;
      const points = this.award(found.points * (heavy ? 1.5 : 1));
      this.events.push({ kind: 'near-miss', grade: found.grade, side, points, combo: this.combo, room: clearance });
    }
    // Judge the whole opening. Moving off centre trades room on one side for room on the other.
    const f = this.f;
    if (this.lastSide === -side && f[8]! < NEEDLE_WINDOW && f[7]! + clearance < NEEDLE_ROOM) {
      this.needles++;
      this.events.push({ kind: 'needle', points: this.award(600) });
      this.lastSide = 0;
      return;
    }
    this.lastSide = side;
    f[7] = clearance;
    f[8] = 0;
  }

  /** The player came down off the flyover in one piece. */
  flyover(): void {
    this.events.push({ kind: 'flyover', points: this.award(1000) });
  }

  clearLane(): void {
    this.events.push({ kind: 'clear-lane', points: this.award(150) });
  }

  trap(district: DistrictId, speed: number): void {
    const mph = trapMph(speed);
    this.clocked[district] = Math.max(mph, this.clocked[district] ?? 0);
    this.events.push({ kind: 'trap', district, mph, points: this.award(500) });
  }

  overtake(): void {
    this.events.push({ kind: 'overtake', points: this.award(500) });
  }

  beat(clear: boolean): void {
    this.events.push({ kind: 'beaten', clear, points: this.award(clear ? 3000 : 2000) });
  }

  breakCombo(): void {
    this.lastSide = 0;
    this.combo = 0;
    this.comboT = 0;
  }

  /** A glancing knock halves the chain and starts any thread over. */
  graze(): void {
    this.hits++;
    this.lastSide = 0;
    this.combo >>= 1;
  }

  private award(base: number): number {
    this.combo++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.comboT = COMBO_TIME;
    const points = Math.round((base * TIERS[this.tier]!.factor * this.multiplier) / 10) * 10;
    this.score += points;
    return points;
  }
}
