import {
  type BufferGeometry, InstancedBufferGeometry, InterleavedBufferAttribute, type IUniform, type Mesh, type RawShaderMaterial, type Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { vehicleSound } from '../audio/levels';
import { CARS } from '../sim/cars';
import { FLEET } from '../sim/fleet';
import { type Sim } from '../sim/sim';
import { Move, MAX_ONCOMING, MAX_TRAFFIC } from '../sim/traffic';
import { indoors } from '../world/corridor';
import { makeFrame, type Track } from '../world/track';
import { need, type Model } from './assets';
import { CONTACTS, trailerTrim } from './fleetKit';
import { Forge } from './forge';
import type { LampField, Overhead } from './lamps';
import { LIGHT_LOOKS, writeLight } from './lightField';
import { materialIndex, materialDefines, materialUniforms, plainMesh, shader } from './shaders';
import { InstanceStream } from './stream';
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

function batch(base: BufferGeometry, material: RawShaderMaterial): Batch {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(base.index);
  for (const [name, attribute] of Object.entries(base.attributes)) geometry.setAttribute(name, attribute);
  const buffer = new InstanceStream(new Float32Array(MAX_VISIBLE * STRIDE), STRIDE);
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
  private eye!: Vector3;
  private subject!: Vector3;

  constructor(kit: ReadonlyMap<string, Model>, private readonly track: Track, private readonly field: LampField, uniforms: Record<string, IUniform>) {
    const material = shader({ vert: 'solid', uniforms: { ...materialUniforms, ...uniforms, uFade: { value: 0 } }, defines: { ...materialDefines, VEHICLE: 1, TRAILER: materialIndex.get('trailer')! }, doubleSided: true });
    for (const { id, length, width, height, heavy } of FLEET) {
      const model = need(kit, id);
      this.lamps.push(flatten(model));
      const close = id === 'semi' ? mergeGeometries([model.lod0, trailerTrim().lod0]) : model.lod0;
      const near = batch(close, material), far = model.lod1 ? batch(model.lod1, material) : near;
      // Beyond 300 m only the silhouette and the separately drawn lights resolve.
      const w = width / 2, l = length / 2;
      const shell = new Forge().use('paint').box(-w, 0.15, -l, w, heavy ? height : height * 0.65, l, 'b');
      if (!heavy) shell.use('glass').box(-w * 0.9, height * 0.65, -l * 0.5, w * 0.9, height, l * 0.7, 'b');
      const distant = batch(shell.model(id).lod0, material);
      this.distant.push(distant);
      this.near.push(near);
      this.far.push(far);
      this.meshes.push(...new Set([near.mesh, far.mesh, distant.mesh]));
    }
  }

  /**
   * Write every visible vehicle for this frame. Returns the next free light slot.
   * Vehicles standing between `eye` and `subject` are left out, so nothing ever swallows the camera.
   */
  update(sim: Sim, lights: Float32Array, slot: number, decals: Decals, spray: Spray, reach: number, eye: Vector3, subject: Vector3, forward: boolean): number {
    this.eye = eye;
    this.subject = subject;
    const { track } = this, { traffic, oncoming, pose, alpha } = sim;
    const { id } = CARS.find(c => c.tune === sim.player.tune)!;
    vehicleSound.car = id;
    vehicleSound.glass = sim.windshield;
    spray.align(sim, id);
    for (const list of this.batches) for (const b of list) b.count = 0;
    for (let i = 0; i < traffic.count; i++) {
      const s = track.wrap(traffic.prevS[i]! + track.delta(traffic.prevS[i]!, traffic.s[i]!) * alpha);
      const rel = track.delta(pose.s, s);
      if (rel > reach || rel < (forward ? -18 : -110)) continue;
      const d = traffic.prevD[i]! + (traffic.d[i]! - traffic.prevD[i]!) * alpha;
      const drift = (traffic.d[i]! - traffic.prevD[i]!) * 120 / Math.max(traffic.v[i]!, 6);
      const brake = traffic.accel[i]! < -1.1 ? 1 : 0;
      const turn = traffic.move[i] === Move.Cruise ? 0 : Math.sign(traffic.target[i]! - traffic.lane[i]!);
      slot = this.write(lights, slot, decals, spray, s, d, rel, drift, 1, traffic.kind[i]!, traffic.seed[i]!, brake, turn, traffic.v[i]!, sim.time);
    }
    for (let i = 0; i < MAX_ONCOMING; i++) {
      const s = track.wrap(oncoming.prevS[i]! + track.delta(oncoming.prevS[i]!, oncoming.s[i]!) * alpha);
      const rel = track.delta(pose.s, s);
      if (rel > reach || rel < (forward ? -18 : -60)) continue;
      slot = this.write(lights, slot, decals, spray, s, oncoming.d[i]!, rel, 0, -1, oncoming.kind[i]!, oncoming.seed[i]!, 0, 0, oncoming.v[i]!, sim.time);
    }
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
    const { eye, subject } = this, { length, width, height } = FLEET[kind]!;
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

  private write(
    lights: Float32Array, slot: number, decals: Decals, spray: Spray, s: number, d: number, rel: number, drift: number, way: 1 | -1,
    kind: number, seed: number, brake: number, turn: number, v: number, time: number,
  ): number {
    const f = this.track.sampleAt(s, d, this.frame);
    const { id, length, width, heavy } = FLEET[kind]!;
    const x = f.px + f.rx * d, y = f.py + f.ry * d, z = f.pz + f.rz * d;
    let fx = (f.fx + f.rx * drift) * way, fy = (f.fy + f.ry * drift) * way, fz = (f.fz + f.rz * drift) * way;
    const n = 1 / Math.sqrt(fx * fx + fy * fy + fz * fz);
    fx *= n; fy *= n; fz *= n;
    const rx = fy * f.uz - fz * f.uy, ry = fz * f.ux - fx * f.uz, rz = fx * f.uy - fy * f.ux;
    if (Math.abs(rel) < 40 && this.inTheWay(x, y, z, fx, fz, kind)) return slot;

    const b = (rel > 300 ? this.distant : Math.abs(rel) < LOD_FAR ? this.near : this.far)[kind]!;
    const out = b.buffer.array as Float32Array, o = b.count++ * STRIDE;
    const lamp = this.field.overhead(s, d, this.lamp);
    const paint = heavy ? TRAILERS[Math.floor(seed * TRAILERS.length)]! : PAINTS[Math.floor(seed * PAINTS.length)]!;
    out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = brake;
    out[o + 4] = fx; out[o + 5] = fy; out[o + 6] = fz; out[o + 7] = turn;
    out[o + 8] = f.ux; out[o + 9] = f.uy; out[o + 10] = f.uz; out[o + 11] = this.field.at(s, d, 1);
    out[o + 12] = lamp.right * way; out[o + 13] = lamp.up; out[o + 14] = lamp.ahead * way; out[o + 15] = lamp.power;
    out[o + 16] = paint[0]; out[o + 17] = paint[1]; out[o + 18] = paint[2]; out[o + 19] = seed;

    if (rel < 260 && rel > -40) {
      decals.shadow(x, y, z, fx, fy, fz, rx, ry, rz, length / 2 + 0.35, width / 2 + 0.3, 0.95);
      if (Math.abs(rel) < 45) {
        const [front, rear, track] = CONTACTS[id];
        for (let side = -1; side <= 1; side += 2) {
          const offset = track * side;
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
      const [, back, track] = CONTACTS[id], red = way > 0 ? 1 : 0;
      const strength = (heavy ? 1.29 : .54) * (1 - indoors(s));
      for (let side = -1; side <= 1; side += 2) {
        const tyre = side * track;
        spray.tyre(x - fx * back + rx * tyre, y - fy * back + ry * tyre, z - fz * back + rz * tyre,
          fx, fy, fz, v, strength, heavy ? 1.26 : .69, red);
      }
    }

    const { data, n: count } = this.lamps[kind]!;
    const blink = ((time * 1.55 + seed) % 1) >= 0.5;
    /* Only one side of a vehicle faces the camera, so half its lamps never need a light. */
    const rearVisible = (this.eye.x - x) * fx + (this.eye.z - z) * fz < 0;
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
    return slot;
  }
}
