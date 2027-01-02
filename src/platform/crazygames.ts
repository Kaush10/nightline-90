import { KEY, onStore, progressOf, takeProgress } from '../ui/settings';
import type { Host, PlatformAdapter } from './adapter';
import { sell } from './ads';
import { openScript, report } from './sdk';

// https://docs.crazygames.com/sdk/intro/
export interface CrazySdk {
  readonly environment: 'local' | 'crazygames' | 'disabled';
  init(): Promise<void>;
  readonly game: {
    readonly settings: { readonly muteAudio: boolean };
    addSettingsChangeListener(listener: () => void): void;
    loadingStart(): void;
    loadingStop(): void;
    gameplayStart(): void;
    gameplayStop(): void;
  };
  readonly ad: {
    hasAdblock(): Promise<boolean>;
    requestAd(type: 'midgame' | 'rewarded', callbacks: {
      adStarted(): void; adFinished(): void; adError(error: { readonly code: string }): void;
    }): void;
  };
  readonly data: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  readonly user: { addAuthListener(listener: () => void): void };
}

const open = async (): Promise<CrazySdk> => {
  await openScript('https://sdk.crazygames.com/crazygames-sdk-v3.js');
  return (globalThis as unknown as { CrazyGames: { SDK: CrazySdk } }).CrazyGames.SDK;
};

export function crazygames(host: Host, load = open): PlatformAdapter {
  const { saved, signal, refresh, mute } = host;
  let sdk: CrazySdk | undefined, blocked = true, showing = false;

  const sound = () => mute(showing || sdk!.game.settings.muteAudio);
  const push = () => {
    const progress = progressOf(saved);
    if (progress) sdk!.data.setItem(KEY, JSON.stringify(progress));
  };
  const sync = () => {
    const cloud = sdk!.data.getItem(KEY);
    if (!cloud) return push();
    takeProgress(saved, JSON.parse(cloud));
    refresh();
  };
  const quietly = (act: () => void) => () => {
    try {
      act();
    } catch {}
  };
  const ready = load().then(async (found) => {
    await found.init();
    if (found.environment === 'disabled' || signal.aborted) return;
    sdk = found;
    found.game.loadingStart();
    sound();
    found.game.addSettingsChangeListener(sound);
    quietly(sync)();
    onStore(quietly(push));
    found.user.addAuthListener(quietly(sync));
    found.ad.hasAdblock().then((on) => { blocked = on; }, () => {});
    return found;
  }).catch(() => undefined);

  const show = (type: 'midgame' | 'rewarded') => new Promise<boolean>((done) => {
    const end = (watched: boolean) => {
      showing = false;
      sound();
      done(watched);
    };
    sdk!.ad.requestAd(type, {
      adStarted() {
        showing = true;
        sound();
      },
      adFinished: () => end(true),
      adError({ code }) {
        blocked ||= code === 'adblock' || code === 'adsDisabled';
        end(false);
      },
    });
  });

  return {
    ...report(ready, { loaded: ({ game }) => game.loadingStop(), start: ({ game }) => game.gameplayStart(), stop: ({ game }) => game.gameplayStop() }),
    // https://docs.crazygames.com/requirements/ads/
    ads: sell({
      ready: () => !blocked,
      breaks: (run) => run % 2 === 0,
      revives: (run) => run % 2 === 1,
      midgame: () => show('midgame'),
      rewarded: () => show('rewarded'),
    }, host),
  };
}
