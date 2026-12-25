import { type BufferGeometry, EdgesGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Track } from '../world/track';
import { need, type KitData, type MeshData } from './assets';
import { scenery } from './bake';
import { cityKit, skyline } from './cityKit';
import { fleetKit, trailerTrim } from './fleetKit';
import { garage } from './garage';
import { loadKit } from './glb';
import { aggregateTexture, drops, noiseTexture } from './noise';
import { RoadMesh } from './roadMesh';
import { shoreKit } from './shoreKit';

function mesh(g: BufferGeometry): MeshData {
  return {
    index: g.index?.array ?? null,
    attributes: Object.entries(g.attributes).map(([name, { array, itemSize, normalized }]) => ({ name, array, itemSize, normalized })),
  };
}

async function prepare(base: string): Promise<KitData> {
  const [player, traffic, architecture, highway] = await Promise.all([
    loadKit(base + 'player.glb'), loadKit(base + 'traffic.glb'), loadKit(base + 'architecture.glb'), loadKit(base + 'highway.glb'),
  ]);
  const { gt90, kspec, interceptor } = garage(player);
  const all = new Map([...cityKit(), ...shoreKit(), ...fleetKit(), ...player, ...traffic, ...architecture, ...highway]);
  // Only the wheel pivots from the original chassis survive the garage.
  const wheels = [];
  for (const [name, part] of need(player, 'gt90').parts) {
    if (part.geometry) wheels.push({ name, matrix: part.matrix.elements });
  }
  all.delete('gt90');
  const semi = need(all, 'semi');
  all.set('semi', { ...semi, lod0: mergeGeometries([semi.lod0, trailerTrim().lod0]) });
  const track = new Track();
  const { scene, field } = scenery(track, all);
  const road = new RoadMesh(track, field);
  const edges = (shell: readonly BufferGeometry[]) => mesh(new EdgesGeometry(shell.at(-1)!, 32));
  return {
    track: track.table, wheels, scene, skyline: mesh(skyline(track)), road: mesh(road.geometry), ramp: mesh(road.ramp), upper: mesh(road.upper),
    noise: noiseTexture(), aggregate: aggregateTexture(), drops: drops(),
    models: [...all.values()].map(({ name, length, emitters, lod0, lod1, parts }) => ({
      name, length, emitters, lod0: mesh(lod0), lod1: lod1 && mesh(lod1),
      parts: [...parts].map(([key, p]) => [key, { matrix: p.matrix.elements, extras: p.extras, geometry: p.geometry && mesh(p.geometry) }]),
    })),
    shells: { gt90: gt90.map(mesh), kspec: kspec.map(mesh), interceptor: interceptor.map(mesh) },
    outlines: { gt90: edges(gt90), kspec: edges(kspec), interceptor: edges(interceptor) },
  };
}

// Transfer shared vertex stores just once. No builders survive the handoff.
function collect(value: unknown, buffers: Set<Transferable>): void {
  if (ArrayBuffer.isView(value)) buffers.add(value.buffer as ArrayBuffer);
  else if (value && typeof value === 'object') for (const part of Object.values(value)) collect(part, buffers);
}

onmessage = async ({ data }: MessageEvent<string>) => {
  try {
    const kit = await prepare(data);
    const buffers = new Set<Transferable>();
    collect(kit, buffers);
    postMessage(kit, { transfer: [...buffers] });
  } catch (error) {
    postMessage(error instanceof Error ? error : new Error(String(error)));
  }
};
