import { describe, expect, it } from 'vitest';
import { LampField } from '../src/render/lamps';
import { TUNNEL, TUNNEL_SHAPE } from '../src/world/corridor';
import { LaneSchedule } from '../src/world/lanes';
import { buildLayout } from '../src/world/layout';
import { Track } from '../src/world/track';

const track = new Track();
const layout = buildLayout(track, new LaneSchedule(track));
const field = new LampField(track, layout);

describe('light on the carriageway', () => {
  it('follows the diagonal Jane Byrne deck from the right lanes to the left lanes', () => {
    expect(field.open(14376, 19)).toBeLessThan(.1);
    expect(field.open(14376, 2)).toBe(1);
    expect(field.open(14398, 2)).toBeLessThan(.1);
    expect(field.open(14398, 19)).toBe(1);
  });

  it('has a penumbra on both sides of a full-width overpass', () => {
    for (const d of [-12, 2, 19]) {
      expect(field.open(2230, d)).toBe(0);
      for (const direction of [-1, 1]) {
        const edge = field.open(2230 + direction * 8, d);
        expect(edge).toBeGreaterThan(0);
        expect(edge).toBeLessThan(1);
        expect(field.open(2230 + direction * 15, d)).toBe(1);
      }
    }
  });

  it('keeps local pools under working fixtures and leaves the failed ones dark', () => {
    const bays = layout.placements.filter(p => p.asset === 'tunnel_bay' && p.s > TUNNEL.from + 100);
    const bright = bays.find(p => p.seed < .8)!, dark = bays.find(p => p.seed > .93)!;
    const d = TUNNEL_SHAPE.tubes[0];
    expect(field.at(bright.s + 6, d)).toBeGreaterThan(field.at(bright.s, d));
    expect(field.at(dark.s + 6, d)).toBeLessThan(field.at(bright.s + 6, d) * .5);
  });
});
