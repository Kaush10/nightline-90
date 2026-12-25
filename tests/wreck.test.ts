import { describe, expect, it } from 'vitest';
import { PLAYER_LENGTH, PLAYER_WIDTH } from '../src/sim/fleet';
import { makeControls } from '../src/sim/player';
import { autopilot, Sim, type SimEvent, STEP } from '../src/sim/sim';
import { DISTRICTS } from '../src/world/corridor';
import { pavement } from '../src/world/fork';
import { laneCentre } from '../src/world/lanes';
import { makeSection, sectionAt, Track } from '../src/world/track';

const track = new Track(), HALF = PLAYER_LENGTH / 2, FLANK = PLAYER_WIDTH / 2;

/** How far two bodies overlap, whichever way the wreck is pointing. */
function overlap({ player: p, traffic: t }: Sim, i: number): number {
  const ds = track.delta(p.s, t.s[i]!), dd = t.d[i]! - p.d, cos = Math.cos(p.psi), sin = Math.sin(p.psi), c = Math.abs(cos), n = Math.abs(sin);
  const length = t.length[i]! / 2, width = t.width[i]! / 2;
  return Math.min(length + c * HALF + n * FLANK - Math.abs(ds), width + n * HALF + c * FLANK - Math.abs(dd),
    HALF + c * length + n * width - Math.abs(ds * cos + dd * sin), FLANK + n * length + c * width - Math.abs(dd * cos - ds * sin));
}

/** Drive into the slow car ahead, then let the wreck run its course. */
function slam(speed: number, offset = 0) {
  const sim = new Sim(track), { player, traffic } = sim, events: SimEvent[] = [], c = { ...makeControls(), throttle: 1 };
  sim.reset(3000, 2, speed);
  player.d += offset;
  traffic.count = 1;
  traffic.kind[0] = 0;
  traffic.length[0] = 4.9;
  traffic.width[0] = 1.86;
  traffic.s[0] = player.s + 12;
  traffic.lane[0] = traffic.target[0] = 2;
  traffic.move[0] = 0;
  traffic.d[0] = laneCentre(2);
  traffic.v[0] = traffic.cruise[0] = 26;
  player.draft = 1;
  while (!sim.wrecked) {
    sim.advance(STEP * 1.0001, c);
    events.push(...sim.events.splice(0));
  }
  return { sim, player, traffic, events };
}

describe('a wreck', () => {
  it('comes to rest facing the way it stopped, between the walls and clear of every vehicle, all round the loop', () => {
    const edges = { left: 0, right: 0 }, section = makeSection();
    for (const { start } of DISTRICTS) for (let k = 0; k < 4; k++) {
      const sim = new Sim(track, 90 + k), { player } = sim, controls = makeControls();
      sim.reset(track.wrap(start + 500 + 300 * k), k % 2, 66);
      for (let i = 0; i < 240; i++) sim.advance(STEP * 1.0001, autopilot(sim, 66, controls));
      player.damage = 1;
      player.psi = (k - 1.5) * .12;
      // Every vehicle on every step, asserted once: an assertion costs more than the step it checks.
      let deepest = 0;
      for (let i = 0; i < 1080; i++) {
        sim.advance(STEP * 1.0001, controls);
        const { left, right } = pavement(player.s, player.d, sectionAt(player.s, section), edges);
        const reach = Math.abs(Math.sin(player.psi)) * HALF + Math.abs(Math.cos(player.psi)) * FLANK;
        expect(player.d - reach).toBeGreaterThan(left);
        expect(player.d + reach).toBeLessThan(right);
        for (let j = 0; j < sim.traffic.count; j++) deepest = Math.max(deepest, overlap(sim, j));
      }
      expect(deepest).toBeLessThan(.15);
      const { psi, s } = player;
      for (let i = 0; i < 60; i++) sim.advance(STEP * 1.0001, controls);
      expect(player.v).toBeLessThan(.5);
      expect(Math.abs(player.psi - psi)).toBeLessThan(.02);
      expect(Math.abs(track.delta(s, player.s))).toBeLessThan(.1);
    }
  });

  it('shoves the car it hit up the road, and that driver stops with it', () => {
    const { sim, player, traffic } = slam(74, .5);
    const before = player.v;
    sim.advance(STEP * 1.0001, makeControls());
    expect(player.v).toBeLessThan(before - 15);
    expect(traffic.v[0]).toBeGreaterThan(40);
    for (let i = 0; i < 1200; i++) sim.advance(STEP * 1.0001, makeControls());
    expect(traffic.v[0]).toBe(0);
  });

  it('spins harder from an offset hit than a square one', () => {
    const turned = (offset: number) => {
      const { sim, player } = slam(74, offset), from = player.psi;
      for (let i = 0; i < 480; i++) sim.advance(STEP * 1.0001, makeControls());
      return Math.abs(player.psi - from);
    };
    expect(turned(.8)).toBeGreaterThan(turned(0) + .5);
  });

  it('leaves nothing the driver was doing switched on', () => {
    const { player } = slam(74);
    expect(player.draft).toBe(0);
    expect(player.throttle).toBe(0);
    expect(player.boosting).toBe(false);
    const sim = new Sim(track);
    sim.reset(3000, 0, 60);
    for (let i = 0; i < 400; i++) sim.advance(STEP * 1.0001, { ...makeControls(), steer: -.4, throttle: .5 });
    expect(sim.player.contact.side).toBe(-1);
    sim.player.damage = 1;
    sim.advance(STEP * 1.0001, makeControls());
    expect(sim.wrecked).toBe(true);
    expect(sim.player.contact.side).toBe(0);
  });

  it('is one event when a knock turns out to be the last', () => {
    const sim = new Sim(track);
    sim.reset(3000, 0, 60);
    sim.player.damage = .97;
    const events: SimEvent[] = [];
    for (let i = 0; i < 400 && !sim.wrecked; i++) {
      sim.advance(STEP * 1.0001, { ...makeControls(), steer: -1 });
      events.push(...sim.events.splice(0));
    }
    expect(events.filter((e) => e.kind === 'bump' || e.kind === 'wreck')).toEqual([{ kind: 'wreck', side: -1, along: 1.5 }]);
  });
});
