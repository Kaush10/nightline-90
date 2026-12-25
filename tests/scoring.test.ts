import { describe, expect, it } from 'vitest';
import { MPH } from '../src/sim/player';
import { type ScoreEvent, Scoring } from '../src/sim/scoring';

const run = (mph: number) => {
  const s = new Scoring();
  s.step(0.01, mph / MPH, false);
  s.events.length = 0;
  return s;
};
const points = (s: Scoring) => s.events.map((e: ScoreEvent) => ('points' in e ? e.points : 0));

describe('near-miss combo', () => {
  it('pays more for a tighter pass, and nothing for a wide or slow one', () => {
    const grade = (clearance: number, closing = 30) => {
      const s = run(100);
      s.pass(clearance, closing, 1, false);
      return points(s)[0] ?? 0;
    };
    expect(grade(0.3)).toBe(400);
    expect(grade(0.8)).toBe(200);
    expect(grade(1.2)).toBe(100);
    expect(grade(1.6)).toBe(100);
    expect(grade(1.8)).toBe(0);
    expect(grade(0.3, 3)).toBe(0);
  });

  it('says which side the pass was on and how much air was left', () => {
    const s = run(100);
    s.pass(0.3, 30, -1, false);
    expect(s.events).toMatchObject([{ kind: 'near-miss', grade: 'razor', side: -1, room: 0.3 }]);
  });

  it('multiplies by speed tier', () => {
    const s = run(185);
    s.pass(0.3, 40, 1, false);
    expect(points(s)).toEqual([1200]);
  });

  it('calls a tier out once while speed wavers around it, and the next tier at once', () => {
    const s = run(100), called: number[] = [];
    for (let t = 0; t < 8; t += 0.1) s.step(0.1, (Math.sin(t * 3) > 0 ? 125 : 110) / MPH, false);
    s.step(0.1, 152 / MPH, false);
    for (const e of s.events) if (e.kind === 'tier') called.push(e.tier);
    expect(called).toEqual([1, 2]);
  });

  it('raises the multiplier every three links and drops it when the timer runs out', () => {
    const s = run(100);
    for (let i = 0; i < 6; i++) s.pass(1.2, 30, 1, false);
    expect(s.multiplier).toBe(3);
    expect(points(s)).toEqual([100, 100, 200, 200, 200, 300]);
    for (let t = 0; t < 5; t += 0.1) s.step(0.1, 40, false);
    expect(s.combo).toBe(6);
    for (let t = 0; t < 1.5; t += 0.1) s.step(0.1, 40, false);
    expect(s.combo).toBe(0);
    expect(s.multiplier).toBe(1);
    expect(s.bestCombo).toBe(6);
  });

  it('judges the same opening fairly off centre and leaves wide pairs alone', () => {
    const weave = (left: number, right: number) => {
      const s = run(150);
      s.pass(left, 40, -1, false);
      s.pass(right, 40, 1, false);
      return [s.needles, s.nearMisses];
    };
    expect(weave(1.78, 1.78)).toEqual([1, 0]);
    expect(weave(1.23, 2.33)).toEqual([1, 1]);
    expect(weave(1.23, 3.1)).toEqual([0, 1]);
  });

  it('awards a needle for squeezing between two vehicles, not for two on one side', () => {
    const needle = (second: -1 | 1, wait: number) => {
      const s = run(100);
      s.pass(1.2, 30, -1, false);
      s.step(wait, 45, false);
      s.pass(1.2, 30, second, false);
      return s.events.some((e) => e.kind === 'needle');
    };
    expect(needle(1, 0.2)).toBe(true);
    expect(needle(-1, 0.2)).toBe(false);
    expect(needle(1, 0.8)).toBe(true);
    expect(needle(1, 1.1)).toBe(false);
  });

  it('halves the chain on a knock, and never threads a needle across one', () => {
    const s = run(180);
    for (let i = 0; i < 8; i++) s.pass(1.2, 30, 1, false);
    s.graze();
    expect(s.combo).toBe(4);
    s.pass(0.4, 30, -1, false);
    expect(s.combo).toBe(5);
    expect(s.events.some((e) => e.kind === 'needle')).toBe(false);
  });

  it('pays for a held slipstream when it ends', () => {
    const s = run(100);
    for (let t = 0; t < 2; t += 0.1) s.step(0.1, 45, true);
    expect(s.draft).toBeGreaterThan(0.8);
    expect(s.events).toHaveLength(0);
    s.step(0.1, 45, false);
    expect(s.events[0]?.kind).toBe('slipstream');
  });
});
