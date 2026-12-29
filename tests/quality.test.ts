import { describe, expect, it } from 'vitest';
import { AutoQuality, LEVELS } from '../src/render/quality';

const feed = (q: AutoQuality, seconds: number, gap: number) => {
  for (let t = 0; t < seconds * 1000; t += gap) q.sample(gap);
};

describe('automatic quality', () => {
  it('ignores a single long pause but steps down when every frame takes 300 ms', () => {
    const quality = new AutoQuality(0, 1000 / 60);
    quality.sample(30_000);
    feed(quality, 2, 1000 / 60);
    expect(quality.level).toBe(0);
    feed(quality, 30, 300);
    expect(quality.level).toBeGreaterThan(0);
  });

  it('leaves quality alone on a screen that is simply slow to refresh', () => {
    const q = new AutoQuality(0, 1000 / 60);
    feed(q, 30, 1000 / 60);
    expect(q.level).toBe(0);
  });

  it('waits out a short burst but reacts to recurring missed refreshes at 120 Hz', () => {
    const refresh = 1000 / 120;
    const q = new AutoQuality(0, refresh);
    const drive = () => {
      for (let frame = 1; frame <= 90; frame++) q.sample(frame % 10 === 0 ? 2 * refresh : refresh);
    };
    drive();
    expect(q.level).toBe(0);
    drive();
    expect(q.level).toBe(1);
  });

  it('steps down when frames start missing the refresh it has already seen', () => {
    const q = new AutoQuality(0, 1000 / 120);
    feed(q, 3, 1000 / 120);
    feed(q, 2, 1000 / 60);
    expect(q.level).toBeGreaterThan(0);
    feed(q, 60, 1000 / 40);
    expect(q.level).toBe(LEVELS.length - 1);
  });

  it('steps down on a machine that was too slow from the first frame', () => {
    const q = new AutoQuality(0, 1000 / 120);
    feed(q, 30, 1000 / 30);
    expect(q.level).toBe(LEVELS.length - 1);
  });

  it('climbs back after a calm spell, and waits longer after a climb that failed', () => {
    const q = new AutoQuality(2, 1000 / 120);
    const calmUntilClimb = () => {
      const from = q.level;
      let frames = 0;
      while (q.level === from && frames < 1e5) {
        q.sample(1000 / 120);
        frames++;
      }
      return frames;
    };
    const first = calmUntilClimb();
    expect(q.level).toBe(1);
    while (q.level === 1) q.sample(1000 / 70);
    expect(calmUntilClimb()).toBeGreaterThan(first * 1.5);
  });
});
