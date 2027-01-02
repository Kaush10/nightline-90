import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newCareer } from '../src/career/career';
import { connect as connectAccount } from '../src/cloud';
import type { Host } from '../src/platform/adapter';
import { standalone } from '../src/platform/adapter';
import { crazygames, type CrazySdk } from '../src/platform/crazygames';
import { poki, type PokiSdk } from '../src/platform/poki';
import { web } from '../src/platform/web';
import { KEY, loadSaved, store } from '../src/ui/settings';

const sheet = vi.hoisted(() => ({ offers: [] as { text: string; onclick: () => Promise<void> }[] }));
vi.mock('../src/cloud', () => ({ connect: vi.fn() }));
vi.mock('../src/ui/dom', () => {
  const held: typeof sheet.offers = [];
  const box = {
    append: (offer: (typeof held)[number]) => held.push(offer), replaceChildren: () => { held.length = 0; }, remove: () => { sheet.offers = []; },
    get childElementCount() { return held.length; },
  };
  return {
    h: (tag: string, props: object) => tag === 'div' ? box : props,
    element: () => ({ focus() {}, before: () => { sheet.offers = [...held]; } }),
  };
});

const settle = () => new Promise((done) => setTimeout(done));
const offered = () => sheet.offers.map(({ text }) => text);

function host() {
  const log: string[] = [], saved = loadSaved(5), lifetime = new AbortController();
  return {
    log, saved, signal: lifetime.signal, stop: () => lifetime.abort(), refresh: vi.fn(),
    mute: (on: boolean) => void log.push(on ? 'mute' : 'unmute'), hold: (on: boolean) => void log.push(on ? 'hold' : 'let go'),
  };
}

type Ending = 'finished' | 'adblock' | 'unfilled' | 'adCooldown';

function crazy({ log }: { log: string[] }, { environment = 'crazygames', blocked = false, ending = 'finished' as Ending, cloud = {} as Record<string, string> } = {}) {
  let settingsChanged = () => {}, signedIn = () => {};
  const settings = { muteAudio: false }, play = { ending };
  const sdk: CrazySdk = {
    environment: environment as CrazySdk['environment'],
    init: async () => void log.push('init'),
    game: {
      settings, addSettingsChangeListener: (then) => { settingsChanged = then; },
      loadingStart: () => log.push('loading'), loadingStop: () => log.push('loaded'), gameplayStart: () => log.push('start'), gameplayStop: () => log.push('stop'),
    },
    ad: {
      hasAdblock: async () => blocked,
      requestAd(type, { adStarted, adFinished, adError }) {
        log.push(type);
        if (play.ending !== 'finished') return adError({ code: play.ending });
        adStarted();
        adFinished();
      },
    },
    data: { getItem: (key) => cloud[key] ?? null, setItem: (key, value) => { cloud[key] = value; } },
    user: { addAuthListener: (then) => { signedIn = then; } },
  };
  return {
    sdk, play, cloud, signIn: () => signedIn(),
    setMuted(on: boolean) {
      settings.muteAudio = on;
      settingsChanged();
    },
  };
}

function pokiSdk({ log }: { log: string[] }, { init = async () => {}, watched = true } = {}): PokiSdk {
  return {
    init, gameLoadingFinished: () => log.push('loaded'), gameplayStart: () => log.push('start'), gameplayStop: () => log.push('stop'),
    async commercialBreak(before) {
      log.push('commercial');
      before();
    },
    async rewardedBreak({ onStart }) {
      log.push('rewarded');
      if (watched) onStart();
      return watched;
    },
  };
}

const progress = (credits: number) => JSON.stringify({ version: 2, car: 'gt90', paint: 'factory', wheels: 'factory', glow: 'none', accent: 'magenta', best: null, career: { ...newCareer(), credits } });
const gone = () => Promise.reject(new Error('net::ERR_BLOCKED_BY_CLIENT'));
const deals = () => ({ revive: vi.fn(), double: vi.fn() });

beforeEach(() => {
  sheet.offers = [];
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
});
afterEach(() => void vi.unstubAllGlobals());

it('keeps the account on the web build and brings no ads', () => {
  const here = host(), adapter = web(here);
  expect(connectAccount).toHaveBeenCalledWith(here.saved, here.refresh, here.signal);
  expect(adapter.ads).toBeUndefined();
});

it('runs CrazyGames Basic and itch.io on their own, with no account, no ads and nothing to report to', () => {
  vi.mocked(connectAccount).mockClear();
  const here = host(), adapter = standalone(here);
  adapter.loaded();
  adapter.playing(true);
  adapter.playing(false);
  expect(adapter.ads).toBeUndefined();
  expect(connectAccount).not.toHaveBeenCalled();
  expect(here.log).toEqual([]);
});

describe('CrazyGames', () => {
  const join = async (options?: Parameters<typeof crazy>[1], here = host()) => {
    const portal = crazy(here, options), adapter = crazygames(here, async () => portal.sdk);
    await settle();
    here.log.length = 0;
    return { ...portal, here, adapter, ads: adapter.ads! };
  };

  it('reports loading and play once each, in order, however late the SDK arrives', async () => {
    const here = host(), { sdk } = crazy(here), { promise, resolve } = Promise.withResolvers<CrazySdk>(), adapter = crazygames(here, () => promise);
    adapter.loaded();
    for (const on of [false, true, true, false, false, true]) adapter.playing(on);
    await settle();
    expect(here.log).toEqual([]);
    resolve(sdk);
    await settle();
    expect(here.log.filter((entry) => entry !== 'unmute')).toEqual(['init', 'loading', 'loaded', 'start', 'stop', 'start']);
  });

  it('follows the mute button of the portal, and goes back to it after an ad', async () => {
    const { here: { log }, setMuted, ads } = await join();
    setMuted(true);
    setMuted(false);
    expect(log).toEqual(['mute', 'unmute']);
    setMuted(true);
    log.length = 0;
    await ads.interlude(2);
    expect(log).toEqual(['hold', 'midgame', 'mute', 'mute', 'let go']);
  });

  it('shows no ad on the first retry, and never puts one on the screen that offered a revive', async () => {
    const { here: { log }, ads } = await join();
    for (let run = 1; run <= 6; run++) {
      const { revive, double } = deals();
      ads.offer(run, { revive, double });
      log.length = 0;
      const revivable = offered().includes('🎬 Revive');
      await ads.interlude(run);
      expect(log.includes('midgame'), `run ${run}`).toBe(run > 1 && !revivable);
      expect(offered()).toContain('🎬 2× credits');
    }
  });

  it('pays for a watched ad and takes the offers away', async () => {
    const { here: { log }, ads } = await join(), { revive, double } = deals();
    ads.offer(1, { revive, double });
    await sheet.offers[0]!.onclick();
    expect(log).toEqual(['hold', 'rewarded', 'mute', 'unmute', 'let go']);
    expect([revive.mock.calls.length, double.mock.calls.length]).toEqual([1, 0]);
    expect(offered()).toEqual([]);
  });

  it.each(['unfilled', 'adCooldown', 'adblock'] as const)('pays nothing and lets the driver go on after an ad ends with %s', async (ending) => {
    const { here: { log }, ads } = await join({ ending }), { revive, double } = deals();
    ads.offer(1, { revive, double });
    await sheet.offers[1]!.onclick();
    await ads.interlude(2);
    expect(log.slice(0, 4)).toEqual(['hold', 'rewarded', 'unmute', 'let go']);
    expect([revive, double].some((deal) => deal.mock.calls.length)).toBe(false);
    ads.offer(3, { revive, double });
    expect(offered().length).toBe(ending === 'adblock' ? 0 : 2);
  });

  it('takes the cloud save over the one on this device, and sends each later change', async () => {
    const { here: { saved, refresh }, cloud } = await join({ cloud: { [KEY]: progress(4200) } });
    expect(saved.career.credits).toBe(4200);
    expect(refresh).toHaveBeenCalledOnce();
    saved.career.credits = 5000;
    store(saved);
    expect(JSON.parse(cloud[KEY]!).career.credits).toBe(5000);
  });

  it('sends the progress of an old player up to an empty cloud, and reads it again when they sign in', async () => {
    const here = host();
    here.saved.career.credits = 900;
    const { cloud, signIn } = await join({}, here);
    expect(JSON.parse(cloud[KEY]!).career.credits).toBe(900);
    cloud[KEY] = progress(7000);
    signIn();
    expect(here.saved.career.credits).toBe(7000);
  });

  it('plays on with the local save when the cloud one cannot be read', async () => {
    const here = host();
    here.saved.career.credits = 900;
    const { adapter } = await join({ cloud: { [KEY]: '{' } }, here);
    adapter.playing(true);
    await settle();
    expect(here.saved.career.credits).toBe(900);
    expect(here.log).toEqual(['start']);
  });
});

describe('Poki', () => {
  const join = async (options?: Parameters<typeof pokiSdk>[1]) => {
    const here = host(), adapter = poki(here, async () => pokiSdk(here, options));
    await settle();
    return { ...here, ads: adapter.ads!, adapter };
  };

  it('reports the end of loading, then play from the first input to each stop, and never twice running', async () => {
    const { log, adapter } = await join();
    adapter.loaded();
    for (const on of [false, false, true, true, false, false, true, false]) adapter.playing(on);
    await settle();
    expect(log).toEqual(['loaded', 'start', 'stop', 'start', 'stop']);
  });

  it('hands every retry after the first to Poki, which decides what to show', async () => {
    const { log, ads } = await join();
    await ads.interlude(1);
    expect(log).toEqual([]);
    await ads.interlude(2);
    await ads.interlude(3);
    expect(log).toEqual([...Array(2)].flatMap(() => ['hold', 'commercial', 'mute', 'unmute', 'let go']));
  });

  it('pays only for an ad that was watched', async () => {
    for (const watched of [true, false]) {
      const { ads } = await join({ watched }), { revive, double } = deals();
      ads.offer(1, { revive, double });
      expect(offered()).toEqual(['🎬 Revive', '🎬 2× credits']);
      await sheet.offers[1]!.onclick();
      expect([revive.mock.calls.length, double.mock.calls.length]).toEqual([0, Number(watched)]);
      expect(offered()).toEqual([]);
    }
  });

  it('offers only what the run has left to give', async () => {
    const { ads } = await join();
    ads.offer(1, { double: vi.fn() });
    expect(offered()).toEqual(['🎬 2× credits']);
    ads.offer(2, {});
    expect(offered()).toEqual([]);
  });
});

describe('with the ads blocked', () => {
  const quiet = async (connect: (here: Host) => ReturnType<typeof poki>) => {
    const here = host(), adapter = connect(here);
    adapter.loaded();
    adapter.playing(true);
    await settle();
    adapter.ads!.offer(1, deals());
    await adapter.ads!.interlude(2);
    return here.log;
  };

  it.each([
    ['CrazyGames', (here: Host) => crazygames(here, gone)],
    ['Poki', (here: Host) => poki(here, gone)],
  ])('plays as it would alone when the %s script never loads', async (_, connect) => {
    expect(await quiet(connect)).toEqual([]);
    expect(offered()).toEqual([]);
  });

  it('asks nothing of the CrazyGames SDK on a site it does not serve', async () => {
    expect(await quiet((here) => crazygames(here, async () => crazy(here as ReturnType<typeof host>, { environment: 'disabled' }).sdk))).toEqual(['init']);
    expect(offered()).toEqual([]);
  });

  it('still reports play, and offers nothing, behind an ad blocker', async () => {
    const reported = await quiet((here) => crazygames(here, async () => crazy(here as ReturnType<typeof host>, { blocked: true }).sdk));
    expect(reported.filter((entry) => entry !== 'unmute')).toEqual(['init', 'loading', 'loaded', 'start']);
    expect(await quiet((here) => poki(here, async () => pokiSdk(here as ReturnType<typeof host>, { init: gone })))).toEqual(['loaded', 'start']);
    expect(offered()).toEqual([]);
  });
});
