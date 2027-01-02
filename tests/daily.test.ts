import { describe, expect, it } from 'vitest';
import { newCareer, settle } from '../src/career/career';
import { type Reading } from '../src/career/challenges';
import { advance, dayOf, objectives, standings } from '../src/career/daily';

const nothing: Reading = { seconds: 0, metres: 0, mph: 0, score: 0, misses: 0, needles: 0, chain: 0, drafted: 0, hits: 0 };
const everything: Reading = { ...nothing, metres: 12000, mph: 170, misses: 25, needles: 3, chain: 8, drafted: 12 };
const days = Array.from({ length: 365 }, (_, i) => dayOf(new Date(2027, 0, 1 + i)));
const dayWith = (...measures: string[]) => days.find((day) => measures.every((measure) => objectives(day).some((o) => o.measure === measure)))!;

describe('daily objectives', () => {
  it('reads the day off the local calendar', () => {
    expect(dayOf(new Date(2027, 0, 2, 0, 0, 0))).toBe('2027-01-02');
    expect(dayOf(new Date(2027, 0, 2, 23, 59, 59))).toBe('2027-01-02');
    expect(dayOf(new Date(2027, 10, 30))).toBe('2027-11-30');
  });

  it('sets three different ones a day, the same for everyone, and uses them all over a year', () => {
    const seen = new Set<string>();
    for (const day of days) {
      const set = objectives(day);
      expect(objectives(day)).toEqual(set);
      expect(new Set(set.map(({ measure }) => measure)).size).toBe(3);
      for (const { measure, target } of set) seen.add(`${measure}:${target}`);
    }
    expect(seen.size).toBe(18);
  });

  it('adds up near misses over the day, and takes top speed from one run', () => {
    const day = dayWith('misses', 'mph'), run = { ...nothing, misses: 4, mph: 120 };
    const after = standings(advance(advance(undefined, day, run), day, { ...run, mph: 90 }), day);
    expect(after.find(({ measure }) => measure === 'misses')).toMatchObject({ value: 8, done: false });
    expect(after.find(({ measure }) => measure === 'mph')).toMatchObject({ value: 120, done: false });
  });

  it('starts over at midnight', () => {
    const [today, tomorrow] = days as [string, string], career = newCareer();
    settle(career, everything, 0, undefined, [], {}, today);
    expect(standings(career.daily, today).every(({ done }) => done)).toBe(true);
    expect(standings(career.daily, tomorrow).every(({ value, done }) => value === 0 && !done)).toBe(true);
    expect(settle(career, everything, 0, undefined, [], {}, tomorrow).dailies.every(({ fresh }) => fresh)).toBe(true);
    expect(career.daily!.day).toBe(tomorrow);
  });

  it('pays credits and rep once for each, and says which are new', () => {
    const day = days[0]!, career = { ...newCareer(), rep: 1 }, plain = { ...newCareer(), rep: 1 };
    settle(plain, everything, 0);
    const first = settle(career, everything, 0, undefined, [], {}, day);
    expect(first.lines.at(-1)).toEqual({ label: 'Daily objectives', count: 3, pay: 750 });
    expect(first.dailies.map(({ fresh }) => fresh)).toEqual([true, true, true]);
    expect([career.credits - plain.credits, career.rep - plain.rep]).toEqual([750, 300]);
    const again = settle(career, everything, 0, undefined, [], {}, day);
    expect(again.lines.some(({ label }) => label.startsWith('Daily'))).toBe(false);
    expect(again.dailies.every(({ done, fresh }) => done && !fresh)).toBe(true);
  });

  it('leaves nothing in the save until there is progress to keep', () => {
    const career = newCareer();
    settle(career, nothing, 0, undefined, [], {}, days[0]);
    expect(career).toEqual(newCareer());
  });
});
