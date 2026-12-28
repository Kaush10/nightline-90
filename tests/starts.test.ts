import { describe, expect, it } from 'vitest';
import { ROWS } from '../src/sim/gaps';
import { makeControls } from '../src/sim/player';
import { replayAt } from '../src/sim/replay';
import { autopilot, Sim, STEP } from '../src/sim/sim';
import { DISTRICTS, LANE } from '../src/world/corridor';
import { lanesInReach, routeDistrict } from '../src/world/fork';
import { makeSection, sectionAt, Track } from '../src/world/track';

/** As the game lines a quick run up: the second lane from the left on Wacker, which has two below ground, and the third elsewhere. */
const SPEED = 44, track = new Track(), laneOf = (id: string) => (id === 'wacker' ? 1 : 2);
// Seed 72 puts the tail of a semi just inside the clear stretch on the Kennedy.
const seeds = [...Array.from({ length: 24 }, (_, i) => i + 1), 72];

describe.each(DISTRICTS)('a quick run from $name', ({ id, start }) => {
  it('starts on its own road with a way through the traffic, whatever the traffic', () => {
    for (const seed of seeds) {
      const sim = new Sim(track, seed), { traffic, player, pose } = sim, controls = makeControls();
      sim.reset(start, laneOf(id), SPEED);
      expect(routeDistrict(pose.s, pose.d).id).toBe(id);
      expect(player.d).toBeLessThan(sectionAt(start, makeSection()).lanes * LANE);
      expect(traffic.count).toBeGreaterThan(20);
      expect(traffic.clearRows, `seed ${seed}`).toBe(ROWS);
      for (let i = 0; i < traffic.count; i++) {
        const ahead = track.delta(start, traffic.s[i]!), half = traffic.length[i]! / 2;
        expect(ahead + half < -20 || ahead - half > 80, `seed ${seed}, a car at ${ahead.toFixed()} m`).toBe(true);
        for (let j = 0; j < i; j++) {
          const along = Math.abs(track.delta(traffic.s[i]!, traffic.s[j]!)) - (traffic.length[i]! + traffic.length[j]!) / 2;
          const across = Math.abs(traffic.d[i]! - traffic.d[j]!) - (traffic.width[i]! + traffic.width[j]!) / 2;
          expect(Math.max(along, across), `seed ${seed}`).toBeGreaterThan(0);
        }
      }
      for (let i = 0; i < 12 / STEP; i++) sim.advance(STEP, autopilot(sim, SPEED, controls));
      expect(player.damage, `seed ${seed}`).toBe(0);
      expect(routeDistrict(pose.s, pose.d).id).toBe(id);
      // Wacker splits in the first hundred metres, and the run stays under the deck.
      if (id === 'wacker') expect(lanesInReach(pose.s, pose.d)).toBe(0b11);
    }
  });

  it('is raced again from the same place, by a ghost that leaves with the car', () => {
    const sim = new Sim(track), controls = makeControls(), ghost = { s: 0, d: 0, psi: 0 }, driven: number[] = [];
    sim.reset(start, laneOf(id), SPEED);
    for (let i = 0; i <= 5 / STEP; i++) {
      if (i % 12 === 0) driven.push(sim.player.s, sim.player.d);
      sim.advance(STEP, autopilot(sim, SPEED, controls));
    }
    const { path, speed } = sim.recording.save('gt90')!, again = new Sim(track);
    // Lined up from the recording alone, as Race best does.
    again.reset(track.wrap(path[0]! / 100), path[1]! / (100 * LANE) - .5, speed);
    expect(replayAt(track, path, again.raced, ghost)).toBe(true);
    expect(track.delta(again.pose.s, ghost.s)).toBeCloseTo(0, 1);
    expect(ghost.d).toBeCloseTo(again.pose.d, 1);
    expect(again.player.v).toBe(SPEED);
    let before = ghost.s;
    for (let tick = 1; tick < 5 / STEP; tick++) {
      replayAt(track, path, tick, ghost);
      const moved = track.delta(before, ghost.s);
      expect(moved).toBeGreaterThan(0);
      expect(moved).toBeLessThan(.6);
      if (tick % 12 === 0) expect(Math.abs(track.delta(driven[tick / 6]!, ghost.s))).toBeLessThan(.02);
      before = ghost.s;
    }
  });
});
