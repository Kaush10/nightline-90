import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadSaved } from '../src/ui/settings';

const stored = (text: string | null) => vi.stubGlobal('localStorage', { getItem: () => text });
afterEach(() => vi.unstubAllGlobals());

describe('saved settings', () => {
  it('keeps the good fields of a damaged save and drops the rest', () => {
    stored(JSON.stringify({ quality: 9, camera: 'cockpit', car: 'kspec', accent: 'plaid', volume: 4, music: 0.2, metric: true, best: { score: 'lots' } }));
    expect(loadSaved(5)).toEqual({ quality: null, camera: 'cockpit', car: 'kspec', accent: 'magenta', paint: 'graphite', volume: 0.8, music: 0.2, metric: true, best: null });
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
