import { expect, it } from 'vitest';
import { carOf } from '../src/sim/cars';
import { makeControls } from '../src/sim/player';
import { autopilot, Sim } from '../src/sim/sim';
import { Track } from '../src/world/track';

const CRUISE = 41;

it('cruises the title screen round a whole loop without touching anything', () => {
  const track = new Track(), sim = new Sim(track), controls = makeControls();
  sim.reset(0, 2, CRUISE);
  const patience = (track.length / CRUISE) * 1.5;
  let metres = 0, touches = 0;
  for (let t = 0; t < patience && metres < track.length; t += 1 / 60) {
    const from = sim.pose.s;
    sim.advance(1 / 60, autopilot(sim, CRUISE, controls));
    metres += track.delta(from, sim.pose.s);
    for (const e of sim.events) if (e.kind === 'bump' || e.kind === 'wreck' || e.kind === 'barrel') touches++;
    sim.events.length = 0;
  }
  expect(touches).toBe(0);
  expect(metres).toBeGreaterThan(track.length);
}, 20000);

it('can take the loose rear end of the Interceptor through a fast lap without a reset', () => {
  const track = new Track(), sim = new Sim(track), controls = makeControls();
  sim.player.tune = carOf('interceptor').tune;
  sim.reset(0, 2, 60);
  let metres = 0;
  for (let frame = 0; frame < 24000 && !sim.wrecked && metres < track.length; frame++) {
    const from = sim.pose.s;
    sim.advance(1 / 20, autopilot(sim, 78, controls));
    metres += track.delta(from, sim.pose.s);
    sim.events.length = 0;
  }
  expect(sim.wrecked).toBe(false);
  expect(metres).toBeGreaterThanOrEqual(track.length);
}, 20000);

it('eases off before the wet bend on Upper Wacker and stays off the divider', () => {
  const sim = new Sim(new Track()), c = makeControls();
  sim.player.tune = carOf('interceptor').tune;
  sim.reset(19280, 2, 78);
  let entrySpeed = sim.player.v;
  for (let i = 0; i < 320 && sim.player.s < 20200; i++) {
    sim.traffic.count = 0;
    sim.advance(.05, autopilot(sim, 78, c));
    if (sim.player.s < 19800) entrySpeed = sim.player.v;
  }
  expect(entrySpeed).toBeLessThan(70);
  expect(sim.player.s).toBeGreaterThanOrEqual(20200);
  expect(sim.player.damage).toBe(0);
});
