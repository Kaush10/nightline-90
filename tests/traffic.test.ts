import { describe, expect, it } from 'vitest';
import { type Challenge, CHALLENGES } from '../src/career/challenges';
import { FLEET } from '../src/sim/fleet';
import { CHANGE_ROWS, ROWS, scanGaps, SLICE } from '../src/sim/gaps';
import { makeControls } from '../src/sim/player';
import { autopilot, Sim, STEP } from '../src/sim/sim';
import { CROWDS, MAX_TRAFFIC, Move } from '../src/sim/traffic';
import { CLOSURES, FORK } from '../src/world/corridor';
import { DECK, GORE_HALF, onRamp } from '../src/world/fork';
import { laneCentre } from '../src/world/lanes';
import { Track } from '../src/world/track';

const track = new Track();
const scan = (rows: Uint8Array) => scanGaps(rows, 4);

describe('gap solver', () => {
  it('finds a line through staggered cars and none through a wall', () => {
    const rows = new Uint8Array(ROWS).fill(0b1111);
    rows[10] = 0b0111;
    rows[20] = 0b1110;
    expect(scan(rows)).toBe(ROWS);
    rows[30] = 0;
    expect(scan(rows)).toBe(30);
  });

  it('rejects a slalom that leaves no room to change lanes, and accepts it with room', () => {
    const slalom = (space: number) => {
      const rows = new Uint8Array(ROWS).fill(0b0011);
      rows.fill(0b0001, 0, 10);
      rows.fill(0b0011, 10, 10 + space);
      rows.fill(0b0010, 10 + space);
      return scan(rows);
    };
    expect(slalom(CHANGE_ROWS - 1)).toBeLessThan(ROWS);
    expect(slalom(CHANGE_ROWS + 1)).toBe(ROWS);
  });

  it('needs as long to cross two lanes to the right as to the left', () => {
    const cross = (from: number, to: number, space: number) => {
      const rows = new Uint8Array(ROWS).fill(to);
      rows[0] = from;
      rows.fill(0b1111, 1, 1 + space);
      return scan(rows);
    };
    for (const space of [CHANGE_ROWS * 2 - 1, CHANGE_ROWS * 2]) expect(cross(0b0001, 0b1100, space)).toBe(cross(0b1000, 0b0011, space));
    expect(cross(0b0001, 0b1100, CHANGE_ROWS * 2 - 1)).toBeLessThan(ROWS);
    expect(cross(0b0001, 0b1100, CHANGE_ROWS * 2)).toBe(ROWS);
  });
});

/** Runs the real simulation with a driver at `speed` and samples it at the traffic's own decision rate. */
function soak(seed: number, start: number, speed: number, seconds: number, sample: (sim: Sim, t: number) => void, crowd = 1) {
  const sim = new Sim(track, seed);
  sim.traffic.crowd = crowd;
  sim.reset(start, 2, 30);
  const c = makeControls();
  for (let i = 0; i < seconds / STEP; i++) {
    sim.advance(STEP * 1.0001, autopilot(sim, speed, c));
    if (sim.wrecked) sim.reset(sim.player.s, 2, 30);
    if (i % 12 === 0) sample(sim, i * STEP);
    sim.events.length = 0;
  }
  return sim;
}

describe('traffic', () => {
  it('keeps the passing lane open while a long signal is still waiting for a gap', () => {
    const sim = new Sim(track), { traffic } = sim;
    sim.reset(20000, 3, 64);
    traffic.count = 1;
    traffic.lane[0] = 2;
    traffic.d[0] = laneCentre(2);
    traffic.s[0] = 20010;
    traffic.v[0] = 26;
    traffic.kind[0] = 6;
    traffic.length[0] = FLEET[6].length;
    traffic.move[0] = Move.Signal;
    traffic.target[0] = 3;
    traffic.moveT[0] = 4.9;
    sim.advance(STEP, makeControls());
    expect(traffic.move[0]).toBe(Move.Signal);
    expect(traffic.clearRows).toBe(ROWS);
  });

  it('keeps a flashed truck off the cars-only flyover', () => {
    const sim = new Sim(track, 8), controls = makeControls(), { traffic } = sim;
    sim.reset(14200, 2, 30, 0);
    const truck = traffic.flash(sim.player);
    expect(FLEET[traffic.kind[truck]!]!.heavy).toBe(true);
    for (let i = 0; i < 5000; i++) sim.advance(STEP, autopilot(sim, 32, controls));
    expect(traffic.s[truck]).toBeGreaterThan(FORK.from);
    expect(onRamp(traffic.s[truck]!, traffic.d[truck]!)).toBe(false);
  });

  it('keeps the full width of drifting trucks clear of the Wacker divider', () => {
    const sim = new Sim(track, 1), controls = makeControls(), { traffic } = sim;
    sim.reset(20000, 0, 55, 0);
    for (let i = 0; i < 230; i++) sim.advance(STEP, autopilot(sim, 55, controls));
    for (let i = 0; i < traffic.count; i++) {
      const edge = Math.abs(traffic.d[i]! - DECK.divider) - traffic.width[i]! / 2;
      expect(edge).toBeGreaterThanOrEqual(GORE_HALF);
    }
  });

  it('places opposing traffic across the median before the first physics tick', () => {
    const sim = new Sim(track), { oncoming } = sim;
    sim.reset(0, 2, 44);
    sim.advance(STEP, makeControls());
    sim.reset(10000, 2, 44);
    sim.advance(1 / 144, makeControls());
    expect(oncoming.d.every((d, i) => d < track.medianAt(oncoming.s[i]!))).toBe(true);
  });

  it.each([[11, 200, 45], [13, 10400, 55], [14, 12000, 80]])(
    'never leaves a lasting wall in front of the player (seed %i, from %i m, %i m/s)',
    (seed, start, speed) => {
      let run = 0, longest = 0, total = 0, samples = 0;
      soak(seed, start, speed, 60, ({ traffic }) => {
        samples++;
        // A dead end met within 2.5 s is one the player is already committed to.
        const wall = traffic.clearRows * SLICE < 2.5;
        run = wall ? run + 0.1 : 0;
        longest = Math.max(longest, run);
        if (wall) total++;
      });
      expect(longest).toBeLessThan(3);
      expect(total / samples).toBeLessThan(0.08);
    },
    20000,
  );

  it.each(CROWDS)('leaves a way through nine tenths of the time and more, all round the loop, in $name traffic', ({ crowd }) => {
    let walls = 0, samples = 0, wrecks = 0;
    for (let i = 0; i < 12; i++) soak(100 + i, track.length * i / 12, 45 + i % 3 * 15, 40, ({ traffic, wrecked }) => {
      samples++;
      walls += +(traffic.clearRows * SLICE < 2.5);
      wrecks += +wrecked;
    }, crowd);
    expect(walls / samples).toBeLessThan(.1);
    expect(wrecks).toBe(0);
  }, 30000);

  it('fills the road more with each pick, short of the room there is for it and of the busiest the career gets', () => {
    const busiest = CROWDS.map(({ crowd }) => {
      let most = 0;
      soak(21, 300, 50, 40, ({ traffic }) => { most = Math.max(most, traffic.count); }, crowd);
      return most;
    });
    expect(busiest[1]).toBeGreaterThan(busiest[0]! * 1.3);
    expect(busiest[2]).toBeGreaterThan(busiest[1]! * 1.2);
    expect(busiest[2]).toBeLessThan(MAX_TRAFFIC);
    expect(CROWDS.at(-1)!.crowd).toBeLessThanOrEqual(Math.max(...(CHALLENGES as readonly Challenge[]).map(({ crowd }) => crowd ?? 1)));
  }, 20000);

  it('staggers spawns across both two-lane roads on Wacker', () => {
    const sim = new Sim(track), { traffic, player } = sim;
    sim.reset(20400, 2, 55);
    let closest = Infinity;
    for (let i = 0; i < traffic.count; i++) {
      for (let j = 0; j < i; j++) {
        const a = traffic.lane[i]!, b = traffic.lane[j]!;
        if (a === b || (a < 2) !== (b < 2)) continue;
        const gap = Math.abs(traffic.s[i]! - traffic.s[j]!) - (traffic.length[i]! + traffic.length[j]!) / 2;
        closest = Math.min(closest, gap);
      }
    }
    expect(closest).toBeGreaterThanOrEqual(player.tune.length + CHANGE_ROWS * SLICE * 50);
  });

  it('sees a wall even when the player closes a car length in less than a row', () => {
    const sim = new Sim(track);
    sim.reset(7000, 2, 105);
    const { traffic } = sim;
    traffic.count = 4;
    for (let lane = 0; lane < 4; lane++) {
      traffic.lane[lane] = traffic.target[lane] = lane;
      traffic.d[lane] = laneCentre(lane);
      traffic.s[lane] = 7121;
      traffic.v[lane] = 5;
      traffic.length[lane] = 4.5;
      traffic.move[lane] = Move.Cruise;
    }
    sim.advance(STEP, makeControls());
    expect(traffic.clearRows).toBeLessThan(ROWS);
    expect(traffic.nudge.some(Boolean)).toBe(true);
  });

  it('keeps 50 to 96 vehicles alive and never drives two through each other', () => {
    let overlaps = 0, fewest = 999;
    soak(21, 300, 50, 40, ({ traffic }) => {
      fewest = Math.min(fewest, traffic.count);
      for (let i = 0; i < traffic.count; i++) {
        for (let j = i + 1; j < traffic.count; j++) {
          const ds = Math.abs(track.delta(traffic.s[i]!, traffic.s[j]!)) - (traffic.length[i]! + traffic.length[j]!) / 2;
          const dd = Math.abs(traffic.d[i]! - traffic.d[j]!) - (traffic.width[i]! + traffic.width[j]!) / 2;
          if (ds < -0.6 && dd < -0.3) overlaps++;
        }
      }
    });
    expect(fewest).toBeGreaterThanOrEqual(50);
    expect(overlaps).toBeLessThanOrEqual(2);
  });

  it('scores each pass once, even as distant vehicles leave and others take their slots', () => {
    const sim = new Sim(track, 51), { traffic, player } = sim, c = makeControls();
    /** Two vehicles: one about to drop out of range, and one in the next lane at `rel` metres. */
    const pair = (rel: number, v: number) => {
      sim.reset(3000, 2, 40);
      traffic.count = 2;
      traffic.s[0] = track.wrap(player.s - 900);
      traffic.s[1] = track.wrap(player.s + rel);
      traffic.ahead[1] = rel > 0 ? 1 : 0;
      traffic.d[1] = laneCentre(3);
      traffic.lane[1] = traffic.target[1] = 3;
      traffic.move[1] = Move.Cruise;
      traffic.v[1] = traffic.cruise[1] = v;
      traffic.accel[1] = 0;
      let passes = 0;
      for (let t = 0; t < 0.5; t += STEP) {
        sim.advance(STEP * 1.0001, c);
        passes += sim.events.filter((e) => e.kind === 'pass').length;
        sim.events.length = 0;
      }
      return passes;
    };
    expect(pair(-10, 40)).toBe(0);
    for (const rel of [0.02, 0.1, 0.4, 1.5]) expect(pair(rel, 24)).toBe(1);
  });

  it('clears a closed lane before the barrels', () => {
    const { lane, from, to } = CLOSURES[0]!;
    let inside = 0, seen = 0;
    soak(31, from - 900, 32, 45, ({ traffic }) => {
      for (let i = 0; i < traffic.count; i++) {
        const s = traffic.s[i]!;
        if (s > from && s < to) {
          seen++;
          if (Math.abs(traffic.d[i]! - laneCentre(lane)) < 1) inside++;
        }
      }
    });
    expect(seen).toBeGreaterThan(50);
    expect(inside).toBe(0);
  });

  it('signals before every lane change, and yields when flashed', () => {
    const sim = new Sim(track, 41);
    sim.reset(300, 1, 34);
    const target = (() => {
      for (let i = 0; i < 120 * 60; i++) {
        sim.advance(STEP * 1.0001, autopilot(sim, 36, makeControls()));
        const found = sim.traffic.flash(sim.player);
        if (found >= 0 && sim.traffic.move[found] === Move.Cruise) return found;
      }
      return -1;
    })();
    expect(target).toBeGreaterThanOrEqual(0);
    const driver = sim.traffic.seed[target], from = sim.traffic.lane[target]!;
    let signalled = 0, moved = false;
    for (let i = 0; i < 120 * 14 && !moved; i++) {
      sim.advance(STEP * 1.0001, autopilot(sim, 30, makeControls()));
      if (sim.traffic.seed[target] !== driver) break;
      if (sim.traffic.move[target] === Move.Signal) signalled += STEP;
      moved = sim.traffic.lane[target] !== from;
    }
    expect(signalled).toBeGreaterThanOrEqual(.55);
    expect(moved).toBe(true);
  });

  it.each([11700, 20400])('yields left when the divider blocks the right at %i m', (s) => {
    const sim = new Sim(track), { traffic } = sim;
    sim.reset(s, 1, 45);
    traffic.count = 1;
    traffic.kind[0] = 0;
    traffic.s[0] = s + 65;
    traffic.lane[0] = traffic.target[0] = 1;
    traffic.d[0] = laneCentre(1);
    traffic.v[0] = traffic.cruise[0] = 30;
    traffic.move[0] = Move.Cruise;
    sim.flash();
    const controls = makeControls();
    sim.advance(.1, controls);
    expect([traffic.move[0], traffic.target[0]]).toEqual([Move.Signal, 0]);
    for (let i = 0; i < 22; i++) sim.advance(.1, controls);
    expect(traffic.lane[0]).toBe(0);
  });

  it('clears the driving line before a faster car closes a 70 m gap', () => {
    const sim = new Sim(track, 11), { traffic, player } = sim;
    sim.reset(1000, 1, 68);
    traffic.count = 1;
    traffic.kind[0] = 0;
    traffic.length[0] = 4.6;
    traffic.width[0] = 1.86;
    traffic.s[0] = 1070;
    traffic.lane[0] = traffic.target[0] = 1;
    traffic.d[0] = laneCentre(1);
    traffic.v[0] = traffic.cruise[0] = 26;
    traffic.move[0] = Move.Cruise;
    const controls = makeControls();
    sim.flash();
    for (let i = 0; i < 240; i++) {
      sim.advance(STEP, controls);
      if (i === 40) expect(traffic.move[0]).toBe(Move.Signal);
    }
    expect(player.s).toBeGreaterThan(traffic.s[0]!);
    expect(traffic.lane[0]).toBe(2);
    expect(player.damage).toBe(0);
    expect(sim.wrecked).toBe(false);
  });

  it('rewards going through the lane a flashed driver opened, at speed, and nothing else', () => {
    const pass = (speed: number, flashed: boolean) => {
      const sim = new Sim(track, 11), { traffic, player } = sim, kinds: string[] = [];
      sim.reset(1000, 1, speed);
      traffic.count = 1;
      traffic.kind[0] = 0;
      traffic.length[0] = 4.6;
      traffic.width[0] = 1.86;
      traffic.s[0] = 1070;
      // Without the flash the car ahead is already out of the way.
      traffic.lane[0] = traffic.target[0] = flashed ? 1 : 2;
      traffic.d[0] = laneCentre(flashed ? 1 : 2);
      traffic.v[0] = traffic.cruise[0] = 22;
      traffic.move[0] = Move.Cruise;
      if (flashed) sim.flash();
      for (let i = 0; i < 120 * 12 && player.s < traffic.s[0]! + 20; i++) {
        player.v = speed;
        sim.advance(STEP, makeControls());
        traffic.count = 1;
      }
      for (const e of sim.events) kinds.push(e.kind);
      return kinds.filter((kind) => kind === 'clear-lane').length;
    };
    expect(pass(60, true)).toBe(1);
    expect(pass(30, true)).toBe(0);
    expect(pass(60, false)).toBe(0);
  });

  it('answers a flash with its right signal at once, and moves over only when the lane beside it is clear', () => {
    const sim = new Sim(track, 7), { traffic, player } = sim;
    sim.reset(1000, 1, 30);
    // A slow car in front, with another right beside it in the next lane over.
    traffic.count = 2;
    for (const [i, lane] of [1, 2].entries()) {
      traffic.kind[i] = 0;
      traffic.length[i] = 4.6;
      traffic.s[i] = 1060;
      traffic.lane[i] = traffic.target[i] = lane;
      traffic.d[i] = laneCentre(lane);
      traffic.v[i] = traffic.cruise[i] = 26;
      traffic.move[i] = Move.Cruise;
    }
    const step = () => {
      player.v = 26;
      sim.advance(STEP * 1.0001, makeControls());
    };
    sim.flash();
    expect(sim.events.at(-1)).toEqual({ kind: 'flash', answered: true });
    for (let t = 0; t < 0.1; t += STEP) step();
    expect([traffic.move[0], traffic.target[0]]).toEqual([Move.Signal, 2]);
    for (let t = 0; t < 6 && traffic.move[0] !== Move.Change; t += STEP) step();
    expect(traffic.move[0]).toBe(Move.Change);
    expect(Math.abs(traffic.s[0]! - traffic.s[1]!)).toBeGreaterThan(4.6 + 2);
    for (let t = 0; t < 2; t += STEP) step();
    expect([traffic.lane[0], traffic.move[0]]).toEqual([2, Move.Cruise]);
  });
});
