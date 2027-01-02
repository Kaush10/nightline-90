import type { Saved } from '../ui/settings';

export interface Host {
  readonly saved: Saved;
  readonly signal: AbortSignal;
  refresh(): void;
  mute(on: boolean): void;
  hold(on: boolean): void;
}

export interface Deals {
  readonly double?: () => void;
  readonly revive?: () => void;
}

export interface Ads {
  interlude(run: number): Promise<void>;
  offer(run: number, deals: Deals): void;
}

export interface PlatformAdapter {
  loaded(): void;
  playing(on: boolean): void;
  readonly ads?: Ads;
}

export type Connect = (host: Host) => PlatformAdapter;

export const standalone: Connect = () => ({ loaded() {}, playing() {} });
