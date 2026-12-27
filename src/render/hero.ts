import { BackSide, LineSegments, type BufferGeometry, type IUniform, Matrix4, type Mesh, type RawShaderMaterial, Vector3, Vector4 } from 'three';
import { FINISHES, PAINTS, type Style } from '../career/shop';
import { replayAt, type Replay } from '../sim/replay';
import type { Sim } from '../sim/sim';
import { makeFrame, type Track } from '../world/track';
import type { CarData, Fittings } from './assets';
import { LOOKS, WHEEL_RADIUS, WHEELS } from './garage';
import type { LampField } from './lamps';
import { LIGHT_LOOKS, LIGHT_STRIDE, type LightLook } from './lightRecord';
import { materialDefines, materialUniforms, plainMesh, shader, shared } from './shaders';
import { Slot } from './slot';

/** The hero car's place in the world this frame: ground contact point and body axes. */
export interface CarBody {
  readonly position: Vector3;
  readonly right: Vector3;
  readonly up: Vector3;
  readonly fwd: Vector3;
}

const enum PartKind { Static, FrontWheel, RearWheel, Steering, WiperL, WiperR }

interface HeroPart { readonly name: string; readonly kind: PartKind; readonly inside: boolean; readonly matrix: Matrix4; readonly rest: Matrix4 }

/** Two pulls on the high-beam stalk, seconds on and off, and how much brighter they are than the low beams. */
const PULL = 0.13, FLASH = 9;

/** Windshield plane and wiper arcs in cockpit space, read from the marks on the car being driven. */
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
  /** Metres ahead of the ghost, or null with none on the road. */
  lead: number | null = null;
  private readonly ghostPose = { s: 0, d: 0, psi: 0 };
  private readonly strength = { value: 0 };
  readonly interior: Mesh<BufferGeometry, RawShaderMaterial>[] = [];
  readonly body: CarBody = { position: new Vector3(), right: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0), fwd: new Vector3(0, 0, -1) };
  /** The driver's eye and the hood camera, from the middle of the car: right, up, and back. */
  readonly eye = new Vector3();
  readonly bonnet = new Vector3();
  readonly windshield: Windshield = { origin: new Vector3(), x: new Vector3(), y: new Vector3(), wipers: [new Vector4(), new Vector4()] };
  /** Where everything is on the car being driven. */
  fittings!: Fittings;
  /** Colour, then the finish in the whole part and how dirty it is in the fraction. */
  readonly paint = new Vector4(0.05, 0.055, 0.065, 0.3);
  /** Seconds since something last went past close on the left, and how close, then the same on the right. */
  readonly glint = { value: new Vector4(9, 0, 9, 0) };
  /** Studio lamps over the car while it is on show, 0 to 1. */
  readonly show = { value: 0 };
  private readonly livery = new Vector4();
  /** Hide, thread, and the middle of the instruments, whose light falls on the dash around them. */
  private readonly trim = { uTrim: { value: new Vector3() }, uStitch: { value: new Vector3() }, uDials: { value: new Vector3() } };
  /** How hot the brakes are, 0 to 1. */
  private readonly heat = { value: 0 };
  flow = 0;
  /** Packed per-frame hero uniforms: [0..3] uState, [4..7] uGlint, [8..11] uCrush. */
  private readonly heroData = new Float32Array([0, 0, 0, 1, 9, 0, 9, 0, 0, 0, 0, 0]);
  private readonly lamp = new Float32Array(4);
  private readonly cabinLamp = new Float32Array(4);
  private readonly parts: HeroPart[] = [];
  private readonly slots;
  private readonly ghostSlots;
  private readonly ghostHubs = WHEELS.map(() => new Matrix4());
  /** Of the tyres on this car, metres. */
  private radius = WHEEL_RADIUS;
  private chased?: Replay;
  private spin = 0;
  private flashT = Number.POSITIVE_INFINITY;
  /** 1 with the high beams on, dying away as they cool. */
  private beams = 0;
  private readonly frame = makeFrame();
  private readonly chassis = new Matrix4();
  readonly wheels = new Matrix4();
  private readonly turn = new Matrix4();
  private readonly roll = new Matrix4();

  constructor(private readonly cars: CarData, private readonly track: Track, private readonly field: LampField, uniforms: Record<string, IUniform>) {
    // Three binds matrixWorld per draw. All the parts of each finish
    // share one material, including the lamp and instrument uniforms.
    const finish = (inside: boolean, pane = false) => shader({
      vert: 'solid', defines: inside ? { ...materialDefines, CABIN: 1 } : pane ? { ...materialDefines, GLAZING: 1 } : materialDefines,
      doubleSided: !pane, blend: pane ? 'over' : 'opaque',
      uniforms: {
        ...materialUniforms, ...uniforms, ...this.trim, uHero: { value: this.heroData }, uTint: { value: this.paint }, uLivery: { value: this.livery }, uShow: this.show, uHeat: this.heat,
        uLamp: { value: inside ? this.cabinLamp : this.lamp },
      },
    });
    const outside = () => ({ body: new Slot(cars.bodies, 'gt90'), rims: new Slot(cars.rims, 'split') });
    this.slots = { ...outside(), cabin: new Slot(cars.cabins, 'gt90') };
    this.ghostSlots = outside();
    const add = (list: Hero['exterior'], name: string, geometry: BufferGeometry, material: RawShaderMaterial, order = 2) => {
      const mesh = plainMesh(geometry, material, order);
      mesh.matrixWorldAutoUpdate = false;
      list.push(mesh);
      const kind = name.startsWith('wheel_f') ? PartKind.FrontWheel
        : name.startsWith('wheel_') ? PartKind.RearWheel
        : name === 'steering' ? PartKind.Steering
        : name === 'wiper_l' ? PartKind.WiperL
        : name === 'wiper_r' ? PartKind.WiperR
        : PartKind.Static;
      this.parts.push({ name, kind, inside: list === this.interior, matrix: mesh.matrixWorld, rest: new Matrix4() });
    };
    const { body, rims, cabin } = this.slots, bodywork = finish(false), glass = finish(false, true), inside = finish(true);
    add(this.exterior, 'body', body.parts.shell, bodywork);
    for (const name of WHEELS) add(this.exterior, name, rims.parts[name], bodywork);
    add(this.exterior, 'panes', body.parts.panes, glass, 52);
    // Two fixed faces keep the glass sorted without invalidating the program twice a frame.
    const pane = this.exterior.at(-1)!, back = plainMesh(pane.geometry, finish(false, true), 51);
    back.material.side = BackSide;
    back.matrixWorld = pane.matrixWorld;
    back.matrixWorldAutoUpdate = false;
    this.exterior.push(back);
    for (const name of ['cabin', 'steering', 'wiper_l', 'wiper_r'] as const) add(this.interior, name, cabin.parts[name], inside);

    const { body: shade, rims: shadeRims } = this.ghostSlots;
    const ghost = shader({ vert: 'ghost', blend: 'add', uniforms: { uStrength: this.strength } });
    for (const geometry of [shade.parts.shell, ...WHEELS.map((name) => shadeRims.parts[name]), shade.parts.panes]) this.ghost.push(plainMesh(geometry, ghost, 55));
    const lines = new LineSegments(shade.parts.outline, shader({ vert: 'ghost', defines: { OUTLINE: 1 }, blend: 'add', uniforms: ghost.uniforms }));
    lines.frustumCulled = false;
    lines.renderOrder = 56;
    this.ghost.push(lines);
    for (const part of this.ghost) part.matrixWorldAutoUpdate = part.visible = false;
    this.wear({ car: 'gt90', paint: 'factory', wheels: 'factory' });
  }

  /** Change cars where they stand. The meshes, and so the draw calls, stay the same. */
  wear({ car, paint, wheels }: Pick<Style, 'car' | 'paint' | 'wheels'>): void {
    const look = LOOKS[car], factory = paint === 'factory', { color, finish } = factory ? look.body : PAINTS[paint];
    const { slots, windshield: { origin, x, y, wipers } } = this, fit = this.fittings = this.cars.fittings[car];
    slots.body.fill(car);
    slots.cabin.fill(car);
    slots.rims.fill(wheels === 'factory' ? look.rim : wheels);
    for (const { name, rest } of this.parts) {
      const wheel = (WHEELS as readonly string[]).indexOf(name);
      if (wheel >= 0) this.mount(rest, fit.hubs[wheel]!);
      else if (name === 'steering') rest.fromArray(fit.steering);
      else if (name.startsWith('wiper')) rest.fromArray(fit.wipers[Number(name === 'wiper_r')]!.matrix);
    }
    this.radius = fit.hubs[0]![1]!;
    this.eye.fromArray(fit.eye);
    this.bonnet.fromArray(fit.bonnet);
    const [bl, br, tl] = fit.glass;
    origin.fromArray(bl);
    x.fromArray(br).sub(origin).normalize();
    y.fromArray(tl).sub(origin);
    y.addScaledVector(x, -y.dot(x)).normalize();
    fit.wipers.forEach(({ matrix, reach, sweep }, i) => {
      const pivot = this.scratch.fromArray(matrix, 12).sub(origin);
      wipers[i]!.set(pivot.dot(x), pivot.dot(y), reach, Math.abs(sweep));
    });

    this.paint.set(...color, FINISHES.indexOf(finish) + .3);
    this.livery.fromArray(look.livery);
    // A respray covers the stripes.
    if (!factory) this.livery.w = 0;
    this.trim.uTrim.value.fromArray(look.trim);
    this.trim.uStitch.value.fromArray(look.stitch);
    this.trim.uDials.value.fromArray(fit.dials);
  }

  /** The run to chase, in the car that drove it. */
  get replay(): Replay | undefined { return this.chased; }
  set replay(replay: Replay | undefined) {
    this.chased = replay;
    if (!replay) return;
    this.ghostSlots.body.fill(replay.car);
    this.ghostSlots.rims.fill(LOOKS[replay.car].rim);
    this.ghostHubs.forEach((rest, i) => this.mount(rest, this.cars.fittings[replay.car].hubs[i]!));
  }

  /** A wheel on its axle, as tall as the axle is high. */
  private mount(rest: Matrix4, hub: Float64Array): void {
    const tall = hub[1]! / WHEEL_RADIUS;
    rest.makeScale(1, tall, tall).setPosition(hub[0]!, hub[1]!, hub[2]!);
  }

  /** A non-colliding replay on the original road, including the elevated fork and lap seam. */
  trace(sim: Sim, camera: Vector3): void {
    const { replay, ghostPose: pose, track } = this;
    if (!replay && !this.ghost[0]!.visible) return;
    this.lead = null;
    const visible = replay && !sim.wrecked && replayAt(track, replay.path, sim.raced, pose);
    const gap = track.delta(sim.pose.s, pose.s);
    if (visible) this.lead = -gap;
    const dd = pose.d - sim.pose.d, separation = Math.sqrt(gap * gap + dd * dd);
    this.strength.value = visible ? Math.min(1, (separation - 1.6) / 3, (350 - separation) / 90) : 0;
    for (const part of this.ghost) part.visible = this.strength.value > 0;
    if (!replay || this.strength.value <= 0) return;
    const f = track.sampleAt(pose.s, pose.d, this.frame), d = pose.d;
    this.chassis.set(f.rx, f.ux, -f.fx, f.px + f.rx * d - camera.x,
      f.ry, f.uy, -f.fy, f.py + f.ry * d - camera.y,
      f.rz, f.uz, -f.fz, f.pz + f.rz * d - camera.z, 0, 0, 0, 1);
    this.chassis.multiply(this.turn.makeRotationY(-pose.psi));
    for (let i = 0; i < this.ghost.length; i++) {
      const { matrixWorld } = this.ghost[i]!, hub = this.ghostHubs[i - 1];
      if (hub) matrixWorld.multiplyMatrices(this.chassis, hub);
      else matrixWorld.copy(this.chassis);
    }
  }

  /** Fold the bodywork in where it was hit, or knock it all straight again and let the brakes cool. */
  crumple(side: number, along: number): void {
    const h = this.heroData;
    h[8] = side; h[9] = along; h[10] = 1e-3; h[11] = 0;
  }

  mend(): void {
    const h = this.heroData;
    h[8] = h[9] = h[10] = h[11] = this.heat.value = 0;
  }

  /** Copy glint values updated by Effects into the packed hero buffer before rendering. */
  pack(): void {
    this.glint.value.toArray(this.heroData, 4);
  }

  /** What is left of the headlights after a wreck: one lamp, on a bad connection, and then nothing. */
  private get dying(): number {
    const t = this.heroData[11]!;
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

    this.spin = (this.spin + (pose.v / this.radius) * dt) % (Math.PI * 2);
    this.flow += pose.v * dt * .0024;
    const hazards = sim.wrecked && (sim.time * 1.55) % 1 < .5 ? 1 : 0;
    const h = this.heroData;
    h[0] = player.braking > 0.05 || sim.wrecked ? 1 : 0; h[1] = hazards; h[2] = hazards; h[3] = 1;
    this.flashT += dt;
    const on = this.flashT < PULL || (this.flashT > PULL * 1.8 && this.flashT < PULL * 2.8);
    this.beams = on ? 1 : this.beams * Math.exp(-dt * 22);
    if (h[10]!) {
      // It goes in within a tenth of a second.
      h[10] = Math.min(1, h[10]! + dt * 14);
      h[11] = h[11]! + dt;
    }
    // The discs come up to a dull glow in a second or two of hard braking, and take several to fade.
    this.heat.value += (player.braking * Math.min(1, pose.v / 45) - this.heat.value) * (1 - Math.exp(-dt * (player.braking > .05 ? .9 : .28)));
    shared.uHeadPower.value = sim.wrecked ? .8 * this.dying : 1.25 + FLASH * this.beams;
    this.field.overhead(f, this.lamp);
    this.cabinLamp.set(this.lamp);
    this.cabinLamp[3]! *= 0.55;

    shared.uHeadPos.value.copy(position).addScaledVector(fwd, 2.15).addScaledVector(up, 0.66);
    shared.uHeadDir.value.copy(fwd).addScaledVector(up, -0.035).normalize();
    shared.uHeadRight.value.copy(right);
  }

  /** Part matrices relative to the camera. Runs after the camera has moved. */
  pose(sim: Sim, camera: Vector3, inside = false): void {
    const { position, right, up, fwd } = this.body, { pose } = sim;
    const x = position.x - camera.x, y = position.y - camera.y, z = position.z - camera.z;
    const lift = pose.heave;
    const ce = this.chassis.makeBasis(right, up, this.scratch.copy(fwd).negate()).elements;
    ce[12] = x + up.x * lift; ce[13] = y + up.y * lift; ce[14] = z + up.z * lift;
    const we = this.wheels.elements;
    we[12] = x; we[13] = y; we[14] = z;
    const wipe = sim.windshield.sweep;
    const frontSteer = !inside ? -pose.steer * 0.42 * Math.min(1, 26 / Math.max(pose.v, 1)) : 0;
    if (!inside) this.roll.makeRotationX(-this.spin);
    for (let i = 0; i < this.parts.length; i++) {
      const part = this.parts[i]!;
      if (part.inside !== inside) continue;
      const { kind, matrix: out, rest } = part;
      if (kind === PartKind.FrontWheel) {
        out.multiplyMatrices(this.wheels, rest).multiply(this.turn.makeRotationY(frontSteer)).multiply(this.roll);
        continue;
      }
      if (kind === PartKind.RearWheel) {
        out.multiplyMatrices(this.wheels, rest).multiply(this.roll);
        continue;
      }
      out.multiplyMatrices(this.chassis, rest);
      if (kind === PartKind.Steering) out.multiply(this.turn.makeRotationZ(-pose.steer * 1.15));
      else if (kind === PartKind.WiperL) out.multiply(this.turn.makeRotationY(this.fittings.wipers[0]!.sweep * wipe));
      else if (kind === PartKind.WiperR) out.multiply(this.turn.makeRotationY(this.fittings.wipers[1]!.sweep * wipe));
    }
  }
  private readonly scratch = new Vector3();

  /** The car's own lamps: tail lamps that streak on the wet road behind it, and the headlights. */
  writeLights(lights: Float32Array, slot: number, sim: Sim): number {
    const { fwd } = this.body, { lamps } = this.fittings;
    const heading = Math.atan2(fwd.x, -fwd.z);
    for (let i = 0; i < lamps.length; i++) {
      const { kind, right: x, up: h, fwd: z } = lamps[i]!;
      if (kind === 'tail') this.lampAt(lights, slot++, x, h, z, LIGHT_LOOKS.tail!, 1.6 + this.heroData[0]! * 2.6, .35, heading + Math.PI, .3);
      if (kind !== 'head') continue;
      // The lamp on the side that took the blow is gone.
      const power = !sim.wrecked ? 1 + 3 * this.beams : Math.sign(x) === (this.heroData[8]! || 1) ? 0 : this.dying;
      if (power) this.lampAt(lights, slot++, x, h, z, LIGHT_LOOKS.head!, power, .12 + .2 * this.beams, heading);
    }
    return slot;
  }

  private lampAt(out: Float32Array, slot: number, x: number, h: number, z: number, look: LightLook, power: number, width: number, facing: number, halo = 1): void {
    const { position: p, right, up, fwd } = this.body, o = slot * LIGHT_STRIDE;
    const gx = p.x + right.x * x + fwd.x * z, gy = p.y + right.y * x + fwd.y * z, gz = p.z + right.z * x + fwd.z * z;
    out[o] = gx + up.x * h; out[o + 1] = gy + up.y * h; out[o + 2] = gz + up.z * h; out[o + 3] = width;
    out[o + 4] = look.color[0] * power; out[o + 5] = look.color[1] * power; out[o + 6] = look.color[2] * power;
    out[o + 7] = look.halo * halo * (.97 + .46 * this.heroData[0]!);
    out[o + 8] = gx; out[o + 9] = gy; out[o + 10] = gz; out[o + 11] = facing;
  }
}
