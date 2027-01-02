import { type InstancedBufferGeometry, type Mesh, type RawShaderMaterial, type Vector3 } from 'three';
import { AIRFIELD, LIT, RAIL_LINES } from '../world/layout';
import { Fr, makeFrame, makeSection, sectionAt, type Track } from '../world/track';
import { need, type Model } from './assets';
import { LIGHT_LOOKS, LIGHT_STRIDE, OMNI } from './lightRecord';
import { INSTANCE_STRIDE } from './instance';
import { instanced } from './scenery';
import { plainMesh } from './shaders';
import type { InstanceStream } from './stream';

const CAR = 15.2, CARS = 6, SPACING = 640;
const RACING = 47, AGAINST = 33;
/** How far ahead of the player a train's nose is when they reach a line. */
const LEAD = 105;
const TRAIN_CAPACITY = 40;

const JET_SPEED = 74, PITCH = .045, UP = 1 / Math.hypot(1, PITCH);
const UNSCHEDULED = -9e9;

type Kit = Parameters<typeof need>[0];

interface Mover { readonly mesh: Mesh; readonly geometry: InstancedBufferGeometry; readonly buffer: InstanceStream; readonly emitters: Model['emitters']; count: number }

/** The nearest of a kind this frame, for sound. */
class Nearest {
  private readonly f = new Float64Array([Infinity, 0, 0, 0]);
  get distance(): number { return this.f[0]!; }

  clear(): void {
    this.f[0] = Infinity;
  }

  offer(x: number, y: number, z: number, camera: Vector3): void {
    const dx = x - camera.x, dy = y - camera.y, dz = z - camera.z;
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (distance >= this.f[0]!) return;
    this.f[0] = distance;
    this.f[1] = dx;
    this.f[2] = dy;
    this.f[3] = dz;
  }

  /** -1 hard left to 1 hard right. */
  pan(right: Vector3): number {
    const f = this.f, d = f[0]!;
    return d === Infinity ? 0 : (f[1]! * right.x + f[2]! * right.y + f[3]! * right.z) / d;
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
  private readonly crossingLanes: number;
  /** Times in seconds: crossing, head-on pass, current clock. */
  private readonly f = new Float64Array([UNSCHEDULED, UNSCHEDULED, 0]);
  private readonly near = new Uint8Array(RAIL_LINES.length);
  private readonly departure = new Float64Array(RAIL_LINES.length);

  constructor(private readonly track: Track, kit: Kit, material: RawShaderMaterial) {
    this.crossingLanes = sectionAt(AIRFIELD.crossing, makeSection()).lanes;
    const make = (model: Model, capacity: number): Mover => {
      const { geometry, buffer } = instanced(model.lod0, capacity);
      const mesh = plainMesh(geometry, material, 8);
      this.meshes.push(mesh);
      return { mesh, geometry, buffer, emitters: model.emitters, count: 0 };
    };
    const train = need(kit, 'train_car');
    this.trains = make(train, TRAIN_CAPACITY);
    this.farTrains = make({ ...train, lod0: train.lod1! }, TRAIN_CAPACITY);
    this.jets = make(need(kit, 'jetliner'), 3);
    this.movers = [this.trains, this.farTrains, this.jets];
  }

  update(playerS: number, playerV: number, camera: Vector3, dt: number, lights: Float32Array, slot: number, forward: boolean): number {
    this.f[2] = this.f[2]! + dt;
    this.trains.count = this.farTrains.count = this.jets.count = 0;
    this.train.clear();
    this.jet.clear();
    slot = this.runTrains(playerS, playerV, camera, lights, slot, forward);
    slot = this.flyJets(playerS, playerV, camera, lights, slot);
    for (let i = 0; i < this.movers.length; i++) {
      const m = this.movers[i]!, count = m.count;
      m.geometry.instanceCount = count;
      m.mesh.visible = count > 0;
      if (count) m.buffer.upload(count);
    }
    return slot;
  }

  /** Put the trains and the jets where they were, or will be, this many seconds from now. */
  shift(seconds: number): void {
    this.f[2] = this.f[2]! + seconds;
  }

  /** A fresh start schedules both approaches from the new car position. */
  resetFlights(): void {
    this.f[0] = this.f[1] = UNSCHEDULED;
  }

  private runTrains(playerS: number, playerV: number, camera: Vector3, lights: Float32Array, slot: number, forward: boolean): number {
    const time = this.f[2]!, track = this.track, L = track.length, half = L * 0.5, med = track.median;
    const f = this.frame, fd = f.f;
    for (let i = 0; i < RAIL_LINES.length; i++) {
      const line = RAIL_LINES[i]!;
      const near = playerS > line.from - 1300 && playerS < line.to + 200;
      if (near && !this.near[i]) {
        const dFrom = line.from - playerS, dPast = playerS - line.from;
        const wait = (dFrom > 0 ? dFrom : 0) / (playerV > 42 ? playerV : 42);
        this.departure[i] = (dPast > 0 ? dPast : 0) + LEAD - (time + wait) * RACING;
      }
      this.near[i] = near ? 1 : 0;
      if (!near) continue;
      const length = line.to - line.from, nRaw = Math.floor(length / SPACING), n = nRaw > 1 ? nRaw : 1, gap = length / n;
      for (let way = 1; way >= -1; way -= 2) {
        const speed = way > 0 ? RACING : AGAINST;
        for (let k = 0; k < n; k++) {
          let nose = (time * speed + this.departure[i]! + k * gap) % length;
          if (nose < 0) nose += length;
          const offset = (way > 0 ? line.from + nose : line.to - nose) - playerS;
          if (offset > 1250 + CAR * CARS || offset < -120 - CAR * CARS) continue;
          for (let c = 0; c < CARS; c++) {
            const along = nose - c * CAR;
            if (along < 0) continue;
            const s = way > 0 ? line.from + along : line.to - along;
            let rel = s - playerS;
            if (rel > half) rel -= L;
            else if (rel < -half) rel += L;
            const absRel = rel < 0 ? -rel : rel;
            const train = absRel > 160 ? this.farTrains : this.trains;
            if (rel > 1250 || rel < -120 || train.count >= TRAIN_CAPACITY) continue;
            fd[Fr.S] = s;
            fd[Fr.D] = 0;
            track.resolve(f);
            let ws = s;
            if (ws < 0 || ws >= L) { ws %= L; if (ws < 0) ws += L; }
            const mj = ws | 0, m0 = med[mj]!;
            const d = m0 + (med[mj + 1]! - m0) * (ws - mj) + line.gauge * way;
            const x = fd[Fr.Px]! + fd[Fr.Rx]! * d, floor = fd[Fr.Py]! + fd[Fr.Ry]! * d, y = floor + line.rail, z = fd[Fr.Pz]! + fd[Fr.Rz]! * d;
            if (rel < 400) this.train.offer(x, y, z, camera);
            if (forward && rel < -18) continue;
            const ffx = fd[Fr.Fx]!, ffy = fd[Fr.Fy]!, ffz = fd[Fr.Fz]!;
            const flat = Math.sqrt(ffx * ffx + ffz * ffz);
            const sin = ffx * way / flat, cos = -ffz * way / flat;
            const out = train.buffer.array as Float32Array, o = train.count++ * INSTANCE_STRIDE;
            out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = 1;
            out[o + 4] = x + ffx * way; out[o + 5] = y + ffy * way; out[o + 6] = z + ffz * way; out[o + 7] = LIT.train + 0.13 * c + 0.05;
            out[o + 8] = out[o + 12] = cos; out[o + 9] = out[o + 13] = 0;
            out[o + 10] = out[o + 14] = sin; out[o + 11] = out[o + 15] = 0.5;
            if (absRel < 125 && (c & 1) === 0) {
              const pulse = 1 - Math.abs(s % 41 - 20) * .59;
              if (pulse > 0) {
                const ax = x + cos * 1.64 * way - sin * 4, az = z + sin * 1.64 * way + cos * 4;
                const j = slot++ * LIGHT_STRIDE;
                lights[j] = lights[j + 8] = ax; lights[j + 1] = y + .27; lights[j + 2] = lights[j + 10] = az;
                lights[j + 3] = .34; lights[j + 4] = 19 * pulse; lights[j + 5] = 48 * pulse; lights[j + 6] = 88 * pulse;
                lights[j + 7] = 1.75; lights[j + 9] = y; lights[j + 11] = OMNI;
              }
            }
            for (let side = -4.5; rel <= 325 && side <= 4.5; side += 4.5) {
              const j = slot++ * LIGHT_STRIDE, { color } = LIGHT_LOOKS.warm!;
              lights[j] = lights[j + 8] = x + sin * side + cos * 1.45 * way;
              lights[j + 2] = lights[j + 10] = z - cos * side + sin * 1.45 * way;
              lights[j + 1] = y + 2.1; lights[j + 9] = floor;
              lights[j + 3] = lights[j + 7] = .9; lights[j + 11] = OMNI;
              lights[j + 4] = color[0]; lights[j + 5] = color[1]; lights[j + 6] = color[2];
            }
            if (c !== 0 && c !== CARS - 1) continue;
            const front = c === 0, { color } = front ? LIGHT_LOOKS.head! : LIGHT_LOOKS.red!, tip = front ? 7.6 : -7.6;
            const facing = Math.atan2(sin, cos) + (front ? 0 : Math.PI);
            for (let side = -0.95; side <= 0.95; side += 1.9) {
              const j = slot++ * LIGHT_STRIDE;
              lights[j] = lights[j + 8] = x + sin * tip + cos * side;
              lights[j + 2] = lights[j + 10] = z - cos * tip + sin * side;
              lights[j + 1] = y + 1; lights[j + 9] = floor;
              lights[j + 3] = .2; lights[j + 7] = front ? 3 : 1.4; lights[j + 11] = facing;
              lights[j + 4] = color[0] * 1.3; lights[j + 5] = color[1] * 1.3; lights[j + 6] = color[2] * 1.3;
            }
          }
        }
      }
    }
    return slot;
  }

  private flyJets(playerS: number, playerV: number, camera: Vector3, lights: Float32Array, slot: number): number {
    const before = this.track.delta(playerS, AIRFIELD.crossing);
    // One pass per approach. Rewinding the clock must recover the same flight even if the car stopped.
    if (before < -this.track.length / 4) this.resetFlights();
    const time = this.f[2]!, speed = Math.max(playerV, 42);
    if (before < 1500 && before > -300 && this.f[0] === UNSCHEDULED) {
      // Time the pass so the jet roars over just ahead of the windshield.
      this.f[0] = time + (before > 260 ? Math.min(1700 / JET_SPEED, (before - 115) / speed) : 1700 / JET_SPEED);
    }
    const beside = this.track.delta(playerS, AIRFIELD.alongside);
    // The other comes head on out of the mist, and passes over the right-hand verge.
    if (beside < 1050 && beside > 300 && this.f[1] === UNSCHEDULED) this.f[1] = time + (beside + 20) / speed;
    const crossing = (time - this.f[0]!) * JET_SPEED, alongside = (time - this.f[1]!) * JET_SPEED;

    if (crossing < 900 && Math.abs(before) < 2600) {
      const f = this.track.sample(AIRFIELD.crossing, this.frame), flat = Math.sqrt(f.fx * f.fx + f.fz * f.fz);
      const rx = -f.fz / flat, rz = f.fx / flat, off = -crossing;
      const height = 34 + Math.max(0, off) * 0.055 + Math.max(0, -off) * -0.03;
      const x = f.px + rx * (off + this.crossingLanes * 2), z = f.pz + rz * (off + this.crossingLanes * 2);
      slot = this.drawJet(x, f.py + Math.max(height, 4), z, Math.atan2(-rx, rz), camera, lights, slot);
    }
    if (alongside < 1500 && Math.abs(beside) < 2470) {
      const g = this.track.sample(AIRFIELD.alongside, this.ahead);
      const flat = Math.sqrt(g.fx * g.fx + g.fz * g.fz), hx = g.fx / flat, hz = g.fz / flat;
      const x = g.px - hx * alongside - hz * 75, z = g.pz - hz * alongside + hx * 75;
      slot = this.drawJet(x, g.py + Math.max(46 - alongside * 0.045, 2), z, Math.atan2(-hx, hz), camera, lights, slot);
    }
    return slot;
  }

  private drawJet(x: number, y: number, z: number, heading: number, camera: Vector3, lights: Float32Array, slot: number): number {
    const sin = Math.sin(heading), cos = Math.cos(heading), time = this.f[2]!;
    const out = this.jets.buffer.array as Float32Array, o = this.jets.count++ * INSTANCE_STRIDE;
    out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = 1;
    out[o + 4] = x + sin; out[o + 5] = y + PITCH; out[o + 6] = z - cos; out[o + 7] = LIT.jet + 0.05;
    out[o + 8] = out[o + 12] = cos; out[o + 9] = out[o + 13] = 0;
    out[o + 10] = out[o + 14] = sin; out[o + 11] = out[o + 15] = 0.4;
    this.jet.offer(x, y, z, camera);
    const emitters = this.jets.emitters, footY = camera.y - 1.4;
    for (let i = 0; i < emitters.length; i++) {
      const e = emitters[i]!, look = LIGHT_LOOKS[e.kind];
      if (!look) continue;
      const beacon = e.kind === 'red' || e.kind === 'strobe';
      if (beacon && (time * 1.05 + (e.kind === 'red' ? 0 : 0.5)) % 1 >= 0.14) continue;
      const landing = e.facing?.fwd === 1, gain = landing ? 2.6 : 1.4;
      // Match the pitched forward axis and perpendicular up vector in the vertex shader.
      const up = e.up * UP, fwd = e.fwd - PITCH * up;
      const lx = x + cos * e.right + sin * fwd, lz = z + sin * e.right - cos * fwd;
      const j = slot++ * LIGHT_STRIDE;
      lights[j] = lights[j + 8] = lx; lights[j + 1] = y + PITCH * e.fwd + up; lights[j + 2] = lights[j + 10] = lz;
      lights[j + 3] = look.width * 1.6;
      lights[j + 4] = look.color[0] * gain; lights[j + 5] = look.color[1] * gain; lights[j + 6] = look.color[2] * gain;
      // The rain below them catches the landing lights.
      lights[j + 7] = look.halo * (landing ? -2.4 : 1.6);
      lights[j + 9] = footY; lights[j + 11] = e.facing ? heading + (landing ? 0 : Math.PI) : OMNI;
    }
    return slot;
  }
}
