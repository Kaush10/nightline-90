import { expect, it } from 'vitest';
import { buy, newCareer, repFor } from '../src/career/career';
import { carrotOf, upgradeReady } from '../src/career/carrot';
import { CHALLENGES } from '../src/career/challenges';
import { SHELVES } from '../src/career/shop';
import { CARS, PARTS, STAGES } from '../src/sim/cars';
import { RIVALS } from '../src/sim/rivals';

it('points at the nearest thing to save for when it is less than a run away', () => {
  const career = { ...newCareer(), credits: 380, rep: 500, owned: ['wheels:split', 'wheels:sixer', 'accent:cyan', 'accent:amber', 'paint:lake', 'paint:ember'] };
  expect(carrotOf(career, 'gt90', 500)).toEqual({ kind: 'credits', short: 120, name: 'stage 1 turbo' });
  expect(carrotOf({ ...career, owned: [] }, 'gt90', 500)).toEqual({ kind: 'credits', short: 20, name: 'Lake blue paint' });
});

it('points at the next district when a star is closer than the credits', () => {
  expect(carrotOf({ ...newCareer(), credits: 900, rep: 600 }, 'gt90', 500)).toEqual({ kind: 'stars', short: 1, name: 'Kennedy' });
});

it('points at the next rival on an open road when both of those are further off', () => {
  const career = { ...newCareer(), credits: 0, rep: 600, stars: { 'first-shift': 1 } };
  expect(carrotOf(career, 'gt90', 50)).toEqual({ kind: 'stars', short: 2, name: 'Jane Byrne' });
  expect(carrotOf({ ...career, stars: { 'first-shift': 3 } }, 'gt90', 50)).toEqual({ kind: 'rival', name: 'Exact Change' });
  expect(carrotOf({ ...career, stars: { 'first-shift': 3 }, rivals: ['exactchange'] }, 'gt90', 50)).toEqual({ kind: 'rival', name: 'Red-Eye' });
});

it('has nothing to dangle in front of a driver who has it all', () => {
  const career = {
    ...newCareer(), credits: 1e6, rep: repFor(30), rivals: RIVALS.map(({ id }) => id), stars: Object.fromEntries(CHALLENGES.map(({ id }) => [id, 3])),
    stages: Object.fromEntries(CARS.map(({ id }) => [id, Object.fromEntries(PARTS.map((part) => [part.id, STAGES]))])),
    owned: Object.entries(SHELVES).flatMap(([shelf, wares]) => Object.keys(wares).map((id) => `${shelf}:${id}`)),
  } as ReturnType<typeof newCareer>;
  expect(carrotOf(career, 'gt90', 500)).toBeUndefined();
  expect(upgradeReady(career, 'gt90')).toBeUndefined();
});

it('points at the first shelf with something to buy, and only while there is one', () => {
  const career = { ...newCareer(), credits: 299 };
  expect(upgradeReady(career, 'gt90')).toBeUndefined();
  career.credits = 300;
  expect(upgradeReady(career, 'gt90')).toBe('wheels');
  expect(buy(career, 'wheels', 'split')).toBe(true);
  expect(upgradeReady(career, 'gt90')).toBeUndefined();
});
