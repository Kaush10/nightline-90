import { expect, it } from 'vitest';
import { FLEET } from '../src/sim/fleet';
import { makeControls } from '../src/sim/player';
import { Sim, STEP } from '../src/sim/sim';
import { Track } from '../src/world/track';
import { SECTORS, Storm, Windshield } from '../src/sim/storm';

it('builds from mist to downpour and sounds thunder once per double flash under open sky', () => {
  const storm = new Storm();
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
    expect(pulses).toBe(sky * 2);
    expect(thunder).toBe(sky);
  }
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
