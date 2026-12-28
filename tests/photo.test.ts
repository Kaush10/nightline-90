import { expect, it } from 'vitest';
import { photoName } from '../src/ui/photo';
import { DISTRICTS } from '../src/world/corridor';

it('names a photo after the car and the district it was taken in', () => {
  const names = DISTRICTS.map(({ start }) => photoName('gt90', { s: start + 100, d: 0 }));
  expect(names).toContain('nightline-90-gt90-loop.png');
  expect(new Set(names).size).toBe(DISTRICTS.length);
  for (const name of names) expect(name).toMatch(/^nightline-90-gt90-[a-z]+\.png$/);
  expect(photoName('zephyr', { s: DISTRICTS[0]!.start + 100, d: 0 })).toBe('nightline-90-zephyr-addams.png');
});
