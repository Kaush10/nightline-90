import { BackSide, EdgesGeometry, FrontSide, LineSegments, type BufferGeometry, type IUniform, Matrix4, type Mesh, type RawShaderMaterial, Vector3, Vector4 } from 'three';
import type { CarId } from '../sim/cars';
import { replayAt, type Replay } from '../sim/replay';
import type { Sim } from '../sim/sim';
import { upperDeck } from '../world/fork';
import { makeFrame, type Track } from '../world/track';
import { need, type Model } from './assets';
import { garage, type Look, LOOKS, type Shell } from './garage';
import type { LampField, Overhead } from './lamps';
import { LIGHT_LOOKS, writeLight } from './lightField';
import { materialDefines, materialUniforms, plainMesh, shader, shared } from './shaders';

/** The hero car's place in the world this frame: ground contact point and body axes. */
export interface CarBody {
  readonly position: Vector3;
  readonly right: Vector3;
  readonly up: Vector3;
  readonly fwd: Vector3;
}

interface HeroPart { readonly name: string; readonly model: { value: Matrix4 }; readonly rest: Matrix4 }

const WHEEL_RADIUS = 0.35;
/** Two pulls on the high-beam stalk, seconds on and off, and how much brighter they are than the low beams. */
const PULL = 0.13, FLASH = 9;

const mark = (model: Model, name: string): Vector3 => {
  const part = model.parts.get(name);
  if (!part) throw new Error(`Model ${model.name} has no "${name}" mark`);
  return new Vector3().setFromMatrixPosition(part.matrix);
};

/** Windshield plane and wiper arcs in cockpit space, read from the model's marks. */
export interface Windshield {
  readonly origin: Vector3;
  readonly x: Vector3;
  readonly y: Vector3;
  /** Pivot on the glass (x, y), blade length, sweep. */
  readonly wipers: readonly [Vector4, Vector4];
}

/** The player's car: exterior with rolling, steering wheels, and the cockpit seen from the driver's seat. */
export class Hero {
  readonly exterior: Mesh<BufferGeometry, RawShaderMaterial>[] = [];
  readonly ghost: (Mesh<BufferGeometry, RawShaderMaterial> | LineSegments<BufferGeometry, RawShaderMaterial>)[] = [];
  private readonly outlines: Record<CarId, EdgesGeometry>;
  replay?: Replay;
  private readonly ghostPose = { s: 0, d: 0, psi: 0 };
  private readonly strength = { value: 0 };
  readonly interior: Mesh<BufferGeometry, RawShaderMaterial>[] = [];
  readonly body: CarBody = { position: new Vector3(), right: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0), fwd: new Vector3(0, 0, -1) };
  readonly eye: Vector3;
  readonly windshield: Windshield;
  readonly paint = new Vector4(0.05, 0.055, 0.065, 0.3);
  private readonly livery = new Vector4();
  private readonly shells: Record<CarId, Shell>;
  private look: Look = LOOKS.gt90;
  flow = 0;
  private readonly state = new Vector4(0, 0, 0, 1);
  private readonly lamp = new Vector4(0, 9, 0, 0);
  private readonly cabinLamp = new Vector4(0, 9, 0, 0);
  private readonly parts: HeroPart[] = [];
  private readonly sweeps: readonly [number, number];
  private readonly over: Overhead = { right: 0, up: 0, ahead: 0, power: 0 };
  private spin = 0;
  private flashT = Number.POSITIVE_INFINITY;
  /** 1 with the high beams on, dying away as they cool. */
  private beams = 0;
  private readonly frame = makeFrame();
  private readonly chassis = new Matrix4();
  private readonly flat = new Matrix4();
  private readonly turn = new Matrix4();
  private readonly roll = new Matrix4();

  constructor(kit: ReadonlyMap<string, Model>, private readonly track: Track, private readonly field: LampField, uniforms: Record<string, IUniform>) {
    const car = need(kit, 'gt90'), cabin = need(kit, 'cockpit');
    /* Street light barely reaches the seats, so the cabin has a dimmer lamp and no rain on its surfaces. */
    const add = (list: Hero['exterior'], name: string, geometry: Model['lod0'], rest: Matrix4) => {
      const inside = list === this.interior, glass = name === 'glazing';
      const model = { value: new Matrix4() };
      const material = shader({
        vert: 'solid', defines: inside ? { ...materialDefines, CABIN: 1 } : glass ? { ...materialDefines, GLAZING: 1 } : materialDefines,
        doubleSided: true, blend: glass ? 'over' : 'opaque',
        uniforms: { ...materialUniforms, ...uniforms, uModel: model, uState: { value: this.state }, uTint: { value: this.paint }, uLivery: { value: this.livery }, uLamp: { value: inside ? this.cabinLamp : this.lamp }, uFade: { value: 0 } },
      });
      const mesh = plainMesh(geometry, material, glass ? 52 : 2);
      list.push(mesh);
      this.parts.push({ name, model, rest });
    };
    const still = new Matrix4();
    this.shells = garage(kit);
    add(this.exterior, 'body', car.lod0, still);
    for (const [name, part] of car.parts) if (part.geometry) add(this.exterior, name, part.geometry, part.matrix);
    add(this.exterior, 'glazing', this.shells.gt90.at(-1)!, still);
    for (const { geometry } of this.exterior) {
      const uniforms = { uModel: { value: new Matrix4() }, uStrength: this.strength };
      const part = plainMesh(geometry, shader({ vert: 'ghost', blend: 'add', uniforms }), 55);
      part.visible = false;
      this.ghost.push(part);
    }
    // Trace the actual window boundaries, without the tessellation of the glass.
    const edges = (id: CarId) => new EdgesGeometry(this.shells[id].at(-1)!, 32);
    this.outlines = { gt90: edges('gt90'), kspec: edges('kspec'), interceptor: edges('interceptor') };
    const lines = new LineSegments(this.outlines.gt90, shader({
      vert: 'ghost', defines: { OUTLINE: 1 }, blend: 'add', uniforms: this.ghost[0]!.material.uniforms,
    }));
    lines.frustumCulled = lines.visible = false;
    lines.renderOrder = 56;
    this.ghost.push(lines);
    // Two fixed faces keep the glass sorted without invalidating the program twice a frame.
    const pane = this.exterior.at(-1)!;
    pane.material.side = FrontSide;
    const back = shader({ vert: 'solid', defines: { ...materialDefines, GLAZING: 1 }, uniforms: pane.material.uniforms, blend: 'over' });
    back.side = BackSide;
    this.exterior.push(plainMesh(pane.geometry, back, 51));
    add(this.interior, 'cabin', cabin.lod0, still);
    for (const [name, part] of cabin.parts) if (part.geometry) add(this.interior, name, part.geometry, part.matrix);

    this.eye = mark(cabin, 'eye');
    const bl = mark(cabin, 'glass_bl'), br = mark(cabin, 'glass_br'), tl = mark(cabin, 'glass_tl');
    const x = br.clone().sub(bl), y = tl.clone().sub(bl);
    x.normalize();
    y.addScaledVector(x, -y.dot(x));
    y.normalize();
    const wiper = (name: 'wiper_l' | 'wiper_r'): [Vector4, number] => {
      const part = cabin.parts.get(name), sweep = part?.extras.sweep;
      if (!part || typeof sweep !== 'number') throw new Error(`Cockpit model has no ${name}`);
      const pivot = new Vector3().setFromMatrixPosition(part.matrix).sub(bl);
      part.geometry!.computeBoundingBox();
      return [new Vector4(pivot.dot(x), pivot.dot(y), part.geometry!.boundingBox!.max.x, Math.abs(sweep)), sweep];
    };
    const [l, lSweep] = wiper('wiper_l'), [r, rSweep] = wiper('wiper_r');
    this.windshield = { origin: bl, x, y, wipers: [l, r] };
    this.sweeps = [lSweep, rSweep];
  }

  /** Change cars where they stand. The meshes, and so the draw calls, stay the same. */
  wear(id: CarId): void {
    const look = LOOKS[id];
    this.shells[id].forEach((geometry, i) => { this.exterior[i]!.geometry = geometry; });
    this.ghost.at(-1)!.geometry = this.outlines[id];
    this.exterior.at(-1)!.geometry = this.shells[id].at(-1)!;
    for (const { name, rest } of this.parts) if (name.startsWith('wheel_')) rest.elements[12]! += (look.track - this.look.track) * Math.sign(rest.elements[12]!);
    this.livery.fromArray(look.livery);
    this.look = look;
  }

  /** A non-colliding replay on the original road, including the elevated fork and lap seam. */
  trace(sim: Sim, camera: Vector3): void {
    const { replay, ghostPose: pose, track } = this;
    if (!replay && !this.ghost[0]!.visible) return;
    const visible = replay && !sim.wrecked && replayAt(track, replay.path, Math.max(0, sim.recording.ticks - 1 + sim.alpha), pose);
    const gap = track.delta(sim.pose.s, pose.s);
    const separation = Math.hypot(gap, pose.d - sim.pose.d);
    this.strength.value = visible ? Math.min(1, (separation - 1.6) / 3, (350 - separation) / 90) : 0;
    for (const part of this.ghost) part.visible = this.strength.value > 0;
    if (!replay || this.strength.value <= 0) return;
    const f = track.sampleAt(pose.s, pose.d, this.frame), d = pose.d;
    this.chassis.set(f.rx, f.ux, -f.fx, f.px + f.rx * d - camera.x,
      f.ry, f.uy, -f.fy, f.py + f.ry * d - camera.y,
      f.rz, f.uz, -f.fz, f.pz + f.rz * d - camera.z, 0, 0, 0, 1);
    this.chassis.multiply(this.turn.makeRotationY(-pose.psi));
    this.ghost.at(-1)!.geometry = this.outlines[replay.car];
    for (let i = 0; i < this.ghost.length - 1; i++) {
      const mesh = this.ghost[i]!;
      mesh.geometry = this.shells[replay.car][i]!;
      const part = this.parts[i]!, model: Matrix4 = mesh.material.uniforms.uModel!.value;
      model.multiplyMatrices(this.chassis, part.rest);
      if (part.name.startsWith('wheel_')) {
        const offset = (LOOKS[replay.car].track - this.look.track) * Math.sign(part.rest.elements[12]!);
        for (let j = 0; j < 3; j++) model.elements[12 + j]! += this.chassis.elements[j]! * offset;
      }
    }
  }

  /** Flash the high beams twice. */
  flash(): void {
    this.flashT = 0;
  }

  /** Place the car for this frame. Runs before the camera, which hangs off the result. */
  place(sim: Sim, dt: number): void {
    const { pose, player } = sim, { body } = this;
    const f = this.track.sampleAt(pose.s, pose.d, this.frame);
    const cos = Math.cos(pose.psi), sin = Math.sin(pose.psi);
    const { position, right, up, fwd } = body;
    position.set(f.px + f.rx * pose.d, f.py + f.ry * pose.d, f.pz + f.rz * pose.d);
    fwd.set(f.fx * cos + f.rx * sin, f.fy * cos + f.ry * sin, f.fz * cos + f.rz * sin);
    up.set(f.ux, f.uy, f.uz);
    right.crossVectors(fwd, up);
    this.flat.makeBasis(right, up, this.scratch.copy(fwd).negate());

    const cp = Math.cos(pose.pitch), sp = Math.sin(pose.pitch), cr = Math.cos(pose.roll), sr = Math.sin(pose.roll);
    const fx = fwd.x * cp + up.x * sp, fy = fwd.y * cp + up.y * sp, fz = fwd.z * cp + up.z * sp;
    const ux = up.x * cp - fwd.x * sp, uy = up.y * cp - fwd.y * sp, uz = up.z * cp - fwd.z * sp;
    fwd.set(fx, fy, fz);
    up.set(ux * cr + right.x * sr, uy * cr + right.y * sr, uz * cr + right.z * sr);
    right.set(right.x * cr - ux * sr, right.y * cr - uy * sr, right.z * cr - uz * sr);

    this.spin = (this.spin + (pose.v / WHEEL_RADIUS) * dt) % (Math.PI * 2);
    this.flow += pose.v * dt * .0024;
    this.state.set(player.braking > 0.05 || sim.wrecked ? 1 : 0, sim.wrecked ? 1 : 0, sim.wrecked ? 1 : 0, 1);
    this.flashT += dt;
    const on = this.flashT < PULL || (this.flashT > PULL * 1.8 && this.flashT < PULL * 2.8);
    this.beams = on ? 1 : this.beams * Math.exp(-dt * 22);
    shared.uHeadPower.value = sim.wrecked ? 0 : 1.25 + FLASH * this.beams;
    const over = this.field.overhead(pose.s, pose.d, this.over);
    this.lamp.set(over.right, over.up, over.ahead, this.field.at(pose.s, pose.d, 1, upperDeck(pose.s, pose.d)));
    this.cabinLamp.copy(this.lamp).w *= 0.3;

    shared.uHeadPos.value.copy(position).addScaledVector(fwd, 2.15).addScaledVector(up, 0.66);
    shared.uHeadDir.value.copy(fwd).addScaledVector(up, -0.035).normalize();
    shared.uHeadRight.value.copy(right);
  }

  /** Part matrices relative to the camera. Runs after the camera has moved. */
  pose(sim: Sim, camera: Vector3): void {
    const { position, right, up, fwd } = this.body, { pose } = sim;
    const x = position.x - camera.x, y = position.y - camera.y, z = position.z - camera.z;
    const lift = pose.heave;
    this.chassis.makeBasis(right, up, this.scratch.copy(fwd).negate()).setPosition(x + up.x * lift, y + up.y * lift, z + up.z * lift);
    this.flat.setPosition(x, y, z);
    const wipe = sim.windshield.sweep;
    for (const { name, model, rest } of this.parts) {
      const out = model.value;
      if (name.startsWith('wheel_')) {
        this.turn.makeRotationY(name[6] === 'f' ? -pose.steer * 0.42 * Math.min(1, 26 / Math.max(pose.v, 1)) : 0);
        out.multiplyMatrices(this.flat, rest).multiply(this.turn).multiply(this.roll.makeRotationX(-this.spin));
        continue;
      }
      out.multiplyMatrices(this.chassis, rest);
      if (name === 'steering') out.multiply(this.turn.makeRotationZ(-pose.steer * 1.15));
      else if (name === 'wiper_l') out.multiply(this.turn.makeRotationY(this.sweeps[0] * wipe));
      else if (name === 'wiper_r') out.multiply(this.turn.makeRotationY(this.sweeps[1] * wipe));
    }
  }
  private readonly scratch = new Vector3();

  /** The car's own lamps: a tail bar that streaks on the wet road behind it. */
  writeLights(lights: Float32Array, slot: number, sim: Sim): number {
    const { fwd } = this.body;
    const heading = Math.atan2(fwd.x, -fwd.z);
    for (const x of this.look.tails) this.lampAt(lights, slot++, x, .86, -2.3, LIGHT_LOOKS.tail!, .75 + this.state.x * 1.5, .3, heading + Math.PI);
    if (!sim.wrecked) for (let side = -1; side <= 1; side += 2) {
      this.lampAt(lights, slot++, side * .72, .62, 2.25, LIGHT_LOOKS.head!, 1 + 3 * this.beams, .12 + .2 * this.beams, heading);
    }
    return slot;
  }

  private lampAt(lights: Float32Array, slot: number, x: number, h: number, z: number, look: (typeof LIGHT_LOOKS)[string], power: number, width: number, facing: number): void {
    const { position: p, right, up, fwd } = this.body;
    const gx = p.x + right.x * x + fwd.x * z, gy = p.y + right.y * x + fwd.y * z, gz = p.z + right.z * x + fwd.z * z;
    writeLight(lights, slot, gx + up.x * h, gy + up.y * h, gz + up.z * h, gx, gy, gz, width,
      look.color[0] * power, look.color[1] * power, look.color[2] * power, look.halo * (0.8 + 0.3 * this.state.x), facing);
  }
}
