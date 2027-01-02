import { element, h } from '../ui/dom';
import type { Ads, Deals, Host } from './adapter';

export interface Network {
  ready(): boolean;
  breaks(run: number): boolean;
  revives(run: number): boolean;
  midgame(): Promise<unknown>;
  rewarded(): Promise<boolean>;
}

const WORDS: Record<keyof Deals, string> = { revive: 'Revive', double: '2× credits' };

export function sell(network: Network, { hold }: Host): Ads {
  const box = h('div', { id: 'offers', style: 'display:contents' });
  const during = async (ad: () => Promise<unknown>): Promise<boolean> => {
    hold(true);
    try {
      return await ad() === true;
    } catch {
      return false;
    } finally {
      hold(false);
    }
  };
  const close = () => {
    box.remove();
    element('#results .slab').focus({ preventScroll: true });
  };
  return {
    async interlude(run) {
      if (run > 1 && network.ready() && network.breaks(run)) await during(network.midgame);
    },
    offer(run, { double, revive }) {
      box.replaceChildren();
      box.remove();
      if (!network.ready()) return;
      const deals: Deals = { revive: network.revives(run) ? revive : undefined, double };
      for (const name of ['revive', 'double'] as const) {
        const deal = deals[name];
        if (!deal) continue;
        box.append(h('button', { class: 'card', text: `🎬 ${WORDS[name]}`, onclick: async () => {
          const earned = await during(network.rewarded);
          close();
          if (earned) deal();
        } }));
      }
      if (box.childElementCount) element('#results .rest').before(box);
    },
  };
}
