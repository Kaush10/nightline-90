import { expect, it } from 'vitest';
import { FLEET } from '../src/sim/fleet';
import { makeControls } from '../src/sim/player';
import { Sim, STEP } from '../src/sim/sim';
import { Track } from '../src/world/track';
import { SECTORS, Storm, WEATHERS, Windshield } from '../src/sim/storm';

it('leaves the lake wave behind when restarting in another district', () => {
  const sim = new Sim(new Track());
  sim.reset(26000, 1, 45, 1);
  const controls = makeControls();
  for (let i = 0; i < 32; i++) sim.advance(.1, controls);
  expect(sim.storm.waveActive).toBe(true);
  sim.reset(1000, 1, 45, 0);
  for (let i = 0; i < 20; i++) sim.advance(.1, controls);
  expect(sim.events.some(e => e.kind === 'wave')).toBe(false);
});

it('builds from mist to downpour and sounds thunder after every strike under open sky', () => {
  const storm = new Storm();
  storm.phase = 0;
  for (const sky of [1, 0, 1]) {
    let light = false, pulses = 0, thunder = 0, low = 1, high = 0;
    for (let i = 0; i < 64 * 60; i++) {
      if (storm.step(1 / 60, sky)) thunder++;
      const bright = storm.flash > .2;
      if (!light && bright) pulses++;
      light = bright;
      low = Math.min(low, storm.intensity);
      high = Math.max(high, storm.intensity);
    }
    expect(low).toBeCloseTo(.2);
    expect(high).toBeCloseTo(1);
    // Two pulses to the bolt, one to each sheet.
    expect(pulses).toBe(sky * 4);
    expect(thunder).toBe(sky * 3);
  }
});

it('blows one weather in over another without a jump, and is there within two seconds', () => {
  const dt = 1 / 120;
  for (const from of WEATHERS) for (const to of WEATHERS) {
    const storm = new Storm();
    storm.phase = 5;
    storm.reset(from.rain);
    let last = storm.intensity;
    storm.turn(to.rain);
    expect(storm.intensity, `${from.name} to ${to.name}`).toBe(last);
    for (let i = 0; i < 240; i++) {
      storm.step(dt, 1);
      expect(Math.abs(storm.intensity - last), `${from.name} to ${to.name}`).toBeLessThan(.005);
      last = storm.intensity;
    }
    const there = new Storm();
    there.phase = storm.phase;
    there.reset(to.rain);
    expect(storm.intensity).toBe(there.intensity);
  }
  // A change of mind half way carries on from the rain there is.
  const storm = new Storm();
  storm.reset(.2);
  storm.turn(1);
  for (let i = 0; i < 60; i++) storm.step(dt, 1);
  const half = storm.intensity;
  storm.turn(.2);
  expect(half).toBeCloseTo(.45);
  expect(storm.intensity).toBe(half);
  // A run that starts now does not inherit what was left of it.
  storm.reset(1);
  storm.step(dt, 1);
  expect(storm.intensity).toBe(1);
});

it('turns back to a moving front at the same rate, even after rapid changes of mind', () => {
  const storm = new Storm(), front = new Storm();
  storm.phase = front.phase = 58;
  storm.reset(.78);
  for (const rain of [1, .2, 1, .78, null]) {
    storm.turn(rain);
    for (let i = 0; i < (rain === null ? 240 : 3); i++) {
      const before = storm.intensity;
      storm.step(STEP, 1, 41 * STEP);
      front.step(STEP, 1, 41 * STEP);
      expect(Math.abs(storm.intensity - before)).toBeLessThanOrEqual(.5 * STEP + 1e-12);
    }
  }
  expect(storm.intensity).toBe(front.intensity);
});

it.each([[1, .78, 47], [.78, .2, 34]])('leaves no lightning from %s once %s has settled', (from, to, at) => {
  const storm = new Storm();
  storm.phase = at - STEP / 2;
  storm.reset(from);
  storm.step(STEP, 1);
  expect(storm.flash).toBeGreaterThan(0);
  storm.turn(to);
  let flash = 0, thunder = 0;
  for (let i = 0; i < 4 / STEP; i++) {
    if (storm.step(STEP, 1)) thunder++;
    if (storm.intensity === to) flash = Math.max(flash, storm.flash);
  }
  expect([storm.intensity, flash, thunder]).toEqual([to, 0, 0]);
});

it('leaves no breaking wave on a lake that has settled into drizzle', () => {
  const storm = new Storm();
  storm.reset(1);
  storm.lake(3, 25000, 41);
  expect(storm.waveActive).toBe(true);
  storm.turn(.2);
  for (let i = 0; i < 2 / STEP; i++) {
    storm.step(STEP, 1);
    const broke = storm.lake(STEP, 25000, 41);
    if (storm.intensity === .2) expect(broke || storm.waveActive).toBe(false);
  }
});

it('throws the lightning its rain calls for: none in drizzle, far sheets in a downpour, and the bolt in a squall', () => {
  const strikes = WEATHERS.map(({ rain }) => {
    const storm = new Storm(), seen: string[] = [];
    storm.phase = 0;
    storm.reset(rain);
    for (let i = 0; i < 64 * 60; i++) if (storm.step(1 / 60, 1)) seen.push(storm.far ? 'sheet' : 'bolt');
    return seen;
  });
  const all = ['sheet', 'bolt', 'sheet'];
  expect(strikes).toEqual([all, [], ['sheet', 'sheet'], all]);
});

it('runs each front from drizzle through a downpour to the squall without a jump, and only the squall throws a bolt', () => {
  const storm = new Storm(), dt = 1 / 120, rain = new Map<number, number>();
  storm.phase = 0;
  storm.step(0, 1);
  let last = storm.intensity, jump = 0, struck = false;
  const strikes: { phase: number; far: boolean; wait: number }[] = [];
  for (let i = 1; i < 63.9 / dt; i++) {
    const thunder = storm.step(dt, 1), t = i * dt;
    if (storm.flash && !struck) strikes.push({ phase: Math.round(t), far: storm.far, wait: t });
    struck = storm.flash > 0;
    if (thunder) strikes.at(-1)!.wait = t - strikes.at(-1)!.wait;
    jump = Math.max(jump, Math.abs(storm.intensity - last));
    last = storm.intensity;
    if (i % 120 === 0) rain.set(i / 120, storm.intensity);
  }
  expect([5, 30, 36, 48].map((t) => rain.get(t))).toEqual([.2, .78, .78, 1]);
  expect(rain.get(18)).toBeGreaterThan(.3);
  expect(rain.get(18)).toBeLessThan(.7);
  expect(jump).toBeLessThan(.002);
  expect(strikes.map(({ phase, far }) => [phase, far])).toEqual([[34, true], [47, false], [57, true]]);
  expect(strikes[0]!.wait).toBeGreaterThan(3);
});

it('clears only the blade path, completes the return under cover and starts again on exit', () => {
  const glass = new Windshield(), dt = 1 / 120;
  const { film } = glass;
  glass.reset(1);
  for (let i = 0; i < 36; i++) glass.step(dt, 1, 52, 0);
  const at = Math.floor(glass.sweep * SECTORS);
  expect(glass.film[at - 1]).toBe(0);
  expect(glass.film[at + 1]).toBeGreaterThan(.5);
  const phase = glass.phase;
  glass.step(dt, 0, 52, 0);
  expect(glass.phase).toBeGreaterThan(phase);
  for (let i = 0; i < 1200; i++) glass.step(dt, 0, 52, 0);
  expect(glass.phase).toBe(0);
  expect(glass.rate).toBe(0);
  expect(glass.water).toBeLessThan(.001);
  expect(Math.max(...glass.film)).toBeLessThan(.001);
  for (let i = 0; i < 30; i++) glass.step(dt, 1, 52, 0);
  expect(glass.sweep).toBeGreaterThan(0);
  expect(glass.water).toBeGreaterThan(.2);
  expect(glass.film).toBe(film);
});

it('loads the glass faster in the wake of a passing semi', () => {
  const sim = new Sim(new Track()), { traffic, windshield } = sim;
  sim.reset(800, 2, 45);
  windshield.reset(0);
  traffic.count = 1;
  traffic.kind[0] = FLEET.findIndex(v => v.id === 'semi');
  traffic.width[0] = 2.6;
  traffic.length[0] = 21;
  traffic.d[0] = 3.5 * 3.7;
  traffic.lane[0] = traffic.target[0] = 3;
  traffic.s[0] = 815;
  traffic.v[0] = traffic.cruise[0] = 28;
  const clear = new Windshield(), controls = makeControls();
  for (let i = 0; i < 48; i++) {
    sim.advance(STEP, controls);
    clear.step(STEP, sim.storm.intensity, sim.player.v, 0);
  }
  expect(windshield.water).toBeGreaterThan(clear.water + .1);
});

it('meets a moving front sooner at speed and drops the delayed thunder under cover', () => {
  const parked = new Storm(), moving = new Storm();
  let strike = 0, peak = 0;
  for (let i = 0; i < 6 / STEP; i++) {
    parked.step(STEP, 1);
    expect(moving.step(STEP, 1, 80 * STEP)).toBe(false);
    strike = Math.max(strike, moving.flash);
    peak = Math.max(peak, Math.abs(moving.wind));
  }
  expect(parked.flash).toBe(0);
  expect(strike).toBeGreaterThan(.5);
  expect(peak).toBeGreaterThan(5);
  let heard = false;
  for (let i = 0; i < 6 / STEP; i++) heard ||= moving.step(STEP, 0, 80 * STEP);
  expect(moving.wind).toBe(0);
  expect(heard).toBe(false);
  expect(moving.step(STEP, 1)).toBe(false);
});
