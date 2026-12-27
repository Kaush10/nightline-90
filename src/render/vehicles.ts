import {
  type BufferGeometry, DynamicDrawUsage, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute,
  type IUniform, type Mesh, type RawShaderMaterial, type Vector3,
} from 'three';
import { coatOf } from '../career/shop';
import { FLEET, PATROL, RIVAL } from '../sim/fleet';
import { RIVALS } from '../sim/rivals';
import { type Sim } from '../sim/sim';
import { Move, MAX_ONCOMING, MAX_TRAFFIC } from '../sim/traffic';
import { tunnelAt } from '../world/fork';
import { makeFrame } from '../world/track';
import { type CarData, type Emitter, need, type Model } from './assets';
import { Forge } from './forge';
import type { LampField } from './lamps';
import { LIGHT_LOOKS, LIGHT_STRIDE, OMNI } from './lightRecord';
import { materialIndex } from './materials';
import { RivalCar } from './rivalCar';
import { materialDefines, materialUniforms, plainMesh, shader } from './shaders';
import type { View } from './stream';
import type { Decals, Spray } from './weather';

const STRIDE = 20;
const LOD_FAR = 52, SILHOUETTE = 225;
/** Both signals at once, in a slot that otherwise holds -1 for left and 1 for right. */
const HAZARDS = 2;
const MAX_VISIBLE = MAX_TRAFFIC + MAX_ONCOMING;
const TURN = Math.PI * 2;

/** Muted real-world car colours, weighted by repetition. */
const PAINTS: readonly (readonly [number, number, number])[] = [
  [0.68, 0.70, 0.72], [0.045, 0.048, 0.055], [0.24, 0.25, 0.27], [0.42, 0.44, 0.47], [0.74, 0.74, 0.71], [0.36, 0.022, 0.024],
  [0.018, 0.075, 0.22], [0.030, 0.034, 0.040], [0.34, 0.28, 0.20], [0.012, 0.12, 0.125], [0.42, 0.13, 0.022], [0.05, 0.12, 0.075],
];
const TRAILERS: readonly (readonly [number, number, number])[] = [[0.75, 0.76, 0.78], [0.42, 0.44, 0.46], [0.62, 0.60, 0.55], [0.12, 0.20, 0.30], [0.72, 0.73, 0.75]];

interface Batch { readonly mesh: Mesh; readonly geometry: InstancedBufferGeometry; readonly buffer: InstancedInterleavedBuffer; count: number }

/** Emitters flattened per archetype, so the light loop touches no objects. */
interface Lamps { readonly data: Float32Array; readonly n: number }
const enum L { Right, Up, Fwd, Kind, Width, Stride }
const LAMP_KINDS = ['head', 'tail', 'turn_l', 'turn_r', 'marker', 'red', 'blue'] as const;
/** Times a second the red and blue on a patrol car's roof each come round. Slow enough to be safe to look at. */
const BEACON = 1.4;

/** Stands in for a batch while the rival, which has none, is lit and shadowed. */
const alone = new Float32Array(STRIDE);

function batch(base: BufferGeometry, material: RawShaderMaterial, scaled = false): Batch {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(base.index);
  for (const [name, attribute] of Object.entries(base.attributes)) geometry.setAttribute(name, attribute);
  const stride = scaled ? STRIDE + 3 : STRIDE;
  // Each active batch fits in 14 KiB. A single full upload skips the
  // renderer's range sort and merge on every traffic draw.
  const buffer = new InstancedInterleavedBuffer(new Float32Array(MAX_VISIBLE * stride), stride, 1).setUsage(DynamicDrawUsage);
  if (scaled) geometry.setAttribute('iDimensions', new InterleavedBufferAttribute(buffer, 3, STRIDE));
  ['iPos', 'iFwd', 'iUp', 'iLamp', 'iTint'].forEach((name, k) => geometry.setAttribute(name, new InterleavedBufferAttribute(buffer, 4, k * 4)));
  geometry.instanceCount = 0;
  return { mesh: plainMesh(geometry, material, 5), geometry, buffer, count: 0 };
}

function flatten(emitters: readonly Emitter[]): Lamps {
  const lamps = emitters.filter((e) => (LAMP_KINDS as readonly string[]).includes(e.kind));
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
  private readonly batches: Batch[] = [];
  private readonly lamps: Lamps[] = [];
  /** The lamps of each rival's car, and the one car that is on the road. */
  private readonly rivalLamps: Lamps[];
  readonly rival: RivalCar;
  private readonly frame = makeFrame();
  private view!: View;
  private subject!: Vector3;

  constructor(kit: ReadonlyMap<string, Model>, cars: CarData, private readonly field: LampField, uniforms: Record<string, IUniform>) {
    const material = shader({ vert: 'solid', uniforms: { ...materialUniforms, ...uniforms }, defines: { ...materialDefines, VEHICLE: 1, TRAILER: materialIndex.get('trailer')! }, doubleSided: true });
    // Beyond 225 m the ten vehicles share two silhouettes. Preserve each
    // vehicle's dimensions and lights, with one draw per silhouette.
    const distant = shader({ vert: 'solid', uniforms: material.uniforms,
      defines: { ...materialDefines, VEHICLE: 1, TRAILER: materialIndex.get('trailer')!, DISTANT: 1 }, doubleSided: true });
    for (const heavy of [false, true]) {
      const shell = new Forge().use('paint').box(-.5, 0, -.5, .5, heavy ? 1 : .65, .5, 'b');
      if (!heavy) shell.use('glass').box(-.45, .65, -.25, .45, 1, .35, 'b');
      const b = batch(shell.geometry(), distant, true);
      this.distant.push(b);
      this.batches.push(b);
    }
    this.rival = new RivalCar(cars, field, uniforms);
    this.rivalLamps = RIVALS.map(({ car }) => flatten(cars.fittings[car].lamps));
    for (const { id } of FLEET) {
      if (id === 'rival') continue;
      const model = need(kit, id);
      this.lamps.push(flatten(model.emitters));
      const near = batch(model.lod0, material), far = model.lod1 ? batch(model.lod1, material) : near;
      this.near.push(near);
      this.far.push(far);
      this.batches.push(near);
      if (far !== near) this.batches.push(far);
    }
    this.batches.sort((a, b) => (a.mesh.material as RawShaderMaterial).id - (b.mesh.material as RawShaderMaterial).id);
    for (const b of this.batches) this.meshes.push(b.mesh);
    this.meshes.push(this.rival.mesh);
  }

  /**
   * Write every visible vehicle for this frame, around `from` on the loop and looking `facing` along it. Returns the next free light slot.
   * Vehicles standing between `eye` and `subject` are left out, so nothing ever swallows the camera.
   */
  update(sim: Sim, lights: Float32Array, slot: number, decals: Decals, spray: Spray, reach: number, view: View, subject: Vector3, forward: boolean, from: number, facing: 1 | -1): number {
    this.view = view;
    this.subject = subject;
    for (let i = 0; i < this.batches.length; i++) this.batches[i]!.count = 0;
    this.rival.hide();
    slot = this.write(sim, lights, slot, decals, spray, reach, forward ? -18 : -110, 1, from, facing);
    slot = this.write(sim, lights, slot, decals, spray, reach, forward ? -18 : -60, -1, from, facing);
    for (let i = 0; i < this.batches.length; i++) {
      const b = this.batches[i]!;
      b.geometry.instanceCount = b.count;
      b.mesh.visible = b.count > 0;
      if (b.count) b.buffer.needsUpdate = true;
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
  private write(sim: Sim, lights: Float32Array, slot: number, decals: Decals, spray: Spray, reach: number, behind: number, way: 1 | -1, from: number, facing: 1 | -1): number {
    const { traffic, oncoming, alpha, track } = sim;
    const cars = way > 0 ? traffic : oncoming, countCars = way > 0 ? traffic.count : MAX_ONCOMING;
    const trackLen = track.length, half = trackLen * 0.5;
    const { eye, forward: vf, right: vr } = this.view;
    const ex = eye.x, ey = eye.y, ez = eye.z, vfx = vf.x, vfy = vf.y, vfz = vf.z, vrx = vr.x, vry = vr.y, vrz = vr.z;
    const f = this.frame;
    for (let car = 0; car < countCars; car++) {
      const prev = cars.prevS[car]!;
      let ds = cars.s[car]! - prev;
      if (ds > half) ds -= trackLen;
      else if (ds < -half) ds += trackLen;
      let s = prev + ds * alpha;
      if (s < 0) s += trackLen;
      else if (s >= trackLen) s -= trackLen;
      let rel = s - from;
      if (rel > half) rel -= trackLen;
      else if (rel < -half) rel += trackLen;
      rel *= facing;
      if (rel > reach || rel < behind) continue;
      const kind = cars.kind[car]!, seed = cars.seed[car]!, v = cars.v[car]!;
      let d = cars.d[car]!, brake = 0, turn = 0, drift = 0, rock = 0, yields = 0, startled = 0;
      if (way > 0) {
        const prevD = traffic.prevD[car]!, delta = d - prevD;
        d = prevD + delta * alpha;
        drift = delta * 120 / (v > 6 ? v : 6);
        brake = traffic.accel[car]! < -1.1 ? 1 : 0;
        yields = traffic.yielding[car]! > 0 ? 1 : 0;
        // Light the first blink immediately, and quicken it in answer to high beams.
        if (traffic.move[car] !== Move.Cruise && (traffic.moveT[car]! * (yields ? 2.3 : 1.55)) % 1 < .5) {
          turn = Math.sign(traffic.target[car]! - traffic.lane[car]!);
        }
        rock = traffic.rock[car]!;
        // A driver passed within a hair's breadth stabs at the brakes. One who has been hit puts the hazards on.
        startled = traffic.startled[car]!;
        if (startled || traffic.struck[car]) brake = 1;
        if (kind === PATROL && traffic.move[car] === Move.Cruise) turn = (sim.time * BEACON) % 1 < .5 ? -1 : 1;
        if (traffic.struck[car]) turn = (sim.time * 1.55) % 1 < .5 ? HAZARDS : 0;
      }
      f.s = s;
      f.d = d;
      track.resolve(f);
      const { length, width, height, heavy } = FLEET[kind]!;
      const x = f.px + f.rx * d, y = f.py + f.ry * d, z = f.pz + f.rz * d;
      // Keep enough space around off-screen bodies for their lamp pools,
      // wakes and reflected strips. Distant vehicles only cast halos.
      const ox = x - ex, oy = y - ey, oz = z - ez;
      if (Math.abs(ox * vrx + oy * vry + oz * vrz) > ox * vfx + oy * vfy + oz * vfz + length * .5 + (rel > 300 ? 4 : 14)) continue;
      let fx = (f.fx + f.rx * drift) * way, fy = (f.fy + f.ry * drift) * way, fz = (f.fz + f.rz * drift) * way;
      const n = 1 / Math.sqrt(fx * fx + fy * fy + fz * fz);
      fx *= n; fy *= n; fz *= n;
      const rx = fy * f.uz - fz * f.uy, ry = fz * f.ux - fx * f.uz, rz = fx * f.uy - fy * f.ux;
      if (Math.abs(rel) < 40 && this.inTheWay(x, y, z, fx, fz, kind)) continue;

      const racing = kind === RIVAL, beams = racing ? traffic.beams : 0, distant = rel > SILHOUETTE;
      if (racing) this.rival.dress(traffic.rival);
      const b = racing && !distant ? undefined : distant ? this.distant[+heavy]! : (Math.abs(rel) < LOD_FAR ? this.near : this.far)[kind]!;
      const out = b ? b.buffer.array as Float32Array : alone, o = b ? b.count++ * b.buffer.stride : 0;
      if (!b) {
        const a = traffic.accel[car]!;
        this.rival.place(f, x, y, z, fx, fy, fz, drift * -.32 + rock * .085, a * (a < 0 ? .0035 : .002), s, brake, turn, beams, this.view.eye);
      } else if (distant) {
        out[o + STRIDE] = width;
        out[o + STRIDE + 1] = height;
        out[o + STRIDE + 2] = length;
      } else this.field.overhead(f, out, o + 12, way);
      const paint = racing ? coatOf(RIVALS[traffic.rival]!.id).color : heavy ? TRAILERS[Math.floor(seed * TRAILERS.length)]! : PAINTS[Math.floor(seed * PAINTS.length)]!;
      out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = brake;
      out[o + 4] = fx; out[o + 5] = fy; out[o + 6] = fz; out[o + 7] = turn;
      out[o + 8] = f.ux; out[o + 9] = f.uy; out[o + 10] = f.uz;
      out[o + 16] = paint[0]; out[o + 17] = paint[1]; out[o + 18] = paint[2]; out[o + 19] = seed;

      if (rel < 260 && rel > -40) {
        const pool = way > 0 ? (rel < 200 ? .047 : 0) : (rel < 240 ? .034 : 0);
        decals.traffic(out, o, kind, pool);
      }
      if (rel < 130 && rel > -30 && v > 14) {
        const strength = (heavy ? 1.29 : .54) * (1 - tunnelAt(s, d));
        spray.traffic(out, o, kind, v, strength, way > 0 ? 1 : 0);
      }
      // Buffeted sideways on its springs, after its shadow is laid, so that stays with the road.
      if (rock) {
        out[o] = x + rx * rock * .13; out[o + 1] = y + ry * rock * .13; out[o + 2] = z + rz * rock * .13;
        out[o + 8]! += rx * rock * .085; out[o + 9]! += ry * rock * .085; out[o + 10]! += rz * rock * .085;
      }

      const { data, n: count } = racing ? this.rivalLamps[traffic.rival]! : this.lamps[kind]!;
      /* Only one side of a vehicle faces the camera, so half its lamps never need a light. */
      const rearVisible = (this.view.eye.x - x) * fx + (this.view.eye.z - z) * fz < 0;
      const heading = Math.atan2(fx, -fz) + (rearVisible ? Math.PI : 0);
      const spill = .44 + .42 * Math.min(1, Math.abs(rel) / 85);
      for (let i = 0; i < count; i++) {
        const k = i * L.Stride, lampKind = data[k + L.Kind]!;
        // High beams on full light up the rain around the nose, so they can be seen from behind as well.
        if (lampKind === 0 ? rearVisible && !beams : !rearVisible && lampKind < 4) continue;
        if (lampKind === 2 && turn !== -1 && turn !== HAZARDS) continue;
        if (lampKind === 3 && turn <= 0) continue;
        if (lampKind === 4 && Math.abs(rel) > 420) continue;
        const right = data[k]!, up = data[k + L.Up]!, fwd = data[k + L.Fwd]!;
        const lx = x + rx * right + fx * fwd, ly = y + ry * right + fy * fwd, lz = z + rz * right + fz * fwd;
        const look = lampKind === 0 ? LIGHT_LOOKS.head! : lampKind === 1 ? LIGHT_LOOKS.tail! : lampKind === 4 ? LIGHT_LOOKS.marker!
          : lampKind === 5 ? LIGHT_LOOKS.red! : lampKind === 6 ? LIGHT_LOOKS.blue! : LIGHT_LOOKS.turn_l!;
        // A car that has been flashed answers with a signal nobody could miss.
        const answer = lampKind === 2 || lampKind === 3 ? yields : 0;
        // Red and blue take turns, each sweeping out across the bar.
        const swing = lampKind > 4 ? Math.max(0, Math.sin(sim.time * BEACON * TURN - Math.abs(right) * 1.6 + (lampKind === 5 ? 0 : TURN / 2))) : 0;
        const power = lampKind > 4 ? .1 + 8 * swing : spill * (lampKind === 1 ? .88 + brake * 1.45 + startled * 5 : 1 + 1.6 * answer + (lampKind ? 0 : 7 * beams)), size = lampKind > 4 ? 2.2 : 1 + .5 * (data[k + L.Width]! - 1);
        const j = slot++ * LIGHT_STRIDE;
        lights[j] = lx + f.ux * up; lights[j + 1] = ly + f.uy * up; lights[j + 2] = lz + f.uz * up;
        lights[j + 3] = look.width * size;
        lights[j + 4] = look.color[0] * power; lights[j + 5] = look.color[1] * power; lights[j + 6] = look.color[2] * power;
        lights[j + 7] = lampKind > 4 ? look.halo * (.6 + 2.2 * swing) : look.halo * spill * (1 + brake * .45 + answer * .9 + (lampKind ? 0 : 1.8 * beams));
        lights[j + 8] = lx; lights[j + 9] = ly; lights[j + 10] = lz;
        lights[j + 11] = lampKind >= 4 || (!lampKind && beams) ? OMNI : heading;
      }
    }
    return slot;
  }
}
