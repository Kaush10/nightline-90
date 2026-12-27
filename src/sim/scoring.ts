import type { DistrictId } from '../world/corridor';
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
const TIER_QUIET = 14;
const GRADES: readonly { readonly grade: NearGrade; readonly under: number; readonly points: number }[] = [
  { grade: 'razor', under: 0.65, points: 400 },
  { grade: 'close', under: 1.15, points: 200 },
  { grade: 'near', under: 1.72, points: 100 },
];

/** Score, combo and slipstream for one run. Fed by passes, drained through `events`. */
export class Scoring {
  score = 0;
  distance = 0;
  topSpeed = 0;
  combo = 0;
  bestCombo = 0;
  comboT = 0;
  nearMisses = 0;
  needles = 0;
  /** Seconds spent in a slipstream. */
  drafted = 0;
  /** Knocks taken. */
  hits = 0;
  tier = 0;
  /** Fastest pass through each speed trap set off, MPH. */
  clocked: Partial<Record<DistrictId, number>> = {};
  routeFactor = 1;
  /** 0 to 1 while tucked in behind another vehicle. */
  draft = 0;
  readonly events: ScoreEvent[] = [];
  private lastSide: -1 | 0 | 1 = 0;
  private lastGap = 0;
  private sinceLast = 99;
  private draftHeld = 0;
  private calledTier = 0;
  private calledT = 0;

  reset(): void {
    this.score = this.distance = this.topSpeed = this.combo = this.bestCombo = this.comboT = 0;
    this.nearMisses = this.needles = this.drafted = this.hits = this.tier = this.draft = this.draftHeld = this.calledTier = this.calledT = 0;
    this.clocked = {};
    this.routeFactor = 1;
    this.lastSide = 0;
    this.sinceLast = 99;
    this.events.length = 0;
  }

  /** 1, then one step up for every three links in the chain, up to 8. */
  get multiplier(): number {
    return this.routeFactor * Math.min(8, 1 + Math.floor(this.combo / 3));
  }

  step(dt: number, speed: number, tucked: boolean): void {
    this.distance += speed * dt;
    this.topSpeed = Math.max(this.topSpeed, speed);
    this.sinceLast += dt;
    this.score += speed * dt * 0.5 * TIERS[this.tier]!.factor * this.multiplier;

    const mph = speed * MPH;
    let tier = this.tier;
    while (tier + 1 < TIERS.length && mph >= TIERS[tier + 1]!.mph) tier++;
    while (tier > 0 && mph < TIERS[tier]!.mph - 6) tier--;
    this.calledT -= dt;
    if (tier > this.tier && (tier > this.calledTier || this.calledT <= 0)) {
      this.calledTier = tier;
      this.calledT = TIER_QUIET;
      this.events.push({ kind: 'tier', tier });
    }
    this.tier = tier;

    if (this.combo > 0) {
      this.comboT -= dt;
      if (this.comboT <= 0) this.breakCombo();
    }

    this.draft += ((tucked ? 1 : 0) - this.draft) * Math.min(1, dt * (tucked ? 1.4 : 4));
    if (tucked) {
      this.draftHeld += dt;
      this.drafted += dt;
    } else {
      if (this.draftHeld > 1) {
        const points = this.award(120 * Math.min(4, this.draftHeld));
        this.events.push({ kind: 'slipstream', points });
      }
      this.draftHeld = 0;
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
    if (this.lastSide === -side && this.sinceLast < NEEDLE_WINDOW && this.lastGap + clearance < NEEDLE_ROOM) {
      this.needles++;
      this.events.push({ kind: 'needle', points: this.award(600) });
      this.lastSide = 0;
      return;
    }
    this.lastSide = side;
    this.lastGap = clearance;
    this.sinceLast = 0;
  }

  /** The player came down off the flyover in one piece. */
  flyover(): void {
    this.events.push({ kind: 'flyover', points: this.award(1000) });
  }

  clearLane(): void {
    this.events.push({ kind: 'clear-lane', points: this.award(150) });
  }

  trap(district: DistrictId, mph: number): void {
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
