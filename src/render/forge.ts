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

  quad(a: Vec, b: Vec, c: Vec, d: Vec, u = 0, v = 0, wide?: number, tall?: number): this {
    return this.quadRaw(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2], u, v, wide, tall);
  }

  private quadRaw(
    ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number, dx: number, dy: number, dz: number,
    u = 0, v = 0, wide?: number, tall?: number,
  ): this {
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = dx - ax, vy = dy - ay, vz = dz - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const n = 127 / Math.sqrt(nx * nx + ny * ny + nz * nz);
    nx = Math.round(nx * n); ny = Math.round(ny * n); nz = Math.round(nz * n);
    const w = wide ?? Math.sqrt(ux * ux + uy * uy + uz * uz), h = tall ?? Math.sqrt(vx * vx + vy * vy + vz * vz);
    const at = this.mat.length, mat = this.material;
    this.position.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
    this.uv.push(u, v, u + w, v, u + w, v + h, u, v + h);
    this.normal.push(nx, ny, nz, 0, nx, ny, nz, 0, nx, ny, nz, 0, nx, ny, nz, 0);
    this.mat.push(mat, mat, mat, mat);
    this.index.push(at, at + 1, at + 2, at, at + 2, at + 3);
    return this;
  }

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, open = ''): this {
    if (!open.includes('k')) this.quadRaw(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, x0, y0);
    if (!open.includes('f')) this.quadRaw(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, -x1, y0);
    if (!open.includes('r')) this.quadRaw(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, -z1, y0);
    if (!open.includes('l')) this.quadRaw(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, z0, y0);
    if (!open.includes('t')) this.quadRaw(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, x0, -z1);
    if (!open.includes('b')) this.quadRaw(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, x0, z0);
    return this;
  }

  beam(a: Vec, b: Vec, wide: number, deep = wide): this {
    const ax = a[0], ay = a[1], az = a[2], bx = b[0], by = b[1], bz = b[2];
    const dx = bx - ax, dy = by - ay, dz = bz - az, invN = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);
    const fx = dx * invN, fy = dy * invN, fz = dz * invN, steep = Math.abs(fy) > 0.95;
    let rx = steep ? 1 : -fz, rz = steep ? 0 : fx;
    const invRn = 1 / Math.sqrt(rx * rx + rz * rz);
    rx *= invRn; rz *= invRn;
    const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
    const hw = wide * 0.5, hd = deep * 0.5;
    const rxw = rx * hw, rzw = rz * hw, uxd = ux * hd, uyd = uy * hd, uzd = uz * hd;
    const a0x = ax - rxw - uxd, a0y = ay - uyd, a0z = az - rzw - uzd;
    const a1x = ax + rxw - uxd, a1y = ay - uyd, a1z = az + rzw - uzd;
    const a2x = ax + rxw + uxd, a2y = ay + uyd, a2z = az + rzw + uzd;
    const a3x = ax - rxw + uxd, a3y = ay + uyd, a3z = az - rzw + uzd;
    const b0x = bx - rxw - uxd, b0y = by - uyd, b0z = bz - rzw - uzd;
    const b1x = bx + rxw - uxd, b1y = by - uyd, b1z = bz + rzw - uzd;
    const b2x = bx + rxw + uxd, b2y = by + uyd, b2z = bz + rzw + uzd;
    const b3x = bx - rxw + uxd, b3y = by + uyd, b3z = bz - rzw + uzd;
    this.quadRaw(a1x, a1y, a1z, a0x, a0y, a0z, b0x, b0y, b0z, b1x, b1y, b1z);
    this.quadRaw(a2x, a2y, a2z, a1x, a1y, a1z, b1x, b1y, b1z, b2x, b2y, b2z);
    this.quadRaw(a3x, a3y, a3z, a2x, a2y, a2z, b2x, b2y, b2z, b3x, b3y, b3z);
    this.quadRaw(a0x, a0y, a0z, a3x, a3y, a3z, b3x, b3y, b3z, b0x, b0y, b0z);
    return this;
  }

  loft(low: Outline, y0: number, high: Outline, y1: number): this {
    let run = 0;
    const n = low.length, tall = y1 - y0;
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      const p0 = low[i]!, p1 = low[j]!, p2 = high[j]!, p3 = high[i]!;
      const dx = p1[0] - p0[0], dz = p1[1] - p0[1], wide = Math.sqrt(dx * dx + dz * dz);
      this.quadRaw(p0[0], y0, p0[1], p1[0], y0, p1[1], p2[0], y1, p2[1], p3[0], y1, p3[1], run, y0, wide, tall);
      run += wide;
    }
    return this;
  }

  lid(outline: Outline, y: number): this {
    const [x0, z0] = outline[0]!, mat = this.material;
    for (let i = 1; i + 1 < outline.length; i++) {
      const [x1, z1] = outline[i]!, [x2, z2] = outline[i + 1]!, at = this.mat.length;
      this.position.push(x0, y, z0, x1, y, z1, x2, y, z2);
      this.uv.push(x0, z0, x1, z1, x2, z2);
      this.normal.push(0, 127, 0, 0, 0, 127, 0, 0, 0, 127, 0, 0);
      this.mat.push(mat, mat, mat);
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
