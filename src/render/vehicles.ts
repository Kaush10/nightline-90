import {
  type BufferGeometry, DynamicDrawUsage, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, type IUniform, type Mesh, type RawShaderMaterial, type Vector3,
} from 'three';
import { FLEET } from '../sim/fleet';
import { type Sim } from '../sim/sim';
import { Move, MAX_ONCOMING, MAX_TRAFFIC } from '../sim/traffic';
import { makeFrame, type Track } from '../world/track';
import { need, type Model } from './assets';
import type { LampField } from './lamps';
import { LIGHT_LOOKS, writeLight } from './lightField';
import { materialDefines, materialUniforms, plainMesh, shader } from './shaders';
import type { Decals, Spray } from './weather';

const STRIDE = 20;
const LOD_FAR = 95;
const MAX_VISIBLE = MAX_TRAFFIC + MAX_ONCOMING;

/** Muted real-world car colours, weighted by repetition. */
const PAINTS: readonly (readonly [number, number, number])[] = [
  [0.62, 0.64, 0.66], [0.055, 0.058, 0.065], [0.20, 0.21, 0.23], [0.34, 0.36, 0.39], [0.055, 0.058, 0.065], [0.70, 0.70, 0.68],
  [0.24, 0.018, 0.022], [0.028, 0.06, 0.13], [0.09, 0.10, 0.095], [0.16, 0.13, 0.10], [0.20, 0.21, 0.23], [0.02, 0.09, 0.10],
];
const TRAILERS: readonly (readonly [number, number, number])[] = [[0.75, 0.76, 0.78], [0.42, 0.44, 0.46], [0.62, 0.60, 0.55], [0.12, 0.20, 0.30], [0.72, 0.73, 0.75]];

interface Batch { readonly mesh: Mesh; readonly geometry: InstancedBufferGeometry; readonly buffer: InstancedInterleavedBuffer; count: number }

/** Emitters flattened per archetype, so the light loop touches no objects. */
interface Lamps { readonly data: Float32Array; readonly n: number }
const enum L { Right, Up, Fwd, Kind, Width, Stride }
const LAMP_KINDS = ['head', 'tail', 'turn_l', 'turn_r', 'marker'] as const;

function batch(base: BufferGeometry, material: RawShaderMaterial): Batch {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(base.index);
  for (const [name, attribute] of Object.entries(base.attributes)) geometry.setAttribute(name, attribute);
  const buffer = new InstancedInterleavedBuffer(new Float32Array(MAX_VISIBLE * STRIDE), STRIDE, 1);
  buffer.setUsage(DynamicDrawUsage);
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
  private readonly lamps: Lamps[] = [];
  private readonly frame = makeFrame();
  private eye!: Vector3;
  private subject!: Vector3;

  constructor(kit: ReadonlyMap<string, Model>, private readonly track: Track, private readonly field: LampField, uniforms: Record<string, IUniform>) {
    for (const { id } of FLEET) {
      const model = need(kit, id);
      this.lamps.push(flatten(model));
      const material = shader({ vert: 'solid', uniforms: { ...materialUniforms, ...uniforms, uFade: { value: 0 } }, defines: { ...materialDefines, VEHICLE: 1 }, doubleSided: true });
      for (const [list, lod] of [[this.near, model.lod0], [this.far, model.lod1 ?? model.lod0]] as const) {
        const b = batch(lod, material);
        list.push(b);
        this.meshes.push(b.mesh);
      }
    }
  }

  /**
   * Write every visible vehicle for this frame. Returns the next free light slot.
   * Vehicles standing between `eye` and `subject` are left out, so nothing ever swallows the camera.
   */
  update(sim: Sim, lights: Float32Array, slot: number, decals: Decals, spray: Spray, reach: number, eye: Vector3, subject: Vector3): number {
    this.eye = eye;
    this.subject = subject;
    const { track } = this, { traffic, oncoming, pose, alpha } = sim;
    for (const b of this.near) b.count = 0;
    for (const b of this.far) b.count = 0;
    for (let i = 0; i < traffic.count; i++) {
      const s = track.wrap(traffic.prevS[i]! + track.delta(traffic.prevS[i]!, traffic.s[i]!) * alpha);
      const rel = track.delta(pose.s, s);
      if (rel > reach || rel < -110) continue;
      const d = traffic.prevD[i]! + (traffic.d[i]! - traffic.prevD[i]!) * alpha;
      const drift = (traffic.d[i]! - traffic.prevD[i]!) * 120 / Math.max(traffic.v[i]!, 6);
      const brake = traffic.accel[i]! < -1.1 ? 1 : 0;
      const turn = traffic.move[i] === Move.Cruise ? 0 : Math.sign(traffic.target[i]! - traffic.lane[i]!);
      slot = this.write(lights, slot, decals, spray, s, d, rel, drift, 1, traffic.kind[i]!, traffic.seed[i]!, brake, turn, traffic.v[i]!, sim.time);
    }
    for (let i = 0; i < MAX_ONCOMING; i++) {
      const s = track.wrap(oncoming.prevS[i]! + track.delta(oncoming.prevS[i]!, oncoming.s[i]!) * alpha);
      const rel = track.delta(pose.s, s);
      if (rel > reach || rel < -60) continue;
      slot = this.write(lights, slot, decals, spray, s, oncoming.d[i]!, rel, 0, -1, oncoming.kind[i]!, oncoming.seed[i]!, 0, 0, oncoming.v[i]!, sim.time);
    }
    for (const list of [this.near, this.far]) {
      for (const b of list) {
        b.geometry.instanceCount = b.count;
        b.mesh.visible = b.count > 0;
        if (!b.count) continue;
        b.buffer.clearUpdateRanges();
        b.buffer.addUpdateRange(0, b.count * STRIDE);
        b.buffer.needsUpdate = true;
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
    for (const [at, step, half] of [[along, dAlong, length / 2 + 0.5], [across, dAcross, width / 2 + 0.45]] as const) {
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
    const f = this.track.sample(s, this.frame);
    const { length, width, heavy } = FLEET[kind]!;
    const x = f.px + f.rx * d, y = f.py + f.ry * d, z = f.pz + f.rz * d;
    let fx = (f.fx + f.rx * drift) * way, fy = (f.fy + f.ry * drift) * way, fz = (f.fz + f.rz * drift) * way;
    const n = 1 / Math.hypot(fx, fy, fz);
    fx *= n; fy *= n; fz *= n;
    const rx = fy * f.uz - fz * f.uy, ry = fz * f.ux - fx * f.uz, rz = fx * f.uy - fy * f.ux;
    if (Math.abs(rel) < 40 && this.inTheWay(x, y, z, fx, fz, kind)) return slot;

    const b = (Math.abs(rel) < LOD_FAR ? this.near : this.far)[kind]!;
    const out = b.buffer.array as Float32Array, o = b.count++ * STRIDE;
    const lamp = this.field.nearest(s);
    const paint = heavy ? TRAILERS[Math.floor(seed * TRAILERS.length)]! : PAINTS[Math.floor(seed * PAINTS.length)]!;
    out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = brake;
    out[o + 4] = fx; out[o + 5] = fy; out[o + 6] = fz; out[o + 7] = turn;
    out[o + 8] = f.ux; out[o + 9] = f.uy; out[o + 10] = f.uz; out[o + 11] = this.field.at(s, d, 1);
    out[o + 12] = (lamp.d - d) * way; out[o + 13] = lamp.h; out[o + 14] = this.track.delta(s, lamp.s) * way; out[o + 15] = lamp.power * this.field.open(s);
    out[o + 16] = paint[0]; out[o + 17] = paint[1]; out[o + 18] = paint[2]; out[o + 19] = seed;

    if (rel < 260 && rel > -40) {
      decals.shadow(x, y, z, fx, fy, fz, rx, ry, rz, length / 2 + 0.35, width / 2 + 0.3, 0.86);
      if (way > 0 ? rel < 200 : rel < 240) decals.pool(x + fx * (length / 2 + 9), y + fy * (length / 2 + 9), z + fz * (length / 2 + 9), fx, fy, fz, rx, ry, rz, 9.5, 2.9, way > 0 ? 0.075 : 0.05);
    }
    if (rel < 130 && rel > -30 && v > 14) {
      const back = length * 0.42, red = way > 0 ? 1 : 0;
      if (heavy) for (const side of [-1, 1]) spray.emit(x - fx * back + rx * side, y, z - fz * back + rz * side, fx, fy, fz, v, 3, 1.7, red);
      else spray.emit(x - fx * back, y, z - fz * back, fx, fy, fz, v, 0.5, 0.95, red);
    }

    const { data, n: count } = this.lamps[kind]!;
    const blink = ((time * 1.55 + seed) % 1) >= 0.5;
    /* Only one side of a vehicle faces the camera, so half its lamps never need a light. */
    const rearVisible = way > 0 ? rel > -4 : rel < 4;
    for (let i = 0; i < count; i++) {
      const k = i * L.Stride, lampKind = data[k + L.Kind]!;
      if (lampKind === 0 ? rearVisible : !rearVisible && lampKind !== 4) continue;
      if (lampKind === 2 && !(turn < 0 && blink)) continue;
      if (lampKind === 3 && !(turn > 0 && blink)) continue;
      if (lampKind === 4 && Math.abs(rel) > 420) continue;
      const right = data[k]!, up = data[k + L.Up]!, fwd = data[k + L.Fwd]!;
      const lx = x + rx * right + fx * fwd, ly = y + ry * right + fy * fwd, lz = z + rz * right + fz * fwd;
      const look = lampKind === 0 ? LIGHT_LOOKS.head! : lampKind === 1 ? LIGHT_LOOKS.tail! : lampKind === 4 ? LIGHT_LOOKS.marker! : LIGHT_LOOKS.turn_l!;
      const power = lampKind === 1 ? 1 + brake * 1.9 : 1, size = data[k + L.Width]!;
      const heading = lampKind === 4 ? null : Math.atan2(fx, -fz) + (lampKind === 0 ? 0 : Math.PI);
      writeLight(lights, slot++, lx + f.ux * up, ly + f.uy * up, lz + f.uz * up, lx, ly, lz, look.width * size,
        look.color[0] * power, look.color[1] * power, look.color[2] * power, look.halo * (1 + brake * 0.35), heading);
    }
    return slot;
  }
}
