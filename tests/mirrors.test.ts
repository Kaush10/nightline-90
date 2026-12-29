import { beforeEach, expect, it } from 'vitest';
import { B, fillMirrors } from '../src/render/dash';
import { beacon } from '../src/render/vehicles';
import { FLEET, PATROL, RIVAL } from '../src/sim/fleet';
import { Sim } from '../src/sim/sim';
import { Move } from '../src/sim/traffic';
import { FORK } from '../src/world/corridor';
import { DECK, KENNEDY_SPLIT } from '../src/world/fork';
import { Track } from '../src/world/track';

const track = new Track(), sim = new Sim(track), out = new Float32Array(6 * B.Stride), SEMI = FLEET.findIndex(({ id }) => id === 'semi');
/** Put a vehicle `gap` metres behind the car, middle to middle. */
const follow = (gap: number, d = sim.pose.d, kind = 0) => {
  const { traffic } = sim, i = traffic.count++;
  traffic.prevS[i] = traffic.s[i] = track.wrap(sim.pose.s - gap);
  traffic.prevD[i] = traffic.d[i] = d;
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
  sim.oncoming.prevS.set(sim.oncoming.s);
});

it('shows the three nearest, the nearest first, in whatever order traffic holds them', () => {
  for (const gap of [90, 25, 300, 60, 40]) follow(gap);
  expect(shown().map((car) => car[B.Near]! + FLEET[0].length / 2)).toEqual([25, 40, 60].map((gap) => expect.closeTo(gap, 2)));
});

it('leaves a slot for a follower when the cars alongside are beyond both door mirrors', () => {
  for (const lanes of [2, 3, 4]) follow(0, sim.pose.d + 3.7 * lanes);
  follow(25, sim.pose.d, PATROL);
  expect(shown().some(car => car[B.Beacon])).toBe(true);
});

it('keeps a truck alongside until its tail has gone by, and nothing that is ahead', () => {
  const i = follow(-4, sim.pose.d + 3.7, SEMI);
  expect([...shown()[0]!].slice(0, 5)).toEqual([3.7, -14.5, 6.5, 2.6, 4.1].map((x) => expect.closeTo(x, 2)));
  sim.traffic.prevS[i] = sim.traffic.s[i] = track.wrap(sim.pose.s + 11);
  expect(shown()).toHaveLength(0);
});

it('shows the same fraction of a tick as the car on the road, even across the lap line', () => {
  const { pose, traffic, oncoming } = sim;
  pose.s = 32;
  const i = follow(31.8);
  traffic.prevS[i] = track.length - .2;
  traffic.prevD[i] = pose.d - .02;
  oncoming.put(0, track.length - .1);
  oncoming.prevS[0] = .1;
  sim.alpha = .25;
  const [car, passing] = shown();
  expect(car![B.Near]! + FLEET[0].length / 2).toBeCloseTo(32.1, 4);
  expect(car![B.Across]).toBeCloseTo(-.015, 4);
  expect(passing![B.Near]! + FLEET[oncoming.kind[0]!]!.length / 2).toBeCloseTo(31.95, 4);
});

it('follows the bend of the road', () => {
  follow(100);
  expect(shown(.002)[0]![B.Across]).toBeCloseTo(10, 1);
});

it('keeps the divider beside the following car as we cross either end of a split', () => {
  for (const { from, to } of [KENNEDY_SPLIT, FORK, DECK]) {
    for (const offset of [-.01, .01]) {
      for (const s of [from, to]) {
        sim.pose.s = s + offset;
        sim.traffic.count = 0;
        follow(20, 16.65);
        expect.soft(shown(), String(sim.pose.s)).toHaveLength(s === from ? 1 : 0);
      }
    }
  }
});

it('puts red lamps on what is going away and white on what is coming, brighter from a rival on high beams', () => {
  follow(30);
  follow(50, sim.pose.d, RIVAL);
  sim.traffic.beams = 1;
  sim.oncoming.put(0, track.wrap(sim.pose.s - 40));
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
