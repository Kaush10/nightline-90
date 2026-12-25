import type { BufferGeometry, Matrix4, TypedArray } from 'three';
import type { CarId } from '../sim/cars';
import type { RimId } from './garage';
import type { TrackTable } from '../world/track';
import type { SceneryData } from './sceneData';

/** A light source on a model, in the model's own frame: metres right, up and forward. */
export interface Emitter {
  readonly kind: string;
  readonly right: number;
  readonly up: number;
  readonly fwd: number;
  /** How many lamps this marker stands for after merging close neighbours. */
  readonly count: number;
  /** Direction the lamp shines, or null for all round. */
  readonly facing: { readonly right: number; readonly fwd: number } | null;
}

export interface Part {
  readonly geometry: BufferGeometry | null;
  readonly matrix: Matrix4;
  readonly extras: Record<string, unknown>;
}

export interface Model {
  readonly name: string;
  readonly lod0: BufferGeometry;
  readonly lod1: BufferGeometry | null;
  /** Bend segments report their authored length, everything else 1. */
  readonly length: number;
  readonly emitters: readonly Emitter[];
  readonly parts: ReadonlyMap<string, Part>;
}

export function need(kit: ReadonlyMap<string, Model>, name: string): Model {
  const model = kit.get(name);
  if (!model) throw new Error(`Asset "${name}" is missing from its kit`);
  return model;
}

export const mapValues = <K extends string, A, B>(from: Readonly<Record<K, A>>, to: (value: A, key: K) => B) =>
  Object.fromEntries(Object.entries<A>(from).map(([key, value]) => [key, to(value, key as K)])) as Record<K, B>;

export interface MeshData {
  index: TypedArray | null;
  attributes: { name: string; array: TypedArray; itemSize: number; normalized: boolean }[];
}

interface PackedPart {
  geometry: MeshData | null;
  matrix: number[];
  extras: Part['extras'];
}

export interface KitData {
  track: TrackTable;
  wheels: { name: string; matrix: number[] }[];
  scene: SceneryData;
  skyline: MeshData;
  road: MeshData;
  ramp: MeshData;
  upper: MeshData;
  noise: Uint8Array;
  aggregate: Uint8Array;
  drops: Uint8Array;
  models: (Pick<Model, 'name' | 'length' | 'emitters'> & {
    lod0: MeshData; lod1: MeshData | null; parts: [string, PackedPart][];
  })[];
  /** Body and panes of every car, its outline for the ghost, and the four wheels of every set. */
  shells: Record<CarId, [MeshData, MeshData]>;
  outlines: Record<CarId, MeshData>;
  rims: Record<RimId, MeshData[]>;
}
