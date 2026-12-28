import { describe, expect, it } from 'vitest';
import { PATROL } from '../src/sim/fleet';
import { ROWS, SLICE } from '../src/sim/gaps';
import { makeControls } from '../src/sim/player';
import { autopilot, Sim, STEP } from '../src/sim/sim';
import { Move } from '../src/sim/traffic';
import { CLOSURES, LANE } from '../src/world/corridor';
import { HAZARDS } from '../src/world/hazards';
import { laneCentre, LaneSchedule, MAX_LANES } from '../src/world/lanes';
import { Track } from '../src/world/track';

const track = new Track();
/** A little over 180 MPH. */
const FAST = 81;
/** The widest car in the garage and a hand's breadth either side of it, halved. */
const HALF = 1.15;

/** Without either event that comes and goes, so each test has only the one it is about. */
const quiet = (sim: Sim) => {
  sim.traffic.escortT = 1e9;
  sim.storm.f[9] = 1e9;
};

/** Send a driver who wants 180 MPH and more from one place to another, in several different streams of traffic. */
function charge(from: number, to: number, setup: (sim: Sim) => void, watch: (sim: Sim) => void = () => {}) {
  let wrecks = 0, walls = 0, samples = 0, top = 0;
  for (let seed = 1; seed < 50; seed += 8) {
    const sim = new Sim(track, seed), controls = makeControls();
    setup(sim);
    sim.reset(from, 2, 60);
    setup(sim);
    for (let i = 0; !sim.wrecked && track.delta(sim.player.s, to) > 0; i++) {
      sim.advance(STEP * 1.0001, autopilot(sim, FAST + 3, controls));
      sim.events.length = 0;
      top = Math.max(top, sim.player.v);
      if (i % 12) continue;
      watch(sim);
      // A dead end met within 2.5 s is one the driver is already committed to.
      walls += sim.traffic.clearRows * SLICE < 2.5 ? 1 : 0;
      samples++;
    }
    wrecks += sim.wrecked ? 1 : 0;
  }
  return { wrecks, top, blocked: walls / samples };
}

describe('patrol escort', () => {
  it.each([[4000, 8000], [6300, 10300], [31000, 35000]])('leaves a line past it at 180 MPH, from %i to %i m', (from, to) => {
    let met = 0;
    const { wrecks, blocked } = charge(from, to, (sim) => {
      quiet(sim);
      sim.traffic.escortT = 0;
    }, ({ traffic: { kind, s, count }, player }) => {
      for (let i = 0; i < count; i++) if (kind[i] === PATROL && Math.abs(track.delta(player.s, s[i]!)) < 20) met++;
    });
    expect(met).toBeGreaterThan(20);
    expect(wrecks).toBe(0);
    expect(blocked).toBeLessThan(.06);
  });

  it('comes by from time to time, one at a time', () => {
    const sim = new Sim(track, 5), controls = makeControls();
    sim.reset(300, 2, 55);
    let seen = 0, before = false, most = 0;
    for (let i = 0; i < 200 / STEP; i += 2) {
      sim.advance(STEP * 2, autopilot(sim, 55, controls));
      sim.events.length = 0;
      const n = sim.traffic.kind.subarray(0, sim.traffic.count).filter((kind) => kind === PATROL).length;
      most = Math.max(most, n);
      if (n && !before) seen++;
      before = n > 0;
    }
    expect(most).toBe(1);
    expect(seen).toBeGreaterThanOrEqual(2);
    expect(seen).toBeLessThanOrEqual(4);
  });
});

describe('lane closure', () => {
  const lanes = new LaneSchedule(track);

  it('stands nothing in a lane that is still open', () => {
    for (const { kind, s, d, halfWidth, halfLength } of HAZARDS) {
      if (!CLOSURES.some(({ from, to }) => s > from - 400 && s < to)) continue;
      for (let lane = 0; lane < MAX_LANES; lane++) {
        if (lanes.openAhead(lane, s - halfLength) <= 0) continue;
        expect(Math.abs(d - laneCentre(lane)), `${kind} at ${s}, ${d}`).toBeGreaterThan(halfWidth + HALF);
      }
    }
  });

  it('burns flares three seconds before a car doing 180 MPH reaches the taper', () => {
    for (const { lane, from } of CLOSURES) {
      const edge = lane ? (lane + 1) * LANE : 0, first = HAZARDS.find(({ s, lamp }) => lamp === 'flare' && s > from - 400 && s < from)!;
      expect(from - first.s).toBeGreaterThan(3 * FAST);
      // On the shoulder of the side that is closing.
      expect(Math.sign(first.d - edge)).toBe(lane ? 1 : -1);
    }
  });

  it.each(CLOSURES.map(({ from, to }) => [from, to] as const))('leaves a line past the works at %i m at 180 MPH', (from, to) => {
    let merging = 0;
    const { lane } = CLOSURES.find((k) => k.from === from)!;
    const { wrecks, blocked, top } = charge(from - 1200, to, quiet, ({ traffic, player }) => {
      // The lane has emptied by the time a fast car is on its way in, so nobody cuts across it at the barrels.
      if (player.v > 60) for (let i = 0; i < traffic.count; i++) if (traffic.lane[i] === lane && Math.abs(from - traffic.s[i]!) < 150 && traffic.s[i]! > player.s) merging++;
    });
    expect(top).toBeGreaterThan(70);
    expect(merging).toBe(0);
    expect(wrecks).toBe(0);
    expect(blocked).toBeLessThan(.06);
  });
});

describe('lake wave', () => {
  /** On Lake Shore Drive in a squall, with a wave due. */
  const shore = (seed = 4, lane = 2) => {
    const sim = new Sim(track, seed);
    sim.reset(26200, lane, FAST, 1);
    sim.storm.f[9] = 0;
    return sim;
  };

  it('releases the lake squall before the next duel starts', () => {
    const sim = shore(), controls = makeControls();
    sim.advance(STEP, controls);
    expect(sim.storm.intensity).toBe(1);
    sim.reset(1900, 2, 140 / 2.237);
    sim.traffic.reset(sim.player, 4);
    sim.duel.invite('lastexit');
    expect(sim.storm.held).toBeNull();
    expect(sim.windshield.water).toBe(.78);
    sim.advance(STEP, autopilot(sim, 72, controls));
    expect(sim.storm.intensity).toBe(.78);
    for (let i = 0; i < 120 * 60 && sim.duel.phase !== 'race'; i++) sim.advance(1 / 60, autopilot(sim, 72, controls));
    expect(sim.duel.phase).toBe('race');
  });

  it('is seen rearing up two seconds before the car reaches it, and only in a squall by the lake', () => {
    const sim = shore();
    sim.advance(STEP, makeControls());
    expect(sim.storm.wave - sim.player.s).toBeGreaterThan(2 * FAST);
    expect(sim.storm.broke).toBeLessThan(0);
    for (const [rain, s] of [[.5, 26200], [1, 6000]] as const) {
      const calm = shore();
      calm.reset(s, 2, FAST, rain);
      const { wave } = calm.storm;
      for (let i = 0; i < 240; i++) calm.advance(STEP, makeControls());
      expect(calm.storm.wave).toBe(wave);
    }
  });

  it('leaves a line past every wave at 180 MPH', () => {
    let waves = 0, before = 0;
    const { wrecks, blocked, top } = charge(25000, 30300, (sim) => {
      quiet(sim);
      sim.storm.held = 1;
      sim.storm.f[9] = 0;
    }, ({ storm: { broke } }) => {
      if (broke < before) waves++;
      before = broke;
    });
    expect(waves).toBeGreaterThan(20);
    expect(top).toBeGreaterThan(FAST - 1);
    expect(wrecks).toBe(0);
    expect(blocked).toBeLessThan(.06);
  });

  it('soaks a car that stays in the edge lane and leans on it, without hurting it or moving it a lane over', () => {
    const drive = (calm: boolean) => {
      const sim = shore(4, 3), controls = makeControls();
      sim.traffic.crowd = 0;
      sim.reset(26200, 3, FAST, 1);
      sim.storm.f[9] = calm ? 1e9 : 0;
      let spray = 0;
      for (let i = 0; i < 3.4 / STEP; i++) {
        sim.advance(STEP * 1.0001, controls);
        spray = Math.max(spray, sim.windshield.spray);
      }
      return { d: sim.player.d, damage: sim.player.damage, spray };
    };
    const calm = drive(true), wave = drive(false);
    expect(wave.spray).toBeGreaterThan(calm.spray + .2);
    expect(calm.d - wave.d).toBeGreaterThan(.02);
    expect(calm.d - wave.d).toBeLessThan(LANE * .4);
    expect(wave.damage).toBe(calm.damage);
  });

  it('closes the lane it lands on to the solver, from the moment it rears up', () => {
    const line = (waves: boolean) => {
      const sim = shore(), { traffic, storm, player } = sim;
      sim.advance(STEP, makeControls());
      if (!waves) storm.f[7] = 0;
      // Three cars abreast that a fast car catches where the wave comes down. The edge lane is the only way past them.
      traffic.count = 3;
      for (let lane = 0; lane < 3; lane++) {
        traffic.lane[lane] = traffic.target[lane] = lane;
        traffic.d[lane] = laneCentre(lane);
        traffic.s[lane] = player.s + 2.4 * (FAST - 30);
        traffic.v[lane] = traffic.cruise[lane] = 30;
        traffic.length[lane] = 4.5;
        traffic.move[lane] = Move.Cruise;
      }
      for (let i = 0; i < 4; i++) sim.advance(STEP * 1.0001, makeControls());
      return traffic.clearRows;
    };
    expect(line(false)).toBe(ROWS);
    expect(line(true)).toBeLessThan(ROWS);
  });
});
