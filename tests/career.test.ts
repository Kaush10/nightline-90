import { describe, expect, it } from 'vitest';
import { buy, crossings, isOpen, levelOf, newCareer, nextStage, offer, owns, repFor, settle, stagesOf, stagesWith, starsOf, upgrade } from '../src/career/career';
import { type Challenge, type ChallengeId, CHALLENGES, gateOf, judge, type Reading } from '../src/career/challenges';
import { makeControls, MPH } from '../src/sim/player';
import { autopilot, Sim, STEP } from '../src/sim/sim';
import { DISTRICTS, LOOP_LENGTH } from '../src/world/corridor';
import { Track } from '../src/world/track';

const challengeOf = (id: ChallengeId): Challenge => CHALLENGES.find((c) => c.id === id)!;
const run = (over: Partial<Reading> = {}): Reading => ({ seconds: 60, metres: 3000, mph: 150, score: 9000, misses: 10, needles: 1, chain: 5, drafted: 0, hits: 0, ...over });

describe('garage', () => {
  it('starts with the fastback and nothing else worth money', () => {
    const career = newCareer();
    expect(owns(career, 'car', 'gt90')).toBe(true);
    expect(owns(career, 'car', 'halsted')).toBe(false);
    expect(owns(career, 'paint', 'graphite')).toBe(true);
    expect(owns(career, 'glow', 'cyan')).toBe(false);
  });

  it('asks for the driver level first, then the money, then takes it once', () => {
    const career = newCareer();
    career.credits = 99999;
    expect(offer(career, 'car', 'halsted')).toBe('level');
    career.rep = repFor(2);
    career.credits = 2499;
    expect(offer(career, 'car', 'halsted')).toBe('credits');
    expect(buy(career, 'car', 'halsted')).toBe(false);
    career.credits = 3000;
    expect(buy(career, 'car', 'halsted')).toBe(true);
    expect(career.credits).toBe(500);
    expect(buy(career, 'car', 'halsted')).toBe(false);
    expect(career.credits).toBe(500);
  });

  it('fits parts to one car at a time, dearer each stage, and stops at three', () => {
    const career = newCareer();
    career.credits = 10000;
    const paid: number[] = [];
    for (let price = nextStage(career, 'gt90', 'turbo'); price !== null; price = nextStage(career, 'gt90', 'turbo')) {
      paid.push(price);
      const promised = stagesWith(career, 'gt90', 'turbo');
      expect(upgrade(career, 'gt90', 'turbo')).toBe(true);
      expect(stagesOf(career, 'gt90')).toEqual(promised);
    }
    expect(stagesWith(career, 'gt90', 'turbo')).toEqual(stagesOf(career, 'gt90'));
    expect(paid).toEqual([500, 1300, 2800]);
    expect(career.credits).toBe(10000 - 4600);
    expect(upgrade(career, 'gt90', 'turbo')).toBe(false);
    expect(stagesOf(career, 'gt90').turbo).toBe(3);
    expect(stagesOf(career, 'halsted').turbo).toBe(0);
    expect(upgrade(career, 'halsted', 'turbo')).toBe(false);
  });
});

describe('driver level', () => {
  it('asks for more rep each time', () => {
    expect(levelOf(0)).toBe(1);
    for (let level = 2; level < 20; level++) {
      expect(levelOf(repFor(level) - 1)).toBe(level - 1);
      expect(levelOf(repFor(level))).toBe(level);
      expect(repFor(level + 1) - repFor(level)).toBeGreaterThan(repFor(level) - repFor(level - 1));
    }
  });
});

describe('banking a run', () => {
  it('pays for distance, misses, threads, chains and speed, in credits and rep alike', () => {
    const career = { ...newCareer(), rep: 1 }, result = settle(career, run(), 0);
    expect(result.lines.map((l) => l.label)).toEqual(['Distance', 'Near misses', 'Gaps threaded', 'Best chain', 'Top speed']);
    expect(result.credits).toBe(270 + 140 + 70 + 75 + 150);
    expect(career).toMatchObject({ credits: 705, rep: 706 });
  });

  it('pays a bonus for the first run that earns anything, in credits and never again', () => {
    const career = newCareer(), nothing = run({ metres: 0, mph: 0, misses: 0, needles: 0, chain: 0 });
    expect(settle(career, nothing, 0).credits).toBe(0);
    expect(settle(career, run(), 0)).toMatchObject({ credits: 1005, rep: 705, lines: expect.arrayContaining([{ label: 'First run', count: 0, pay: 300 }]) });
    expect(settle(career, run(), 0).credits).toBe(705);
  });

  it('puts wheels, paint and a first stage in reach of an unremarkable first minute', () => {
    const sim = new Sim(new Track()), controls = makeControls(), career = newCareer();
    sim.reset(0, 2, 41);
    while (sim.time < 60 && !sim.wrecked) sim.advance(STEP, autopilot(sim, 44, controls));
    const { distance, topSpeed, nearMisses, needles, bestCombo, drafted, hits } = sim.scoring;
    settle(career, { seconds: 60, metres: distance, mph: topSpeed * MPH, score: 0, misses: nearMisses, needles, chain: bestCombo, drafted, hits }, 0);
    expect(sim.wrecked).toBe(false);
    expect([offer(career, 'wheels', 'split'), offer(career, 'paint', 'lake')]).toEqual(['ready', 'ready']);
    expect(upgrade(career, 'gt90', 'turbo')).toBe(true);
  });

  it('pays each star once, and only the better result counts', () => {
    const career = newCareer(), challenge = challengeOf('first-shift');
    const go = (misses: number) => settle(career, run({ misses }), 0, { challenge, verdict: judge(challenge, run({ misses })) });
    expect(go(10).newStars).toBe(2);
    expect(career.stars['first-shift']).toBe(2);
    const { credits } = career;
    const again = go(5);
    expect(again.newStars).toBe(0);
    expect(career.stars['first-shift']).toBe(2);
    expect(career.credits - credits).toBe(again.lines.reduce((sum, l) => sum + l.pay, 0));
    expect(go(16).newStars).toBe(1);
    expect(starsOf(career)).toBe(3);
  });

  it('keeps the best figure at a challenge and says when a run beats it', () => {
    const career = newCareer(), challenge = challengeOf('first-shift');
    const go = (misses: number) => settle(career, run({ misses }), 0, { challenge, verdict: judge(challenge, run({ misses })) });
    expect(go(7)).toMatchObject({ mark: undefined, beaten: true });
    expect(go(4)).toMatchObject({ mark: 7, beaten: false });
    expect(go(9)).toMatchObject({ mark: 7, beaten: true });
    expect(career.marks).toEqual({ 'first-shift': 9 });
  });

  it('keeps the quickest sprint, and only from a sprint that was finished', () => {
    const career = newCareer(), challenge = challengeOf('clean-sprint');
    const go = (seconds: number, metres = 2500) => settle(career, run({ seconds, metres }), 0, { challenge, verdict: judge(challenge, run({ seconds, metres })) });
    expect(go(12, 800).beaten).toBe(false);
    expect(career.marks).toEqual({});
    expect(go(52).beaten).toBe(true);
    expect(go(55)).toMatchObject({ mark: 52, beaten: false });
    expect(go(48.5)).toMatchObject({ mark: 52, beaten: true });
    expect(career.marks).toEqual({ 'clean-sprint': 48.5 });
  });

  it('counts the district lines a run crosses, right round the loop', () => {
    expect(crossings(0, 1000)).toBe(0);
    expect(crossings(DISTRICTS[1]!.start - 100, 200)).toBe(1);
    expect(crossings(LOOP_LENGTH - 100, 200)).toBe(1);
    expect(crossings(50, LOOP_LENGTH)).toBe(8);
  });
});

describe('challenges', () => {
  it('puts at least one in every district, each harder than its own last star', () => {
    for (const { id } of DISTRICTS) expect(CHALLENGES.some((c) => c.district === id), id).toBe(true);
    for (const { goal, stars, id } of CHALLENGES) {
      const [a, b, c] = goal.measure === 'sprint' ? [...stars].reverse() : stars;
      expect(a! < b! && b! < c!, id).toBe(true);
    }
  });

  it('can always be finished: no gate asks for more stars than the open districts hold', () => {
    let reachable = 0;
    for (const { id } of DISTRICTS) {
      expect(gateOf(id), id).toBeLessThanOrEqual(reachable);
      reachable += 3 * CHALLENGES.filter((c) => c.district === id).length;
    }
    const career = newCareer();
    expect(isOpen(career, challengeOf('first-shift'))).toBe(true);
    expect(isOpen(career, challengeOf('flat-out'))).toBe(false);
  });

  it('judges a count against the clock and calls it early at three stars', () => {
    const challenge = challengeOf('first-shift');
    expect(judge(challenge, run({ seconds: 20, misses: 7 }))).toMatchObject({ stars: 1, over: false, clock: 40, progress: 0.4 });
    expect(judge(challenge, run({ seconds: 60, misses: 7 }))).toMatchObject({ stars: 1, over: true });
    expect(judge(challenge, run({ seconds: 20, misses: 16 }))).toMatchObject({ stars: 3, over: true });
  });

  it('times a sprint, adds three seconds a knock, and gives nothing for stopping short', () => {
    const challenge = challengeOf('clean-sprint');
    expect(judge(challenge, run({ seconds: 39, metres: 2500 }))).toMatchObject({ stars: 3, over: true });
    expect(judge(challenge, run({ seconds: 39, metres: 2500, hits: 2 }))).toMatchObject({ stars: 2, value: 45 });
    expect(judge(challenge, run({ seconds: 20, metres: 1250 }))).toMatchObject({ stars: 0, over: false, progress: 0.5 });
  });

  it('names what the next star takes until there are none left', () => {
    const challenge = challengeOf('first-shift');
    expect(judge(challenge, run({ seconds: 5, misses: 0 })).target).toBe(5);
    expect(judge(challenge, run({ seconds: 20, misses: 7 })).target).toBe(10);
    expect(judge(challenge, run({ seconds: 20, misses: 16 })).target).toBeNull();
  });

  it('paces a sprint against the next star the driver has not won, then the best one still in time', () => {
    const challenge = challengeOf('clean-sprint'), half = { metres: 1250 };
    // One star takes 54 seconds, two take 46, three take 40.
    expect(judge(challenge, run({ ...half, seconds: 25 }))).toMatchObject({ target: 54, split: -2, reach: 3 });
    expect(judge(challenge, run({ ...half, seconds: 25 }), 1)).toMatchObject({ target: 46, split: 2 });
    expect(judge(challenge, run({ ...half, seconds: 25 }), 3)).toMatchObject({ target: 40, split: 5 });
    // The three-star time has gone by, so the pace drops back to two.
    expect(judge(challenge, run({ ...half, seconds: 41 }), 3)).toMatchObject({ target: 46, reach: 2 });
    expect(judge(challenge, run({ ...half, seconds: 38, hits: 6 }), 3)).toMatchObject({ target: null, reach: 0 });
  });
});
