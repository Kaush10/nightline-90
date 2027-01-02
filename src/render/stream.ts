import { DynamicDrawUsage, InstancedInterleavedBuffer, type PerspectiveCamera, Vector3 } from 'three';
import type { RibbonData } from './sceneData';
import type { Track } from '../world/track';

// Signed distances to the side planes. A sphere intersecting either plane
// stays in the batch. Vertical tests would miss tower crowns and lamp masts.
export class View {
  readonly eye = new Vector3();
  readonly forward = new Vector3();
  readonly right = new Vector3();

  set(camera: PerspectiveCamera): void {
    const p = camera.position, e = camera.matrixWorld.elements;
    this.eye.set(p.x, p.y, p.z);
    const tan = 1 / camera.projectionMatrix.elements[0]!;
    const cos = 1 / Math.sqrt(1 + tan * tan), fc = -tan * cos;
    this.forward.set(e[8]! * fc, e[9]! * fc, e[10]! * fc);
    this.right.set(e[0]! * cos, e[1]! * cos, e[2]! * cos);
  }

  outside(x: number, y: number, z: number, radius: number): boolean {
    const { eye, forward: f, right: r } = this;
    x -= eye.x; y -= eye.y; z -= eye.z;
    return Math.abs(x * r.x + y * r.y + z * r.z) > x * f.x + y * f.y + z * f.z + radius;
  }
}

function noopSort<T>(this: T[]): T[] {
  return this;
}

/** Each stream uploads one contiguous range. Three clears the list after each upload. */
export class InstanceStream extends InstancedInterleavedBuffer {
  private readonly range = { start: 0, count: 0 };

  // Each upload replaces the entire active interval. Keep its single slot
  // alive when the renderer acknowledges it, including on the first draw.
  override clearUpdateRanges(): void {
    this.range.count = 0;
  }

  constructor(data: Float32Array, stride: number) {
    super(data, stride, 1);
    this.setUsage(DynamicDrawUsage);
    this.updateRanges.push(this.range);
    // A single update range is already sorted; skip V8's per-call TimSort allocation in WebGLAttributes.
    this.updateRanges.sort = noopSort;
  }

  upload(end: number, start = 0): void {
    if (start === end) return;
    this.range.start = start * this.stride;
    this.range.count = (end - start) * this.stride;
    this.needsUpdate = true;
  }
}

/**
 * Fixed-size records sorted by distance along the loop. The visible window is always one run (two at the
 * seam), so moving it is a plain copy into a GPU buffer with nothing allocated.
 */
export class Ribbon {
  readonly count: number;
  private readonly keys: Float64Array;
  readonly data: Float32Array;

  constructor(private readonly track: Track, readonly stride: number, { keys, data }: RibbonData) {
    this.count = keys.length;
    this.keys = keys;
    this.data = data;
  }

  copy(from: number, to: number, out: Float32Array, offset = 0): number {
    const L = this.track.length;
    const a = this.track.wrap(from), b = a + (to - from);
    let written = this.span(a, Math.min(b, L), out, offset);
    if (b > L) written += this.span(0, b - L, out, offset + written);
    return written;
  }

  copyVisible(from: number, to: number, out: Float32Array, view: View, base: number): number {
    const L = this.track.length;
    const a = this.track.wrap(from), b = a + (to - from);
    let written = this.spanVisible(a, Math.min(b, L), out, 0, view, base);
    if (b > L) written += this.spanVisible(0, b - L, out, written, view, base);
    return written;
  }

  capacity(length: number): number {
    let most = 0;
    for (let i = 0, j = 0; i < this.count; i++) {
      while (j < i + this.count && this.keys[j % this.count]! + (j >= this.count ? this.track.length : 0) < this.keys[i]! + length) j++;
      most = Math.max(most, j - i);
    }
    return Math.min(this.count, most + 1);
  }

  private span(from: number, to: number, out: Float32Array, offset: number): number {
    const a = this.lowerBound(from), b = this.lowerBound(to);
    if (a < b) out.set(this.data.subarray(a * this.stride, b * this.stride), offset * this.stride);
    return b - a;
  }

  private spanVisible(from: number, to: number, out: Float32Array, offset: number, view: View, base: number): number {
    const a = this.lowerBound(from), b = this.lowerBound(to);
    if (a >= b) return 0;
    const src = this.data, stride = this.stride;
    const { eye, forward: f, right: r } = view;
    const ex = eye.x, ey = eye.y, ez = eye.z, fx = f.x, fy = f.y, fz = f.z, rx = r.x, ry = r.y, rz = r.z;
    let dst = offset * stride, written = 0;
    for (let i = a, j = a * stride; i < b; i++, j += stride) {
      const dx = src[j]! - ex, dy = src[j + 1]! - ey, dz = src[j + 2]! - ez;
      const travel = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
      if (Math.abs(dx * rx + dy * ry + dz * rz) > dx * fx + dy * fy + dz * fz + base + .10 * travel) continue;
      for (let k = 0; k < stride; k++) out[dst + k] = src[j + k]!;
      dst += stride;
      written++;
    }
    return written;
  }

  private lowerBound(s: number): number {
    let lo = 0, hi = this.count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.keys[mid]! < s) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
}
