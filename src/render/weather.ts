import {
  BufferAttribute, BufferGeometry, DataTexture, LinearFilter, RedFormat, RepeatWrapping, InstancedBufferAttribute, InstancedBufferGeometry, InterleavedBufferAttribute, type Mesh, Vector3, Vector4,
} from 'three';
import type { CarId } from '../sim/cars';
import type { Sim } from '../sim/sim';
import { SECTORS, type Windshield } from '../sim/storm';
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

const sectors = new Uint8Array(SECTORS);
const film = new DataTexture(sectors, SECTORS, 1, RedFormat);
film.minFilter = film.magFilter = LinearFilter;
const water = new Vector4();
// The solid cabin and the post-process glass share the same blade position.
Object.assign(shared, { uWater: { value: water }, uFilm: { value: film }, uDrops: { value: drops() } });

export function wetGlass(glass: Windshield): void {
  water.set(glass.sweep, glass.water, glass.spray, glass.rate);
  for (let i = 0; i < SECTORS; i++) sectors[i] = Math.round(glass.film[i]! * 255);
  film.needsUpdate = true;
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
  shelter(s: number, camera: Vector3): void {
    const under = Math.min(s - TUNNEL.from, TUNNEL.to - s);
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
  private readonly quads = quads(12, SPRAY_SOURCES * PUFFS, ['iPos', 'iFwd', 'iTint']);
  private count = 0;

  constructor() {
    const phase = Float32Array.from({ length: SPRAY_SOURCES * PUFFS }, (_, i) => ((i % PUFFS) + ((i * 0.618) % 1)) / PUFFS);
    this.quads.geometry.setAttribute('iPhase', new InstancedBufferAttribute(phase, 1));
    this.mesh = plainMesh(this.quads.geometry, shader({ vert: 'spray', blend: 'over', depthWrite: false }), 70);
  }

  begin(): void {
    this.count = 0;
  }

  private readonly frame = makeFrame();
  private readonly rear = new Vector3();
  private readonly right = new Vector3();
  private readonly forward = new Vector3();

  /** The sprung body pitches on the brakes. The tyre contacts stay in the road plane. */
  align({ track, pose }: Sim, car: CarId): void {
    const f = track.sampleAt(pose.s, pose.d, this.frame);
    const cos = Math.cos(pose.psi), sin = Math.sin(pose.psi);
    this.forward.set(f.fx * cos + f.rx * sin, f.fy * cos + f.ry * sin, f.fz * cos + f.rz * sin);
    this.right.set(f.rx * cos - f.fx * sin, f.ry * cos - f.fy * sin, f.rz * cos - f.fz * sin);
    this.right.multiplyScalar(.832 + LOOKS[car].track);
    this.rear.set(f.px + f.rx * pose.d, f.py + f.ry * pose.d, f.pz + f.rz * pose.d).addScaledVector(this.forward, -1.32);
  }

  /** Snap each player wake to the rear tyre on that side of the body. */
  emit(x: number, y: number, z: number, _fx: number, _fy: number, _fz: number, speed: number, strength: number, size: number, red: number): void {
    const { rear, right, forward } = this;
    const k = Math.sign((x - rear.x) * right.x + (y - rear.y) * right.y + (z - rear.z) * right.z);
    this.tyre(rear.x + k * right.x, rear.y + k * right.y, rear.z + k * right.z, forward.x, forward.y, forward.z, speed, strength, size, red);
  }

  tyre(x: number, y: number, z: number, fx: number, fy: number, fz: number, speed: number, strength: number, size: number, red: number): void {
    if (strength === 0 || this.count + PUFFS > SPRAY_SOURCES * PUFFS) return;
    const { data } = this.quads;
    const power = strength * Math.min(1, (speed - 8) / 22);
    for (let k = 0; k < PUFFS; k++) {
      const o = this.count++ * 12;
      data[o] = x; data[o + 1] = y; data[o + 2] = z; data[o + 3] = power * .59;
      data[o + 4] = fx; data[o + 5] = fy; data[o + 6] = fz; data[o + 7] = speed;
      data[o + 8] = 0.55 * red + 0.05; data[o + 9] = 0.05; data[o + 10] = 0.05; data[o + 11] = size;
    }
  }

  end(): void {
    upload(this.quads.geometry, this.quads.buffer, this.count);
  }
}

const MAX_DECALS = 256;

/** Flat marks on the road under and ahead of vehicles: contact shadows and pools of headlight. */
export class Decals {
  readonly shadows: Mesh;
  readonly pools: Mesh;
  private readonly dark = quads(12, MAX_DECALS, ['iPos', 'iFwd', 'iRight']);
  private readonly light = quads(12, MAX_DECALS, ['iPos', 'iFwd', 'iRight']);
  private darkCount = 0;
  private lightCount = 0;

  constructor() {
    this.shadows = plainMesh(this.dark.geometry, shader({ vert: 'decal', blend: 'darken', depthWrite: false, defines: { SHADOW: 1 }, doubleSided: true }), 30);
    this.pools = plainMesh(this.light.geometry, shader({ vert: 'decal', blend: 'add', depthWrite: false, doubleSided: true }), 31);
  }

  begin(): void {
    this.darkCount = this.lightCount = 0;
  }

  shadow(x: number, y: number, z: number, fx: number, fy: number, fz: number, rx: number, ry: number, rz: number, halfLength: number, halfWidth: number, strength: number): void {
    if (this.darkCount < MAX_DECALS) write(this.dark.data, this.darkCount++, x, y, z, fx, fy, fz, rx, ry, rz, halfLength, halfWidth, strength);
  }

  pool(x: number, y: number, z: number, fx: number, fy: number, fz: number, rx: number, ry: number, rz: number, halfLength: number, halfWidth: number, strength: number): void {
    if (this.lightCount < MAX_DECALS) write(this.light.data, this.lightCount++, x, y, z, fx, fy, fz, rx, ry, rz, halfLength, halfWidth, strength);
  }

  end(): void {
    upload(this.dark.geometry, this.dark.buffer, this.darkCount);
    upload(this.light.geometry, this.light.buffer, this.lightCount);
  }
}

function write(
  out: Float32Array, i: number, x: number, y: number, z: number, fx: number, fy: number, fz: number, rx: number, ry: number, rz: number,
  halfLength: number, halfWidth: number, strength: number,
): void {
  const o = i * 12;
  out[o] = x; out[o + 1] = y + 0.025; out[o + 2] = z; out[o + 3] = strength;
  out[o + 4] = fx; out[o + 5] = fy; out[o + 6] = fz; out[o + 7] = halfLength;
  out[o + 8] = rx; out[o + 9] = ry; out[o + 10] = rz; out[o + 11] = halfWidth;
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
  const points = [], normals = [], uv = [], indices = [];
  for (let s: number = SURF.start; s <= SURF.end; s += SURF.step) {
    track.sample(s, f);
    const c = sectionAt(s, section), edge = c.lanes * LANE + c.shoulderR, i = points.length / 3;
    for (const t of [0, 1]) {
      const d = edge + 4.1;
      normals.push(-f.rx, 0, -f.rz);
      points.push(f.px + f.rx * d, f.py + f.ry * d - .3, f.pz + f.rz * d);
      uv.push(s - SURF.start, t);
    }
    if (i) indices.push(i - 2, i - 1, i, i, i - 1, i + 1);
  }
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.setIndex(indices);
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
