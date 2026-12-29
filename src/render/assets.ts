import type { BufferGeometry, Matrix4, TypedArray } from 'three';
import type { CarId } from '../sim/cars';
import type { RivalId } from '../sim/rivals';
import type { RimId, WheelId } from './garage';
import type { TrackTable } from '../world/track';
import type { SceneryData } from './sceneData';
import type { Store } from './slot';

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

/**
 * What the engine has to know about one car besides its shape, in the car's own frame. Measurements are typed arrays
 * because a plain array comes out of the worker boxed, and reading one where matrices are read boxes every matrix too.
 */
export interface Fittings {
  /** Wheel centres, in the order of `WHEELS`. */
  readonly hubs: readonly Float64Array[];
  readonly lamps: readonly Emitter[];
  readonly steering: Float64Array;
  readonly wipers: readonly { readonly matrix: Float64Array; readonly reach: number; readonly sweep: number }[];
  /** The driver's eye, the hood camera, the middle of the instruments, and the glass: bottom left, bottom right, top left. */
  readonly eye: Float64Array;
  readonly bonnet: Float64Array;
  readonly dials: Float64Array;
  readonly glass: readonly [Float64Array, Float64Array, Float64Array];
}

export interface CarData {
  readonly bodies: Record<CarId, Store<'shell' | 'panes' | 'outline'>>;
  readonly cabins: Record<CarId, Store<'cabin' | 'steering' | 'wiper_l' | 'wiper_r'>>;
  readonly rims: Record<RimId, Store<WheelId>>;
  /** Each rival's car on its wheels, in one piece. */
  readonly rivals: Record<RivalId, Store<'car'>>;
  readonly fittings: Record<CarId, Fittings>;
}

export interface KitData {
  track: TrackTable;
  cars: CarData;
  scene: SceneryData;
  skyline: MeshData;
  road: MeshData & { rowStarts: Uint32Array };
  ramp: MeshData;
  upper: MeshData;
  noise: Uint8Array;
  aggregate: Uint8Array;
  drops: Uint8Array;
  models: (Pick<Model, 'name' | 'length' | 'emitters'> & {
    lod0: MeshData; lod1: MeshData | null; parts: [string, PackedPart][];
  })[];
}
