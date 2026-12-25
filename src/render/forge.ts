import { BufferAttribute, BufferGeometry } from 'three';
import type { Emitter, Model } from './assets';
import { materialIndex } from './materials';

export type Vec = readonly [x: number, y: number, z: number];
/** A closed outline seen from above, counter-clockwise, as [x, z] pairs. */
export type Outline = readonly (readonly [number, number])[];

/**
 * Models built in code, in the same form a kit file loads as: metres, x right, y up, forward along -z, texture
 * coordinates in metres. A kit that later brings a model of the same name takes its place.
 */
export class Forge {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly uv: number[] = [];
  private readonly mat: number[] = [];
  private readonly index: number[] = [];
  private readonly emitters: Emitter[] = [];
  private material = 0;

  use(name: string): this {
    this.material = materialIndex.get(name)!;
    return this;
  }

  /** Four corners, counter-clockwise from the front. `u` and `v` place the texture's origin at the first corner. */
  quad(a: Vec, b: Vec, c: Vec, d: Vec, u = 0, v = 0, wide?: number, tall?: number): this {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const n = 127 / Math.hypot(nx, ny, nz);
    nx = Math.round(nx * n); ny = Math.round(ny * n); nz = Math.round(nz * n);
    const w = wide ?? Math.hypot(ux, uy, uz), h = tall ?? Math.hypot(vx, vy, vz), at = this.mat.length;
    this.position.push(...a, ...b, ...c, ...d);
    this.uv.push(u, v, u + w, v, u + w, v + h, u, v + h);
    for (let i = 0; i < 4; i++) {
      this.normal.push(nx, ny, nz, 0);
      this.mat.push(this.material);
    }
    this.index.push(at, at + 1, at + 2, at, at + 2, at + 3);
    return this;
  }

  /** Axis-aligned block. `open` leaves out faces nobody can see: b bottom, t top, l left, r right, f front, k back. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, open = ''): this {
    if (!open.includes('k')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], x0, y0);
    if (!open.includes('f')) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], -x1, y0);
    if (!open.includes('r')) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], -z1, y0);
    if (!open.includes('l')) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], z0, y0);
    if (!open.includes('t')) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], x0, -z1);
    if (!open.includes('b')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], x0, z0);
    return this;
  }

  /** A straight member between two points, `wide` across and `deep` along its other axis. */
  beam(a: Vec, b: Vec, wide: number, deep = wide): this {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], n = Math.hypot(dx, dy, dz);
    const f: Vec = [dx / n, dy / n, dz / n], steep = Math.abs(f[1]) > 0.95;
    let r: Vec = steep ? [1, 0, 0] : [-f[2], 0, f[0]];
    const rn = Math.hypot(...r);
    r = [r[0] / rn, r[1] / rn, r[2] / rn];
    const u: Vec = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const at = (p: Vec, i: number, j: number): Vec => [0, 1, 2].map((k) => p[k]! + r[k]! * i * wide * 0.5 + u[k]! * j * deep * 0.5) as unknown as Vec;
    const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
    ring.forEach(([i, j], k) => {
      const [p, q] = ring[(k + 1) % 4]!;
      this.quad(at(a, p, q), at(a, i, j), at(b, i, j), at(b, p, q));
    });
    return this;
  }

  /** Walls between two outlines of equal length, one above the other. The texture runs round the wall and up it. */
  loft(low: Outline, y0: number, high: Outline, y1: number): this {
    let run = 0;
    low.forEach(([x, z], i) => {
      const j = (i + 1) % low.length, [x2, z2] = low[j]!, [x3, z3] = high[j]!, [x4, z4] = high[i]!, wide = Math.hypot(x2 - x, z2 - z);
      this.quad([x, y0, z], [x2, y0, z2], [x3, y1, z3], [x4, y1, z4], run, y0, wide, y1 - y0);
      run += wide;
    });
    return this;
  }

  /** A flat roof over a convex outline. */
  lid(outline: Outline, y: number): this {
    const [x0, z0] = outline[0]!;
    for (let i = 1; i + 1 < outline.length; i++) {
      const [x1, z1] = outline[i]!, [x2, z2] = outline[i + 1]!, at = this.mat.length;
      for (const [x, z] of [[x0, z0], [x1, z1], [x2, z2]] as const) {
        this.position.push(x, y, z);
        this.uv.push(x, z);
        this.normal.push(0, 127, 0, 0);
        this.mat.push(this.material);
      }
      this.index.push(at, at + 1, at + 2);
    }
    return this;
  }

  /** Upright extrusion with a roof. */
  prism(outline: Outline, y0: number, y1: number, roof = 'roof'): this {
    const wall = this.material;
    this.loft(outline, y0, outline, y1).use(roof).lid(outline, y1);
    this.material = wall;
    return this;
  }

  /** Skin between two convex cross-sections, [x, y] pairs counter-clockwise seen from the front, `za` ahead of `zb`. */
  skin(a: Outline, za: number, b: Outline, zb: number): this {
    a.forEach(([x, y], i) => {
      const j = (i + 1) % a.length, [x2, y2] = a[j]!, [x3, y3] = b[j]!, [x4, y4] = b[i]!;
      this.quad([x4, y4, zb], [x, y, za], [x2, y2, za], [x3, y3, zb], -zb, y4);
    });
    return this;
  }

  /** Close off a cross-section. `way` is 1 for a face looking forward, -1 for one looking back. */
  cap(outline: Outline, z: number, way: 1 | -1): this {
    const [x0, y0] = outline[0]!;
    for (let i = 1; i + 1 < outline.length; i++) {
      const [x1, y1] = outline[i]!, [x2, y2] = outline[i + 1]!, at = this.mat.length;
      for (const [x, y] of [[x0, y0], [x1, y1], [x2, y2]] as const) {
        this.position.push(x, y, z);
        this.uv.push(-x * way, y);
        this.normal.push(0, 0, -127 * way, 0);
        this.mat.push(this.material);
      }
      this.index.push(at, way > 0 ? at + 1 : at + 2, way > 0 ? at + 2 : at + 1);
    }
    return this;
  }

  /** Repeat a cross-section along the road for a bend segment. Open at both ends, and closed only if asked. */
  sweep(section: Outline, length: number, closed = false): this {
    const n = closed ? section.length : section.length - 1;
    for (let i = 0; i < n; i++) {
      const [x, y] = section[i]!, [x2, y2] = section[(i + 1) % section.length]!;
      this.quad([x, y, 0], [x, y, -length], [x2, y2, -length], [x2, y2, 0]);
    }
    return this;
  }

  /** A wheel or drum lying across the car, outer face included. */
  drum(x0: number, x1: number, y: number, z: number, radius: number, segments = 12): this {
    const rim = (i: number): readonly [number, number] => [y + Math.cos((i / segments) * Math.PI * 2) * radius, z + Math.sin((i / segments) * Math.PI * 2) * radius];
    for (let i = 0; i < segments; i++) {
      const [ya, za] = rim(i), [yb, zb] = rim(i + 1);
      this.quad([x0, ya, za], [x1, ya, za], [x1, yb, zb], [x0, yb, zb]);
      for (const x of [x0, x1]) {
        const at = this.mat.length;
        for (const [py, pz] of [[y, z], [ya, za], [yb, zb]] as const) {
          this.position.push(x, py, pz);
          this.uv.push(pz, py);
          this.normal.push(x === x1 ? 127 : -127, 0, 0, 0);
          this.mat.push(this.material);
        }
        this.index.push(at, at + 1, at + 2);
      }
    }
    return this;
  }

  /** A lamp. `facing` is the way it shines: 1 ahead, -1 back, 0 all round. */
  lamp(kind: string, right: number, up: number, fwd: number, facing: -1 | 0 | 1 = 0, count = 1): this {
    this.emitters.push({ kind, right, up, fwd, count, facing: facing ? { right: 0, fwd: facing } : null });
    return this;
  }

  model(name: string, length = 1): Model {
    return { name, lod0: this.geometry(), lod1: null, length, emitters: this.emitters, parts: new Map() };
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
    g.setAttribute('normal', new BufferAttribute(new Int8Array(this.normal), 4, true));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('aMat', new BufferAttribute(new Uint8Array(this.mat), 1));
    g.setIndex(new BufferAttribute(this.mat.length > 65535 ? new Uint32Array(this.index) : new Uint16Array(this.index), 1));
    return g;
  }
}

export const rect = (x0: number, z0: number, x1: number, z1: number): Outline => [[x0, z1], [x1, z1], [x1, z0], [x0, z0]];
/** Regular outline, or one whose radius varies with the angle. */
export const round = (radius: number | ((angle: number) => number), sides: number, x = 0, z = 0): Outline => Array.from({ length: sides }, (_, i) => {
  const angle = (i / sides) * Math.PI * 2, r = typeof radius === 'number' ? radius : radius(angle);
  return [x + Math.cos(angle) * r, z - Math.sin(angle) * r] as const;
});
