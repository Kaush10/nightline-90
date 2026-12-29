import { describe, expect, it } from 'vitest';
import { LampField, Sweep } from '../src/render/lamps';
import { TUNNEL, TUNNEL_SHAPE } from '../src/world/corridor';
import { LaneSchedule } from '../src/world/lanes';
import { buildLayout } from '../src/world/layout';
import { makeFrame, Track } from '../src/world/track';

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

  it('lets light down onto the road below every exit shaft', () => {
    const shafts = layout.placements.filter(p => p.asset === 'tunnel_shaft');
    expect(shafts.length).toBeGreaterThan(0);
    for (const { s } of shafts) expect(field.at(s + 6, 8.4)).toBeGreaterThan(field.at(s + 18, 8.4) * 1.3);
  });
});

describe('street light passing over a car', () => {
  const frame = makeFrame();

  it('never jumps, all the way round and on both decks', () => {
    const lamp = new Float32Array(8);
    for (const d of [2, 9, 16]) {
      let wash = 0, jump = 0;
      for (let s = 0; s < track.length; s += .1) {
        field.passing(track.sampleAt(s, d, frame), lamp);
        if (s) jump = Math.max(jump, Math.abs(lamp[4]! - wash));
        wash = lamp[4]!;
      }
      expect(jump).toBeLessThan(.2);
    }
  });

  it('glides from one lamp to another beside it in a change of lanes', () => {
    const sweep = new Sweep(field), was = new Float32Array(8);
    let jump = 0;
    for (let t = 0; t < 400; t += 1 / 60) {
      sweep.step(track.sampleAt(40 * t, 8.5 + 4.5 * Math.sin(1.1 * t), frame), 40, 1 / 60, false);
      const { lamp } = sweep;
      if (Math.min(lamp[4]!, was[4]!) > .3) for (let i = 0; i < 3; i++) jump = Math.max(jump, Math.abs(lamp[i]! - was[i]!));
      was.set(lamp);
    }
    expect(jump).toBeLessThan(4);
  });

  const drive = (from: number, v: number, calm: boolean) => {
    const sweep = new Sweep(field), light: number[] = [], wash: number[] = [];
    for (let t = 0; t < 4; t += 1 / 120) {
      sweep.step(track.sampleAt(from + v * t, 5.5, frame), v, 1 / 120, calm);
      if (t < 1) continue;
      light.push(sweep.lamp[3]!);
      wash.push(sweep.lamp[4]!);
    }
    const swing = (x: number[]) => Math.max(...x) - Math.min(...x);
    return { light: swing(light), wash: swing(wash) };
  };

  it('washes over in full on the open road, more softly down a fast tunnel, and not at all in calm motion', () => {
    const open = drive(10700, 60, false), tunnel = drive(20400, 62, false);
    expect(open.wash).toBeGreaterThan(.9);
    expect(tunnel.wash).toBeLessThan(open.wash);
    for (const [from, moving] of [[10700, open], [20400, tunnel]] as const) {
      const calm = drive(from, 60, true);
      expect(calm.wash).toBe(0);
      expect(calm.light).toBeLessThan(moving.light * .6);
    }
  });
});
