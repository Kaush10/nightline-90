import { expect, it } from 'vitest';
import { makeControls } from '../src/sim/player';
import { replayAt } from '../src/sim/replay';
import { Sim } from '../src/sim/sim';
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
