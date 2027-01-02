import type { PlatformAdapter } from './adapter';

export function openScript(src: string): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  document.head.append(Object.assign(document.createElement('script'), {
    src, onload: () => resolve(), onerror: () => reject(new Error(`${src} did not load`)),
  }));
  return promise;
}

export function report<Sdk>(ready: Promise<Sdk | undefined>, { loaded, start, stop }: Record<'loaded' | 'start' | 'stop', (sdk: Sdk) => void>): Pick<PlatformAdapter, 'loaded' | 'playing'> {
  const tell = (event: (sdk: Sdk) => void) => void ready.then((sdk) => sdk && event(sdk)).catch(() => {});
  let on = false;
  return {
    loaded: () => tell(loaded),
    playing(now) {
      if (now === on) return;
      on = now;
      tell(on ? start : stop);
    },
  };
}
