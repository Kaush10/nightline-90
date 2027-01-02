import { rng } from '../sim/rng';
import type { Reading } from './challenges';

const TIERS = {
  misses: [12, 18, 25], needles: [1, 2, 3], mph: [140, 155, 170], drafted: [5, 8, 12], metres: [5000, 8000, 12000], chain: [4, 6, 8],
} as const satisfies Partial<Record<keyof Reading, readonly number[]>>;
type Measure = keyof typeof TIERS;
const MEASURES = Object.keys(TIERS) as Measure[];
const IN_ONE_RUN: readonly Measure[] = ['mph', 'chain'];

export const DAILY_COUNT = 3, DAILY_PAY = 250, DAILY_REP = 100;

export interface Objective { readonly measure: Measure; readonly target: number }
export interface DailyState extends Objective { readonly value: number; readonly done: boolean }
export interface Daily { readonly day: string; readonly marks: readonly number[] }

export const dayOf = (date: Date): string =>
  [String(date.getFullYear()).padStart(4, '0'), ...[date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, '0'))].join('-');

export function objectives(day: string): Objective[] {
  let seed = 0;
  for (let i = 0; i < day.length; i++) seed = Math.imul(seed, 31) + day.charCodeAt(i) | 0;
  const next = rng(seed), left = [...MEASURES];
  return Array.from({ length: DAILY_COUNT }, () => {
    const measure = left.splice(Math.floor(next() * left.length), 1)[0]!, tiers = TIERS[measure];
    return { measure, target: tiers[Math.floor(next() * tiers.length)]! };
  });
}

export function standings(daily: Daily | undefined, day: string): DailyState[] {
  const marks = daily?.day === day ? daily.marks : [];
  return objectives(day).map(({ measure, target }, i) => {
    const value = Math.min(target, marks[i] ?? 0);
    return { measure, target, value, done: value >= target };
  });
}

export function advance(daily: Daily | undefined, day: string, run: Reading): Daily | undefined {
  const marks = standings(daily, day).map(({ measure, target, value }) =>
    Math.min(target, IN_ONE_RUN.includes(measure) ? Math.max(value, run[measure]) : value + run[measure]));
  return marks.some((mark) => mark > 0) ? { day, marks } : daily;
}
