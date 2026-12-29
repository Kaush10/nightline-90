import { describe, expect, it } from 'vitest';
import { makeControls } from '../src/sim/player';
import { FRAME, moments, replayAt } from '../src/sim/replay';
import { autopilot, Sim, type SimEvent, STEP } from '../src/sim/sim';
import { clockText } from '../src/ui/dom';
import { Track } from '../src/world/track';

it('replays a fixed-step drive across the lap seam regardless of display rate', () => {
  const track = new Track(), controls = makeControls();
  const drive = (hz: number) => {
    const sim = new Sim(track);
    sim.reset(track.length - 2, 2, 44);
    for (let frame = 0; frame < hz; frame++) sim.advance(1 / hz, controls);
    return sim.recording.save('gt90')!;
  };
  const replay = drive(60);
  expect(drive(144)).toEqual(replay);
  const ghost = { s: 0, d: 0, psi: 0 };
  expect(replayAt(track, replay.path, 6, ghost)).toBe(true);
  expect(ghost.s).toBeCloseTo(.2, 1);
  expect(ghost.d).toBeCloseTo(9.25);
  expect(replayAt(track, replay.path, 120, ghost)).toBe(false);
});

it('finds the fastest trap, the longest run of razor-close passes and the wreck', () => {
  const razor: SimEvent = { kind: 'near-miss', grade: 'razor', side: 1, points: 0, combo: 1, room: .3 }, trap = (mph: number): SimEvent => ({ kind: 'trap', district: 'loop', mph, points: 0 });
  expect(moments([[razor, 1], [trap(150), 2], [razor, 8], [trap(171), 9], [razor, 10], [trap(160), 11], [{ kind: 'wreck', side: 1, along: 0 }, 13]])).toEqual([
    { kind: 'razor', at: 8, passes: 2 }, { kind: 'trap', at: 9, mph: 171 }, { kind: 'wreck', at: 13 }]);
  // At expiry the two runs tie. Both highlights keep their first occurrence.
  expect(moments([[trap(150), .1], [razor, 1], [razor, 2], [razor, 8], [razor, 9], [trap(150), 10]])).toEqual([
    { kind: 'trap', at: .1, mph: 150 }, { kind: 'razor', at: 1, passes: 2 }]);
  expect(moments([])).toEqual([]);
});

it('finds the best gap threaded and the rival, in among the rest in the order they happen', () => {
  const needle = (points: number): SimEvent => ({ kind: 'needle', points }), overtake = (points: number): SimEvent => ({ kind: 'overtake', points });
  const beaten: SimEvent = { kind: 'beaten', points: 2000, clear: false }, trap: SimEvent = { kind: 'trap', district: 'loop', mph: 150, points: 0 };
  const razor: SimEvent = { kind: 'near-miss', grade: 'razor', side: 1, points: 0, combo: 1, room: .3 }, wreck: SimEvent = { kind: 'wreck', side: 1, along: 0 };
  const found = (...notes: Parameters<typeof moments>[0]) => moments(notes).map(({ kind, at }) => `${kind} ${at}`);
  expect(found([overtake(9000), 1], [needle(600), 2], [razor, 3], [needle(1800), 3], [beaten, 5], [needle(1800), 6], [trap, 7], [wreck, 9]))
    .toEqual(['razor 3', 'needle 3', 'beaten 5', 'trap 7', 'wreck 9']);
  // Without a win it is the best of the overtakes, and the first of two as good.
  expect(found([overtake(500), 1], [overtake(1500), 4], [needle(600), 5], [overtake(1500), 8])).toEqual(['overtake 4', 'needle 5']);
  expect(found([{ kind: 'duel' }, 1], [{ kind: 'lost' }, 2])).toEqual([]);
});

it('reads the time to the tenth, always at the same width up to ten minutes', () => {
  expect([0, .04, .1, 7.46, 9.99, 14.983, 59.99, 60, 125.5].map(clockText)).toEqual(['0:00.0', '0:00.0', '0:00.1', '0:07.4', '0:09.9', '0:14.9', '0:59.9', '1:00.0', '2:05.5']);
});

/** Everything the renderer reads from a moving scene, vehicles by the number they were born with. */
function scene(sim: Sim) {
  const { track, traffic, oncoming, storm, player: pose } = sim;
  const cars = Array.from({ length: traffic.count }, (_, i) => [traffic.seed[i]!, {
    ahead: track.delta(pose.s, traffic.s[i]!), d: traffic.d[i]!, v: traffic.v[i]!, drift: traffic.d[i]! - traffic.prevD[i]!, kind: traffic.kind[i]!, move: traffic.move[i]!, struck: traffic.struck[i]!,
  }] as const);
  return { pose: { s: pose.s, d: pose.d, psi: pose.psi, v: pose.v, steer: pose.steer, pitch: pose.pitch, roll: pose.roll }, time: sim.time, wrecked: sim.wrecked, rain: storm.intensity, braking: pose.braking,
    cars: new Map(cars), oncoming: Array.from(oncoming.s, (s) => track.delta(pose.s, s)) };
}

/** Drive for `seconds`, keeping the true scene at every step. */
function film(track: Track, hz: number, seconds: number, start = track.length - 900, wreckAt = Infinity) {
  const sim = new Sim(track), controls = makeControls(), seen: ReturnType<typeof scene>[] = [];
  sim.reset(start, 2, 62);
  for (let frame = 0; frame < seconds * hz; frame++) {
    // The driver thinks sixty times a second whatever the display does.
    if (frame % (hz / 60) === 0) autopilot(sim, 66, controls);
    if (frame / hz >= wreckAt && !sim.wrecked) {
      sim.player.damage = 1;
      sim.advance(1 / hz, controls);
      sim.recording.wrap();
    } else sim.advance(1 / hz, controls);
    if (hz === 120) seen.push(scene(sim));
  }
  const still = new Sim(track, 90, sim.recording);
  return { sim, still, seen, at: (seconds: number) => { still.recall(seconds); return scene(still); } };
}

describe('the tape of a run', () => {
  const track = new Track();

  it('stops the race clock at impact even between physics ticks', () => {
    const sim = new Sim(track), controls = makeControls();
    sim.reset(2130, 0, 55, 0);
    for (let frame = 0; frame < 108; frame++) sim.advance(1 / 144, controls);
    expect(sim.wrecked).toBe(true);
    const copy = new Sim(track, 90, sim.recording);
    copy.recall(sim.recording.length);
    expect(sim.raced).toBe(copy.raced);
  });

  it('keeps a paid trap when the car wrecks on the crossing step', () => {
    const sim = new Sim(track), controls = makeControls(), { recording, traffic, player } = sim;
    sim.reset(1237, 2, 70);
    sim.advance(5 * STEP, controls);
    traffic.count = 1;
    traffic.s[0] = player.s + (player.tune.length + traffic.length[0]!) / 2 + .1;
    traffic.d[0] = player.d;
    traffic.lane[0] = traffic.target[0] = 2;
    traffic.v[0] = traffic.cruise[0] = 26;
    sim.advance(STEP, controls);
    expect(sim.wrecked && sim.scoring.clocked.addams).toBeGreaterThan(130);
    const notes = Array.from({ length: recording.lastNote }, (_, i) => [recording.noteAt(i), recording.noteTime(i)] as const);
    expect(moments(notes).map(m => m.kind)).toEqual(['trap', 'wreck']);
  });

  it.each([79, 1801])('plays the final note on the last frame after a finish at step %i', (steps) => {
    const sim = new Sim(track), { recording } = sim;
    sim.reset(3000, 2, 44);
    for (let i = 0; i < steps; i++) recording.film(sim);
    recording.wrap();
    for (let i = 0; i < 480; i++) {
      if (i >= 478) recording.note({ kind: 'thunder', far: false });
      recording.film(sim);
    }
    expect(recording.noteTime(0)).toBe(recording.length);
    expect(recording.lastNote).toBe(1);
  });

  it('seeks to the final frame with its own traffic and wreck state across the lap seam', () => {
    const sim = new Sim(track), copy = new Sim(track, 90, sim.recording);
    sim.reset(track.length - 1.5, 2, 60);
    sim.advance(FRAME, makeControls());
    sim.traffic.count = 0;
    sim.player.damage = 1;
    sim.advance(FRAME, makeControls());
    copy.recall(FRAME / 2);
    expect(Math.abs(track.delta(copy.pose.s, 0))).toBeLessThan(.01);
    expect(copy.wrecked).toBe(false);
    copy.recall(sim.recording.length);
    expect(copy.wrecked).toBe(true);
    expect(copy.traffic.count).toBe(sim.traffic.count);
    copy.recall(0);
    expect(copy.wrecked).toBe(false);
    expect(copy.traffic.count).toBeGreaterThan(0);
  });

  it('shows every frame as it was lived, across the lap seam and through vehicles coming and going', () => {
    const { sim, seen, at } = film(track, 120, 21);
    expect(sim.recording.length).toBeCloseTo(899 / 60);
    let changed = 0;
    for (let k = 0; k < 900; k += 7) {
      const live = seen[seen.length - 1 - (899 - k) * 2]!, shown = at(k * FRAME);
      expect(Math.abs(track.delta(shown.pose.s, live.pose.s))).toBeLessThan(1e-6);
      expect(shown.time).toBeCloseTo(live.time, 6);
      for (const key of ['d', 'psi', 'v', 'steer', 'pitch', 'roll'] as const) expect(shown.pose[key]).toBeCloseTo(live.pose[key], 9);
      expect(shown.braking).toBeCloseTo(live.braking, 9);
      expect([...shown.cars.keys()]).toEqual([...live.cars.keys()]);
      for (const [seed, car] of live.cars) {
        const copy = shown.cars.get(seed)!;
        expect(copy.ahead).toBeCloseTo(car.ahead, 2);
        expect(copy.d).toBeCloseTo(car.d, 4);
        expect([copy.kind, copy.move]).toEqual([car.kind, car.move]);
      }
      shown.oncoming.forEach((rel, i) => expect(rel).toBeCloseTo(live.oncoming[i]!, 2));
      changed += Number(k > 0 && ![...at((k - 7) * FRAME).cars.keys()].every((seed) => live.cars.has(seed)));
    }
    expect(changed, 'Some vehicle left the road during the clip').toBeGreaterThan(0);
  });

  it('moves smoothly between frames, so half speed has no steps in it', () => {
    const { at } = film(track, 120, 18), still = 1 / 480;
    for (let t = 0; t < 14; t += .37) {
      const a = at(t), b = at(t + still);
      expect(track.delta(a.pose.s, b.pose.s)).toBeCloseTo(a.pose.v * still, 1);
      for (const [seed, car] of a.cars) {
        const next = b.cars.get(seed);
        if (next) expect(Math.abs(next.ahead - car.ahead - (car.v - a.pose.v) * still)).toBeLessThan(.02);
      }
    }
  });

  it('never shows a wave half way between where one broke and where the next one will', () => {
    const sim = new Sim(track), still = new Sim(track, 90, sim.recording), controls = makeControls();
    sim.reset(25000, 2, 62, 1);
    for (let i = 0; i < 15 * 60; i++) sim.advance(1 / 60, autopilot(sim, 66, controls));
    let height = 0, tallest = 0;
    for (let t = 0; t < sim.recording.length; t += 1 / 240) {
      still.recall(t);
      const { crest } = still.storm;
      if (t) expect(Math.abs(crest - height), `at ${t}`).toBeLessThan(.02);
      tallest = Math.max(tallest, height = crest);
    }
    expect(tallest).toBeGreaterThan(.95);
  });

  it('records the same run at any display rate, and plays any moment back the same whichever way it is reached', () => {
    const [a, b] = [film(track, 60, 19), film(track, 240, 19)];
    for (const t of [0, 3.21, 9.5, 14.98]) expect(b.at(t)).toEqual(a.at(t));
    const once = a.at(7.7);
    a.at(14);
    a.at(1);
    expect(a.at(7.7)).toEqual(once);
  });

  it('keeps the wreck and four seconds of what follows, then stops', () => {
    const { sim, at } = film(track, 120, 30, 3000, 17), { recording } = sim;
    expect(recording.wrapped).toBe(true);
    const notes = Array.from({ length: recording.lastNote - recording.firstNote }, (_, i) => recording.firstNote + i);
    const wreck = notes.find((n) => recording.noteAt(n).kind === 'wreck')!, when = recording.noteTime(wreck);
    expect(when).toBeCloseTo(recording.length - 4, 1);
    expect(at(when - .05).wrecked).toBe(false);
    expect(at(when + .05).wrecked).toBe(true);
    expect(at(when - .05).pose.v).toBeGreaterThan(15);
    expect(at(recording.length).pose.v, 'The wreck has slid to a stop').toBeLessThan(1);
    expect(notes.every((n, i) => i === 0 || recording.noteTime(n) >= recording.noteTime(n - 1))).toBe(true);
    const end = at(recording.length);
    sim.advance(.1, makeControls());
    expect(at(recording.length)).toEqual(end);
    sim.reset(3000, 2, 50);
    expect(sim.raced).toBe(0);
    expect([recording.wrapped, recording.length, recording.lastNote]).toEqual([false, 0, 0]);
  });
});
