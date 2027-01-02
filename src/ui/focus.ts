import type { Move } from './input';

export interface Box { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number }

const SLACK = 4;
const DRIFT = 3;
const apart = (from: number, to: number, start: number, end: number) => Math.max(0, start - to, from - end);

export function reach(from: Box, to: Box, way: Move): number {
  const ahead = { up: from.top - to.bottom, down: to.top - from.bottom, left: from.left - to.right, right: to.left - from.right }[way];
  const aside = way === 'up' || way === 'down' ? apart(from.left, from.right, to.left, to.right) : apart(from.top, from.bottom, to.top, to.bottom);
  const lean = Math.abs(from.left - to.left) + Math.abs(from.top - to.top);
  return ahead < -SLACK ? Infinity : ahead + DRIFT * aside + lean / 1000;
}

export function nextFocus(screen: HTMLElement, from: Element | null, way: Move): HTMLElement | undefined {
  const group = from instanceof HTMLInputElement && (way === 'left' || way === 'right') ? from.name : undefined;
  const open = [...screen.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button:enabled, input:enabled')].filter((node) =>
    node !== from && node.getClientRects().length && (node.type !== 'radio' || (node as HTMLInputElement).checked || node.name === group));
  if (!from || !screen.contains(from)) return open[0];
  const start = from.getBoundingClientRect();
  const [best] = open.map((node) => ({ node, far: reach(start, node.getBoundingClientRect(), way) })).sort((a, b) => a.far - b.far);
  return best && best.far < Infinity ? best.node : undefined;
}
