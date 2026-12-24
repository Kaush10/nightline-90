import { type InstancedBufferGeometry, type IUniform, MathUtils, type Mesh, Vector3 } from 'three';
import { AIRFIELD, RAIL_LINES } from '../world/layout';
import { makeFrame, makeSection, sectionAt, type Track } from '../world/track';
import { need, type Model } from './assets';
import { LIGHT_LOOKS, writeLight } from './lightField';
import { instanced, writeRigid } from './scenery';
import { materialDefines, materialUniforms, plainMesh, shader } from './shaders';
import type { InstanceStream } from './stream';

const CAR = 15.2, CARS = 6, SPACING = 640;
const RACING = 47, AGAINST = 33;
/** How far ahead of the player a train's nose is when they reach a line. */
const LEAD = 105;
const TRAIN_CAPACITY = 40;

const JET_SPEED = 74;

interface Mover { readonly mesh: Mesh; readonly geometry: InstancedBufferGeometry; readonly buffer: InstanceStream; readonly model: Model; count: number }

/** The nearest of a kind this frame, for sound. */
class Nearest {
  distance = Infinity;
  private readonly offset = new Vector3();

  clear(): void {
    this.distance = Infinity;
  }

  offer(x: number, y: number, z: number, camera: Vector3): void {
    const distance = Math.hypot(x - camera.x, y - camera.y, z - camera.z);
    if (distance >= this.distance) return;
    this.distance = distance;
    this.offset.set(x - camera.x, y - camera.y, z - camera.z);
  }

  /** -1 hard left to 1 hard right. */
  pan(right: Vector3): number {
    return this.distance === Infinity ? 0 : this.offset.dot(right) / this.distance;
  }
}

/** Trains in the median and jets on approach. */
export class Movers {
  readonly meshes: Mesh[] = [];
  readonly train = new Nearest();
  readonly jet = new Nearest();
  private readonly movers: Mover[];
  private readonly trains: Mover;
  private readonly farTrains: Mover;
  private readonly jets: Mover;
  private readonly frame = makeFrame();
  private readonly ahead = makeFrame();
  private readonly section = makeSection();
  /** Progress past the threshold in metres, for the crossing jet and the one flying alongside. */
  private crossing = 9e9;
  private alongside = 9e9;
  private time = 0;
  private readonly near = RAIL_LINES.map(() => false);
  private readonly departure = RAIL_LINES.map(() => 0);

  constructor(private readonly track: Track, highway: ReadonlyMap<string, Model>, architecture: ReadonlyMap<string, Model>, uniforms: Record<string, IUniform>) {
    const make = (model: Model, capacity: number): Mover => {
      const { geometry, buffer } = instanced(model.lod0, capacity);
      const mesh = plainMesh(geometry, shader({
        vert: 'solid', uniforms: { ...materialUniforms, ...uniforms, uLength: { value: 1 }, uFade: { value: 0 } }, defines: { ...materialDefines, STATIC: 1 }, doubleSided: true,
      }), 8);
      this.meshes.push(mesh);
      return { mesh, geometry, buffer, model, count: 0 };
    };
    const train = need(highway, 'train_car');
    this.trains = make(train, TRAIN_CAPACITY);
    this.farTrains = make({ ...train, lod0: train.lod1! }, TRAIN_CAPACITY);
    this.jets = make(need(architecture, 'jetliner'), 3);
    this.movers = [this.trains, this.farTrains, this.jets];
  }

  update(playerS: number, playerV: number, camera: Vector3, dt: number, lights: Float32Array, slot: number, forward: boolean): number {
    this.time += dt;
    this.trains.count = this.farTrains.count = this.jets.count = 0;
    this.train.clear();
    this.jet.clear();
    slot = this.runTrains(playerS, playerV, camera, lights, slot, forward);
    slot = this.flyJets(playerS, playerV, camera, dt, lights, slot);
    for (const { mesh, geometry, buffer, count } of this.movers) {
      geometry.instanceCount = count;
      mesh.visible = count > 0;
      if (!count) continue;
      buffer.upload(count);
    }
    return slot;
  }

  private runTrains(playerS: number, playerV: number, camera: Vector3, lights: Float32Array, slot: number, forward: boolean): number {
    for (let i = 0; i < RAIL_LINES.length; i++) {
      const line = RAIL_LINES[i]!;
      const near = playerS > line.from - 1300 && playerS < line.to + 200;
      if (near && !this.near[i]) {
        // Time the departures so a train is running beside the road as the player arrives.
        const wait = Math.max(line.from - playerS, 0) / Math.max(playerV, 42);
        this.departure[i] = Math.max(playerS - line.from, 0) + LEAD - (this.time + wait) * RACING;
      }
      this.near[i] = near;
      if (!near) continue;
      const length = line.to - line.from, n = Math.max(1, Math.floor(length / SPACING)), gap = length / n;
      for (let way = 1; way >= -1; way -= 2) {
        const speed = way > 0 ? RACING : AGAINST;
        for (let k = 0; k < n; k++) {
          const nose = MathUtils.euclideanModulo(this.time * speed + this.departure[i]! + k * gap, length);
          for (let c = 0; c < CARS; c++) {
            const along = nose - c * CAR;
            if (along < 0) continue;
            const s = way > 0 ? line.from + along : line.to - along;
            const rel = this.track.delta(playerS, s);
            const train = Math.abs(rel) > 160 ? this.farTrains : this.trains;
            if (rel > 1250 || rel < -120 || train.count >= TRAIN_CAPACITY) continue;
            const f = this.track.sample(s, this.frame), g = this.track.sample(this.track.wrap(s + 4), this.ahead);
            const road = sectionAt(s, this.section), d = -road.shoulderL - road.median / 2 + line.gauge * way;
            const x = f.px + f.rx * d, y = f.py + f.ry * d + line.rail, z = f.pz + f.rz * d;
            const heading = Math.atan2(g.px - f.px, f.pz - g.pz) + (way > 0 ? 0 : Math.PI);
            const pitch = Math.atan((g.py - f.py) / 4) * way;
            this.train.offer(x, y, z, camera);
            if (forward && rel < -18) continue;
            writeRigid(train.buffer.array as Float32Array, train.count++, x, y, z, heading, pitch, 1, 1, 0.13 * c + 0.05, 0.5);
            const sin = Math.sin(heading), cos = Math.cos(heading);
            // Window light spilling along the car, and end lamps on the first and last.
            const warm = LIGHT_LOOKS.warm!;
            for (let o = -4.5; o <= 4.5; o += 4.5) {
              writeLight(lights, slot++, x + sin * o + cos * 1.45 * way, y + 2.1, z - cos * o + sin * 1.45 * way, x + sin * o + cos * 1.45, f.py + f.ry * d, z - cos * o + sin * 1.45,
                0.9, warm.color[0], warm.color[1], warm.color[2], 0.9, null);
            }
            if (c !== 0 && c !== CARS - 1) continue;
            const front = c === 0, look = front ? LIGHT_LOOKS.head! : LIGHT_LOOKS.red!, tip = front ? 7.6 : -7.6;
            for (let side = -0.95; side <= 0.95; side += 1.9) {
              const lx = x + sin * tip + cos * side, lz = z - cos * tip + sin * side;
              writeLight(lights, slot++, lx, y + 1.0, lz, lx, f.py + f.ry * d, lz, 0.2, look.color[0] * 1.3, look.color[1] * 1.3, look.color[2] * 1.3, front ? 3 : 1.4, heading + (front ? 0 : Math.PI));
            }
          }
        }
      }
    }
    return slot;
  }

  private flyJets(playerS: number, playerV: number, camera: Vector3, dt: number, lights: Float32Array, slot: number): number {
    const before = this.track.delta(playerS, AIRFIELD.crossing);
    this.crossing += JET_SPEED * dt;
    this.alongside += JET_SPEED * dt;
    if (before < 1500 && before > -300 && this.crossing > 900) {
      // Time the pass so the jet roars over just ahead of the windshield.
      this.crossing = before > 260 ? Math.max(-1700, (-JET_SPEED * (before - 170)) / Math.max(playerV, 42)) : -1700;
    }
    const beside = this.track.delta(playerS, AIRFIELD.alongside);
    if (beside < 260 && beside > -900 && this.alongside > 1500) this.alongside = -620;

    const c = sectionAt(AIRFIELD.crossing, this.section);
    if (this.crossing < 900 && Math.abs(before) < 2600) {
      const f = this.track.sample(AIRFIELD.crossing, this.frame), flat = Math.hypot(f.fx, f.fz);
      const rx = -f.fz / flat, rz = f.fx / flat, off = -this.crossing;
      const height = 34 + Math.max(0, off) * 0.055 + Math.max(0, -off) * -0.03;
      const x = f.px + rx * (off + c.lanes * 2), z = f.pz + rz * (off + c.lanes * 2);
      slot = this.drawJet(x, f.py + Math.max(height, 4), z, Math.atan2(-rx, rz), camera, lights, slot);
    }
    if (this.alongside < 1500 && Math.abs(beside) < 2470) {
      const g = this.track.sample(this.track.wrap(AIRFIELD.alongside + 500), this.ahead);
      const flat = Math.hypot(g.fx, g.fz), hx = g.fx / flat, hz = g.fz / flat, u = this.alongside - 500;
      // Straight final onto the runway beyond the left-hand verge.
      const x = g.px + hx * u + hz * 175, z = g.pz + hz * u - hx * 175;
      slot = this.drawJet(x, Math.max(g.py + 2, g.py + 62 - u * 0.055), z, Math.atan2(hx, -hz), camera, lights, slot);
    }
    return slot;
  }

  private drawJet(x: number, y: number, z: number, heading: number, camera: Vector3, lights: Float32Array, slot: number): number {
    writeRigid(this.jets.buffer.array as Float32Array, this.jets.count++, x, y, z, heading, 0.045, 1, 1, 0.4, 0.05);
    this.jet.offer(x, y, z, camera);
    const sin = Math.sin(heading), cos = Math.cos(heading);
    for (const e of this.jets.model.emitters) {
      const look = LIGHT_LOOKS[e.kind];
      if (!look) continue;
      const beacon = e.kind === 'red' || e.kind === 'strobe';
      const on = beacon ? (this.time * 1.05 + (e.kind === 'red' ? 0 : 0.5)) % 1 < 0.14 : true;
      if (!on) continue;
      const landing = e.kind === 'white' || e.kind === 'head', gain = landing ? 2.6 : 1.4;
      const lx = x + cos * e.right + sin * e.fwd, lz = z + sin * e.right - cos * e.fwd;
      writeLight(lights, slot++, lx, y + e.up, lz, lx, camera.y - 1.4, lz, look.width * 1.6,
        look.color[0] * gain, look.color[1] * gain, look.color[2] * gain, look.halo * (landing ? 2.4 : 1.6), landing ? heading : null);
    }
    return slot;
  }
}
