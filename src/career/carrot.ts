import { type CarId, PARTS } from '../sim/cars';
import { RIVALS } from '../sim/rivals';
import { DISTRICTS } from '../world/corridor';
import { type Career, hasBeaten, isOpen, nextStage, offer, stagesOf, starsOf } from './career';
import { gateOf } from './challenges';
import { type Shelf, SHELVES, type Style, wareOf } from './shop';

export type Carrot =
  | { readonly kind: 'credits'; readonly short: number; readonly name: string }
  | { readonly kind: 'stars'; readonly short: number; readonly name: string }
  | { readonly kind: 'rival'; readonly name: string };

const KIND: Record<Shelf, string> = { car: '', paint: ' paint', wheels: ' wheels', glow: ' glow', accent: ' dash' };
const RUNS_PER_STAR = 1, RUNS_PER_RIVAL = 2, LEAST_PAY = 100;

function forSale(career: Career, car: CarId): { readonly tab: Shelf | 'parts'; readonly name: string; readonly price: number }[] {
  const parts = PARTS.flatMap(({ id, name }) => {
    const price = nextStage(career, car, id);
    return price === null ? [] : [{ tab: 'parts' as const, name: `stage ${stagesOf(career, car)[id] + 1} ${name.toLowerCase()}`, price }];
  });
  const wares = (Object.keys(SHELVES) as Shelf[]).flatMap((shelf) => Object.keys(SHELVES[shelf]).flatMap((key) => {
    const id = key as Style[typeof shelf], state = offer(career, shelf, id), { name, price } = wareOf(shelf, id);
    return state === 'ready' || state === 'credits' ? [{ tab: shelf, name: `${name}${KIND[shelf]}`, price }] : [];
  }));
  return [...parts, ...wares];
}

export const upgradeReady = (career: Career, car: CarId): Shelf | 'parts' | undefined => forSale(career, car).find(({ price }) => price <= career.credits)?.tab;

export function carrotOf(career: Career, car: CarId, pay: number): Carrot | undefined {
  const near: { readonly carrot: Carrot; readonly runs: number }[] = [];
  const [ware] = forSale(career, car).filter(({ price }) => price > career.credits).sort((a, b) => a.price - b.price);
  if (ware) {
    const short = ware.price - career.credits;
    near.push({ carrot: { kind: 'credits', short, name: ware.name }, runs: short / Math.max(pay, LEAST_PAY) });
  }
  const shut = DISTRICTS.find(({ id }) => !isOpen(career, { district: id }));
  if (shut) {
    const short = gateOf(shut.id) - starsOf(career);
    near.push({ carrot: { kind: 'stars', short, name: shut.short }, runs: short * RUNS_PER_STAR });
  }
  const rival = RIVALS.find((r) => isOpen(career, r) && !hasBeaten(career, r.id));
  if (rival) near.push({ carrot: { kind: 'rival', name: rival.name }, runs: RUNS_PER_RIVAL });
  return near.sort((a, b) => a.runs - b.runs)[0]?.carrot;
}
