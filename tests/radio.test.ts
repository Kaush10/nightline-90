import { describe, expect, it } from 'vitest';
import { parseStation } from '../src/audio/radio';
import manifest from '../public/audio/radio/manifest.json';
import { compose, LOUDNESS, RATE, SCORES, type SynthId } from '../src/audio/synth';

describe('the station', () => {
  it('plays a dropped-in recording and a score side by side, in the order the manifest lists them', () => {
    const station = parseStation({ station: 'Pirate 90', tracks: [
      { id: 'one', title: 'One', artist: 'A', file: 'one.mp3' }, { id: 'two', title: 'Two', synth: 'lake-effect' },
    ] });
    expect(station.name).toBe('Pirate 90');
    expect(station.tracks).toEqual([
      { id: 'one', title: 'One', artist: 'A', source: { file: 'one.mp3' }, loops: 1 },
      { id: 'two', title: 'Two', artist: '', source: { synth: 'lake-effect' }, loops: 4 },
    ]);
  });

  it('leaves out entries it cannot play and keeps the rest', () => {
    const { tracks } = parseStation({ tracks: [{ id: 'x', title: 'No source' }, { title: 'No id', file: 'a.mp3' }, { id: 'y', title: 'Unknown score', synth: 'polka' }, { id: 'z', title: 'Good', file: 'z.mp3' }, { id: 'z', title: 'Twice', file: 'z.mp3' }] });
    expect(tracks.map((t) => t.title)).toEqual(['Good']);
  });

  it('falls back to its own four tracks when the manifest is missing or empty', () => {
    for (const raw of [null, 'nope', {}, { tracks: [] }]) expect(parseStation(raw).tracks).toHaveLength(4);
  });

  it('ships a manifest in which every entry plays', () => {
    const { tracks } = parseStation(manifest), recordings = Object.keys(import.meta.glob('../public/audio/radio/*.mp3'));
    expect(tracks).toHaveLength(manifest.tracks.length);
    for (const { source } of tracks) if ('file' in source) expect(recordings).toContain(`../public/audio/radio/${source.file}`);
  });
});

describe('the scores', () => {
  it.each(Object.keys(SCORES) as SynthId[])('%s is level, never clips and loops without a click', (id) => {
    const { left, right } = compose(id), rms = (a: Float32Array) => Math.sqrt(a.reduce((sum, x) => sum + x * x, 0) / a.length);
    expect(left.length / RATE).toBeGreaterThan(20);
    expect(Math.hypot(rms(left), rms(right)) / Math.SQRT2).toBeCloseTo(LOUDNESS, 3);
    expect(left.reduce((most, x) => Math.max(most, Math.abs(x)), 0)).toBeLessThan(1);
    // The jump from the last sample to the first is no bigger than the steps either side of it.
    const nearby = Array.from({ length: 200 }, (_, i) => Math.abs(left[left.length - 200 + i]! - left[left.length - 201 + i]!));
    expect(Math.abs(left[0]! - left.at(-1)!)).toBeLessThan(Math.max(.02, 2 * Math.max(...nearby)));
  });
});
