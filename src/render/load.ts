import { BufferAttribute, BufferGeometry, Matrix4, type TypedArray } from 'three';
import type { KitData, MeshData, Model } from './assets';
import { shared } from './shaders';
import { tile } from './tiles';

/** Build the fixed world in a short-lived heap. The page owns only the completed buffers. */
export async function loadModels() {
  const worker = new Worker(new URL('./prepare.worker.ts', import.meta.url), { type: 'module' });
  const kit = await new Promise<KitData>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<KitData | Error>) => data instanceof Error ? reject(data) : resolve(data);
    worker.onerror = e => reject(new Error(e.message));
    worker.onmessageerror = () => reject(new Error('The scene could not be transferred'));
    worker.postMessage(new URL(`${import.meta.env.BASE_URL}models/`, document.baseURI).href);
  }).finally(() => worker.terminate());
  // The two GT glazing passes share vertices. Keep one GPU upload per store.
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
  const { gt90, kspec, interceptor } = kit.shells;
  Object.assign(shared, {
    uNoise: { value: tile(kit.noise) }, uAggregate: { value: tile(kit.aggregate) }, uDrops: { value: tile(kit.drops, false) },
  });
  return {
    track: kit.track, wheels: kit.wheels, models, scene: kit.scene, skyline: mesh(kit.skyline), road: mesh(kit.road), ramp: mesh(kit.ramp), upper: mesh(kit.upper),
    shells: { gt90: gt90.map(mesh), kspec: kspec.map(mesh), interceptor: interceptor.map(mesh) },
    outlines: { gt90: mesh(kit.outlines.gt90), kspec: mesh(kit.outlines.kspec), interceptor: mesh(kit.outlines.interceptor) },
  };
}
