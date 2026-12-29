import { InstancedBufferGeometry, InterleavedBufferAttribute, BufferAttribute, type Mesh } from 'three';
import { plainMesh, shader } from './shaders';
import type { Track } from '../world/track';
import type { SceneryData } from './sceneData';
import { InstanceStream, Ribbon } from './stream';
import { LIGHT_STRIDE } from './lightRecord';

/** Room for everything that moves: vehicles, trains, jets, the skyways' traffic and the player. */
const MOVING = 2400;
export const TUNNEL_RANGE = 520;

/** Every light in view in one buffer, drawn twice: once as glows, once as streaks on the wet road. */
export class LightField {
  readonly halos: Mesh;
  readonly pillars: Mesh;
  private readonly buffer: InstanceStream;
  private readonly geometries: InstancedBufferGeometry[];
  private fixed = 0;
  private stale = true;

  private readonly street: Ribbon;
  private readonly tunnel: Ribbon;

  constructor(track: Track, scene: SceneryData, window: number) {
    this.street = new Ribbon(track, LIGHT_STRIDE, scene.lights);
    this.tunnel = new Ribbon(track, LIGHT_STRIDE, scene.tunnel);
    const capacity = this.street.capacity(window) + this.tunnel.capacity(2 * TUNNEL_RANGE) + MOVING;
    this.buffer = new InstanceStream(new Float32Array(capacity * LIGHT_STRIDE), LIGHT_STRIDE);
    const quad = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];
    // The footprint is a trapezoid. Perspective interpolation supplies the distance along it.
    const strip = [-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0];
    const indices = [0, 1, 2, 0, 2, 3];
    this.geometries = [this.build(quad, indices), this.build(strip, indices)];
    this.halos = plainMesh(this.geometries[0]!, shader({ vert: 'lights', blend: 'add', depthWrite: false }), 60);
    // Keep additive blending while entering the opaque render list at order -100 so pillars render first into the streaks target.
    const pillarMat = shader({ vert: 'lights', blend: 'add', depthTest: false, defines: { PILLAR: 1 }, doubleSided: true });
    pillarMat.transparent = false;
    this.pillars = plainMesh(this.geometries[1]!, pillarMat, -100);
  }

  get data(): Float32Array {
    return this.buffer.array as Float32Array;
  }

  /** Swap in the fixed lights for a new window of road. */
  setWindow(from: number, to: number, at: number, upper: boolean): void {
    this.fixed = this.street.copy(from, to, this.data);
    // The streak target has no depth test. Never project underground lights through the upper road.
    if (!upper) this.fixed += this.tunnel.copy(Math.max(from, at - TUNNEL_RANGE), Math.min(to, at + TUNNEL_RANGE), this.data, this.fixed);
    this.stale = true;
  }

  /** First free slot for this frame's moving lights. */
  get start(): number {
    return this.fixed;
  }

  end(count: number): void {
    for (let i = 0; i < this.geometries.length; i++) this.geometries[i]!.instanceCount = count;
    const from = this.stale ? 0 : this.fixed;
    this.stale = false;
    this.buffer.upload(count, from);
  }

  private build(vertices: number[], index: number[]): InstancedBufferGeometry {
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3));
    g.setIndex(index);
    ['iPos', 'iColor', 'iFoot'].forEach((name, k) => g.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, k * 4)));
    return g;
  }
}
