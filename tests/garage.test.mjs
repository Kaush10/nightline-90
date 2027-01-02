import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Cars } from '../src/render/cars';
import { carKit, rims } from '../src/render/garage';
import { loadKit } from '../src/render/glb';
import { Slot } from '../src/render/slot';
import { CARS } from '../src/sim/cars';

afterEach(() => vi.unstubAllGlobals());

it('builds every car from its own file into buffers that any other car can take over', async () => {
  vi.stubGlobal('fetch', async (url) => new Response(readFileSync(url)));
  const kits = await Promise.all(CARS.map(async ({ id }) => carKit(await loadKit(`public/models/cars/${id}.glb`), id)));
  for (const part of ['body', 'cabin', 'whole']) {
    const sizes = kits.map((kit) => [kit[part].mesh.index.byteLength, ...kit[part].mesh.attributes.map(({ array }) => array.byteLength)].join());
    expect(new Set(sizes).size, part).toBe(1);
  }
  const slot = new Slot(kits[0].body), { index } = slot.parts.shell;
  slot.fill(kits[1].body);
  expect(slot.parts.shell.index).toBe(index);
  expect(slot.parts.shell.index.array).toBe(kits[1].body.mesh.index);
  expect(Object.keys(rims()).length).toBeGreaterThan(4);
});

describe('cars on demand', () => {
  const kitOf = (car) => ({ car });
  const settle = () => new Promise((done) => setTimeout(done));

  it('hands over the first car at once and fetches another only when it is asked for', async () => {
    const fetch = vi.fn(async (car) => kitOf(car)), first = kitOf('gt90'), use = vi.fn();
    const cars = new Cars('gt90', first, {}, fetch);
    cars.bring('gt90', use);
    expect(use).toHaveBeenCalledWith(first);
    expect(fetch).not.toHaveBeenCalled();

    cars.bring('kinzie', use);
    cars.bring('kinzie', use);
    await settle();
    expect(fetch).toHaveBeenCalledOnce();
    expect(use).toHaveBeenCalledTimes(3);
    cars.bring('kinzie', use);
    expect(use).toHaveBeenCalledTimes(4);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('says so when a car is lost on the way, and fetches it again the next time', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(kitOf('kinzie'));
    const cars = new Cars('gt90', kitOf('gt90'), {}, fetch), use = vi.fn();
    cars.lost = vi.fn();
    cars.bring('kinzie', use);
    await settle();
    expect(cars.lost).toHaveBeenCalledOnce();
    expect(use).not.toHaveBeenCalled();
    cars.bring('kinzie', use);
    await settle();
    expect(use).toHaveBeenCalledOnce();
  });
});
