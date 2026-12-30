import { expect, it } from 'vitest';
import { scriptTimings } from '../scripts/timing.mjs';

const event = (ts, dur, tdur, name = 'FireAnimationFrame', tid = 1) => ({ ts, dur, tdur, name, tid, pid: 1 });
const from = event(1000, undefined, undefined, 'from-0'), to = event(30000, undefined, undefined, 'to-0');

it('keeps the wait and wall time of the same callback on the measured thread, breaking ties by time', () => {
  const events = [event(1100, 22000, 2000, 'FireAnimationFrame', 2), from,
    event(1200, 200, 100, 'MinorGC'), event(2000, 6000, 1000), event(3000, 250, 200, 'MinorGC'),
    event(9000, 7000, 2000), event(17000, 9000, 5000), to, event(31000, 16000, 2000)];
  for (const trace of [events, events.toReversed()]) {
    const leg = {};
    scriptTimings(trace, [leg]);
    expect(leg).toEqual({ blocked: 5, wall: 6, js50: 2, js95: 5, js99: 5, gcs: 2, gcWorst: .2, gcFrame: 1 });
  }
});

it('ignores incomplete events and keeps clock rounding from reporting negative waits', () => {
  const leg = {};
  scriptTimings([from, event(2000, 1000, 1001), event(4000, undefined, 4000), to], [leg]);
  expect(leg).toMatchObject({ blocked: 0, wall: 1, js95: 1, gcFrame: 0 });
  expect(() => scriptTimings([from, to], [leg])).toThrow(/Missing script timings/);
  expect(() => scriptTimings([from], [leg])).toThrow(/Missing trace markers/);
});

it('adds every pause between callbacks without counting nested collection time twice', () => {
  const leg = {};
  scriptTimings([from, event(2000, 4000, 3000), event(2200, 700, 600, 'MajorGC'),
    event(6500, 500, 400, 'MinorGC'), event(7100, 500, 400, 'MinorGC'), event(8000, 500, 400), to], [leg]);
  expect(leg).toMatchObject({ gcWorst: .6, gcs: 3, gcFrame: 3.8 });
});
