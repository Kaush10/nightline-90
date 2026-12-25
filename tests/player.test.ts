import { describe, expect, it } from 'vitest';
import { makeControls, MPH, Player } from '../src/sim/player';
import { Sim, STEP } from '../src/sim/sim';
import { LANE } from '../src/world/corridor';
import { laneCentre } from '../src/world/lanes';
import { makeSection, sectionAt, Track } from '../src/world/track';

const track = new Track();
const START = 250;

function drive(seconds: number, v: number, set: (c: ReturnType<typeof makeControls>, t: number, p: Player) => void) {
  const p = new Player(track);
  p.reset(START, laneCentre(2), v);
  const c = makeControls();
  for (let t = 0; t < seconds; t += STEP) {
    set(c, t, p);
    p.step(STEP, c);
  }
  return p;
}

/** Holds the lane so that straight-line figures are not cut short by a wall. */
const hold = (c: { steer: number }, p: Player) => {
  c.steer = (laneCentre(2) - p.d) * 0.3 - p.lateral * 0.2;
};

describe('player car', () => {
  it('reaches 60 MPH in 2.5 to 4 seconds and tops out above 195 MPH without boost', () => {
    let sixty = 0;
    const p = drive(40, 0, (c, t, car) => {
      c.throttle = 1;
      hold(c, car);
      if (!sixty && car.v * MPH >= 60) sixty = t;
    });
    expect(sixty).toBeGreaterThan(2.5);
    expect(sixty).toBeLessThan(4);
    expect(p.v * MPH).toBeGreaterThan(195);
    expect(p.v * MPH).toBeLessThan(215);
  });

  it('goes past 220 MPH on overdrive, which then runs dry', () => {
    const p = drive(5.4, 90, (c, _, car) => {
      c.throttle = 1;
      c.boost = true;
      hold(c, car);
    });
    expect(p.v * MPH).toBeGreaterThan(215);
    expect(p.boost).toBeLessThan(0.05);
  });

  it('fires overdrive in bursts worth having when the key is held on an empty tank', () => {
    const bursts: number[] = [];
    let burning = false;
    drive(20, 60, (c, _, car) => {
      c.throttle = 1;
      c.boost = true;
      hold(c, car);
      if (car.boosting && !burning) bursts.push(0);
      if (car.boosting) bursts[bursts.length - 1]! += STEP;
      burning = car.boosting;
    });
    expect(bursts.length).toBeLessThan(9);
    expect(Math.min(...bursts.slice(0, -1))).toBeGreaterThan(0.3);
  });

  it('changes lanes in about a second at 180 MPH and settles straight', () => {
    let crossed = 0;
    const p = drive(3, 80, (c, t, car) => {
      c.throttle = 0.8;
      c.steer = t < 0.42 ? 1 : t < 0.8 ? -1 : 0;
      if (!crossed && car.d > laneCentre(3) - 0.6) crossed = t;
    });
    expect(crossed).toBeGreaterThan(0.4);
    expect(crossed).toBeLessThan(1.4);
    expect(Math.abs(p.psi)).toBeLessThan(0.02);
    expect(p.contact.side).toBe(0);
  });

  it('loses bite in standing water and recovers when the wheel unwinds', () => {
    const swerve = (rain: number) => {
      const car = new Player(track), controls = makeControls();
      car.reset(START, laneCentre(2), 90);
      controls.steer = 1;
      for (let i = 0; i < 62; i++) car.step(STEP, controls, rain);
      const slip = Math.abs(car.slip);
      controls.steer = 0;
      controls.stabilise = true;
      for (let i = 0; i < 120; i++) car.step(STEP, controls, rain);
      expect(car.contact.side).toBe(0);
      expect(Math.abs(car.slip)).toBeLessThan(.2);
      return slip;
    };
    expect(swerve(1)).toBeGreaterThan(swerve(.2));
  });

  it('saves more drag in a high-speed slipstream', () => {
    const gain = (speed: number) => {
      const solo = drive(.5, speed, () => {});
      const tucked = drive(.5, speed, (_, __, car) => { car.draft = 1; });
      return tucked.v - solo.v;
    };
    expect(gain(80)).toBeGreaterThan(3 * gain(40));
  });

  it('pitches forward under braking and stops from 100 MPH within 90 m', () => {
    let pitch = 0;
    const p = drive(6, 100 / MPH, (c, _, car) => {
      c.brake = 1;
      pitch = Math.min(pitch, car.pitch);
    });
    expect(p.v).toBe(0);
    expect(track.delta(START, p.s)).toBeLessThan(90);
    expect(pitch).toBeLessThan(-0.02);
  });

  it('can steer away after six seconds at full lock against a barrier without shooting across the road', () => {
    for (const side of [-1, 1]) {
      const p = new Player(track), c = { ...makeControls(), steer: side, throttle: .8 };
      p.reset(3000, laneCentre(side < 0 ? 0 : 4), 74);
      let hits = 0;
      for (let i = 0; i < 720; i++) {
        p.step(STEP, c);
        if (p.contact.hit) hits++;
      }
      expect(hits).toBe(1);
      const wall = p.d;
      c.steer = -.35 * side;
      for (let i = 0; i < 120; i++) p.step(STEP, c);
      expect((wall - p.d) * side).toBeGreaterThan(.5);
      expect(Math.abs(p.lateral)).toBeLessThan(4);
      expect(p.damage).toBeLessThan(.2);
    }
  });

  it('glances off a wall it leans on, and only gives out when aimed at it from across the road', () => {
    let scraped = false;
    const lean = drive(6, 60, (c, t, car) => {
      c.throttle = 0.5;
      c.steer = t > 1 ? 0.3 : 0;
      scraped ||= car.contact.side === 1;
    });
    expect(scraped).toBe(true);
    expect(lean.damage).toBeGreaterThan(0);
    expect(lean.damage).toBeLessThan(0.25);
    expect(lean.v).toBeGreaterThan(45);
    const aimed = new Player(track), c = { ...makeControls(), steer: 1 };
    aimed.reset(START, laneCentre(0), 80);
    for (let t = 0; t < 3; t += STEP) aimed.step(STEP, c);
    expect(aimed.damage).toBeGreaterThanOrEqual(1);
  });

  it('charges one knock at a time, with 1.2 seconds to recover', () => {
    const p = new Player(track), c = makeControls();
    p.reset(START, laneCentre(2), 60);
    expect(p.hurt(0.1)).toBe(true);
    for (let t = 0; t < 1.1; t += STEP) p.step(STEP, c);
    expect(p.hurt(0.1)).toBe(false);
    expect(p.damage).toBeCloseTo(0.1);
    for (let t = 0; t < 0.15; t += STEP) p.step(STEP, c);
    expect(p.hurt(0.1)).toBe(true);
    expect(p.damage).toBeCloseTo(0.2);
  });

  it('settles sooner out of a slide in standing water when the driver steers into it', () => {
    const slip = (after: number) => {
      const p = new Player(track), c = makeControls();
      p.reset(START, laneCentre(2), 70);
      p.slip = -7;
      p.yawRate = 0.2;
      c.steer = after;
      let spent = 0;
      for (; Math.abs(p.slip) > 1 && spent < 3; spent += STEP) p.step(STEP, c, 1);
      return spent;
    };
    expect(slip(-0.6)).toBeLessThan(slip(0.6));
    expect(slip(-0.6)).toBeLessThan(0.45);
  });
});

describe('fixed-step simulation', () => {
  it('gives the same result at 30, 60 and 144 frames per second', () => {
    const run = (fps: number) => {
      const sim = new Sim(track);
      sim.reset(START, 2, 40);
      const c = { ...makeControls(), throttle: 0.6 };
      for (let i = 0; i < fps * 3; i++) sim.advance(1 / fps, c);
      return sim;
    };
    const [a, b, c] = [run(30), run(60), run(144)];
    for (const other of [b, c]) {
      expect(other.player.s).toBe(a.player.s);
      expect(other.traffic.s).toEqual(a.traffic.s);
      expect(other.traffic.count).toBe(a.traffic.count);
    }
  });

  it('keeps top gear and catches up only 12 steps after a stall at speed', () => {
    const sim = new Sim(track);
    sim.reset(START, 2, 110);
    sim.advance(0.8, makeControls());
    expect(sim.player.gear).toBe(7);
    expect(sim.player.rpm).toBeGreaterThan(0);
    expect(sim.time).toBeCloseTo(12 * STEP);
  });

  it('interpolates the drawn pose between steps', () => {
    const sim = new Sim(track);
    sim.reset(START, 2, 60);
    let last = sim.pose.s;
    const moves: number[] = [];
    for (let i = 0; i < 60; i++) {
      sim.advance(1 / 144, makeControls());
      moves.push(track.delta(last, sim.pose.s));
      last = sim.pose.s;
    }
    const steady = moves.slice(2);
    expect(Math.max(...steady) - Math.min(...steady)).toBeLessThan(0.02);
  });

  it('ends the run when the player drives into slow traffic, and a reset starts clean', () => {
    const sim = new Sim(track);
    sim.reset(START, 2, 80);
    const c = { ...makeControls(), throttle: 1 };
    for (let i = 0; i < 120 * 40 && !sim.wrecked; i++) {
      c.steer = (LANE * 2.5 - sim.player.d) * 0.3 - sim.player.lateral * 0.2;
      sim.advance(STEP, c);
    }
    expect(sim.wrecked).toBe(true);
    expect(sim.events.some((e) => e.kind === 'wreck')).toBe(true);
    sim.reset(START, 2, 30);
    expect(sim.wrecked).toBe(false);
    expect(sim.scoring.score).toBe(0);
    expect(sim.player.v).toBe(30);
  });

  it('is never pushed backwards by a car that brushes past while it stands still', () => {
    const sim = new Sim(track), { player, traffic } = sim, c = makeControls();
    sim.reset(3000, 2, 0);
    c.brake = 1;
    traffic.count = 1;
    traffic.s[0] = player.s;
    traffic.d[0] = player.d + (traffic.width[0]! + 1.9) / 2 - 0.15;
    traffic.v[0] = 35;
    sim.advance(STEP * 1.0001, c);
    expect(sim.events.some((e) => e.kind === 'bump')).toBe(true);
    expect(player.v).toBeGreaterThanOrEqual(0);
  });

  it('keeps a wrecked car between the walls, however many lanes the road has', () => {
    const sim = new Sim(track), { player } = sim, c = makeControls();
    for (const start of [900, 7400]) {
      const lanes = Math.round(sectionAt(start, makeSection()).lanes);
      sim.reset(start, lanes - 1, 60);
      player.damage = 1;
      sim.advance(STEP, c);
      expect(sim.wrecked).toBe(true);
      expect(Math.abs(player.d - laneCentre(lanes - 1))).toBeLessThan(0.2);
      player.slip = 12;
      for (let t = 0; t < 3; t += STEP) {
        sim.advance(STEP, c);
        const road = sectionAt(player.s, makeSection());
        expect(player.d).toBeLessThan(road.lanes * LANE + road.shoulderR - 0.99);
      }
    }
  });

  it('spins a wrecked car round other vehicles, never through them', () => {
    const sim = new Sim(track), { player, traffic } = sim, c = { ...makeControls(), throttle: 1 };
    let deepest = 0, wrecks = 0;
    for (const start of [250, 1800, 5200, 8000, 11000, 14000]) {
      sim.reset(start, 2, 70);
      for (let t = 0; t < 40 && !sim.wrecked; t += STEP) {
        c.steer = (laneCentre(2) - player.d) * 0.3 - player.lateral * 0.2;
        sim.advance(STEP, c);
      }
      if (sim.wrecked) wrecks++;
      for (let t = 0; t < 5; t += STEP) {
        sim.advance(STEP, c);
        for (const [fwd, right] of [[2.36, 0.99], [2.36, -0.99], [-2.36, 0.99], [-2.36, -0.99], [0, 0]] as const) {
          const cos = Math.cos(player.psi), sin = Math.sin(player.psi);
          const s = track.wrap(player.s + fwd * cos - right * sin), d = player.d + fwd * sin + right * cos;
          for (let i = 0; i < traffic.count; i++) {
            deepest = Math.max(deepest, Math.min(traffic.length[i]! / 2 - Math.abs(track.delta(s, traffic.s[i]!)), traffic.width[i]! / 2 - Math.abs(d - traffic.d[i]!)));
          }
        }
      }
    }
    expect(wrecks).toBeGreaterThan(3);
    expect(deepest).toBeLessThan(0.35);
  });
});
