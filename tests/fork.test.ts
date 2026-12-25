import { describe, expect, it } from 'vitest';
import { ROWS, SLICE } from '../src/sim/gaps';
import { makeControls } from '../src/sim/player';
import { autopilot, Sim, type SimEvent, STEP } from '../src/sim/sim';
import { FORK, LANE } from '../src/world/corridor';
import { DECK, KENNEDY_SPLIT, routeDistrict, tunnelAt } from '../src/world/fork';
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
    // Four seeds swing between .08 and .21 on their own. It takes this many to see the traffic rather than the dice.
    for (let seed = 1; seed <= 24; seed++) {
      const drive = run(lane, 83, seed);
      expect(drive.sim.wrecked).toBe(false);
      expect(drive.events).toContainEqual({ kind: 'route', branch });
      expect(drive.events.some((e) => e.kind === 'flyover')).toBe(branch === 'flyover');
      walls += drive.walls;
      samples += drive.samples;
    }
    expect(walls / samples).toBeLessThan(0.2);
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

it('climbs smoothly above the tunnel and rejoins at road level', () => {
  const d = laneCentre(3), lower = laneCentre(1);
  for (const s of [DECK.from, DECK.to]) {
    const before = spot(s - 1, d), at = spot(s, d), after = spot(s + 1, d);
    expect(Math.abs(after.y + before.y - 2 * at.y)).toBeLessThan(.01);
  }
  expect(spot(20400, d).y - spot(20400, lower).y).toBeGreaterThan(16);
  expect(tunnelAt(20400, d)).toBe(0);
  expect(tunnelAt(20400, lower)).toBe(1);
  expect(routeDistrict(20400, d).name).toBe('Upper Wacker Drive');
  expect(routeDistrict(20400, lower).name).toBe('Lower Wacker Drive');
  expect(routeDistrict(22450, d).id).toBe('lake');
});

it.each([KENNEDY_SPLIT, DECK])('applies the $left bonus to speed and passes until the merge', split => {
  const controls = makeControls();
  function cross(lane: number) {
    const sim = new Sim(track);
    sim.reset(split.from - .1, lane, 60);
    sim.traffic.count = 0;
    sim.advance(STEP, controls);
    expect(sim.events).toContainEqual({ kind: 'route', branch: lane === 1 ? split.left : split.right });
    const speed = sim.scoring.score;
    sim.scoring.pass(.25, 20, 1, false);
    const pass = sim.scoring.score - speed;
    sim.player.s = split.to - .1;
    sim.advance(STEP, controls);
    expect(sim.scoring.multiplier).toBe(1);
    return { speed, pass };
  }
  const left = cross(1), right = cross(3);
  expect(left.speed).toBeCloseTo(right.speed * 1.5);
  expect(left.pass).toBe(right.pass * 1.5);
});

it.each([KENNEDY_SPLIT, DECK])('keeps traffic on both sides of the $left divider without jumps', split => {
  const sim = new Sim(track), c = makeControls(), { traffic } = sim;
  sim.reset(split.from - 280, 1, 60);
  let sides = 0, jumps = 0;
  for (let i = 0; i < 16 / STEP; i++) {
    sim.advance(STEP, autopilot(sim, 60, c));
    for (let k = 0; k < traffic.count; k++) {
      if (traffic.s[k]! <= split.from || traffic.s[k]! >= split.to) continue;
      const right = traffic.d[k]! > split.divider;
      sides |= right ? 2 : 1;
      if ((traffic.prevD[k]! > split.divider) !== right || Math.abs(traffic.d[k]! - traffic.prevD[k]!) > .1) jumps++;
    }
  }
  expect(sides).toBe(3);
  expect(jumps).toBe(0);
});
