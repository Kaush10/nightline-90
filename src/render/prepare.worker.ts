import type { BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Track } from '../world/track';
import type { CarId } from '../sim/cars';
import { need, type CarKit, type KitData, type MeshData } from './assets';
import { scenery } from './bake';
import { cityKit } from './cityKit';
import { barrelLamp, fleetKit, lightBar, trailerTrim } from './fleetKit';
import { carKit, rims } from './garage';
import { loadKit } from './glb';
import { materialIndex } from './materials';
import { horizon } from './horizon';
import { aggregateTexture, drops, noiseTexture } from './noise';
import { RoadMesh } from './roadMesh';
import { shoreKit } from './shoreKit';

function mesh(g: BufferGeometry): MeshData {
  return {
    index: g.index?.array ?? null,
    attributes: Object.entries(g.attributes).map(([name, { array, itemSize, normalized }]) => ({ name, array, itemSize, normalized })),
  };
}

export interface Goods {
  world: KitData;
  car: CarKit;
}

export interface Order {
  readonly make: keyof Goods;
  readonly base: string;
  readonly car: CarId;
}

const prepareCar = async ({ base, car }: Order): Promise<CarKit> => carKit(await loadKit(`${base}cars/${car}.glb`), car);

async function prepare(order: Order): Promise<KitData> {
  const { base } = order;
  const [car, traffic, architecture, highway] = await Promise.all([
    prepareCar(order), loadKit(base + 'traffic.glb'), loadKit(base + 'architecture.glb'), loadKit(base + 'highway.glb'),
  ]);
  const all = new Map([...cityKit(), ...shoreKit(), ...fleetKit(), ...traffic, ...architecture, ...highway]);
  const semi = need(all, 'semi'), barrel = need(all, 'barrel'), suv = need(all, 'suv'), bar = lightBar();
  all.set('semi', { ...semi, lod0: mergeGeometries([semi.lod0, trailerTrim().lod0]) });
  all.set('barrel', { ...barrel, lod0: mergeGeometries([barrel.lod0, barrelLamp().lod0]) });
  // Its red and blue lamps are wired to the signals, so the amber ones stay out of it, and their lenses light with the brakes.
  const brake = materialIndex.get('lamp_brake')!, amber = [materialIndex.get('lamp_turn_l')!, materialIndex.get('lamp_turn_r')!];
  const rewired = (g: BufferGeometry) => {
    const mats = g.getAttribute('aMat').clone();
    for (let i = 0; i < mats.count; i++) if (amber.includes(mats.getX(i))) mats.setX(i, brake);
    return g.clone().setAttribute('aMat', mats);
  };
  all.set('patrol', {
    ...suv, name: 'patrol', lod0: mergeGeometries([rewired(suv.lod0), bar.lod0]), lod1: suv.lod1 && mergeGeometries([rewired(suv.lod1), bar.lod0]),
    emitters: [...suv.emitters.filter(({ kind }) => !kind.startsWith('turn')), ...bar.emitters],
  });
  const track = new Track();
  const { scene, field } = scenery(track, all);
  const road = new RoadMesh(track, field);
  return {
    track: track.table, car, rims: rims(), scene, skyline: mesh(horizon(track)),
    road: { ...mesh(road.geometry), rowStarts: road.rowStarts }, ramp: mesh(road.ramp), upper: mesh(road.upper),
    noise: noiseTexture(), aggregate: aggregateTexture(), drops: drops(),
    models: [...all.values()].map(({ name, length, emitters, lod0, lod1, parts }) => ({
      name, length, emitters, lod0: mesh(lod0), lod1: lod1 && mesh(lod1),
      parts: [...parts].map(([key, p]) => [key, { matrix: p.matrix.elements, extras: p.extras, geometry: p.geometry && mesh(p.geometry) }]),
    })),
  };
}

// Transfer shared vertex stores just once. No builders survive the handoff.
function collect(value: unknown, buffers: Set<Transferable>): void {
  if (ArrayBuffer.isView(value)) buffers.add(value.buffer as ArrayBuffer);
  else if (value && typeof value === 'object') for (const part of Object.values(value)) collect(part, buffers);
}

onmessage = async ({ data }: MessageEvent<Order>) => {
  try {
    const kit = await (data.make === 'world' ? prepare(data) : prepareCar(data));
    const buffers = new Set<Transferable>();
    collect(kit, buffers);
    postMessage(kit, { transfer: [...buffers] });
  } catch (error) {
    postMessage(error instanceof Error ? error : new Error(String(error)));
  }
};
