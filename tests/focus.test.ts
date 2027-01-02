import { expect, it } from 'vitest';
import { type Box, reach } from '../src/ui/focus';

const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, right: left + width, bottom: top + height });
const back = box(0, 0, 40, 40), tab = box(200, 60, 100, 40), slider = box(100, 120, 300, 40), lower = box(100, 180, 300, 40);

it('goes to the nearest control on the side that was pushed', () => {
  expect(reach(back, tab, 'down')).toBeLessThan(Infinity);
  expect(reach(slider, tab, 'down')).toBe(Infinity);
  expect(reach(slider, tab, 'up')).toBeLessThan(reach(slider, back, 'up'));
  expect(reach(tab, slider, 'down')).toBeLessThan(reach(tab, lower, 'down'));
  expect(reach(slider, lower, 'left')).toBe(Infinity);
});
