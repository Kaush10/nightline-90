import { describe, expect, it } from 'vitest';
import { offer, newCareer, settle } from '../src/career/career';
import { RIVAL } from '../src/sim/fleet';
import { makeControls } from '../src/sim/player';
import { RIVALS, type RivalId, rivalOf, verdict } from '../src/sim/rivals';
import { autopilot, Sim, type SimEvent, STEP } from '../src/sim/sim';
import { DISTRICTS, FORK } from '../src/world/corridor';
import { RAMP_MID } from '../src/world/fork';
import { Track } from '../src/world/track';

const track = new Track();

/** Meet a rival by appointment on their own road and drive until it is settled, or `until` says stop. */
function meet(id: RivalId, seed: number, speed: number, watch: (sim: Sim, i: number) => void = () => {}, until = (_: Sim) => false) {
  const sim = new Sim(track, seed), controls = makeControls(), heard: SimEvent['kind'][] = [], start = DISTRICTS.find((d) => rivalOf(d.id).id === id)!.start;
  sim.reset(start, 2, 50);
  sim.duel.invite(id);
  const settled = () => heard.includes('beaten') || heard.includes('lost');
  for (let t = 0; t < 170 && !settled() && !until(sim) && !sim.wrecked; t += STEP) {
    sim.advance(STEP * 1.0001, autopilot(sim, speed, controls));
    for (const e of sim.events) heard.push(e.kind);
    sim.events.length = 0;
    watch(sim, sim.traffic.rivalAt());
  }
  return { sim, heard: heard.filter((kind) => ['challenge', 'duel', 'beaten', 'lost'].includes(kind)) };
}

describe('who wins', () => {
  it.each([
    ['a clean gap wins at any point', 150, 10, 'won'],
    ['a gap that is not quite clean settles nothing', 149, 2000, null],
    ['falling right back early on can still be made up', -200, 899, null],
    ['falling right back later cannot', -150, 901, 'lost'],
    ['whoever leads at the line takes it', 1, 2800, 'won'],
    ['and that can be the rival', -1, 2800, 'lost'],
  ] as const)('%s', (_, gap, raced, result) => {
    expect(verdict(gap, raced) || null).toBe(result);
  });
});

describe('a duel', () => {
  function appointment(s: number, id: RivalId) {
    const sim = new Sim(track, 7);
    sim.reset(s, 1, 40);
    sim.traffic.count = 0;
    sim.duel.invite(id);
    sim.scoring.distance = 350;
    sim.duel.step(STEP, sim);
    expect(sim.duel.phase).toBe('approach');
    return sim;
  }

  it('waits for the flyover and expressway to rejoin before calling a challenge', () => {
    const sim = appointment(FORK.from - 600, 'corkscrew'), { duel, player, traffic } = sim;
    player.s = FORK.from + 100;
    traffic.s[0] = player.s + 4;
    traffic.d[0] = RAMP_MID;
    duel.step(STEP, sim);
    expect(duel.events).toEqual([]);
    player.s = FORK.to + 100;
    traffic.s[0] = player.s + 4;
    duel.step(STEP, sim);
    expect(duel.events).toEqual([{ kind: 'challenge' }]);
  });

  it('retries a missed appointment when the same rival catches up across the lap seam', () => {
    const sim = appointment(track.length - 1400, 'lastexit'), { duel, player, traffic, scoring } = sim;
    for (let t = 0; t < 41; t += STEP) duel.step(STEP, sim);
    expect(duel.phase).toBe('idle');
    scoring.distance += 1402;
    player.s = 2;
    traffic.s[0] = track.length - 8;
    duel.step(STEP, sim);
    expect(duel.events).toEqual([{ kind: 'challenge' }]);
  });

  it('keeps the appointment when traffic recycles the rival before the start', () => {
    const sim = appointment(track.length - 200, 'lastexit'), { duel, traffic, scoring } = sim;
    traffic.count = 0;
    duel.step(STEP, sim);
    scoring.distance += 310;
    sim.player.s = 110;
    duel.step(STEP, sim);
    expect(duel.phase).toBe('approach');
    expect(RIVALS[traffic.rival]!.id).toBe('lastexit');
  });

  it('has one rival waiting on every stretch of the loop', () => {
    expect(DISTRICTS.map((d) => rivalOf(d.id).id)).toEqual(['exactchange', 'redeye', 'rushhour', 'corkscrew', 'thirdrail', 'nosignal', 'whitecap', 'lastexit']);
  });

  it('is never sprung on a drive nobody was invited to', () => {
    const sim = new Sim(track, 3), controls = makeControls();
    sim.reset(500, 2, 60);
    for (let t = 0; t < 60; t += STEP) {
      sim.advance(STEP * 1.0001, autopilot(sim, 60, controls));
      expect(sim.traffic.rivalAt()).toBe(-1);
    }
    expect(sim.scoring.distance).toBeGreaterThan(2500);
  });

  it('leaves the first stretch of a quick run alone, then sends the local', () => {
    const sim = new Sim(track, 5), controls = makeControls();
    sim.reset(300, 2, 50);
    sim.duel.invite('locals');
    let met = 0;
    for (let t = 0; t < 90 && !met; t += STEP) {
      sim.advance(STEP * 1.0001, autopilot(sim, 58, controls));
      if (sim.traffic.rivalAt() >= 0) met = sim.scoring.distance;
    }
    expect(met).toBeGreaterThanOrEqual(1500);
    expect(RIVALS[sim.traffic.rival]!.id).toBe('exactchange');
  });

  it.each(RIVALS.map(({ id, pace }) => [id, pace] as const))('against %s is asked for, raced and settled on the road, at no more than its own pace', (id, pace) => {
    let fastest = 0, touching = 0, jump = 0, last = NaN;
    const { heard } = meet(id, 7, 56, ({ duel, traffic }, i) => {
      if (duel.phase !== 'challenge' && duel.phase !== 'race') return void (last = NaN);
      const { s, d, v, length, width, count } = traffic;
      // From the first flash to the finish, it only gets anywhere by driving there.
      if (last >= 0) jump = Math.max(jump, Math.abs(track.delta(last, s[i]!)));
      last = s[i]!;
      if (duel.phase === 'race') fastest = Math.max(fastest, v[i]!);
      for (let j = 0; j < count; j++) {
        if (j !== i && Math.abs(track.delta(s[i]!, s[j]!)) < (length[i]! + length[j]!) / 2 && Math.abs(d[i]! - d[j]!) < (width[i]! + width[j]!) / 2) touching++;
      }
    });
    expect(heard.slice(0, 2)).toEqual(['challenge', 'duel']);
    expect(['beaten', 'lost']).toContain(heard.at(-1));
    expect(touching).toBe(0);
    expect(jump).toBeLessThan(1);
    // A little over is what is left of catching the player up, being braked off.
    expect(fastest).toBeLessThan(Math.max(pace, 56 + 6) + 1);
  });

  it('plays back from the tape as it was: the same car in the same place, beams and all', () => {
    const seen: [time: number, s: number, d: number, beams: number][] = [];
    const { sim } = meet('thirdrail', 7, 56, ({ duel, traffic, time }, i) => {
      if (duel.phase === 'challenge' && i >= 0) seen.push([time, traffic.s[i]!, traffic.d[i]!, traffic.beams]);
    }, ({ duel }) => duel.raced > 200);
    const still = new Sim(track, 90, sim.recording);
    let flashes = 0, frames = 0;
    for (const [time, s, d, beams] of seen.filter((_, i) => i % 6 === 0)) {
      const at = sim.recording.length - (sim.time - time);
      still.recall(at);
      const { traffic } = still, i = traffic.rivalAt();
      expect(traffic.kind[i]).toBe(RIVAL);
      expect(RIVALS[traffic.rival]!.id).toBe('thirdrail');
      expect(Math.abs(track.delta(traffic.s[i]!, s))).toBeLessThan(1);
      expect(traffic.d[i]).toBeCloseTo(d, 0);
      frames++;
      if (beams && traffic.beams) flashes++;
      const pose = [traffic.s[i], traffic.d[i], traffic.v[i]];
      still.recall(at, false);
      expect(traffic.count).toBe(1);
      expect([traffic.s[0], traffic.d[0], traffic.v[0]]).toEqual(pose);
    }
    expect(frames).toBeGreaterThan(10);
    expect(flashes).toBeGreaterThan(2);
  });
});

describe('beating one', () => {
  const reading = { seconds: 60, metres: 3000, mph: 150, score: 9000, misses: 10, needles: 1, chain: 5, drafted: 0, hits: 0 };

  it('opens the paint and the glow, which money cannot buy', () => {
    const career = newCareer();
    career.credits = career.rep = 1e6;
    expect([offer(career, 'paint', 'redeye'), offer(career, 'glow', 'redeye')]).toEqual(['rival', 'rival']);
    expect(settle(career, reading, 0, undefined, ['redeye']).newRivals).toEqual(['redeye']);
    expect([offer(career, 'paint', 'redeye'), offer(career, 'glow', 'redeye'), offer(career, 'paint', 'whitecap')]).toEqual(['owned', 'owned', 'rival']);
  });

  it('pays the purse once and a fifth of it for a rematch', () => {
    const career = { ...newCareer(), rep: 1 }, paid = (settle(career, reading, 0)).credits;
    expect(settle(career, reading, 0, undefined, ['redeye']).credits - paid).toBe(1100);
    const again = settle(career, reading, 0, undefined, ['redeye']);
    expect([again.credits - paid, again.newRivals]).toEqual([220, []]);
    expect(career.rivals).toEqual(['redeye']);
  });
});
