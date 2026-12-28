import { expect, it } from 'vitest';
import { newCareer, settle } from '../src/career/career';
import { makeControls, MPH } from '../src/sim/player';
import { autopilot, Sim, STEP } from '../src/sim/sim';
import { DISTRICTS } from '../src/world/corridor';
import { routeDistrict } from '../src/world/fork';
import { LaneSchedule } from '../src/world/lanes';
import { buildLayout } from '../src/world/layout';
import { signVariant } from '../src/world/signs';
import { Track } from '../src/world/track';
import { clears, TRAPS, trapAhead } from '../src/world/traps';

const track = new Track();

it('hangs one trap over the road in every district, on a gantry', () => {
  expect(TRAPS.map(({ s }) => routeDistrict(s, 5).id)).toEqual(DISTRICTS.map(({ id }) => id));
  const { placements } = buildLayout(track, new LaneSchedule(track));
  const signs = placements.filter((p) => p.asset === 'sign_large' && p.variant === signVariant('trap'));
  expect(signs).toHaveLength(8);
  for (const { s } of TRAPS) expect(placements.filter((p) => p.asset === 'gantry_smart' && p.s === s)).toHaveLength(1);
});

it('goes off once for a car above the target speed, and never for one below it', () => {
  const cross = (mph: number) => {
    const sim = new Sim(track);
    sim.reset(1200, 1, mph / MPH);
    for (let i = 0; i < 180; i++) {
      sim.traffic.count = 0;
      sim.player.v = mph / MPH;
      sim.advance(STEP, makeControls());
    }
    return { sim, trips: sim.events.filter((e) => e.kind === 'trap') };
  };
  const { sim, trips } = cross(150);
  expect(trips).toEqual([{ kind: 'trap', district: 'addams', mph: expect.closeTo(150, 0), points: expect.any(Number) }]);
  expect(sim.scoring.clocked).toEqual({ addams: expect.closeTo(150, 0) });
  expect(cross(125).trips).toEqual([]);
  sim.reset(1200, 1, 30);
  expect(sim.scoring.clocked).toEqual({});
});

it('sets targets the first car in the garage can reach from a standing start of 1.5 km', () => {
  for (const { district, s } of TRAPS) {
    const sim = new Sim(track), controls = makeControls();
    sim.reset(track.wrap(s - 1500), 1, 30);
    while (track.delta(sim.player.s, s + 20) > 0 && !sim.wrecked) {
      sim.traffic.count = 0;
      sim.advance(STEP, autopilot(sim, 90, controls));
    }
    expect(sim.scoring.clocked, `${district} at ${Math.round(sim.player.v * MPH)} mph`).toHaveProperty(district);
  }
});

it('pays for each trap a run sets off and more for a record, and never lowers one', () => {
  const career = newCareer(), run = { seconds: 0, metres: 0, mph: 0, score: 0, misses: 0, needles: 0, chain: 0, drafted: 0, hits: 0 };
  const line = (clocked: Parameters<typeof settle>[5]) => settle(career, run, 60, undefined, [], clocked).lines.find(({ label }) => label === 'Speed traps');
  expect(line({ loop: 151.26, addams: 140 })).toEqual({ label: 'Speed traps', count: 2, pay: 800, passes: [
    { district: 'addams', mph: 140, record: true, best: 140 }, { district: 'loop', mph: 151.3, record: true, best: 151.3 }] });
  expect(career.traps).toEqual({ loop: 151.3, addams: 140 });
  expect(line({ loop: 144 })).toEqual({ label: 'Speed traps', count: 1, pay: 150, passes: [{ district: 'loop', mph: 144, record: false, best: 151.3 }] });
  expect(career.traps).toEqual({ loop: 151.3, addams: 140 });
  expect(career.credits).toBe(950);
  expect(line({})).toBeUndefined();
});

it('sees the next trap coming from its notice up to the gantry, and across the start of the loop', () => {
  const next = (s: number, notice = 650) => TRAPS[trapAhead(track, s, notice)]?.district;
  for (const { district, s } of TRAPS) {
    expect([s - 651, s - 650, s - 1, s - .01, s, s + .01].map((at) => next(at)), district).toEqual([undefined, district, district, district, undefined, undefined]);
  }
  // Byrne and the Loop are the closest pair, and one is gone well before the other is in sight.
  expect(next(17000)).toBeUndefined();
  // Addams is the first trap after the seam. A longer notice reaches it from the lap before.
  expect([track.length - 700, track.length - 1, 0, 1239].map((s) => next(s, 2000))).toEqual(['addams', 'addams', 'addams', 'addams']);
  expect([track.length - 1, 0].map((s) => next(s))).toEqual([undefined, undefined]);
});

it('asks for the speed that sets the trap off, or for more than the best pass through it', () => {
  const [addams] = TRAPS as [typeof TRAPS[number]];
  expect([129.9, 130, 151].map((mph) => clears(addams, 0, mph))).toEqual([false, true, true]);
  expect([130, 151.3, 151.34, 151.4].map((mph) => clears(addams, 151.3, mph))).toEqual([false, false, false, true]);
  // The first pass of a run is not rounded yet, and the second is only a record if it still counts once it is.
  expect([151.26, 151.34, 151.36].map((mph) => clears(addams, 151.26, mph))).toEqual([false, false, true]);
});
