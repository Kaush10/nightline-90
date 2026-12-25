import { describe, expect, it } from 'vitest';
import { makeControls } from '../src/sim/player';
import { Sim, type SimEvent, STEP } from '../src/sim/sim';
import { HAZARDS } from '../src/world/hazards';
import { laneCentre } from '../src/world/lanes';
import { Track } from '../src/world/track';

const track = new Track();
const WIDTH = (1.85 + 1.98) / 2;

/** One car ahead at 30 m/s, holding the middle of lane 2, with the player `offset` metres to its left. Drive past or into it. */
function meet(offset: number, speed: number, seconds = 1) {
  const sim = new Sim(track), { player, traffic } = sim, events: SimEvent[] = [], c = { ...makeControls(), throttle: 0.5 };
  sim.reset(3000, 2, speed);
  player.d -= offset;
  traffic.count = 1;
  traffic.seed[0] = 0.0389;
  traffic.kind[0] = traffic.move[0] = 0;
  traffic.length[0] = 4.8;
  traffic.width[0] = 1.85;
  traffic.s[0] = player.s + 12;
  traffic.lane[0] = traffic.target[0] = 2;
  traffic.d[0] = laneCentre(2);
  traffic.v[0] = traffic.cruise[0] = 30;
  traffic.ahead[0] = 1;
  traffic.struck[0] = 0;
  for (let t = 0; t < seconds; t += STEP) {
    traffic.count = 1;
    sim.advance(STEP * 1.0001, c);
    events.push(...sim.events.splice(0));
  }
  return { sim, player, traffic, events, bumps: events.filter((e) => e.kind === 'bump') };
}

describe('contact with traffic', () => {
  it.each([5, 30, 60, 90])('survives a %i cm graze at 180 mph, thrown clear and scarred but still racing', (cm) => {
    const gap = WIDTH - cm / 100, { sim, player, bumps } = meet(gap, 80);
    expect(sim.wrecked).toBe(false);
    expect(bumps).toHaveLength(1);
    expect(bumps[0]).toMatchObject({ against: 'car', side: 1 });
    expect(player.d).toBeLessThan(laneCentre(2) - gap - 0.05);
    expect(player.damage).toBeGreaterThan(0.04);
    expect(player.damage).toBeLessThan(0.15);
    expect(player.v).toBeGreaterThan(62);
    expect(player.v).toBeLessThan(81);
  });

  it('still wrecks a dead-centre slam at speed', () => {
    const { sim, events } = meet(0.3, 80);
    expect(sim.wrecked).toBe(true);
    expect(events.at(-1)?.kind).toBe('wreck');
  });

  it('turns a dead-centre tap into a shunt at the other car\'s pace', () => {
    const { sim, player, bumps } = meet(0.2, 48, 1.4);
    expect(sim.wrecked).toBe(false);
    expect(bumps[0]).toMatchObject({ side: 0 });
    expect(player.v).toBeLessThan(35);
    expect(player.v).toBeGreaterThan(24);
  });

  it('places the contact at the front corner that hit', () => {
    const { bumps } = meet(WIDTH - 0.2, 70);
    expect(bumps[0]!.kind === 'bump' && bumps[0]!.along).toBeGreaterThan(1);
  });

  it('pays nothing for a pass that made contact', () => {
    expect(meet(WIDTH - 0.2, 80).sim.scoring.nearMisses).toBe(0);
    expect(meet(WIDTH + 0.3, 80).sim.scoring.nearMisses).toBe(1);
  });

  it('gives out once the chassis is spent, however light the last knock', () => {
    const sim = new Sim(track), { player } = sim;
    sim.reset(3000, 2, 60);
    player.damage = 0.98;
    player.hurt(0.05);
    sim.advance(STEP * 1.0001, makeControls());
    expect(sim.wrecked).toBe(true);
  });

  it('rocks the car that was just passed, away from the player, and lets it settle', () => {
    const near = meet(-(WIDTH + 0.3), 80, 0.45);
    expect(near.sim.scoring.nearMisses).toBe(1);
    expect(near.traffic.rock[0]).toBeLessThan(-0.1);
    const later = meet(-(WIDTH + 0.3), 80, 5);
    expect(Math.abs(later.traffic.rock[0]!)).toBeLessThan(0.05);
  });
});

describe('contact with the roadside', () => {
  it('bounces off the barrier with speed in hand', () => {
    const sim = new Sim(track), { player } = sim, c = makeControls(), events: SimEvent[] = [];
    sim.reset(3000, 0, 75);
    sim.traffic.count = 0;
    c.throttle = 1;
    for (let t = 0; t < 2; t += STEP) {
      c.steer = t < 0.5 ? -0.5 : 0;
      sim.traffic.count = 0;
      sim.advance(STEP * 1.0001, c);
      events.push(...sim.events.splice(0));
    }
    expect(events.some((e) => e.kind === 'bump' && e.against === 'wall' && e.side === -1)).toBe(true);
    expect(sim.wrecked).toBe(false);
    expect(player.v).toBeGreaterThan(65);
  });

  it('clips the corner of a parked truck and drives on', () => {
    const truck = HAZARDS.find((h) => h.kind === 'truck')!;
    const drive = (offset: number) => {
      const sim = new Sim(track);
      sim.reset(truck.s - 15, 2, 70);
      sim.player.d = truck.d + offset;
      for (let t = 0; t < 0.6; t += STEP) {
        sim.traffic.count = 0;
        sim.advance(STEP * 1.0001, makeControls());
      }
      return sim;
    };
    expect(drive(1.9).wrecked).toBe(false);
    expect(drive(1.9).player.damage).toBeGreaterThan(0.04);
    expect(drive(0.1).wrecked).toBe(true);
  });
});

it('fills the boost tank and mends the chassis with every near miss, more so along a chain', () => {
  const reward = (chain: number) => {
    const sim = new Sim(track), { player, scoring } = sim;
    sim.reset(3000, 2, 60);
    sim.traffic.count = 0;
    for (let i = 0; i < chain; i++) scoring.pass(1.4, 30, 1, false);
    scoring.events.length = 0;
    player.damage = 0.5;
    player.boost = 0.2;
    scoring.pass(1.4, 30, 1, false);
    sim.advance(STEP * 1.0001, makeControls());
    return { mended: 0.5 - player.damage, charged: player.boost - 0.2 };
  };
  const first = reward(0), fifth = reward(4);
  expect(first.mended).toBeGreaterThan(0.02);
  expect(first.charged).toBeGreaterThan(0.08);
  expect(fifth.mended).toBeGreaterThan(first.mended * 1.4);
  expect(fifth.charged).toBeGreaterThan(first.charged * 1.4);
});
