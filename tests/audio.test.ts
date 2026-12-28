import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CarId, CARS } from '../src/sim/cars';
import { doppler, makeLevels, type MixInput, mixLevels, passSound } from '../src/audio/levels';
import { loadStem } from '../src/audio/mixer';

const input = (over: Partial<MixInput> = {}): MixInput => ({ speed: 50, rpm: 0.5, throttle: 1, slide: 0, boosting: false, scraping: false, cabin: 0, open: 1, crossing: 0, rain: 1, draft: 0, tunnel: 0, presence: 1, rev: 0, ...over });
const mix = (over: Partial<MixInput> = {}) => mixLevels(input(over), makeLevels());
const GAINS = ['engine_low', 'engine_mid', 'engine_high', 'rain_outside', 'rain_cabin', 'tyre_hiss', 'scrape'] as const;

describe('mix levels', () => {
  it('reuses the same level buffer across the tunnel boundary and car switches', () => {
    const levels = makeLevels();
    expect(mixLevels(input(), levels, 'gt90')).toBe(levels);
    expect(levels.rain_outside).toBeGreaterThan(0);
    expect(mixLevels(input({ tunnel: 1 }), levels, 'interceptor')).toBe(levels);
    expect(levels.rain_outside).toBe(0);
    expect(levels.echo).toBeGreaterThan(0);
  });

  it('keeps every gain between silence and full, and engine pitch within an octave, at the extremes of play', () => {
    for (const speed of [0, 45, 95, 130]) for (const rpm of [0, 0.26, 0.6, 1, 1.2]) for (const throttle of [0, 1]) for (const cabin of [0, 0.5, 1]) for (const open of [0, 1]) {
      const m = mix({ speed, rpm, throttle, cabin, open, slide: 1, boosting: true, scraping: true });
      for (const k of GAINS) {
        expect(m[k], k).toBeGreaterThanOrEqual(0);
        expect(m[k], k).toBeLessThanOrEqual(1);
      }
      for (const rate of [m.rateLow, m.rateMid, m.rateHigh]) {
        expect(rate).toBeGreaterThanOrEqual(0.5);
        expect(rate).toBeLessThanOrEqual(2);
      }
    }
  });

  it('holds engine loudness steady while the layers cross-fade through the revs', () => {
    const power = (rpm: number) => {
      const m = mix({ rpm });
      return m.engine_low ** 2 + m.engine_mid ** 2 + m.engine_high ** 2;
    };
    for (let rpm = 0; rpm <= 1.1; rpm += 0.05) expect(power(rpm)).toBeCloseTo(power(0), 6);
    expect(mix({ rpm: 0.2 }).engine_high).toBe(0);
    expect(mix({ rpm: 1 }).engine_low).toBeCloseTo(0, 6);
  });

  it('moves the rain from the open road to the roof when the camera goes inside', () => {
    const outside = mix(), inside = mix({ cabin: 1 });
    expect(outside.rain_cabin).toBe(0);
    expect(inside.rain_outside).toBe(0);
    expect(inside.rain_cabin).toBeGreaterThan(0.5);
    expect(inside.outsideCutoff).toBeLessThan(outside.outsideCutoff / 8);
  });

  it('separates a squall, the wind shadow and an overhead crossing', () => {
    const rain = mix(), mist = mix({ rain: .2 }), bridge = mix({ crossing: 1 }), wake = mix({ draft: 1 });
    expect(rain.rain_outside).toBeGreaterThan(2 * mist.rain_outside);
    expect(wake.tyre_hiss).toBeLessThan(rain.tyre_hiss);
    expect(bridge.tyre_hiss).toBeGreaterThan(rain.tyre_hiss);
    expect(bridge.echo).toBeGreaterThan(rain.echo);
    expect(bridge.rush).toBeGreaterThan(mix({ crossing: 1, speed: 20 }).rush);
    expect(mix({ crossing: 1, tunnel: 1 }).rush).toBe(0);
  });

  it('drops the rain under a bridge', () => {
    expect(mix({ open: 0 }).rain_outside).toBeLessThan(mix().rain_outside * 0.5);
  });

  it('trades the rain for an echo on the way into the tunnel, a little at a time', () => {
    expect(mix().echo).toBe(0);
    let before = mix();
    for (let tunnel = 0.1; tunnel < 1.05; tunnel += 0.1) {
      const now = mix({ tunnel });
      expect(now.echo).toBeGreaterThan(before.echo);
      expect(now.echo - before.echo).toBeLessThan(0.15);
      expect(now.rain_outside).toBeLessThan(before.rain_outside);
      before = now;
    }
    expect(mix({ tunnel: 1 }).rain_outside).toBe(0);
    expect(mix({ tunnel: 1, cabin: 1 }).rain_cabin).toBe(0);
  });
});

describe('engine character', () => {
  const at = (car: CarId, over: Partial<MixInput>) => mixLevels(input(over), makeLevels(), car);

  it('beats like a big cam at idle in the V8 and smooths out with revs', () => {
    expect(at('stateline', { rpm: .2 }).lope).toBeGreaterThan(at('gt90', { rpm: .2 }).lope * 3);
    expect(at('stateline', { rpm: .9 }).lope).toBe(0);
    expect(at('zephyr', { rpm: .2 }).lope).toBe(0);
  });

  it('gives the truck two motors that climb with the road, and no engine', () => {
    const cruise = at('cybertruck', { speed: 20, throttle: .3 }), launch = at('cybertruck', { speed: 20 }), flat = at('cybertruck', { speed: 80 });
    for (const m of [cruise, launch, flat]) expect([m.engine_low, m.engine_mid, m.engine_high, m.lope]).toEqual([0, 0, 0, 0]);
    expect(cruise.motor).toBeGreaterThan(0);
    expect(launch.motor).toBeGreaterThan(cruise.motor);
    expect(flat.rateMotor).toBeGreaterThan(launch.rateMotor * 2);
    for (const { id } of CARS) if (id !== 'cybertruck') expect(at(id, {}).motor, id).toBe(0);
  });

  it('spins the motors up with the car on show, and leaves their note to the road otherwise', () => {
    const cruise = at('cybertruck', { speed: 41, throttle: .3 }), revved = at('cybertruck', { speed: 41, rev: 1 });
    expect(revved.motor).toBeGreaterThan(cruise.motor);
    expect(revved.rateMotor).toBeGreaterThan(cruise.rateMotor * 1.4);
    expect(at('gt90', { rev: 1 }).motor).toBe(0);
  });

  it('whistles with the throttle in a turbo car and with the road in the prototype', () => {
    expect(at('interceptor', { rpm: .8 }).whine).toBeGreaterThan(.5);
    expect(at('interceptor', { rpm: .8, throttle: 0 }).whine).toBe(0);
    expect(at('zephyr', { throttle: 0, speed: 90 }).whine).toBeGreaterThan(at('zephyr', { throttle: 0, speed: 30 }).whine * 2);
    expect(at('stateline', { rpm: .9 }).whine).toBe(0);
  });
});

describe('pass-by sound', () => {
  it('stays quiet for slow or distant vehicles', () => {
    expect(passSound(1, 3, 1, false, 0)).toBeNull();
    expect(passSound(6, 40, 1, false, 0)).toBeNull();
  });

  it('gets louder and pans harder to its side as the gap closes', () => {
    const wide = passSound(3, 30, -1, false, 0)!, tight = passSound(0.4, 30, -1, false, 0)!;
    expect(tight.gain).toBeGreaterThan(wide.gain);
    expect(tight.gain).toBeLessThanOrEqual(1);
    expect(tight.pan).toBeLessThan(wide.pan);
    expect(tight.pan).toBeGreaterThanOrEqual(-1);
    expect(passSound(0.4, 30, 1, true, 0)!.stem).toBe('pass_semi');
  });
});

describe('loading a recording', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (body: BodyInit | null, status = 200) => vi.stubGlobal('fetch', () => Promise.resolve(new Response(body, { status })));

  it('gives the bytes, or null when it is missing or the connection drops part way', async () => {
    answer('sound');
    expect((await loadStem('a.mp3'))?.byteLength).toBe(5);
    answer(null, 404);
    expect(await loadStem('a.mp3')).toBeNull();
    answer(new ReadableStream({
      pull(body) {
        body.enqueue(new Uint8Array(2));
        body.error(new TypeError('network error'));
      },
    }));
    expect(await loadStem('a.mp3')).toBeNull();
  });
});

it('moves from a lower exhaust register to an earlier intake crossover in the saloon', () => {
  const rev = (car: CarId, rpm: number) => mixLevels(input({ rpm }), makeLevels(), car);
  for (const rpm of [.26, .55, .9]) {
    const rate = rpm < .4 ? 'rateLow' : rpm < .8 ? 'rateMid' : 'rateHigh';
    expect(rev('kspec', rpm)[rate]).toBeGreaterThan(rev('gt90', rpm)[rate]);
    expect(rev('interceptor', rpm)[rate]).toBeLessThan(rev('gt90', rpm)[rate]);
  }
  expect(rev('kspec', .63).engine_high).toBeGreaterThan(rev('interceptor', .63).engine_high);
});

it('adds bright spray on the glass but cuts it under cover', () => {
  const taps = (spray: number, tunnel: number) => mixLevels(input({ cabin: 1, tunnel }), makeLevels(), 'gt90', spray).windshield;
  expect(taps(.7, 0)).toBeGreaterThan(taps(0, 0));
  expect(taps(.7, 1)).toBe(0);
});

it('bends pitch down through a truck pass as relative speed reverses', () => {
  expect(doppler(42)).toBeGreaterThan(doppler(15));
  expect(doppler(15)).toBeGreaterThan(1);
  expect(doppler(-42)).toBeLessThan(doppler(-15));
  expect(doppler(-15)).toBeLessThan(1);
});
