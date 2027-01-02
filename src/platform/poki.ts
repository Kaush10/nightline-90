import type { Host, PlatformAdapter } from './adapter';
import { sell } from './ads';
import { openScript, report } from './sdk';

// https://developers.poki.com/guide/sdk-html5
export interface PokiSdk {
  init(): Promise<void>;
  gameLoadingFinished(): void;
  gameplayStart(): void;
  gameplayStop(): void;
  commercialBreak(before: () => void): Promise<void>;
  rewardedBreak(options: { onStart(): void }): Promise<boolean>;
}

const open = async (): Promise<PokiSdk> => {
  await openScript('https://game-cdn.poki.com/scripts/v2/poki-sdk.js');
  return (globalThis as unknown as { PokiSDK: PokiSdk }).PokiSDK;
};

export function poki(host: Host, load = open): PlatformAdapter {
  const { mute } = host;
  let sdk: PokiSdk | undefined;
  const ready = load().then(async (found) => {
    await found.init().then(() => { sdk = found; }, () => {});
    return found;
  }).catch(() => undefined);
  const silent = async <T>(ad: Promise<T>) => {
    try {
      return await ad;
    } finally {
      mute(false);
    }
  };
  return {
    ...report(ready, { loaded: (sdk) => sdk.gameLoadingFinished(), start: (sdk) => sdk.gameplayStart(), stop: (sdk) => sdk.gameplayStop() }),
    ads: sell({
      ready: () => !!sdk,
      breaks: () => true,
      revives: () => true,
      midgame: () => silent(sdk!.commercialBreak(() => mute(true))),
      rewarded: () => silent(sdk!.rewardedBreak({ onStart: () => mute(true) })),
    }, host),
  };
}
