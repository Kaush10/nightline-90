import { BackSide, LineSegments, type BufferGeometry, type IUniform, Matrix4, type Mesh, type RawShaderMaterial, Vector3, Vector4 } from 'three';
import { FINISHES, PAINTS, type Style } from '../career/shop';
import type { CarId } from '../sim/cars';
import { replayAt, type Replay } from '../sim/replay';
import type { Sim } from '../sim/sim';
import { makeFrame, type Track } from '../world/track';
import type { KitData, Model } from './assets';
import { type Garage, type Look, LOOKS, type RimId } from './garage';
import type { LampField } from './lamps';
import { LIGHT_LOOKS, LIGHT_STRIDE, type LightLook } from './lightRecord';
import { handOver, materialDefines, materialUniforms, plainMesh, shader, shared } from './shaders';

/** The hero car's place in the world this frame: ground contact point and body axes. */
export interface CarBody {
  readonly position: Vector3;
  readonly right: Vector3;
  readonly up: Vector3;
  readonly fwd: Vector3;
}

interface HeroPart { readonly name: string; readonly matrix: Matrix4; readonly rest: Matrix4 }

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
  replay?: Replay;
  /** Metres ahead of the ghost, or null with none on the road. */
  lead: number | null = null;
  private readonly ghostPose = { s: 0, d: 0, psi: 0 };
  private readonly strength = { value: 0 };
  readonly interior: Mesh<BufferGeometry, RawShaderMaterial>[] = [];
  readonly body: CarBody = { position: new Vector3(), right: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0), fwd: new Vector3(0, 0, -1) };
  /** The driver's eye and the hood camera, from the middle of the car: right, up, and back. */
  readonly eye: Vector3;
  readonly bonnet = new Vector3(0, 1.05, -1.02);
  readonly windshield: Windshield;
  /** Colour, then the finish in the whole part and how dirty it is in the fraction. */
  readonly paint = new Vector4(0.05, 0.055, 0.065, 0.3);
  /** Seconds since something last went past close on the left, and how close, then the same on the right. */
  readonly glint = { value: new Vector4(9, 0, 9, 0) };
  /** Where the last blow landed, side and metres ahead, and how much of the bodywork has folded so far. */
  private readonly crush = { value: new Vector4() };
  /** Studio lamps over the car while it is on show, 0 to 1. */
  readonly show = { value: 0 };
  private readonly livery = new Vector4();
  private look: Look = LOOKS.gt90;
  flow = 0;
  private readonly state = new Vector4(0, 0, 0, 1);
  private readonly lamp = new Float32Array(4);
  private readonly cabinLamp = new Float32Array(4);
  private readonly parts: HeroPart[] = [];
  private readonly sweeps: readonly [number, number];
  private spin = 0;
  private flashT = Number.POSITIVE_INFINITY;
  /** 1 with the high beams on, dying away as they cool. */
  private beams = 0;
  private readonly frame = makeFrame();
  private readonly chassis = new Matrix4();
  readonly wheels = new Matrix4();
  private readonly turn = new Matrix4();
  private readonly roll = new Matrix4();

  constructor(
    cabin: Model, wheels: KitData['wheels'], private readonly garage: Garage, private readonly outlines: Record<CarId, BufferGeometry>,
    private readonly track: Track, private readonly field: LampField, uniforms: Record<string, IUniform>,
  ) {
    // Three binds matrixWorld per draw. All the parts of each finish
    // share one material, including the lamp and instrument uniforms.
    const finish = (inside: boolean, pane = false) => shader({
      vert: 'solid', defines: inside ? { ...materialDefines, CABIN: 1 } : pane ? { ...materialDefines, GLAZING: 1 } : materialDefines,
      doubleSided: !pane, blend: pane ? 'over' : 'opaque',
      uniforms: { ...materialUniforms, ...uniforms, uState: { value: this.state }, uTint: { value: this.paint }, uLivery: { value: this.livery }, uShow: this.show, uGlint: this.glint, uCrush: this.crush, uLamp: { value: inside ? this.cabinLamp : this.lamp } },
    });
    const body = finish(false), trim = finish(true), glass = finish(false, true);
    const add = (list: Hero['exterior'], name: string, geometry: BufferGeometry, rest: Matrix4, material: RawShaderMaterial) => {
      const mesh = plainMesh(geometry, material, material === glass ? 52 : 2);
      mesh.matrixWorldAutoUpdate = false;
      list.push(mesh);
      this.parts.push({ name, matrix: mesh.matrixWorld, rest });
    };
    const still = new Matrix4();
    const { shells, rims } = garage;
    for (const set of [...Object.values(shells), ...Object.values(rims)]) for (const part of set) handOver(part);
    add(this.exterior, 'body', shells.gt90[0], still, body);
    wheels.forEach(({ name, matrix }, i) => add(this.exterior, name, rims.split[i]!, new Matrix4().fromArray(matrix), body));
    add(this.exterior, 'glazing', shells.gt90[1], still, glass);
    const ghost = shader({ vert: 'ghost', blend: 'add', uniforms: { uStrength: this.strength } });
    for (const { geometry } of this.exterior) {
      const part = plainMesh(geometry, ghost, 55);
      part.matrixWorldAutoUpdate = part.visible = false;
      this.ghost.push(part);
    }
    const lines = new LineSegments(this.outlines.gt90, shader({
      vert: 'ghost', defines: { OUTLINE: 1 }, blend: 'add', uniforms: ghost.uniforms,
    }));
    lines.matrixWorld = this.ghost[0]!.matrixWorld;
    lines.matrixWorldAutoUpdate = lines.frustumCulled = lines.visible = false;
    lines.renderOrder = 56;
    this.ghost.push(lines);
    // Two fixed faces keep the glass sorted without invalidating the program twice a frame.
    const pane = this.exterior.at(-1)!;
    const back = plainMesh(pane.geometry, finish(false, true), 51);
    back.material.side = BackSide;
    back.matrixWorld = pane.matrixWorld;
    back.matrixWorldAutoUpdate = false;
    this.exterior.push(back);
    add(this.interior, 'cabin', cabin.lod0, still, trim);
    for (const [name, part] of cabin.parts) if (part.geometry) add(this.interior, name, part.geometry, part.matrix, trim);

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
  wear({ car, paint, wheels }: Style): void {
    const look = LOOKS[car], factory = paint === 'factory', { color, finish } = factory ? look.body : PAINTS[paint];
    this.dress(this.exterior, car, wheels === 'factory' ? look.rim : wheels);
    this.exterior.at(-1)!.geometry = this.garage.shells[car][1];
    for (const { name, rest } of this.parts) if (name.startsWith('wheel_')) rest.elements[12]! += (look.track - this.look.track) * Math.sign(rest.elements[12]!);
    const [r, g, b] = color;
    this.paint.set(r, g, b, FINISHES.indexOf(finish) + .3);
    this.livery.fromArray(look.livery);
    // A respray covers the stripes. The cabin keeps its trim.
    if (!factory) this.livery.w = -Math.abs(this.livery.w);
    this.look = look;
  }

  /** Body, four wheels and panes, in the order both the car and its ghost keep them. */
  private dress(parts: Hero['ghost'], car: CarId, rim: RimId): void {
    const [body, panes] = this.garage.shells[car], set = this.garage.rims[rim];
    parts[0]!.geometry = body;
    for (let i = 0; i < 4; i++) parts[i + 1]!.geometry = set[i]!;
    parts[5]!.geometry = panes;
  }

  /** A non-colliding replay on the original road, including the elevated fork and lap seam. */
  trace(sim: Sim, camera: Vector3): void {
    const { replay, ghostPose: pose, track } = this;
    if (!replay && !this.ghost[0]!.visible) return;
    this.lead = null;
    const visible = replay && !sim.wrecked && replayAt(track, replay.path, Math.max(0, sim.recording.ticks - 1 + sim.alpha), pose);
    const gap = track.delta(sim.pose.s, pose.s);
    if (visible) this.lead = -gap;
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
    this.dress(this.ghost, replay.car, LOOKS[replay.car].rim);
    for (let i = 0; i < this.ghost.length - 1; i++) {
      const part = this.parts[i]!, matrix = this.ghost[i]!.matrixWorld;
      matrix.multiplyMatrices(this.chassis, part.rest);
      if (part.name.startsWith('wheel_')) {
        const offset = (LOOKS[replay.car].track - this.look.track) * Math.sign(part.rest.elements[12]!);
        for (let j = 0; j < 3; j++) matrix.elements[12 + j]! += this.chassis.elements[j]! * offset;
      }
    }
  }

  /** Fold the bodywork in where it was hit, or knock it all straight again. */
  crumple(side: number, along: number): void {
    this.crush.value.set(side, along, 1e-3, 0);
  }

  mend(): void {
    this.crush.value.set(0, 0, 0, 0);
  }

  /** What is left of the headlights after a wreck: one lamp, on a bad connection, and then nothing. */
  private get dying(): number {
    const t = this.crush.value.w;
    return Math.max(0, 1 - t / 5.5) * (Math.sin(t * 47) + Math.sin(t * 19.3) + Math.sin(t * 7.1) > -.4 ? 1 : .06);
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
    this.wheels.makeBasis(right, up, this.scratch.copy(fwd).negate());

    const cp = Math.cos(pose.pitch), sp = Math.sin(pose.pitch), cr = Math.cos(pose.roll), sr = Math.sin(pose.roll);
    const fx = fwd.x * cp + up.x * sp, fy = fwd.y * cp + up.y * sp, fz = fwd.z * cp + up.z * sp;
    const ux = up.x * cp - fwd.x * sp, uy = up.y * cp - fwd.y * sp, uz = up.z * cp - fwd.z * sp;
    fwd.set(fx, fy, fz);
    up.set(ux * cr + right.x * sr, uy * cr + right.y * sr, uz * cr + right.z * sr);
    right.set(right.x * cr - ux * sr, right.y * cr - uy * sr, right.z * cr - uz * sr);

    this.spin = (this.spin + (pose.v / WHEEL_RADIUS) * dt) % (Math.PI * 2);
    this.flow += pose.v * dt * .0024;
    const hazards = sim.wrecked && (sim.time * 1.55) % 1 < .5 ? 1 : 0;
    this.state.set(player.braking > 0.05 || sim.wrecked ? 1 : 0, hazards, hazards, 1);
    this.flashT += dt;
    const on = this.flashT < PULL || (this.flashT > PULL * 1.8 && this.flashT < PULL * 2.8);
    this.beams = on ? 1 : this.beams * Math.exp(-dt * 22);
    const { value: crush } = this.crush;
    if (crush.z) {
      // It goes in within a tenth of a second.
      crush.z = Math.min(1, crush.z + dt * 14);
      crush.w += dt;
    }
    shared.uHeadPower.value = sim.wrecked ? .8 * this.dying : 1.25 + FLASH * this.beams;
    this.field.overhead(f, this.lamp);
    this.cabinLamp.set(this.lamp);
    this.cabinLamp[3]! *= 0.55;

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
    this.wheels.setPosition(x, y, z);
    const wipe = sim.windshield.sweep;
    for (let i = 0; i < this.parts.length; i++) {
      const { name, matrix: out, rest } = this.parts[i]!;
      if (name.startsWith('wheel_')) {
        this.turn.makeRotationY(name[6] === 'f' ? -pose.steer * 0.42 * Math.min(1, 26 / Math.max(pose.v, 1)) : 0);
        out.multiplyMatrices(this.wheels, rest).multiply(this.turn).multiply(this.roll.makeRotationX(-this.spin));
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
    const { tails } = this.look;
    for (let i = 0; i < tails.length; i++) this.lampAt(lights, slot++, tails[i]!, .86, -2.3, LIGHT_LOOKS.tail!, 1.32 + this.state.x * 2.1, .35, heading + Math.PI, .3);
    for (let side = -1; side <= 1; side += 2) {
      // The lamp on the side that took the blow is gone.
      const power = !sim.wrecked ? 1 + 3 * this.beams : side === (this.crush.value.x || 1) ? 0 : this.dying;
      if (power) this.lampAt(lights, slot++, side * .72, .62, 2.25, LIGHT_LOOKS.head!, power, .12 + .2 * this.beams, heading);
    }
    return slot;
  }

  private lampAt(out: Float32Array, slot: number, x: number, h: number, z: number, look: LightLook, power: number, width: number, facing: number, halo = 1): void {
    const { position: p, right, up, fwd } = this.body, o = slot * LIGHT_STRIDE;
    const gx = p.x + right.x * x + fwd.x * z, gy = p.y + right.y * x + fwd.y * z, gz = p.z + right.z * x + fwd.z * z;
    out[o] = gx + up.x * h; out[o + 1] = gy + up.y * h; out[o + 2] = gz + up.z * h; out[o + 3] = width;
    out[o + 4] = look.color[0] * power; out[o + 5] = look.color[1] * power; out[o + 6] = look.color[2] * power;
    out[o + 7] = look.halo * halo * (.97 + .46 * this.state.x);
    out[o + 8] = gx; out[o + 9] = gy; out[o + 10] = gz; out[o + 11] = facing;
  }
}
