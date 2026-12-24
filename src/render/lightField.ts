import { DynamicDrawUsage, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, BufferAttribute, type Mesh } from 'three';
import { plainMesh, shader } from './shaders';
import type { Ribbon } from './stream';

/** Floats per light: position + half width, colour + halo (negative adds a rain cone), road foot + facing. */
export const LIGHT_STRIDE = 12;
const OMNI = -9;
/** Room for everything that moves: vehicles, trains, jets and the player. */
const MOVING = 1500;

export type Rgb = readonly [number, number, number];

/** How each kind of lamp shows up as a glow and in the wet road. */
export interface LightLook { readonly color: Rgb; readonly halo: number; readonly cone?: boolean; readonly width: number }
export const LIGHT_LOOKS: Readonly<Record<string, LightLook>> = {
  sodium: { color: [13, 6.6, 2.0], halo: 6.4, cone: true, width: 0.75 },
  led: { color: [9, 7.6, 5.6], halo: 5.4, cone: true, width: 0.6 },
  head: { color: [8.5, 9.6, 11.5], halo: 2.3, width: 0.16 },
  tail: { color: [5.2, 0.14, 0.10], halo: 0.95, width: 0.26 },
  turn_l: { color: [6.4, 2.5, 0.16], halo: 0.95, width: 0.14 },
  turn_r: { color: [6.4, 2.5, 0.16], halo: 0.95, width: 0.14 },
  marker: { color: [3.4, 1.35, 0.12], halo: 0.42, width: 0.07 },
  white: { color: [7, 8, 9.5], halo: 2.6, width: 0.3 },
  red: { color: [6, 0.18, 0.12], halo: 2.2, width: 0.3 },
  blue: { color: [0.25, 0.9, 7], halo: 1.8, width: 0.3 },
  green: { color: [0.2, 5, 1.4], halo: 1.8, width: 0.3 },
  strobe: { color: [16, 17, 20], halo: 5, width: 0.5 },
  cyan: { color: [0.2, 2.6, 3.4], halo: 1.4, width: 0.5 },
  magenta: { color: [3.4, 0.2, 1.7], halo: 1.4, width: 0.5 },
  warm: { color: [2.6, 1.6, 0.8], halo: 1.8, width: 0.6 },
};

/** Write one light record. Shared by baked scenery and moving vehicles so both look alike. */
export function writeLight(
  out: Float32Array, i: number, x: number, y: number, z: number, footX: number, footY: number, footZ: number,
  width: number, r: number, g: number, b: number, halo: number, facing: number | null,
): void {
  const o = i * LIGHT_STRIDE;
  out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = width;
  out[o + 4] = r; out[o + 5] = g; out[o + 6] = b; out[o + 7] = halo;
  out[o + 8] = footX; out[o + 9] = footY; out[o + 10] = footZ; out[o + 11] = facing ?? OMNI;
}

/** Every light in view in one buffer, drawn twice: once as glows, once as streaks on the wet road. */
export class LightField {
  readonly halos: Mesh;
  readonly pillars: Mesh;
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly geometries: InstancedBufferGeometry[];
  private fixed = 0;
  private stale = true;

  constructor(private readonly ribbon: Ribbon, window: number) {
    this.buffer = new InstancedInterleavedBuffer(new Float32Array((ribbon.capacity(window) + MOVING) * LIGHT_STRIDE), LIGHT_STRIDE, 1);
    this.buffer.setUsage(DynamicDrawUsage);
    const quad = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];
    const strip: number[] = [], stripIndex: number[] = [], segments = 10;
    for (let i = 0; i <= segments; i++) strip.push(-1, (i / segments) ** 1.6, 0, 1, (i / segments) ** 1.6, 0);
    for (let i = 0; i < segments; i++) stripIndex.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    this.geometries = [this.build(quad, [0, 1, 2, 0, 2, 3]), this.build(strip, stripIndex)];
    this.halos = plainMesh(this.geometries[0]!, shader({ vert: 'lights', blend: 'add', depthWrite: false }), 60);
    this.pillars = plainMesh(this.geometries[1]!, shader({ vert: 'lights', blend: 'wet', depthTest: false, defines: { PILLAR: 1 }, doubleSided: true }), 40);
  }

  get data(): Float32Array {
    return this.buffer.array as Float32Array;
  }

  /** Swap in the fixed lights for a new window of road. */
  setWindow(from: number, to: number): void {
    this.fixed = this.ribbon.copy(from, to, this.data);
    this.stale = true;
  }

  /** First free slot for this frame's moving lights. */
  get start(): number {
    return this.fixed;
  }

  end(count: number): void {
    for (const g of this.geometries) g.instanceCount = count;
    const from = this.stale ? 0 : this.fixed;
    this.stale = false;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(from * LIGHT_STRIDE, (count - from) * LIGHT_STRIDE);
    this.buffer.needsUpdate = true;
  }

  private build(vertices: number[], index: number[]): InstancedBufferGeometry {
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3));
    g.setIndex(index);
    ['iPos', 'iColor', 'iFoot'].forEach((name, k) => g.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, k * 4)));
    return g;
  }
}
