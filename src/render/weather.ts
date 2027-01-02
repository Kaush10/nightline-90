import {
  BufferAttribute, BufferGeometry, InstancedBufferAttribute, InstancedBufferGeometry, InterleavedBufferAttribute, type Mesh, Vector2, Vector3,
} from 'three';
import type { Tune } from '../sim/cars';
import { FLEET } from '../sim/fleet';
import { MAX_ONCOMING, MAX_TRAFFIC } from '../sim/traffic';
import { CONTACTS } from './fleetKit';
import type { Hero } from './hero';
import type { Windshield } from '../sim/storm';
import { rng } from '../sim/rng';
import { LAKE_LEVEL, LANE, TUNNEL } from '../world/corridor';
import { makeFrame, makeSection, sectionAt, type Track } from '../world/track';
import { plainMesh, shader, shared } from './shaders';
import { InstanceStream } from './stream';

const QUAD = new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3);
const QUAD_INDEX = [0, 1, 2, 0, 2, 3];

function quads(stride: number, capacity: number, names: readonly string[]): { geometry: InstancedBufferGeometry; buffer: InstanceStream; data: Float32Array } {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', QUAD);
  geometry.setIndex(QUAD_INDEX);
  const data = new Float32Array(stride * capacity);
  const buffer = new InstanceStream(data, stride);
  names.forEach((name, k) => geometry.setAttribute(name, new InterleavedBufferAttribute(buffer, 4, k * 4)));
  geometry.instanceCount = 0;
  return { geometry, buffer, data };
}

function upload(geometry: InstancedBufferGeometry, buffer: InstanceStream, count: number): void {
  geometry.instanceCount = count;
  buffer.upload(count);
}

// Keep the motor and the last pass on the same clock. Four adjacent
// sectors fit a vec4, so the glass can read the simulation's array directly.
const film = { value: null as Float32Array | null };
Object.assign(shared, { uFilm: film });

export function wetGlass(glass: Windshield): void {
  const frame = shared.uFrame.value;
  frame[68] = glass.sweep; frame[69] = glass.water; frame[70] = glass.spray; frame[71] = glass.rate;
  film.value = glass.film;
}

const RAIN_DROPS = 9000;

/** Falling streaks. Every drop is placed by the vertex shader, so the CPU cost is zero. */
export class Rain {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly gates: readonly { readonly at: Vector3; readonly out: Vector3 }[];

  constructor(track: Track) {
    this.gates = ([[TUNNEL.from, -1], [TUNNEL.to, 1]] as const).map(([s, way]) => {
      const f = track.sample(s, makeFrame());
      return { at: new Vector3(f.px, f.py, f.pz), out: new Vector3(f.fx, 0, f.fz).normalize().multiplyScalar(way) };
    });
    const random = rng(11);
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geometry.setIndex(QUAD_INDEX);
    this.geometry.setAttribute('iSeed', new InstancedBufferAttribute(Float32Array.from({ length: RAIN_DROPS * 4 }, random), 4));
    this.mesh = plainMesh(this.geometry, shader({ vert: 'rain', blend: 'add', depthWrite: false, doubleSided: true }), 90);
  }

  setDensity(share: number): void {
    this.geometry.instanceCount = Math.round(RAIN_DROPS * share);
  }

  /** Stop the rain at the tunnel's mouth, and altogether once that is out of sight. */
  shelter(s: number, camera: Vector3, upper: boolean): void {
    const a = s - TUNNEL.from, b = TUNNEL.to - s;
    const under = upper ? -100 : a < b ? a : b;
    this.mesh.visible = under < 60;
    const frame = shared.uFrame.value;
    if (under > 60 || under < -60) {
      frame[60] = 0; frame[61] = 0; frame[62] = 0; frame[63] = 1;
      return;
    }
    const { at, out } = this.gates[s < TUNNEL.emerald ? 0 : 1]!;
    frame[60] = out.x; frame[61] = out.y; frame[62] = out.z;
    frame[63] = out.x * (camera.x - at.x) + out.y * (camera.y - at.y) + out.z * (camera.z - at.z);
  }
}

const SPRAY_SOURCES = 90, PUFFS = 6;
const FLEET_LEN = Float64Array.from(FLEET, (f) => f.length);
const FLEET_WID = Float64Array.from(FLEET, (f) => f.width);
const FLEET_HVY = Uint8Array.from(FLEET, (f) => (f.heavy ? 1 : 0));
const FLEET_C0 = Float64Array.from(FLEET, (f) => CONTACTS[f.id][0]);
const FLEET_C1 = Float64Array.from(FLEET, (f) => CONTACTS[f.id][1]);
const FLEET_C2 = Float64Array.from(FLEET, (f) => CONTACTS[f.id][2]);
const POOL_LEVELS = new Float64Array([0, .047, .034]);

/** Six puffs at each rear tyre, staggered across both wakes. */
export class Spray {
  readonly mesh: Mesh;
  readonly params = new Float64Array(3);
  private readonly quads = quads(12, SPRAY_SOURCES, ['iPos', 'iFwd', 'iTint']);
  private count = 0;

  constructor() {
    this.quads.buffer.meshPerAttribute = PUFFS;
    const phase = Float32Array.from({ length: SPRAY_SOURCES * PUFFS }, (_, i) => ((i % PUFFS) + ((i * 0.618) % 1)) / PUFFS);
    this.quads.geometry.setAttribute('iPhase', new InstancedBufferAttribute(phase, 1));
    this.mesh = plainMesh(this.quads.geometry, shader({ vert: 'spray', blend: 'over', depthWrite: false }), 70);
  }

  begin(): void {
    this.count = 0;
  }

  /** Reuse the unsprung wheel axes so body roll never lifts a wake. */
  player({ wheels, body, heroData, fittings: { hubs } }: Hero, speed: number, strength: number): void {
    if (strength === 0 || this.count >= SPRAY_SOURCES) return;
    const m = wheels.elements, p = body.position, { data } = this.quads;
    const fx = -m[8]!, fy = -m[9]!, fz = -m[10]!;
    const raw = (speed - 8) / 22, power = strength * (raw < 1 ? raw : 1) * .59;
    for (let i = 2; i < 4; i++) {
      if (this.count === SPRAY_SOURCES) return;
      const x = hubs[i]![0]!, z = hubs[i]![2]!, o = this.count++ * 12;
      data[o] = p.x + m[8]! * z + m[0]! * x; data[o + 1] = p.y + m[9]! * z + m[1]! * x; data[o + 2] = p.z + m[10]! * z + m[2]! * x; data[o + 3] = power;
      data[o + 4] = fx; data[o + 5] = fy; data[o + 6] = fz; data[o + 7] = speed;
      data[o + 8] = .57 * (1 + 1.45 * heroData[0]!); data[o + 9] = .75; data[o + 10] = -.8; data[o + 11] = .59;
    }
  }

  traffic(pose: Float32Array, at: number, kind: number): void {
    const speed = this.params[0]!, strength = this.params[1]!, red = this.params[2]!;
    if (strength === 0 || this.count >= SPRAY_SOURCES) return;
    const heavy = FLEET_HVY[kind]!, length = FLEET_LEN[kind]!, back = FLEET_C1[kind]!, axle = FLEET_C2[kind]!;
    const x = pose[at]!, y = pose[at + 1]!, z = pose[at + 2]!;
    const fx = pose[at + 4]!, fy = pose[at + 5]!, fz = pose[at + 6]!;
    const ux = pose[at + 8]!, uy = pose[at + 9]!, uz = pose[at + 10]!;
    const rx = fy * uz - fz * uy, ry = fz * ux - fx * uz, rz = fx * uy - fy * ux;
    const raw = (speed - 8) / 22, power = strength * (raw < 1 ? raw : 1) * .59, size = heavy ? 1.5 : .72, lampUp = heavy ? 1.05 : .8;
    const { data } = this.quads;
    for (let side = -1; side <= 1; side += 2) {
      if (this.count === SPRAY_SOURCES) return;
      const tyre = side * axle, o = this.count++ * 12;
      data[o] = x - fx * back + rx * tyre; data[o + 1] = y - fy * back + ry * tyre; data[o + 2] = z - fz * back + rz * tyre; data[o + 3] = power;
      data[o + 4] = fx; data[o + 5] = fy; data[o + 6] = fz; data[o + 7] = speed;
      data[o + 8] = red; data[o + 9] = lampUp; data[o + 10] = back - length * .5; data[o + 11] = size;
    }
  }

  end(): void {
    this.quads.geometry.instanceCount = this.count * PUFFS;
    this.quads.buffer.upload(this.count);
  }
}

/** The same road-plane transform drives the headlight pool and the contact
 * shadow. The full footprint, including all four tyres, fits in one quad. */
export class Decals {
  private readonly marks = quads(16, MAX_TRAFFIC + MAX_ONCOMING + 1, ['iPos', 'iFwd', 'iRight', 'iAxles']);
  readonly shadows = plainMesh(this.marks.geometry, shader({ vert: 'decal', blend: 'darken', depthWrite: false, defines: { SHADOW: 1 }, doubleSided: true }), 30);
  readonly pools = plainMesh(this.marks.geometry, shader({ vert: 'decal', blend: 'add', depthWrite: false, doubleSided: true }), 31);
  private count = 0;

  begin(): void {
    this.count = 0;
  }

  traffic(pose: Float32Array, at: number, kind: number, poolKind: 0 | 1 | 2): void {
    const { data } = this.marks, o = this.count++ * 16;
    const x = pose[at + 4]!, y = pose[at + 5]!, z = pose[at + 6]!;
    const ux = pose[at + 8]!, uy = pose[at + 9]!, uz = pose[at + 10]!;
    data[o] = pose[at]!; data[o + 1] = pose[at + 1]!; data[o + 2] = pose[at + 2]!; data[o + 3] = POOL_LEVELS[poolKind]!;
    data[o + 4] = x; data[o + 5] = y; data[o + 6] = z; data[o + 7] = FLEET_LEN[kind]! * .5 + .35;
    data[o + 8] = y * uz - z * uy; data[o + 9] = z * ux - x * uz; data[o + 10] = x * uy - y * ux; data[o + 11] = FLEET_WID[kind]! * .5 + .3;
    data[o + 12] = FLEET_C0[kind]!; data[o + 13] = FLEET_C1[kind]!; data[o + 14] = FLEET_C2[kind]!; data[o + 15] = FLEET_HVY[kind] ? .30 : .21;
  }

  end({ wheels, body, fittings: { hubs } }: Hero, { length, width }: Tune): void {
    const m = wheels.elements, front = hubs[1]!, rear = hubs[3]!, p = body.position;
    const { geometry, buffer, data } = this.marks, o = this.count * 16;
    data[o] = p.x; data[o + 1] = p.y; data[o + 2] = p.z; data[o + 3] = 0;
    data[o + 4] = -m[8]; data[o + 5] = -m[9]; data[o + 6] = -m[10]; data[o + 7] = length * .5 + .23;
    data[o + 8] = m[0]; data[o + 9] = m[1]; data[o + 10] = m[2]; data[o + 11] = width * .5 + .19;
    data[o + 12] = -front[2]!; data[o + 13] = rear[2]!; data[o + 14] = (front[0]! + rear[0]!) / 2; data[o + 15] = .21;
    upload(geometry, buffer, this.count + 1);
  }
}

export const SURF = { start: 23000, end: 30400, step: 1 } as const;

/** Spray breaks over the seawall. The lower edge follows the bank and the upper edge blows inland. */
export function breakers(track: Track, surge: Vector2): Mesh {
  const f = makeFrame(), section = makeSection(), geometry = new BufferGeometry();
  const rows = (SURF.end - SURF.start) / SURF.step + 1;
  const points = new Float32Array(rows * 6), normals = new Float32Array(rows * 6), uv = new Float32Array(rows * 4), indices = new Uint16Array((rows - 1) * 6);
  for (let row = 0; row < rows; row++) {
    const along = row * SURF.step, s = SURF.start + along;
    track.sample(s, f);
    const c = sectionAt(s, section), d = c.lanes * LANE + c.shoulderR + 4.1;
    for (let i = row * 2; i < row * 2 + 2; i++) {
      points[i * 3] = f.px + f.rx * d;
      points[i * 3 + 1] = f.py + f.ry * d - .3;
      points[i * 3 + 2] = f.pz + f.rz * d;
      normals[i * 3] = -f.rx;
      normals[i * 3 + 2] = -f.rz;
      uv[i * 2] = along;
      uv[i * 2 + 1] = i & 1;
    }
    if (row) indices.set([row * 2 - 2, row * 2 - 1, row * 2, row * 2, row * 2 - 1, row * 2 + 1], row * 6 - 6);
  }
  geometry.setAttribute('position', new BufferAttribute(points, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
  geometry.setIndex(new BufferAttribute(indices, 1));
  return plainMesh(geometry, shader({ vert: 'breakers', blend: 'over', doubleSided: true, uniforms: { uSurge: { value: surge } } }), 65);
}

/** Metre grid near the eye. The outer rings are level all the way to the horizon. */
export function lake(): Mesh {
  const geometry = new BufferGeometry();
  const edge = 68, span = 2 * edge + 1;
  const points = new Float32Array(span * span * 3);
  const indices = new Uint16Array((span - 1) * (span - 1) * 6);
  let p = 0, k = 0;
  for (let y = -edge; y <= edge; y++) {
    const dy = y === edge || y === -edge ? y * 84 : y;
    for (let x = -edge; x <= edge; x++) {
      const i = p / 3;
      points[p++] = x === edge || x === -edge ? x * 84 : x;
      points[p++] = LAKE_LEVEL;
      points[p++] = dy;
      if (x > -edge && y > -edge) {
        indices[k++] = i - span - 1; indices[k++] = i - 1; indices[k++] = i;
        indices[k++] = i; indices[k++] = i - span; indices[k++] = i - span - 1;
      }
    }
  }
  geometry.setAttribute('position', new BufferAttribute(points, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  return plainMesh(geometry, shader({ vert: 'lake' }), 22);
}
