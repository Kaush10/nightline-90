import { expect, it } from 'vitest';
import { Storm } from '../src/render/atmosphere';
import { shared } from '../src/render/shaders';

it('builds from mist to downpour and sounds thunder once per double flash under open sky', () => {
  const storm = new Storm();
  for (const sky of [1, 0, 1]) {
    let light = false, pulses = 0, thunder = 0, low = 1, high = 0;
    for (let i = 0; i < 64 * 60; i++) {
      if (storm.step(1 / 60, sky)) thunder++;
      const bright = shared.uFlash.value > .2;
      if (!light && bright) pulses++;
      light = bright;
      low = Math.min(low, storm.intensity);
      high = Math.max(high, storm.intensity);
    }
    expect(low).toBeCloseTo(.2);
    expect(high).toBeCloseTo(1);
    expect(pulses).toBe(sky * 2);
    expect(thunder).toBe(sky);
  }
});
