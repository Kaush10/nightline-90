import { describe, expect, it, vi } from 'vitest';
import { parseStation, Radio } from '../src/audio/radio';
import manifest from '../public/audio/radio/manifest.json';
import { SCORES, SECTION, STEPS, type Score, type SynthId } from '../src/audio/scores';
import { compose, loudness, RATE } from '../src/audio/synth';

describe('the station', () => {
  it('retires the worker and switches off when the last track cannot be transferred', async () => {
    const lifetime = new AbortController(), terminate = vi.fn();
    vi.stubGlobal('fetch', async () => Response.json({ tracks: [{ id: 'one', title: 'One', synth: 'lake-effect' }] }));
    vi.stubGlobal('Worker', class {
      terminate = terminate;
      onmessageerror?: () => void;
      postMessage() { this.onmessageerror?.(); }
    });
    try {
      const radio = new Radio('/', null, lifetime.signal);
      await radio.connect({} as AudioContext, {} as AudioNode);
      expect(terminate).toHaveBeenCalledOnce();
      expect(radio.on).toBe(false);
    } finally {
      lifetime.abort();
      vi.unstubAllGlobals();
    }
  });

  it('leaves the radio off when power is cut during a skip waiting for the station', async () => {
    vi.stubGlobal('fetch', async () => Response.json(manifest));
    try {
      const radio = new Radio('/', null, new AbortController().signal);
      const skip = radio.step(1);
      radio.power(false);
      await skip;
      expect(radio.on).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('plays a dropped-in recording and a score side by side, in the order the manifest lists them', () => {
    const station = parseStation({ station: 'Pirate 90', tracks: [
      { id: 'one', title: 'One', artist: 'A', file: 'one.mp3' }, { id: 'two', title: 'Two', synth: 'lake-effect' },
    ] });
    expect(station.name).toBe('Pirate 90');
    expect(station.tracks).toEqual([
      { id: 'one', title: 'One', artist: 'A', source: { file: 'one.mp3' }, loops: 1 },
      { id: 'two', title: 'Two', artist: '', source: { synth: 'lake-effect' }, loops: 3 },
    ]);
  });

  it('leaves out entries it cannot play and keeps the rest', () => {
    const { tracks } = parseStation({ tracks: [{ id: 'x', title: 'No source' }, { title: 'No id', file: 'a.mp3' }, { id: 'y', title: 'Unknown score', synth: 'polka' }, { id: 'z', title: 'Good', file: 'z.mp3' }, { id: 'z', title: 'Twice', file: 'z.mp3' }] });
    expect(tracks.map((t) => t.title)).toEqual(['Good']);
  });

  it('falls back to its own six tracks when the manifest is missing or empty', () => {
    for (const raw of [null, 'nope', {}, { tracks: [] }]) expect(parseStation(raw).tracks).toHaveLength(6);
  });

  it('ships a manifest in which every entry plays', () => {
    const { tracks } = parseStation(manifest), recordings = Object.keys(import.meta.glob('../public/audio/radio/*.mp3'));
    expect(tracks).toHaveLength(manifest.tracks.length);
    for (const { source } of tracks) if ('file' in source) expect(recordings).toContain(`../public/audio/radio/${source.file}`);
  });
});

describe('the scores', () => {
  const scores: Record<string, Score> = SCORES;

  it('measures loudness the way broadcasters do', () => {
    // The reference tone of ITU-R BS.1770: a full-scale 997 Hz sine in one channel reads -3.01 LUFS.
    const left = Float32Array.from({ length: RATE * 2 }, (_, i) => Math.sin(2 * Math.PI * 997 * i / RATE));
    expect(loudness({ left, right: new Float32Array(left.length) })).toBeCloseTo(-3.01, 1);
  });

  it.each(Object.keys(SCORES))('%s sits at station level, keeps its headroom and loops without a click', (id) => {
    const { left, right } = compose(id as SynthId), peak = (a: Float32Array) => a.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
    expect(left.length / RATE).toBeGreaterThan(45);
    expect(loudness({ left, right })).toBeGreaterThan(-16);
    expect(loudness({ left, right })).toBeLessThan(-14);
    // 3 dB of room below full scale, for the crossfade and whatever the road is doing.
    expect(Math.max(peak(left), peak(right))).toBeLessThan(.707);
    // The jump from the last sample to the first is no bigger than the steps either side of it.
    const nearby = Array.from({ length: 200 }, (_, i) => Math.abs(left[left.length - 200 + i]! - left[left.length - 201 + i]!));
    expect(Math.abs(left[0]! - left.at(-1)!)).toBeLessThan(Math.max(.02, 2 * Math.max(...nearby)));
  });

  it.each(Object.entries(scores))('%s never drops out: no three seconds fall more than 5 dB under the whole', (id) => {
    const tape = compose(id as SynthId), whole = loudness(tape), window = 3 * RATE;
    for (let from = 0; from + window <= tape.left.length; from += window) {
      expect(loudness({ left: tape.left.subarray(from, from + window), right: tape.right.subarray(from, from + window) }), `${id} at ${from / RATE} s`).toBeGreaterThan(whole - 5);
    }
  });

  it.each(Object.entries(scores))('%s is written in whole bars, over chords and a tune that fit its eight-bar phrase', (_, { chords, bass, comp, arp, kick, snare, hat, pad, lead }) => {
    for (const bar of [...bass.line, ...comp?.line ?? [], ...arp?.line ?? [], ...kick.line, ...snare.line, ...hat.line, ...pad.gate ? [pad.gate] : []]) expect(bar).toHaveLength(STEPS);
    expect(chords).toHaveLength(2 * SECTION);
    for (const [bar, step] of lead.notes) expect(bar < 2 * SECTION && step < STEPS).toBe(true);
  });
});
