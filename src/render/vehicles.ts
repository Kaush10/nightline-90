import {
  type BufferGeometry, InstancedBufferGeometry, InterleavedBufferAttribute,
  type IUniform, type Mesh, type RawShaderMaterial, type Vector3,
} from 'three';
import { coatOf } from '../career/shop';
import { FLEET, PATROL, RIVAL } from '../sim/fleet';
import { RIVALS } from '../sim/rivals';
import { Po, type Sim } from '../sim/sim';
import { Move, MAX_ONCOMING, MAX_TRAFFIC, type Traffic } from '../sim/traffic';
import { TUNNEL } from '../world/corridor';
import { DECK } from '../world/fork';
import { Fr, makeFrame } from '../world/track';
import { type CarData, type Emitter, need, type Model } from './assets';
import { Forge } from './forge';
import type { LampField } from './lamps';
import { LIGHT_LOOKS, LIGHT_STRIDE, OMNI } from './lightRecord';
import { materialIndex } from './materials';
import { RivalCar } from './rivalCar';
import { addMover, materialDefines, materialUniforms, mover, plainMesh, shader, spillLight } from './shaders';
import { InstanceStream, type View } from './stream';
import type { Decals, Spray } from './weather';

const STRIDE = 20;
const LOD_FAR = 52, SILHOUETTE = 225;
/** Both signals at once, in a slot that otherwise holds -1 for left and 1 for right. */
const HAZARDS = 2;
const MAX_VISIBLE = MAX_TRAFFIC + MAX_ONCOMING;
const TURN = Math.PI * 2;

/** Muted real-world car colours, weighted by repetition, packed as RGB triples. */
const PAINTS = new Float32Array([
  0.68, 0.70, 0.72, 0.045, 0.048, 0.055, 0.24, 0.25, 0.27, 0.42, 0.44, 0.47, 0.74, 0.74, 0.71, 0.36, 0.022, 0.024,
  0.018, 0.075, 0.22, 0.030, 0.034, 0.040, 0.34, 0.28, 0.20, 0.012, 0.12, 0.125, 0.42, 0.13, 0.022, 0.05, 0.12, 0.075,
]);
const PAINT_COUNT = PAINTS.length / 3;
/** Every patrol car is the white in that list. */
const PATROL_PAINT = 4;
const TRAILERS = new Float32Array([0.75, 0.76, 0.78, 0.42, 0.44, 0.46, 0.62, 0.60, 0.55, 0.12, 0.20, 0.30, 0.72, 0.73, 0.75]);
const TRAILER_COUNT = TRAILERS.length / 3;
const FLEET_LEN = Float64Array.from(FLEET, (f) => f.length);
const FLEET_WID = Float64Array.from(FLEET, (f) => f.width);
const FLEET_HGT = Float64Array.from(FLEET, (f) => f.height);
const FLEET_HVY = Uint8Array.from(FLEET, (f) => (f.heavy ? 1 : 0));

interface Batch { readonly mesh: Mesh; readonly geometry: InstancedBufferGeometry; readonly buffer: InstanceStream; count: number }

/** Emitters flattened per archetype, so the light loop touches no objects. */
interface Lamps { readonly data: Float32Array; readonly n: number }
const enum L { Right, Up, Fwd, Kind, Width, Stride }
const LAMP_KINDS = ['head', 'tail', 'turn_l', 'turn_r', 'marker', 'red', 'blue'] as const;
/** Flattened lamp look table indexed by lampKind (0..6): r, g, b, width, halo. */
const LAMP_LOOK = new Float32Array(LAMP_KINDS.length * 5);
for (let i = 0; i < LAMP_KINDS.length; i++) {
  const look = LIGHT_LOOKS[LAMP_KINDS[i]!]!;
  const o = i * 5;
  LAMP_LOOK[o] = look.color[0]; LAMP_LOOK[o + 1] = look.color[1]; LAMP_LOOK[o + 2] = look.color[2];
  LAMP_LOOK[o + 3] = look.width; LAMP_LOOK[o + 4] = look.halo;
}
/** Times a second the red and blue on a patrol car's roof each come round. Slow enough to be safe to look at. */
const BEACON = 1.4;

/** How far a patrol car's red and blue have swung, from all red at 1 to all blue at -1. Lamps further out along the bar run `late`, radians, and the bar as a whole half of one. */
export const beacon = (time: number, late = .5): number => Math.sin(time * BEACON * TURN - late);

/** Which signals of a vehicle are lit just now: -1 left, 1 right, HAZARDS both. One that has been hit puts its hazards on. */
export function signals(traffic: Traffic, car: number, time: number): number {
  if (traffic.struck[car]) return (time * 1.55) % 1 < .5 ? HAZARDS : 0;
  // Light the first blink immediately, and quicken it in answer to high beams.
  if (traffic.move[car] === Move.Cruise || (traffic.moveT[car]! * (traffic.yielding[car]! > 0 ? 2.3 : 1.55)) % 1 >= .5) return 0;
  return Math.sign(traffic.target[car]! - traffic.lane[car]!);
}

/** Stands in for a batch while the rival, which has none, is lit and shadowed. */
const alone = new Float32Array(STRIDE);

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
      b.buffer.upload(b.count);
    }
    return slot;
  }

  /** Interpolate directly into each carriageway's batches, without passing a pose per vehicle. */
  private write(sim: Sim, lights: Float32Array, slot: number, decals: Decals, spray: Spray, reach: number, behind: number, way: 1 | -1, from: number, facing: 1 | -1): number {
    const { traffic, oncoming, track } = sim, alpha = sim.f[0]!, simTime = sim.f[2]!;
    const cars = way > 0 ? traffic : oncoming, countCars = way > 0 ? traffic.count : MAX_ONCOMING;
    const trackLen = track.length, half = trackLen * 0.5;
    const { eye, forward: vf, right: vr } = this.view;
    const ex = eye.x, ey = eye.y, ez = eye.z, vfx = vf.x, vfy = vf.y, vfz = vf.z, vrx = vr.x, vry = vr.y, vrz = vr.z;
    const pf = sim.pose.f, ps = pf[Po.S]!, pd = pf[Po.D]!;
    const playerUpper = ps > DECK.from && ps < DECK.to && pd > DECK.divider && pd < 21;
    const beaconPhase = simTime * BEACON * TURN;
    const patrolTurn = Math.sin(beaconPhase - .5) > 0 ? -1 : 1;
    const hazardOn = (simTime * 1.55) % 1 < .5 ? HAZARDS : 0;
    const f = this.frame, fd = f.f;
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
      let hidden = rel > reach || rel < behind;
      if (hidden && cars.kind[car] !== PATROL) continue;
      const kind = cars.kind[car]!, seed = cars.seed[car]!, v = cars.v[car]!;
      let d = cars.d[car]!, brake = 0, turn = 0, drift = 0, rock = 0, yields = 0, startled = 0;
      if (way > 0) {
        const prevD = traffic.prevD[car]!, delta = d - prevD;
        d = prevD + delta * alpha;
        drift = delta * 120 / (v > 6 ? v : 6);
        brake = traffic.accel[car]! < -1.1 ? 1 : 0;
        yields = traffic.yielding[car]! > 0 ? 1 : 0;
        rock = traffic.rock[car]!;
        startled = traffic.startled[car]!;
        const struck = traffic.struck[car]!;
        if (startled || struck) brake = 1;
        if (kind === PATROL && !struck) turn = patrolTurn;
        else if (struck) turn = hazardOn;
        else if (traffic.move[car] !== Move.Cruise && (traffic.moveT[car]! * (yields ? 2.3 : 1.55)) % 1 < .5) {
          const diff = traffic.target[car]! - traffic.lane[car]!;
          turn = diff > 0 ? 1 : diff < 0 ? -1 : 0;
        }
      }
      fd[Fr.S] = s;
      fd[Fr.D] = d;
      track.resolve(f);
      const length = FLEET_LEN[kind]!, width = FLEET_WID[kind]!, height = FLEET_HGT[kind]!, heavy = FLEET_HVY[kind]!;
      const frx = fd[Fr.Rx]!, fry = fd[Fr.Ry]!, frz = fd[Fr.Rz]!;
      const fux = fd[Fr.Ux]!, fuy = fd[Fr.Uy]!, fuz = fd[Fr.Uz]!;
      const x = fd[Fr.Px]! + frx * d, y = fd[Fr.Py]! + fry * d, z = fd[Fr.Pz]! + frz * d;
      // Keep enough space around off-screen bodies for their lamp pools,
      // wakes and reflected strips. Distant vehicles only cast halos.
      const ox = x - ex, oy = y - ey, oz = z - ez;
      hidden ||= Math.abs(ox * vrx + oy * vry + oz * vrz) > ox * vfx + oy * vfy + oz * vfz + length * .5 + (rel > 300 ? 4 : 14);
      if (hidden && kind !== PATROL) continue;
      let fx = (fd[Fr.Fx]! + frx * drift) * way, fy = (fd[Fr.Fy]! + fry * drift) * way, fz = (fd[Fr.Fz]! + frz * drift) * way;
      const n = 1 / Math.sqrt(fx * fx + fy * fy + fz * fz);
      fx *= n; fy *= n; fz *= n;
      const rx = fy * fuz - fz * fuy, ry = fz * fux - fx * fuz, rz = fx * fuy - fy * fux;
      if (Math.abs(rel) < 40 && ey - y <= height + 0.35) {
        const sx = this.subject.x - ex, sz = this.subject.z - ez;
        const along = -ox * fx - oz * fz, across = -oz * fx + ox * fz, dAlong = sx * fx + sz * fz, dAcross = sz * fx - sx * fz;
        let t0 = 0, t1 = 0.75, hit = true;
        const h0 = length * 0.5 + 0.5;
        if (Math.abs(dAlong) < 1e-6) { if (Math.abs(along) > h0) hit = false; }
        else {
          const a = (-h0 - along) / dAlong, b = (h0 - along) / dAlong;
          const lo = a < b ? a : b, hi = a < b ? b : a;
          if (lo > t0) t0 = lo;
          if (hi < t1) t1 = hi;
        }
        if (hit) {
          const h1 = width * 0.5 + 0.45;
          if (Math.abs(dAcross) < 1e-6) { if (Math.abs(across) > h1) hit = false; }
          else {
            const a = (-h1 - across) / dAcross, b = (h1 - across) / dAcross;
            const lo = a < b ? a : b, hi = a < b ? b : a;
            if (lo > t0) t0 = lo;
            if (hi < t1) t1 = hi;
          }
        }
        if (hit && t0 <= t1) {
          if (kind !== PATROL) continue;
          hidden = true;
        }
      }

      const racing = kind === RIVAL, beams = racing ? traffic.beams : 0, distant = rel > SILHOUETTE;
      // A patrol car outside the picture still casts light. Reuse the next free slot without drawing its lamps.
      const { data, n: count } = racing ? this.rivalLamps[traffic.rival]! : this.lamps[kind]!;
      const rearVisible = (ex - x) * fx + (ez - z) * fz < 0;
      let heading = 0, headingSet = false;
      const absRel = rel < 0 ? -rel : rel;
      const spillNorm = absRel / 85, spill = .44 + .42 * (spillNorm < 1 ? spillNorm : 1);
      for (let i = 0; i < count; i++) {
        const k = i * L.Stride, lampKind = data[k + L.Kind]!;
        if (hidden && lampKind < 5) continue;
        if (lampKind === 0 ? rearVisible && !beams : !rearVisible && lampKind < 4) continue;
        if (lampKind === 2 && turn !== -1 && turn !== HAZARDS) continue;
        if (lampKind === 3 && turn <= 0) continue;
        if (lampKind === 4 && absRel > 420) continue;
        const right = data[k]!, up = data[k + L.Up]!, fwd = data[k + L.Fwd]!;
        const lx = x + rx * right + fx * fwd, ly = y + ry * right + fy * fwd, lz = z + rz * right + fz * fwd;
        const lo = lampKind * 5;
        const answer = lampKind === 2 || lampKind === 3 ? yields : 0;
        let swing = 0;
        if (lampKind > 4) {
          const rawSwing = Math.sin(beaconPhase - (right < 0 ? -right : right) * 1.6) * (lampKind === 5 ? 1 : -1);
          if (rawSwing > 0) swing = rawSwing;
        }
        const stop = up > 3 ? 0 : brake;
        const power = lampKind > 4 ? .1 + 12 * swing : spill * (lampKind === 1 ? .88 + stop * (1.45 + startled * 5) : 1 + 1.6 * answer + (lampKind ? 0 : 7 * beams));
        const size = lampKind > 4 ? 2.2 : 1 + .5 * (data[k + L.Width]! - 1);
        const j = slot * LIGHT_STRIDE;
        if (!hidden) slot++;
        lights[j] = lx + fux * up; lights[j + 1] = ly + fuy * up; lights[j + 2] = lz + fuz * up;
        lights[j + 3] = LAMP_LOOK[lo + 3]! * size;
        lights[j + 4] = LAMP_LOOK[lo]! * power; lights[j + 5] = LAMP_LOOK[lo + 1]! * power; lights[j + 6] = LAMP_LOOK[lo + 2]! * power;
        lights[j + 7] = lampKind > 4 ? LAMP_LOOK[lo + 4]! * (.6 + 2.2 * swing) : LAMP_LOOK[lo + 4]! * spill * (1 + stop * .45 + answer * .9 + (lampKind ? 0 : 1.8 * beams));
        lights[j + 8] = lx; lights[j + 9] = ly; lights[j + 10] = lz;
        if (lampKind >= 4 || (!lampKind && beams)) lights[j + 11] = OMNI;
        else {
          if (!headingSet) {
            heading = Math.atan2(fx, -fz) + (rearVisible ? Math.PI : 0);
            headingSet = true;
          }
          lights[j + 11] = heading;
        }
        if (swing && (s > DECK.from && s < DECK.to && d > DECK.divider && d < 21) === playerUpper) spillLight(lights, j, .04, .045);
      }
      if (hidden) continue;

      if (way > 0 && absRel < LOD_FAR) {
        mover[0] = ox; mover[1] = oz; mover[2] = fx; mover[3] = fz;
        mover[4] = length; mover[5] = width; mover[6] = height;
        mover[7] = v * fx; mover[8] = v * fz;
        addMover();
      }
      const b = racing && !distant ? undefined : distant ? this.distant[heavy]! : (absRel < LOD_FAR ? this.near : this.far)[kind]!;
      const out = b ? b.buffer.array as Float32Array : alone, o = b ? b.count++ * b.buffer.stride : 0;
      if (!b) {
        const a = traffic.accel[car]!;
        this.rival.place(f, x, y, z, fx, fy, fz, drift * -.32 + rock * .085, a * (a < 0 ? .0035 : .002), s, brake, turn, beams, this.view.eye);
      } else if (distant) {
        out[o + STRIDE] = width;
        out[o + STRIDE + 1] = height;
        out[o + STRIDE + 2] = length;
      } else this.field.overhead(f, out, o + 12, way);
      out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = brake;
      out[o + 4] = fx; out[o + 5] = fy; out[o + 6] = fz; out[o + 7] = turn;
      out[o + 8] = fux; out[o + 9] = fuy; out[o + 10] = fuz;
      if (racing) {
        const paint = coatOf(RIVALS[traffic.rival]!.id).color;
        out[o + 16] = paint[0]; out[o + 17] = paint[1]; out[o + 18] = paint[2];
      } else if (heavy) {
        const pi = Math.floor(seed * TRAILER_COUNT) * 3;
        out[o + 16] = TRAILERS[pi]!; out[o + 17] = TRAILERS[pi + 1]!; out[o + 18] = TRAILERS[pi + 2]!;
      } else {
        const pi = (kind === PATROL ? PATROL_PAINT : Math.floor(seed * PAINT_COUNT)) * 3;
        out[o + 16] = PAINTS[pi]!; out[o + 17] = PAINTS[pi + 1]!; out[o + 18] = PAINTS[pi + 2]!;
      }
      // Below zero, the shader paints a patrol car's bands on.
      out[o + 19] = kind === PATROL ? seed - 1 : seed;

      if (rel < 260 && rel > -40) {
        decals.traffic(out, o, kind, way > 0 ? (rel < 200 ? 1 : 0) : (rel < 240 ? 2 : 0));
      }
      if (rel < 130 && rel > -30 && v > 14) {
        let tunnel = 0;
        if (s > TUNNEL.from && s < TUNNEL.to && !(d > DECK.divider && d < 21)) {
          const a = s - TUNNEL.from, c = TUNNEL.to - s, u = (a < c ? a : c) / 30;
          tunnel = u < 1 ? u : 1;
        }
        const sp = spray.params;
        sp[0] = v;
        sp[1] = (heavy ? 2.1 : 1.35) * (1 - tunnel);
        sp[2] = way > 0 ? 1 + 1.45 * brake : 0;
        spray.traffic(out, o, kind);
      }
      // Buffeted sideways on its springs, after its shadow is laid, so that stays with the road.
      if (rock) {
        out[o] = x + rx * rock * .13; out[o + 1] = y + ry * rock * .13; out[o + 2] = z + rz * rock * .13;
        out[o + 8]! += rx * rock * .085; out[o + 9]! += ry * rock * .085; out[o + 10]! += rz * rock * .085;
      }
    }
    return slot;
  }
}
