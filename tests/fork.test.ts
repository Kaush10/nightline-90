import { describe, expect, it } from 'vitest';
import { ROWS, SLICE } from '../src/sim/gaps';
import { makeControls } from '../src/sim/player';
import { autopilot, Sim, type SimEvent, STEP } from '../src/sim/sim';
import { FORK, LANE } from '../src/world/corridor';
import { laneCentre } from '../src/world/lanes';
import { makeFrame, Track } from '../src/world/track';

const track = new Track();
const LEFT = 1, RIGHT = 4;

/** World position of a spot on the pavement. */
function spot(s: number, d: number) {
  const f = track.sampleAt(s, d, makeFrame());
  return { x: f.px + f.rx * d, y: f.py + f.ry * d, z: f.pz + f.rz * d };
}
const apart = (a: ReturnType<typeof spot>, b: ReturnType<typeof spot>) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Drive from the point of no return to past the far end of the fork in one lane's road, at `speed`. */
function run(lane: number, speed: number, seed: number) {
  const sim = new Sim(track, seed), events: SimEvent[] = [], c = makeControls();
  sim.reset(FORK.from - 250, lane, speed);
  let walls = 0, samples = 0;
  for (let t = 0; t < 90 && track.delta(FORK.to + 60, sim.player.s) < 0 && !sim.wrecked; t += STEP) {
    sim.advance(STEP * 1.0001, autopilot(sim, speed, c));
    samples++;
    if (sim.traffic.clearRows * SLICE < 2.5) walls++;
    events.push(...sim.events.splice(0));
  }
  return { sim, events, walls, samples };
}

describe('the fork at the Jane Byrne', () => {
  it('splits into a flyover that rises over the expressway and comes back down beside it', () => {
    const across = laneCentre(RIGHT) - laneCentre(LEFT);
    const gap = (s: number) => apart(spot(s, laneCentre(LEFT)), spot(s, laneCentre(RIGHT)));
    for (const s of [FORK.from - 5, FORK.from + 5, FORK.to - 5, FORK.to + 5]) expect(gap(s)).toBeCloseTo(across, 1);
    const middle = (FORK.from + FORK.to) / 2;
    expect(gap(middle)).toBeGreaterThan(FORK.spread);
    expect(spot(middle, laneCentre(RIGHT)).y - spot(middle, laneCentre(LEFT)).y).toBeGreaterThan(8);
  });

  it('is one smooth road in either lane, with no step or kink for the car to hit', () => {
    for (const lane of [LEFT, RIGHT]) {
      const d = laneCentre(lane);
      let before = spot(FORK.from - 20, d), heading = 0;
      for (let s = FORK.from - 19; s < FORK.to + 20; s++) {
        const now = spot(s, d), next = spot(s + 1, d);
        const step = apart(before, now), turned = Math.atan2(next.x - now.x, now.z - next.z), swerve = turned - heading;
        expect(step).toBeGreaterThan(0.85);
        expect(step).toBeLessThan(1.2);
        if (heading) expect(Math.abs(Math.atan2(Math.sin(swerve), Math.cos(swerve)))).toBeLessThan(0.006);
        heading = turned;
        before = now;
      }
    }
  });

  it.each([[LEFT, 'expressway'], [RIGHT, 'flyover']] as const)('takes a car in lane %i along the %s, whatever the wheel does', (lane, branch) => {
    const sim = new Sim(track, 3), c = makeControls();
    sim.reset(FORK.from + 40, lane, 40);
    sim.traffic.count = 0;
    c.steer = lane === LEFT ? 0.25 : -0.25;
    for (let t = 0; t < 4; t += STEP) {
      sim.traffic.count = 0;
      sim.advance(STEP * 1.0001, c);
      const { d } = sim.player;
      expect(d < (FORK.gore + 0.5) * LANE ? 'expressway' : 'flyover').toBe(branch);
    }
  });

  it.each([[LEFT, 'expressway'], [RIGHT, 'flyover']] as const)('keeps a line open at 185 mph from lane %i, and calls out the %s', (lane, branch) => {
    let walls = 0, samples = 0;
    for (const seed of [1, 2, 3, 4]) {
      const drive = run(lane, 83, seed);
      expect(drive.sim.wrecked).toBe(false);
      expect(drive.events).toContainEqual({ kind: 'route', branch });
      expect(drive.events.some((e) => e.kind === 'flyover')).toBe(branch === 'flyover');
      walls += drive.walls;
      samples += drive.samples;
    }
    expect(walls / samples).toBeLessThan(0.15);
  });

  it('ends the run of anyone who drives into the nose', () => {
    const sim = new Sim(track, 5);
    sim.reset(FORK.from - 60, FORK.gore, 50);
    for (let t = 0; t < 2 && !sim.wrecked; t += STEP) {
      sim.traffic.count = 0;
      sim.advance(STEP * 1.0001, makeControls());
    }
    expect(sim.wrecked).toBe(true);
    expect(Math.abs(track.delta(sim.player.s, FORK.from))).toBeLessThan(12);
  });

  it('judges the way ahead by the road the player is on', () => {
    const sim = new Sim(track, 9);
    sim.reset(FORK.from + 100, LEFT, 60);
    const { traffic } = sim;
    traffic.count = 3;
    for (let lane = 0; lane < 3; lane++) {
      traffic.lane[lane] = traffic.target[lane] = lane;
      traffic.d[lane] = laneCentre(lane);
      traffic.s[lane] = FORK.from + 220;
      traffic.v[lane] = 5;
      traffic.length[lane] = 4.5;
      traffic.move[lane] = 0;
    }
    sim.advance(STEP, makeControls());
    expect(traffic.clearRows).toBeLessThan(ROWS);
  });
});
