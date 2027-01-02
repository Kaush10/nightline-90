import { BufferAttribute, BufferGeometry, Matrix4, type TypedArray } from 'three';
import type { CarId } from '../sim/cars';
import type { MeshData, Model } from './assets';
import { Cars } from './cars';
import type { Goods, Order } from './prepare.worker';
import { shared } from './shaders';
import { tile } from './tiles';

async function inWorker<K extends keyof Goods>(make: K, car: CarId, signal: AbortSignal): Promise<Goods[K]> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./prepare.worker.ts', import.meta.url), { type: 'module' });
  const { promise, resolve, reject } = Promise.withResolvers<Goods[K]>();
  const cancel = () => reject(signal.reason);
  try {
    signal.addEventListener('abort', cancel);
    worker.onmessage = ({ data }: MessageEvent<Goods[K] | Error>) => data instanceof Error ? reject(data) : resolve(data);
    worker.onerror = e => reject(new Error(e.message));
    worker.onmessageerror = () => reject(new Error('The scene could not be transferred'));
    worker.postMessage({ make, car, base: new URL(`${import.meta.env.BASE_URL}models/`, document.baseURI).href } satisfies Order);
    return await promise;
  } finally {
    signal.removeEventListener('abort', cancel);
    worker.terminate();
  }
}

export async function loadModels(car: CarId, signal: AbortSignal) {
  const kit = await inWorker('world', car, signal);
  // Parts that share vertices share one upload.
  const attributes = new Map<TypedArray, BufferAttribute>();
  function mesh(data: MeshData): BufferGeometry {
    const g = new BufferGeometry();
    if (data.index) g.setIndex(new BufferAttribute(data.index, 1));
    for (const { name, array, itemSize, normalized } of data.attributes) {
      let attribute = attributes.get(array);
      if (!attribute) {
        attribute = new BufferAttribute(array, itemSize, normalized);
        attributes.set(array, attribute);
      }
      g.setAttribute(name, attribute);
    }
    return g;
  }
  const models = new Map<string, Model>();
  for (const { name, length, emitters, lod0, lod1, parts } of kit.models) {
    models.set(name, { name, length, emitters, lod0: mesh(lod0), lod1: lod1 && mesh(lod1),
      parts: new Map(parts.map(([key, p]) => [key, { extras: p.extras, matrix: new Matrix4().fromArray(p.matrix), geometry: p.geometry && mesh(p.geometry) }])) });
  }
  Object.assign(shared, {
    uNoise: { value: tile(kit.noise) }, uAggregate: { value: tile(kit.aggregate) }, uDrops: { value: tile(kit.drops, false) },
  });
  return {
    track: kit.track, cars: new Cars(car, kit.car, kit.rims, (id) => inWorker('car', id, signal)), models, scene: kit.scene, skyline: mesh(kit.skyline),
    road: { geometry: mesh(kit.road), rowStarts: kit.road.rowStarts }, ramp: mesh(kit.ramp), upper: mesh(kit.upper),
  };
}
