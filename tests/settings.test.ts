import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadSaved } from '../src/ui/settings';

const stored = (text: string | null) => vi.stubGlobal('localStorage', { getItem: () => text });
afterEach(() => vi.unstubAllGlobals());

describe('saved settings', () => {
  it('keeps the good fields of a damaged save and drops the rest', () => {
    stored(JSON.stringify({ quality: 9, camera: 'cockpit', car: 'kspec', accent: 'plaid', volume: 4, music: 0.2, metric: true, best: { score: 'lots' } }));
    expect(loadSaved(5)).toEqual({ quality: null, native4K: false, camera: 'cockpit', car: 'kspec', accent: 'magenta', paint: 'graphite', volume: 0.8, music: 0.2, metric: true, best: null });
  });

  it('retains the best score when its ghost recording is truncated', () => {
    const score = { score: 3200, combo: 6, topMph: 145, miles: 4 };
    stored(JSON.stringify({ best: { ...score, replay: { car: 'gt90', speed: 44, path: [100, 925, 0, 540, 925] } } }));
    expect(loadSaved(5).best).toEqual({ ...score, replay: undefined });
  });

  it('falls back to the fastback when the saved car is not one of ours', () => {
    stored(JSON.stringify({ car: 'hovercraft' }));
    expect(loadSaved(5).car).toBe('gt90');
  });

  it('starts fresh when storage is blocked or unreadable', () => {
    const fresh = (stored(null), loadSaved(5));
    stored('{oops');
    expect(loadSaved(5)).toEqual(fresh);
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied'); } });
    expect(loadSaved(5)).toEqual(fresh);
  });
});
