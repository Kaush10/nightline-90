import { beforeEach, expect, it } from 'vitest';
import { B, fillMirrors } from '../src/render/dash';
import { beacon } from '../src/render/vehicles';
import { FLEET, PATROL, RIVAL } from '../src/sim/fleet';
import { Sim } from '../src/sim/sim';
import { Move } from '../src/sim/traffic';
import { Track } from '../src/world/track';

const track = new Track(), sim = new Sim(track), out = new Float32Array(6 * B.Stride), SEMI = FLEET.findIndex(({ id }) => id === 'semi');
/** Put a vehicle `gap` metres behind the car, middle to middle. */
const follow = (gap: number, d = sim.pose.d, kind = 0) => {
  const { traffic } = sim, i = traffic.count++;
  traffic.s[i] = track.wrap(sim.pose.s - gap);
  traffic.d[i] = d;
  traffic.kind[i] = kind;
  traffic.move[i] = Move.Cruise;
  traffic.lane[i] = traffic.target[i] = 1;
  traffic.struck[i] = traffic.yielding[i] = traffic.moveT[i] = 0;
  return i;
};
const shown = (kappa = 0) => {
  fillMirrors(sim, kappa, out);
  return Array.from({ length: 6 }, (_, i) => out.subarray(i * B.Stride, (i + 1) * B.Stride)).filter((car) => car[B.Width]);
};

beforeEach(() => {
  sim.reset(1200, 1, 40);
  sim.traffic.count = 0;
  sim.oncoming.s.fill(track.wrap(sim.pose.s + 1000));
});

it('shows the three nearest, the nearest first, in whatever order traffic holds them', () => {
  for (const gap of [90, 25, 300, 60, 40]) follow(gap);
  expect(shown().map((car) => car[B.Near]! + FLEET[0].length / 2)).toEqual([25, 40, 60].map((gap) => expect.closeTo(gap, 2)));
});

it('keeps a truck alongside until its tail has gone by, and nothing that is ahead', () => {
  const i = follow(-4, sim.pose.d + 3.7, SEMI);
  expect([...shown()[0]!].slice(0, 5)).toEqual([3.7, .6, 6.5, 2.6, 4.1].map((x) => expect.closeTo(x, 2)));
  sim.traffic.s[i] = track.wrap(sim.pose.s + 11);
  expect(shown()).toHaveLength(0);
});

it('follows the bend of the road', () => {
  follow(100);
  expect(shown(.002)[0]![B.Across]).toBeCloseTo(10, 1);
});

it('puts red lamps on what is going away and white on what is coming, brighter from a rival on high beams', () => {
  follow(30);
  follow(50, sim.pose.d, RIVAL);
  sim.traffic.beams = 1;
  sim.oncoming.s[0] = track.wrap(sim.pose.s - 40);
  const lamps = shown().map((car) => car[B.Lamps]);
  sim.traffic.beams = 0;
  expect(lamps).toEqual([1, expect.closeTo(3.4, 5), -1]);
});

it('swings red and blue on the roof of a patrol car and no other, and leaves the amber to the rest', () => {
  for (const gap of [20, 40]) sim.traffic.move[follow(gap, sim.pose.d, gap > 20 ? PATROL : 0)] = Move.Signal;
  sim.traffic.target.fill(2);
  const [car, patrol] = shown();
  expect([car![B.Beacon], car![B.Signals]]).toEqual([0, 1]);
  expect([patrol![B.Beacon], patrol![B.Signals]]).toEqual([expect.closeTo(2 + beacon(sim.time), 5), 0]);
});
