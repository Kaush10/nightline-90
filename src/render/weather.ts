import {
  BufferAttribute, BufferGeometry, DataTexture, InstancedBufferAttribute, InstancedBufferGeometry, InterleavedBufferAttribute, LinearFilter, type Mesh, RepeatWrapping, Vector3, Vector4,
} from 'three';
import type { CarId } from '../sim/cars';
import { FLEET } from '../sim/fleet';
import { MAX_ONCOMING, MAX_TRAFFIC } from '../sim/traffic';
import { CONTACTS } from './fleetKit';
import type { Hero } from './hero';
import type { Windshield } from '../sim/storm';
import { rng } from '../sim/rng';
import { LANE, TUNNEL } from '../world/corridor';
import { makeFrame, makeSection, sectionAt, type Track } from '../world/track';
import { LOOKS } from './garage';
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

/** Slopes, coverage and nucleation threshold of beads on one tile of glass.
 * Bake once, so the glass pass need only move and refract the two scales. */
function drops(): DataTexture {
  const n = 768, data = new Uint8Array(n * n * 4), random = rng(97);
  for (let i = 0; i < 5300; i++) {
    const x = random() * n, y = random() * n, r = 1.1 + 6 * random() ** 4;
    const threshold = random() * .84 + .02 * r;
    const run = r > 5 && random() < .35 ? r * (2 + random() * 6) : 0;
    for (let v = Math.floor(y - r - run); v <= y + r; v++) {
      const tail = Math.max(0, (y - v) / r);
      const dx = (Math.round(x) - x) / r;
      const radius = tail > .9 && run ? .22 * (1 - tail * r / run) : 0;
      for (let u = Math.floor(x - r); u <= x + r; u++) {
        const a = (u - x) / r, b = (v - y) / r;
        const head = 1 - Math.hypot(a, b);
        const cover = Math.min(1, Math.max(head, radius - Math.abs(a - dx)) * r);
        if (cover <= 0) continue;
        const at = (((v + n) % n) * n + (u + n) % n) * 4;
        data[at] = 128 + 126 * a;
        data[at + 1] = 128 + 126 * (head > 0 ? b : .12);
        data[at + 2] = 255 * cover;
        data[at + 3] = 255 * threshold;
      }
    }
  }
  const tile = new DataTexture(data, n, n);
  tile.minFilter = tile.magFilter = LinearFilter;
  tile.wrapS = tile.wrapT = RepeatWrapping;
  tile.needsUpdate = true;
  return tile;
}

// Keep the motor and the last pass on the same clock. Four adjacent
// sectors fit a vec4, so the glass can read the simulation's array directly.
const water = new Vector4();
const film = { value: null as Float32Array | null };
Object.assign(shared, { uWater: { value: water }, uFilm: film, uDrops: { value: drops() } });

export function wetGlass(glass: Windshield): void {
  water.set(glass.sweep, glass.water, glass.spray, glass.rate);
  film.value = glass.film;
}

const RAIN_DROPS = 9000;

/** Falling streaks. Every drop is placed by the vertex shader, so the CPU cost is zero. */
export class Rain {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly mouth = { value: new Vector4(0, 0, 0, 1) };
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
    this.mesh = plainMesh(this.geometry, shader({ vert: 'rain', uniforms: { uMouth: this.mouth }, blend: 'add', depthWrite: false, doubleSided: true }), 90);
  }

  setDensity(share: number): void {
    this.geometry.instanceCount = Math.round(RAIN_DROPS * share);
  }

  /** Stop the rain at the tunnel's mouth, and altogether once that is out of sight. */
  shelter(s: number, camera: Vector3, upper: boolean): void {
    const under = upper ? -100 : Math.min(s - TUNNEL.from, TUNNEL.to - s);
    this.mesh.visible = under < 60;
    if (Math.abs(under) > 60) {
      this.mouth.value.set(0, 0, 0, 1);
      return;
    }
    const { at, out } = this.gates[s < TUNNEL.emerald ? 0 : 1]!;
    this.mouth.value.set(out.x, out.y, out.z, out.dot(camera) - out.dot(at));
  }
}

const SPRAY_SOURCES = 90, PUFFS = 6;

/** Six puffs at each rear tyre, staggered across both wakes. */
export class Spray {
  readonly mesh: Mesh;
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
  player({ wheels, body }: Hero, car: CarId, speed: number, strength: number): void {
    const m = wheels.elements, p = body.position, axle = .832 + LOOKS[car].track;
    for (let side = -1; side <= 1; side += 2) {
      const x = side * axle;
      this.tyre(p.x + m[8] * 1.32 + m[0] * x, p.y + m[9] * 1.32 + m[1] * x, p.z + m[10] * 1.32 + m[2] * x,
        -m[8], -m[9], -m[10], speed, strength, .59, .48);
    }
  }

  tyre(x: number, y: number, z: number, fx: number, fy: number, fz: number, speed: number, strength: number, size: number, red: number): void {
    if (strength === 0 || this.count === SPRAY_SOURCES) return;
    const { data } = this.quads;
    const power = strength * Math.min(1, (speed - 8) / 22);
    const o = this.count++ * 12;
    data[o] = x; data[o + 1] = y; data[o + 2] = z; data[o + 3] = power * .59;
    data[o + 4] = fx; data[o + 5] = fy; data[o + 6] = fz; data[o + 7] = speed;
    data[o + 8] = 0.55 * red + 0.05; data[o + 9] = 0.05; data[o + 10] = 0.05; data[o + 11] = size;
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

  traffic(pose: Float32Array, at: number, kind: number, pool: number): void {
    const { length, width, heavy, id } = FLEET[kind]!, contact = CONTACTS[id];
    const { data } = this.marks, o = this.count++ * 16;
    const x = pose[at + 4]!, y = pose[at + 5]!, z = pose[at + 6]!;
    const ux = pose[at + 8]!, uy = pose[at + 9]!, uz = pose[at + 10]!;
    data[o] = pose[at]!; data[o + 1] = pose[at + 1]!; data[o + 2] = pose[at + 2]!; data[o + 3] = pool;
    data[o + 4] = x; data[o + 5] = y; data[o + 6] = z; data[o + 7] = length * .5 + .35;
    data[o + 8] = y * uz - z * uy; data[o + 9] = z * ux - x * uz; data[o + 10] = x * uy - y * ux; data[o + 11] = width * .5 + .3;
    data[o + 12] = contact[0]; data[o + 13] = contact[1]; data[o + 14] = contact[2]; data[o + 15] = heavy ? .30 : .21;
  }

  end({ wheels, body }: Hero, car: CarId): void {
    const m = wheels.elements;
    const { geometry, buffer, data } = this.marks, o = this.count * 16;
    body.position.toArray(data, o); data[o + 3] = 0;
    data[o + 4] = -m[8]; data[o + 5] = -m[9]; data[o + 6] = -m[10]; data[o + 7] = 2.6;
    data[o + 8] = m[0]; data[o + 9] = m[1]; data[o + 10] = m[2]; data[o + 11] = 1.18;
    data[o + 12] = 1.46; data[o + 13] = 1.32; data[o + 14] = .832 + LOOKS[car].track; data[o + 15] = .21;
    upload(geometry, buffer, this.count + 1);
  }
}

const MAX_SPARKS = 160;

/** Hot metal thrown by scrapes and crashes, simulated on the CPU because only a handful ever live. */
export class Sparks {
  readonly mesh: Mesh;
  private readonly quads = quads(8, MAX_SPARKS, ['iPos', 'iVel']);
  private readonly cool = new Float32Array(MAX_SPARKS);
  private next = 0;
  private live = 0;
  private readonly random = rng(5);

  constructor() {
    this.mesh = plainMesh(this.quads.geometry, shader({ vert: 'spark', blend: 'add', depthWrite: false, doubleSided: true }), 80);
  }

  burst(n: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, spread: number): void {
    const { data } = this.quads, r = this.random;
    for (let k = 0; k < n; k++) {
      const i = this.next, o = i * 8;
      this.next = (this.next + 1) % MAX_SPARKS;
      data[o] = x; data[o + 1] = y; data[o + 2] = z; data[o + 3] = 1;
      data[o + 4] = vx + (r() - 0.5) * spread; data[o + 5] = vy + r() * spread * 0.55; data[o + 6] = vz + (r() - 0.5) * spread;
      data[o + 7] = 0.008 + r() * 0.012;
      this.cool[i] = 1.1 + r() * 2.4;
    }
    this.live = MAX_SPARKS;
  }

  step(dt: number, floor: number): void {
    if (!this.live) return;
    const { data } = this.quads;
    let hot = 0;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const o = i * 8;
      if (data[o + 3]! <= 0) continue;
      hot++;
      data[o + 3]! -= dt * this.cool[i]!;
      data[o + 5]! -= 9.8 * dt;
      data[o]! += data[o + 4]! * dt;
      data[o + 1]! += data[o + 5]! * dt;
      data[o + 2]! += data[o + 6]! * dt;
      if (data[o + 1]! < floor) {
        data[o + 1] = floor;
        data[o + 5] = Math.abs(data[o + 5]!) * 0.42;
      }
    }
    this.live = hot;
    upload(this.quads.geometry, this.quads.buffer, hot ? MAX_SPARKS : 0);
  }
}

export const SURF = { start: 23000, end: 30400, step: 1 } as const;

/** Spray breaks over the seawall. The lower edge follows the bank and the upper edge blows inland. */
export function breakers(track: Track): Mesh {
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
  return plainMesh(geometry, shader({ vert: 'breakers', blend: 'over', doubleSided: true }), 65);
}

/** Metre grid near the eye. The outer rings are level all the way to the horizon. */
export function lake(): Mesh {
  const geometry = new BufferGeometry(), points = [], indices = [];
  const edge = 68, span = 2 * edge + 1;
  const distance = (i: number) => Math.abs(i) === edge ? i * 84 : i;
  for (let y = -edge; y <= edge; y++) for (let x = -edge; x <= edge; x++) {
    const i = points.length / 3;
    points.push(distance(x), -1.5, distance(y));
    if (x > -edge && y > -edge) indices.push(i - span - 1, i - 1, i, i, i - span, i - span - 1);
  }
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
  geometry.setIndex(indices);
  return plainMesh(geometry, shader({ vert: 'lake' }), 22);
}
