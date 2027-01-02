import { type CarId, type PartId, STAGES, type Stages, STOCK } from '../sim/cars';
import { type RivalId, RIVALS } from '../sim/rivals';
import { type DistrictId, DISTRICTS, LOOP_LENGTH } from '../world/corridor';
import { trapMph } from '../world/traps';
import { type Challenge, CHALLENGES, type ChallengeId, gateOf, type Reading, type Verdict } from './challenges';
import { advance, type Daily, DAILY_PAY, DAILY_REP, type DailyState, standings } from './daily';
import { type Shelf, type Style, wareOf } from './shop';

/** What a driver has earned and bought. Changed only by the functions here. */
export interface Career {
  credits: number;
  rep: number;
  /** `shelf:id` of everything bought. Free things are never listed. */
  owned: string[];
  stages: Partial<Record<CarId, Stages>>;
  stars: Partial<Record<ChallengeId, number>>;
  /** Best figure at each challenge, in its own unit. */
  marks: Partial<Record<ChallengeId, number>>;
  /** Rivals beaten, in the order of RIVALS. Left out until there is one, so a save without any reads as it always has. */
  rivals?: RivalId[];
  /** Fastest pass through each district's speed trap, mph. Left out in the same way. */
  traps?: Traps;
  daily?: Daily;
}
export type Traps = Partial<Record<DistrictId, number>>;

/** One go at a challenge and how it went. */
export interface Attempt { readonly challenge: Challenge; readonly verdict: Verdict }

export const newCareer = (): Career => ({ credits: 0, rep: 0, owned: [], stages: {}, stars: {}, marks: {} });

/** Rep it takes to reach a level. Each asks for more than the last. */
export const repFor = (level: number): number => 200 * (level - 1) * (level + 2);
export function levelOf(rep: number): number {
  let level = 1;
  while (rep >= repFor(level + 1)) level++;
  return level;
}

export const starsOf = (career: Career): number => Object.values(career.stars).reduce((sum, n) => sum + n, 0);
export const isOpen = (career: Career, { district }: Pick<Challenge, 'district'>): boolean => starsOf(career) >= gateOf(district);

export const hasBeaten = (career: Career, rival: RivalId): boolean => career.rivals?.includes(rival) ?? false;

export function owns<S extends Shelf>(career: Career, shelf: S, id: Style[S]): boolean {
  const { price, prize } = wareOf(shelf, id);
  return prize ? hasBeaten(career, prize) : price === 0 || career.owned.includes(`${shelf}:${id}`);
}

/** What stands between a driver and something on the shelf. */
export type Offer = 'owned' | 'rival' | 'level' | 'credits' | 'ready';
export function offer<S extends Shelf>(career: Career, shelf: S, id: Style[S]): Offer {
  const { price, level, prize } = wareOf(shelf, id);
  if (owns(career, shelf, id)) return 'owned';
  if (prize) return 'rival';
  if (levelOf(career.rep) < level) return 'level';
  return career.credits < price ? 'credits' : 'ready';
}

/** Buy it if the driver can. */
export function buy<S extends Shelf>(career: Career, shelf: S, id: Style[S]): boolean {
  if (offer(career, shelf, id) !== 'ready') return false;
  career.credits -= wareOf(shelf, id).price;
  career.owned.push(`${shelf}:${id}`);
  return true;
}

export const stagesOf = (career: Career, car: CarId): Stages => career.stages[car] ?? STOCK;
const PART_PRICES = [500, 1300, 2800] as const;
/** What the next stage costs, or null when the part is as good as it gets. */
export const nextStage = (career: Career, car: CarId, part: PartId): number | null => PART_PRICES[stagesOf(career, car)[part]] ?? null;

/** The parts on a car once the next stage of one of them is fitted. */
export function stagesWith(career: Career, car: CarId, part: PartId): Stages {
  const stages = stagesOf(career, car);
  return { ...stages, [part]: Math.min(STAGES, stages[part] + 1) };
}

export function upgrade(career: Career, car: CarId, part: PartId): boolean {
  const price = nextStage(career, car, part);
  if (price === null || career.credits < price || !owns(career, 'car', car)) return false;
  career.credits -= price;
  career.stages[car] = stagesWith(career, car, part);
  return true;
}

/** A pass through a speed trap, whether it set the record there, and the record as it now stands. */
export interface TrapPass { readonly district: DistrictId; readonly mph: number; readonly record: boolean; readonly best: number }
export interface TallyLine {
  readonly label: string;
  readonly count: number;
  readonly unit?: 'metres' | 'mph' | 'rival';
  readonly pay: number;
  /** Speed traps only: the fastest pass through each one. */
  readonly passes?: readonly TrapPass[];
}

/** Districts entered on a run of `metres` from `start`. */
export function crossings(start: number, metres: number): number {
  let n = 0;
  for (const { start: line } of DISTRICTS) n += Math.max(0, Math.floor((metres - ((line - start + LOOP_LENGTH) % LOOP_LENGTH || LOOP_LENGTH)) / LOOP_LENGTH) + 1);
  return n;
}

/** What a run pays, line by line. Lines worth nothing are left out. */
export function tally(run: Reading, start: number): TallyLine[] {
  const districts = crossings(start, run.metres);
  const lines: TallyLine[] = [
    { label: 'Distance', count: run.metres, unit: 'metres', pay: run.metres * .09 },
    { label: 'Near misses', count: run.misses, pay: run.misses * 14 },
    { label: 'Gaps threaded', count: run.needles, pay: run.needles * 70 },
    { label: 'Best chain', count: run.chain, pay: run.chain * 15 },
    { label: 'Top speed', count: run.mph, unit: 'mph', pay: Math.max(0, run.mph - 100) * 3 },
    { label: 'New districts', count: districts, pay: districts * 150 },
  ];
  return lines.map((line) => ({ ...line, pay: Math.round(line.pay) })).filter((line) => line.pay > 0);
}

/** Share of the purse for beating a rival again, and the rep for the first time. */
const REMATCH = .2, RIVAL_REP = 300;

/** What a speed trap pays each run, and on top for a new record there. */
const TRAP_PAY = 150, TRAP_RECORD = 250;

export const FIRST_RUN_PAY = 300;

const STAR_PAY = [300, 600, 1200] as const, STAR_REP = 250;
/** Prize for reaching each star the first time. Later districts pay better. */
export const starPay = (challenge: Challenge, star: number): number =>
  Math.round(STAR_PAY[star - 1]! * (1 + .25 * DISTRICTS.findIndex((d) => d.id === challenge.district)) / 50) * 50;

export interface Settlement {
  readonly lines: readonly TallyLine[];
  readonly credits: number;
  readonly rep: number;
  readonly before: { readonly rep: number; readonly level: number };
  readonly level: number;
  /** Stars won for the first time. */
  readonly newStars: number;
  /** The driver's best at this challenge before the run, and whether the run beat it. */
  readonly mark?: number;
  readonly beaten: boolean;
  /** Rivals beaten for the first time. */
  readonly newRivals: readonly RivalId[];
  readonly dailies: readonly DailyResult[];
}
export interface DailyResult extends DailyState { readonly fresh: boolean }

/** Bank a finished run: pay it, count new stars, keep a new best, and report what changed. */
export function settle(career: Career, run: Reading, start: number, attempt?: Attempt, beatenRivals: readonly RivalId[] = [], clocked: Traps = {}, day?: string): Settlement {
  const lines = tally(run, start), before = { rep: career.rep, level: levelOf(career.rep) };
  const earned = lines.reduce((sum, line) => sum + line.pay, 0);
  let prize = 0, newStars = 0, mark: number | undefined, beaten = false;
  if (!career.rep && earned) {
    lines.push({ label: 'First run', count: 0, pay: FIRST_RUN_PAY });
    prize += FIRST_RUN_PAY;
  }
  if (attempt) {
    const { challenge, verdict: { stars, value, over } } = attempt, id = challenge.id as ChallengeId, held = career.stars[id] ?? 0;
    mark = career.marks[id];
    // A sprint has to be finished to count, and the lower time is the better one.
    beaten = challenge.goal.measure === 'sprint' ? over && value < (mark ?? Infinity) : value > (mark ?? 0);
    if (beaten) career.marks[id] = value;
    for (let star = held + 1; star <= stars; star++) prize += starPay(challenge, star);
    newStars = Math.max(0, stars - held);
    if (newStars) career.stars[id] = stars;
    if (prize) lines.push({ label: newStars > 1 ? 'New stars' : 'New star', count: newStars, pay: prize });
  }
  const newRivals = beatenRivals.filter((id) => !hasBeaten(career, id));
  for (const { id, name, purse } of RIVALS) {
    if (!beatenRivals.includes(id)) continue;
    const pay = newRivals.includes(id) ? purse : purse * REMATCH;
    lines.push({ label: `Beat ${name}`, count: 0, unit: 'rival', pay });
    prize += pay;
  }
  if (newRivals.length) career.rivals = RIVALS.map(({ id }) => id).filter((id) => hasBeaten(career, id) || newRivals.includes(id));
  const passes = DISTRICTS.filter(({ id }) => clocked[id]).map(({ id }): TrapPass => {
    const mph = trapMph(clocked[id]!), before = career.traps?.[id] ?? 0;
    return { district: id, mph, record: mph > before, best: Math.max(mph, before) };
  });
  if (passes.length) {
    const records = passes.filter(({ record }) => record), pay = passes.length * TRAP_PAY + records.length * TRAP_RECORD;
    career.traps = { ...career.traps, ...Object.fromEntries(records.map(({ district, mph }) => [district, mph])) };
    lines.push({ label: 'Speed traps', count: passes.length, pay, passes });
    prize += pay;
  }
  let dailies: DailyResult[] = [];
  if (day) {
    const held = standings(career.daily, day), daily = advance(career.daily, day, run);
    if (daily) career.daily = daily;
    dailies = standings(daily, day).map((now, i) => ({ ...now, fresh: now.done && !held[i]!.done }));
  }
  const met = dailies.filter(({ fresh }) => fresh).length;
  if (met) {
    lines.push({ label: met > 1 ? 'Daily objectives' : 'Daily objective', count: met, pay: met * DAILY_PAY });
    prize += met * DAILY_PAY;
  }
  const rep = earned + newStars * STAR_REP + newRivals.length * RIVAL_REP + met * DAILY_REP;
  career.credits += earned + prize;
  career.rep += rep;
  return { lines, credits: earned + prize, rep, before, level: levelOf(career.rep), newStars, mark, beaten, newRivals, dailies };
}

export const MOST_STARS = CHALLENGES.length * 3;
