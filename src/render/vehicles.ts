import {
  type BufferGeometry, InstancedBufferGeometry, InterleavedBufferAttribute, type IUniform, type Mesh, type RawShaderMaterial, type Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FLEET } from '../sim/fleet';
import { type Sim } from '../sim/sim';
import { Move, MAX_ONCOMING, MAX_TRAFFIC } from '../sim/traffic';
import { tunnelAt, upperDeck } from '../world/fork';
import { makeFrame } from '../world/track';
import { need, type Model } from './assets';
import { CONTACTS, trailerTrim } from './fleetKit';
import { Forge } from './forge';
import type { LampField, Overhead } from './lamps';
import { LIGHT_LOOKS, writeLight } from './lightField';
import { materialIndex, materialDefines, materialUniforms, plainMesh, shader } from './shaders';
import { InstanceStream, type View } from './stream';
import type { Decals, Spray } from './weather';

const STRIDE = 20;
const LOD_FAR = 68;
const MAX_VISIBLE = MAX_TRAFFIC + MAX_ONCOMING;

/** Muted real-world car colours, weighted by repetition. */
const PAINTS: readonly (readonly [number, number, number])[] = [
  [0.62, 0.64, 0.66], [0.055, 0.058, 0.065], [0.20, 0.21, 0.23], [0.34, 0.36, 0.39], [0.055, 0.058, 0.065], [0.70, 0.70, 0.68],
  [0.24, 0.018, 0.022], [0.028, 0.06, 0.13], [0.09, 0.10, 0.095], [0.16, 0.13, 0.10], [0.20, 0.21, 0.23], [0.02, 0.09, 0.10],
];
const TRAILERS: readonly (readonly [number, number, number])[] = [[0.75, 0.76, 0.78], [0.42, 0.44, 0.46], [0.62, 0.60, 0.55], [0.12, 0.20, 0.30], [0.72, 0.73, 0.75]];

interface Batch { readonly mesh: Mesh; readonly geometry: InstancedBufferGeometry; readonly buffer: InstanceStream; count: number }

/** Emitters flattened per archetype, so the light loop touches no objects. */
interface Lamps { readonly data: Float32Array; readonly n: number }
const enum L { Right, Up, Fwd, Kind, Width, Stride }
const LAMP_KINDS = ['head', 'tail', 'turn_l', 'turn_r', 'marker'] as const;

function batch(base: BufferGeometry, material: RawShaderMaterial, scaled = false): Batch {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(base.index);
  for (const [name, attribute] of Object.entries(base.attributes)) geometry.setAttribute(name, attribute);
  const stride = scaled ? STRIDE + 3 : STRIDE;
  const buffer = new InstanceStream(new Float32Array(MAX_VISIBLE * stride), stride);
  if (scaled) geometry.setAttribute('iDimensions', new InterleavedBufferAttribute(buffer, 3, STRIDE));
  ['iPos', 'iFwd', 'iUp', 'iLamp', 'iTint'].forEach((name, k) => geometry.setAttribute(name, new InterleavedBufferAttribute(buffer, 4, k * 4)));
  geometry.instanceCount = 0;
  return { mesh: plainMesh(geometry, material, 5), geometry, buffer, count: 0 };
}

function flatten(model: Model): Lamps {
  const lamps = model.emitters.filter((e) => (LAMP_KINDS as readonly string[]).includes(e.kind));
  const data = new Float32Array(lamps.length * L.Stride);
  lamps.forEach((e, i) => data.set([e.right, e.up, e.fwd, LAMP_KINDS.indexOf(e.kind as (typeof LAMP_KINDS)[number]), 1 + (e.count - 1) * 0.35], i * L.Stride));
  return { data, n: lamps.length };
}

/** Both carriageways' vehicles: two draws per archetype, plus their lamps, shadows, beams and spray. */
export class Vehicles {
  readonly meshes: Mesh[] = [];
  private readonly near: Batch[] = [];
  private readonly far: Batch[] = [];
  private readonly distant: Batch[] = [];
  private readonly batches = [this.near, this.far, this.distant];
  private readonly lamps: Lamps[] = [];
  private readonly frame = makeFrame();
  private readonly lamp: Overhead = { right: 0, up: 0, ahead: 0, power: 0 };
  private view!: View;
  private subject!: Vector3;

  constructor(kit: ReadonlyMap<string, Model>, private readonly field: LampField, uniforms: Record<string, IUniform>) {
    const material = shader({ vert: 'solid', uniforms: { ...materialUniforms, ...uniforms, uFade: { value: 0 } }, defines: { ...materialDefines, VEHICLE: 1, TRAILER: materialIndex.get('trailer')! }, doubleSided: true });
    // Beyond 300 m the ten models share two silhouettes. Preserve each
    // vehicle's dimensions and lights, with one draw per silhouette.
    const distant = shader({ vert: 'solid', uniforms: material.uniforms,
      defines: { ...materialDefines, VEHICLE: 1, TRAILER: materialIndex.get('trailer')!, DISTANT: 1 }, doubleSided: true });
    for (const heavy of [false, true]) {
      const shell = new Forge().use('paint').box(-.5, 0, -.5, .5, heavy ? 1 : .65, .5, 'b');
      if (!heavy) shell.use('glass').box(-.45, .65, -.25, .45, 1, .35, 'b');
      const b = batch(shell.model('distant').lod0, distant, true);
      this.distant.push(b);
      this.meshes.push(b.mesh);
    }
    for (const { id } of FLEET) {
      const model = need(kit, id);
      this.lamps.push(flatten(model));
      const close = id === 'semi' ? mergeGeometries([model.lod0, trailerTrim().lod0]) : model.lod0;
      const near = batch(close, material), far = model.lod1 ? batch(model.lod1, material) : near;
      this.near.push(near);
      this.far.push(far);
      this.meshes.push(...new Set([near.mesh, far.mesh]));
    }
  }

  /**
   * Write every visible vehicle for this frame. Returns the next free light slot.
   * Vehicles standing between `eye` and `subject` are left out, so nothing ever swallows the camera.
   */
  update(sim: Sim, lights: Float32Array, slot: number, decals: Decals, spray: Spray, reach: number, view: View, subject: Vector3, forward: boolean): number {
    this.view = view;
    this.subject = subject;
    for (const list of this.batches) for (const b of list) b.count = 0;
    slot = this.write(sim, lights, slot, decals, spray, reach, forward ? -18 : -110, 1);
    slot = this.write(sim, lights, slot, decals, spray, reach, forward ? -18 : -60, -1);
    for (const list of this.batches) {
      for (const b of list) {
        b.geometry.instanceCount = b.count;
        b.mesh.visible = b.count > 0;
        if (!b.count) continue;
        b.buffer.upload(b.count);
      }
    }
    return slot;
  }

  /** Does the line of sight cross this vehicle's footprint, with room for the lens? */
  private inTheWay(x: number, y: number, z: number, fx: number, fz: number, kind: number): boolean {
    const { view: { eye }, subject } = this, { length, width, height } = FLEET[kind]!;
    if (eye.y - y > height + 0.35) return false;
    const ex = eye.x - x, ez = eye.z - z, dx = subject.x - eye.x, dz = subject.z - eye.z;
    const along = ex * fx + ez * fz, across = ez * fx - ex * fz, dAlong = dx * fx + dz * fz, dAcross = dz * fx - dx * fz;
    let from = 0, to = 0.75;
    for (let axis = 0; axis < 2; axis++) {
      const at = axis ? across : along, step = axis ? dAcross : dAlong, half = axis ? width / 2 + 0.45 : length / 2 + 0.5;
      if (Math.abs(step) < 1e-6) {
        if (Math.abs(at) > half) return false;
        continue;
      }
      const a = (-half - at) / step, b = (half - at) / step;
      from = Math.max(from, Math.min(a, b));
      to = Math.min(to, Math.max(a, b));
    }
    return from <= to;
  }

  /** Interpolate directly into each carriageway's batches, without passing a pose per vehicle. */
  private write(sim: Sim, lights: Float32Array, slot: number, decals: Decals, spray: Spray, reach: number, behind: number, way: 1 | -1): number {
    const { traffic, oncoming, alpha, pose, time, track } = sim;
    const cars = way > 0 ? traffic : oncoming, countCars = way > 0 ? traffic.count : MAX_ONCOMING;
    for (let car = 0; car < countCars; car++) {
      const prev = cars.prevS[car]!, s = track.wrap(prev + track.delta(prev, cars.s[car]!) * alpha);
      const rel = track.delta(pose.s, s);
      if (rel > reach || rel < behind) continue;
      const kind = cars.kind[car]!, seed = cars.seed[car]!, v = cars.v[car]!;
      let d = cars.d[car]!, brake = 0, turn = 0, drift = 0;
      if (way > 0) {
        const delta = d - traffic.prevD[car]!;
        d = traffic.prevD[car]! + delta * alpha;
        drift = delta * 120 / Math.max(v, 6);
        brake = traffic.accel[car]! < -1.1 ? 1 : 0;
        if (traffic.move[car] !== Move.Cruise) turn = Math.sign(traffic.target[car]! - traffic.lane[car]!);
      }
      const f = track.sampleAt(s, d, this.frame);
      const { id, length, width, height, heavy } = FLEET[kind]!;
      const x = f.px + f.rx * d, y = f.py + f.ry * d, z = f.pz + f.rz * d;
      // Keep enough space around off-screen bodies for their lamp pools,
      // wakes and reflected strips. Distant vehicles only cast halos.
      if (this.view.outside(x, y, z, length * .5 + (rel > 325 ? 9 : 28))) continue;
      let fx = (f.fx + f.rx * drift) * way, fy = (f.fy + f.ry * drift) * way, fz = (f.fz + f.rz * drift) * way;
      const n = 1 / Math.sqrt(fx * fx + fy * fy + fz * fz);
      fx *= n; fy *= n; fz *= n;
      const rx = fy * f.uz - fz * f.uy, ry = fz * f.ux - fx * f.uz, rz = fx * f.uy - fy * f.ux;
      if (Math.abs(rel) < 40 && this.inTheWay(x, y, z, fx, fz, kind)) continue;

      const b = rel > 300 ? this.distant[+heavy]! : (Math.abs(rel) < LOD_FAR ? this.near : this.far)[kind]!;
      const out = b.buffer.array as Float32Array, o = b.count++ * b.buffer.stride;
      if (rel > 300) {
        out[o + STRIDE] = width;
        out[o + STRIDE + 1] = height;
        out[o + STRIDE + 2] = length;
      }
      const lamp = this.field.overhead(s, d, this.lamp);
      const paint = heavy ? TRAILERS[Math.floor(seed * TRAILERS.length)]! : PAINTS[Math.floor(seed * PAINTS.length)]!;
      out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = brake;
      out[o + 4] = fx; out[o + 5] = fy; out[o + 6] = fz; out[o + 7] = turn;
      out[o + 8] = f.ux; out[o + 9] = f.uy; out[o + 10] = f.uz; out[o + 11] = this.field.at(s, d, 1, upperDeck(s, d));
      out[o + 12] = lamp.right * way; out[o + 13] = lamp.up; out[o + 14] = lamp.ahead * way; out[o + 15] = lamp.power;
      out[o + 16] = paint[0]; out[o + 17] = paint[1]; out[o + 18] = paint[2]; out[o + 19] = seed;

      if (rel < 260 && rel > -40) {
        decals.shadow(x, y, z, fx, fy, fz, rx, ry, rz, length / 2 + 0.35, width / 2 + 0.3, 0.95);
        if (Math.abs(rel) < 45) {
          const [front, rear, axle] = CONTACTS[id];
          for (let side = -1; side <= 1; side += 2) {
            const offset = axle * side;
            for (let end = 0; end < 2; end++) {
              const at = end ? -rear : front;
              decals.shadow(x + fx * at + rx * offset, y + fy * at + ry * offset, z + fz * at + rz * offset,
                fx, fy, fz, rx, ry, rz, heavy ? .54 : .34, heavy ? .29 : .21, .93);
            }
          }
        }
        if (way > 0 ? rel < 200 : rel < 240) decals.pool(x + fx * (length / 2 + 9), y + fy * (length / 2 + 9), z + fz * (length / 2 + 9), fx, fy, fz, rx, ry, rz, 9.5, 2.9, way > 0 ? .047 : .034);
      }
      if (rel < 130 && rel > -30 && v > 14) {
        const [, back, axle] = CONTACTS[id], red = way > 0 ? 1 : 0;
        const strength = (heavy ? 1.29 : .54) * (1 - tunnelAt(s, d));
        for (let side = -1; side <= 1; side += 2) {
          const tyre = side * axle;
          spray.tyre(x - fx * back + rx * tyre, y - fy * back + ry * tyre, z - fz * back + rz * tyre,
            fx, fy, fz, v, strength, heavy ? 1.26 : .69, red);
        }
      }

      const { data, n: count } = this.lamps[kind]!;
      const blink = ((time * 1.55 + seed) % 1) >= 0.5;
      /* Only one side of a vehicle faces the camera, so half its lamps never need a light. */
      const rearVisible = (this.view.eye.x - x) * fx + (this.view.eye.z - z) * fz < 0;
      const spill = .44 + .42 * Math.min(1, Math.abs(rel) / 85);
      for (let i = 0; i < count; i++) {
        const k = i * L.Stride, lampKind = data[k + L.Kind]!;
        if (lampKind === 0 ? rearVisible : !rearVisible && lampKind !== 4) continue;
        if (lampKind === 2 && !(turn < 0 && blink)) continue;
        if (lampKind === 3 && !(turn > 0 && blink)) continue;
        if (lampKind === 4 && Math.abs(rel) > 420) continue;
        const right = data[k]!, up = data[k + L.Up]!, fwd = data[k + L.Fwd]!;
        const lx = x + rx * right + fx * fwd, ly = y + ry * right + fy * fwd, lz = z + rz * right + fz * fwd;
        const look = lampKind === 0 ? LIGHT_LOOKS.head! : lampKind === 1 ? LIGHT_LOOKS.tail! : lampKind === 4 ? LIGHT_LOOKS.marker! : LIGHT_LOOKS.turn_l!;
        const power = spill * (lampKind === 1 ? .88 + brake * 1.45 : 1), size = 1 + .5 * (data[k + L.Width]! - 1);
        const heading = lampKind === 4 ? null : Math.atan2(fx, -fz) + (lampKind === 0 ? 0 : Math.PI);
        writeLight(lights, slot++, lx + f.ux * up, ly + f.uy * up, lz + f.uz * up, lx, ly, lz, look.width * size,
          look.color[0] * power, look.color[1] * power, look.color[2] * power, look.halo * spill * (1 + brake * .23), heading);
      }
    }
    return slot;
  }
}
