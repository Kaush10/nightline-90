import { BufferAttribute, BufferGeometry, DynamicDrawUsage } from 'three';
import { mapValues, type MeshData } from './assets';

/** One vertex store drawn in parts: a body and its glass, or a cabin and what moves inside it. */
export interface Store<P extends string = string> {
  readonly mesh: MeshData;
  /** Where each part's triangles start in the index, and how many entries it has. */
  readonly ranges: Readonly<Record<P, readonly [start: number, count: number]>>;
}

/** Lay several geometries end to end, padded so that every store in the list takes up the same room. */
export function stores<K extends string, P extends string>(sets: Readonly<Record<K, Readonly<Record<P, BufferGeometry>>>>): Record<K, Store<P>> {
  const all = Object.values<Readonly<Record<P, BufferGeometry>>>(sets).map((set) => Object.values<BufferGeometry>(set));
  const room = (size: (g: BufferGeometry) => number) => Math.max(...all.map((set) => set.reduce((sum, g) => sum + size(g), 0)));
  const vertices = room((g) => g.getAttribute('position').count), indices = room((g) => g.index!.count);
  return mapValues(sets, (set) => {
    const parts = Object.entries<BufferGeometry>(set) as [P, BufferGeometry][];
    const index = new (vertices > 65535 ? Uint32Array : Uint16Array)(indices);
    const attributes = Object.entries(parts[0]![1].attributes).map(([name, { array, itemSize, normalized }]) => ({
      name, itemSize, normalized, array: new (array.constructor as Float32ArrayConstructor)(vertices * itemSize),
    }));
    const ranges = {} as Record<P, [number, number]>;
    let base = 0, cursor = 0;
    for (const [part, g] of parts) {
      for (const { name, itemSize, array } of attributes) array.set(g.getAttribute(name).array, base * itemSize);
      const from = g.index!.array;
      for (let i = 0; i < from.length; i++) index[cursor + i] = from[i]! + base;
      ranges[part] = [cursor, from.length];
      cursor += from.length;
      base += g.getAttribute('position').count;
    }
    return { mesh: { index, attributes }, ranges };
  });
}

/** Room on the GPU for one model out of several. A change refills the same buffers, so only what is on show takes up memory. */
export class Slot<K extends string, P extends string> {
  readonly parts: Readonly<Record<P, BufferGeometry>>;
  private readonly attributes: readonly BufferAttribute[];
  private readonly index: BufferAttribute;

  constructor(private readonly sets: Readonly<Record<K, Store<P>>>, private holds: NoInfer<K>) {
    const { mesh, ranges } = sets[holds];
    this.index = new BufferAttribute(mesh.index!, 1).setUsage(DynamicDrawUsage);
    this.attributes = mesh.attributes.map(({ array, itemSize, normalized }) => new BufferAttribute(array, itemSize, normalized).setUsage(DynamicDrawUsage));
    this.parts = mapValues(ranges, ([start, count]) => {
      const g = new BufferGeometry().setIndex(this.index);
      mesh.attributes.forEach(({ name }, i) => g.setAttribute(name, this.attributes[i]!));
      g.setDrawRange(start, count);
      return g;
    });
  }

  fill(key: K): void {
    if (key === this.holds) return;
    this.holds = key;
    const { mesh, ranges } = this.sets[key];
    this.index.array = mesh.index!;
    this.index.needsUpdate = true;
    this.attributes.forEach((attribute, i) => {
      attribute.array = mesh.attributes[i]!.array;
      attribute.needsUpdate = true;
    });
    for (const part in ranges) {
      const [start, count] = ranges[part];
      this.parts[part].setDrawRange(start, count);
    }
  }
}
