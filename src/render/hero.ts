import { BackSide, LineSegments, type BufferGeometry, type IUniform, Matrix4, type Mesh, type RawShaderMaterial, Vector3, Vector4 } from 'three';
import { coatOf, FINISHES, type Style } from '../career/shop';
import type { CarId } from '../sim/cars';
import { replayAt, type Replay } from '../sim/replay';
import { Pl } from '../sim/player';
import { Po, type Sim } from '../sim/sim';
import { Fr, makeFrame, type Track } from '../world/track';
import type { CarKit, Fittings } from './assets';
import type { Cars } from './cars';
import { headUp } from './dash';
import { type Look, LOOKS, WHEEL_RADIUS, WHEELS } from './garage';
import { type LampField, Sweep } from './lamps';
import { LIGHT_LOOKS, LIGHT_STRIDE } from './lightRecord';
import type { Rush } from './rush';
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

const PLAIN = [0, 0, 0, 0] as const;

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
  /** The driver reads the speed off the windshield. */
  headUp = false;
  readonly windshield: Windshield = { origin: new Vector3(), x: new Vector3(), y: new Vector3(), wipers: [new Vector4(), new Vector4()] };
  /** Where everything is on the car being driven. */
  fittings!: Fittings;
  /** Colour, then the finish in the whole part and how dirty it is in the fraction. */
  readonly paint = new Vector4(0.05, 0.055, 0.065, 0.3);
  /** Packed per-frame hero uniforms: [0..3] uState, [4..7] uGlint, [8..11] uCrush, [12..15] uTint, [16..19] uLivery, [20..22] uTrim, [23] uShow, [24..26] uStitch, [27] uHeat. */
  readonly heroData = new Float32Array(28);
  /** Studio lamps over the car while it is on show, 0 to 1. */
  readonly show = { get value(): number { return this.data[23]!; }, set value(v: number) { this.data[23] = v; }, data: this.heroData };
  /** The middle of the instruments, whose light falls on the dash around them. */
  private readonly dials = { uDials: { value: new Vector3() } };
  /** Unboxed scalar state: 0=spin, 1=flow, 2=flashT, 3=beams. */
  private readonly f = new Float64Array([0, 0, Number.POSITIVE_INFINITY, 0]);
  get flow(): number { return this.f[1]!; }
  get beams(): number { return this.f[3]!; }
  pipes: Look['pipes'] = [];
  readonly sweep: Sweep;
  /** The same light from the driver's seat, with the top edge of the windshield it comes in under in the last two: up and back. */
  private readonly cabinLamp = new Float32Array(8);
  private readonly parts: HeroPart[] = [];
  private readonly slots;
  private readonly ghostSlots;
  private readonly ghostHubs = WHEELS.map(() => new Matrix4());
  /** Of the tyres on this car, metres. */
  private radius = WHEEL_RADIUS;
  private chased?: Replay;
  private worn?: Pick<Style, 'car' | 'paint' | 'wheels'>;
  private readonly frame = makeFrame();
  private readonly chassis = new Matrix4();
  readonly wheels = new Matrix4();
  private readonly turn = new Matrix4();
  private readonly roll = new Matrix4();

  constructor(private readonly cars: Cars, private readonly track: Track, field: LampField, uniforms: Record<string, IUniform>) {
    this.sweep = new Sweep(field);
    this.heroData.set([0, 0, 0, 1, 9, 0, 9, 0, 0, 0, 0, 0]);
    // Three binds matrixWorld per draw. All the parts of each finish
    // share one material, including the lamp and instrument uniforms.
    const finish = (inside: boolean, pane = false) => shader({
      vert: 'solid', defines: inside ? { ...materialDefines, CABIN: 1 } : pane ? { ...materialDefines, GLAZING: 1 } : materialDefines,
      doubleSided: !pane, blend: pane ? 'over' : 'opaque',
      uniforms: {
        ...materialUniforms, ...uniforms, ...this.dials, uHero: { value: this.heroData },
        uLamp: { value: inside ? this.cabinLamp : this.sweep.lamp },
      },
    });
    const outside = () => ({ body: new Slot(cars.kit.body), rims: new Slot(cars.rims[LOOKS[cars.first].rim]) });
    this.slots = { ...outside(), cabin: new Slot(cars.kit.cabin) };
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
    this.haunt(cars.first, cars.kit);
    this.wear({ car: cars.first, paint: 'factory', wheels: 'factory' });
  }

  wear(style: Pick<Style, 'car' | 'paint' | 'wheels'>): void {
    this.worn = style;
    this.cars.bring(style.car, (kit) => { if (this.worn === style) this.fit(style, kit); });
  }

  /** Change cars where they stand. The meshes, and so the draw calls, stay the same. */
  private fit({ car, paint, wheels }: Pick<Style, 'car' | 'paint' | 'wheels'>, { body, cabin, fittings }: CarKit): void {
    const look = LOOKS[car], factory = paint === 'factory', { color, finish } = factory ? look.body : coatOf(paint);
    const { slots, windshield: { origin, x, y, wipers } } = this, fit = this.fittings = fittings;
    slots.body.fill(body);
    slots.cabin.fill(cabin);
    slots.rims.fill(this.cars.rims[wheels === 'factory' ? look.rim : wheels]);
    for (const { name, rest } of this.parts) {
      const wheel = (WHEELS as readonly string[]).indexOf(name);
      if (wheel >= 0) this.mount(rest, fit.hubs[wheel]!);
      else if (name === 'steering') rest.fromArray(fit.steering);
      else if (name.startsWith('wiper')) rest.fromArray(fit.wipers[Number(name === 'wiper_r')]!.matrix);
    }
    this.radius = fit.hubs[0]![1]!;
    this.pipes = look.pipes;
    this.eye.fromArray(fit.eye);
    this.bonnet.fromArray(fit.bonnet);
    this.headUp = headUp(car);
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
    const h = this.heroData;
    this.paint.toArray(h, 12);
    // A respray covers the stripes, unless it brings its own.
    const liv = factory ? look.livery : coatOf(paint).livery ?? PLAIN;
    h[16] = liv[0]; h[17] = liv[1]; h[18] = liv[2]; h[19] = liv[3];
    h[20] = look.trim[0]; h[21] = look.trim[1]; h[22] = look.trim[2];
    h[24] = look.stitch[0]; h[25] = look.stitch[1]; h[26] = look.stitch[2];
    this.dials.uDials.value.fromArray(fit.dials);
  }

  /** The run to chase, in the car that drove it. */
  get replay(): Replay | undefined { return this.chased; }
  set replay(replay: Replay | undefined) {
    this.chased = replay;
    if (replay) this.cars.bring(replay.car, (kit) => { if (this.chased === replay) this.haunt(replay.car, kit); });
  }

  private haunt(car: CarId, { body, fittings: { hubs } }: CarKit): void {
    this.ghostSlots.body.fill(body);
    this.ghostSlots.rims.fill(this.cars.rims[LOOKS[car].rim]);
    this.ghostHubs.forEach((rest, i) => this.mount(rest, hubs[i]!));
  }

  /** A wheel on its axle, as tall as the axle is high. */
  private mount(rest: Matrix4, hub: Float64Array): void {
    const tall = hub[1]! / WHEEL_RADIUS;
    rest.makeScale(1, tall, tall).setPosition(hub[0]!, hub[1]!, hub[2]!);
  }

  /** A non-colliding replay on the original road, including the elevated fork and lap seam. */
  trace(sim: Sim, camera: Vector3): void {
    const { replay, ghostPose: pose, track } = this;
    this.lead = null;
    if (!replay && !this.ghost[0]!.visible) return;
    const visible = replay && !sim.wrecked && replayAt(track, replay.path, sim.raced, pose);
    const gap = track.delta(sim.pose.s, pose.s);
    if (visible) this.lead = -gap;
    const dd = pose.d - sim.pose.d, separation = Math.sqrt(gap * gap + dd * dd);
    this.strength.value = visible ? Math.min(1, (separation - 1.6) / 3, (350 - separation) / 90) : 0;
    for (let i = 0; i < this.ghost.length; i++) this.ghost[i]!.visible = this.strength.value > 0;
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
    // A seek rebuilds wheel rotation, rain travel and high beams from the start of the clip.
    this.f.fill(0);
    this.f[2] = Infinity;
    const h = this.heroData;
    h[0] = h[8] = h[9] = h[10] = h[11] = h[27] = 0;
  }

  /** What is left of the headlights after a wreck: one lamp, on a bad connection, and then nothing. */
  private get dying(): number {
    const t = this.heroData[11]!;
    return Math.max(0, 1 - t / 5.5) * (Math.sin(t * 47) + Math.sin(t * 19.3) + Math.sin(t * 7.1) > -.4 ? 1 : .06);
  }

  /** Flash the high beams twice. */
  flash(): void {
    this.f[2] = 0;
  }

  /** Place the car for this frame, with its high beams on if `high` and its lamps running brighter by `surge`. In `calm` motion the street light on it holds steady. Runs before the camera, which hangs off the result. */
  place(sim: Sim, dt: number, calm: boolean, high = false, surge = 0): void {
    const pf = sim.pose.f, plf = sim.player.f, { body, track } = this;
    const poseS = pf[Po.S]!, poseD = pf[Po.D]!, posePsi = pf[Po.Psi]!, poseV = pf[Po.V]!;
    const fd = this.frame.f, L = track.length;
    let ws = poseS;
    if (ws < 0 || ws >= L) { ws %= L; if (ws < 0) ws += L; }
    fd[Fr.S] = ws;
    fd[Fr.D] = poseD;
    track.resolve(this.frame);
    const cos = Math.cos(posePsi), sin = Math.sin(posePsi);
    const { position, right, up, fwd } = body;
    const frx = fd[Fr.Rx]!, fry = fd[Fr.Ry]!, frz = fd[Fr.Rz]!;
    const px = fd[Fr.Px]! + frx * poseD, py = fd[Fr.Py]! + fry * poseD, pz = fd[Fr.Pz]! + frz * poseD;
    let fx = fd[Fr.Fx]! * cos + frx * sin, fy = fd[Fr.Fy]! * cos + fry * sin, fz = fd[Fr.Fz]! * cos + frz * sin;
    let ux = fd[Fr.Ux]!, uy = fd[Fr.Uy]!, uz = fd[Fr.Uz]!;
    let rx = fy * uz - fz * uy, ry = fz * ux - fx * uz, rz = fx * uy - fy * ux;
    const we = this.wheels.elements;
    we[0] = rx; we[1] = ry; we[2] = rz; we[3] = 0;
    we[4] = ux; we[5] = uy; we[6] = uz; we[7] = 0;
    we[8] = -fx; we[9] = -fy; we[10] = -fz; we[11] = 0;
    we[12] = 0; we[13] = 0; we[14] = 0; we[15] = 1;

    const posePitch = pf[Po.Pitch]!, poseRoll = pf[Po.Roll]!;
    const cp = Math.cos(posePitch), sp = Math.sin(posePitch), cr = Math.cos(poseRoll), sr = Math.sin(poseRoll);
    const pfx = fx * cp + ux * sp, pfy = fy * cp + uy * sp, pfz = fz * cp + uz * sp;
    const pux = ux * cp - fx * sp, puy = uy * cp - fy * sp, puz = uz * cp - fz * sp;
    fx = pfx; fy = pfy; fz = pfz;
    ux = pux * cr + rx * sr; uy = puy * cr + ry * sr; uz = puz * cr + rz * sr;
    rx = rx * cr - pux * sr; ry = ry * cr - puy * sr; rz = rz * cr - puz * sr;
    position.set(px, py, pz);
    fwd.set(fx, fy, fz);
    up.set(ux, uy, uz);
    right.set(rx, ry, rz);

    const s = this.f;
    s[0] = (s[0]! + (poseV / this.radius) * dt) % (Math.PI * 2);
    s[1] = s[1]! + poseV * dt * (calm ? .0010 : .0024);
    const braking = plf[Pl.Braking]!;
    const hazards = sim.wrecked && (sim.f[2]! * 1.55) % 1 < .5 ? 1 : 0;
    const h = this.heroData;
    h[0] = h[0]! + (Number(braking > .05 || sim.wrecked) - h[0]!) * (1 - Math.exp(-dt * 28)); h[1] = hazards; h[2] = hazards; h[3] = 1 + .5 * surge;
    const flashT = s[2] = s[2]! + dt;
    const on = high || flashT < PULL || (flashT > PULL * 1.8 && flashT < PULL * 4);
    const beams = s[3] = on ? 1 : s[3]! * Math.exp(-dt * 12);
    if (h[10]!) {
      const c = h[10]! + dt * 14;
      h[10] = c < 1 ? c : 1;
      h[11] = h[11]! + dt;
    }
    const v45 = poseV / 45;
    h[27] = h[27]! + (braking * (v45 < 1 ? v45 : 1) - h[27]!) * (1 - Math.exp(-dt * (braking > .05 ? .9 : .28)));
    const frame = shared.uFrame.value;
    frame[27] = sim.wrecked ? .8 * this.dying : 1.25 + FLASH * beams;
    frame[24] = px + fx * 2.15 + ux * 0.66;
    frame[25] = py + fy * 2.15 + uy * 0.66;
    frame[26] = pz + fz * 2.15 + uz * 0.66;
    const hdx = fx - ux * 0.035, hdy = fy - uy * 0.035, hdz = fz - uz * 0.035;
    const hInv = 1 / (Math.sqrt(hdx * hdx + hdy * hdy + hdz * hdz) || 1);
    frame[28] = hdx * hInv;
    frame[29] = hdy * hInv;
    frame[30] = hdz * hInv;
    frame[32] = rx;
    frame[33] = ry;
    frame[34] = rz;
  }

  light(v: number, dt: number, calm: boolean, commit: boolean): void {
    const { sweep, cabinLamp, fittings: { glass } } = this;
    sweep.step(this.frame, v, dt, calm, commit);
    cabinLamp.set(sweep.lamp);
    cabinLamp[3]! *= 0.55;
    cabinLamp[6] = glass[2][1]!;
    cabinLamp[7] = glass[2][2]!;
  }

  /** Part matrices relative to the camera. Runs after the camera has moved. */
  pose(sim: Sim, camera: Vector3, inside = false): void {
    const { position, right, up, fwd } = this.body, pf = sim.pose.f;
    const x = position.x - camera.x, y = position.y - camera.y, z = position.z - camera.z;
    const lift = pf[Po.Heave]!, steer = pf[Po.Steer]!, pv = pf[Po.V]!;
    if (inside) this.windshield.origin.y = this.fittings.glass[0][1]! + lift;
    const ce = this.chassis.elements;
    ce[0] = right.x; ce[1] = right.y; ce[2] = right.z; ce[3] = 0;
    ce[4] = up.x; ce[5] = up.y; ce[6] = up.z; ce[7] = 0;
    ce[8] = -fwd.x; ce[9] = -fwd.y; ce[10] = -fwd.z; ce[11] = 0;
    ce[12] = x + up.x * lift; ce[13] = y + up.y * lift; ce[14] = z + up.z * lift; ce[15] = 1;
    const we = this.wheels.elements;
    we[12] = x; we[13] = y; we[14] = z;
    const wipe = sim.windshield.sweep;
    const pv1 = pv > 1 ? pv : 1, sp = 26 / pv1;
    const frontSteer = !inside ? -steer * 0.42 * (sp < 1 ? sp : 1) : 0;
    if (!inside) {
      this.roll.makeRotationX(-this.f[0]!);
      this.turn.makeRotationY(frontSteer);
    }
    for (let i = 0; i < this.parts.length; i++) {
      const part = this.parts[i]!;
      if (part.inside !== inside) continue;
      const { kind, matrix: out, rest } = part;
      if (kind === PartKind.FrontWheel) {
        out.multiplyMatrices(this.wheels, rest).multiply(this.turn).multiply(this.roll);
        continue;
      }
      if (kind === PartKind.RearWheel) {
        out.multiplyMatrices(this.wheels, rest).multiply(this.roll);
        continue;
      }
      if (kind === PartKind.Static) {
        out.copy(this.chassis);
        continue;
      }
      out.multiplyMatrices(this.chassis, rest);
      if (kind === PartKind.Steering) out.multiply(this.turn.makeRotationZ(-steer * 1.15));
      else if (kind === PartKind.WiperL) out.multiply(this.turn.makeRotationY(this.fittings.wipers[0]!.sweep * wipe));
      else if (kind === PartKind.WiperR) out.multiply(this.turn.makeRotationY(this.fittings.wipers[1]!.sweep * wipe));
    }
  }
  private readonly scratch = new Vector3();

  /** The car's own lamps: tail lamps that streak on the wet road behind it, the headlights, and its exhausts once it has been revved or while it burns boost. */
  writeLights(lights: Float32Array, slot: number, sim: Sim, rev: number, { surge, burn }: Rush): number {
    const { position: p, right, up, fwd } = this.body, { lamps } = this.fittings;
    const heading = Math.atan2(fwd.x, -fwd.z), brake = this.heroData[0]!, beams = this.f[3]!;
    const tailLook = LIGHT_LOOKS.tail!, headLook = LIGHT_LOOKS.head!, haloGain = .97 + .46 * brake;
    const px = p.x, py = p.y, pz = p.z, rx = right.x, ry = right.y, rz = right.z, ux = up.x, uy = up.y, uz = up.z, fx = fwd.x, fy = fwd.y, fz = fwd.z;
    for (let i = 0; i < lamps.length; i++) {
      const { kind, right: x, up: h, fwd: z } = lamps[i]!;
      let look = tailLook, warm = 0, power = 0, width = 0, facing = heading, halo = 1;
      if (kind === 'tail') {
        power = 1.6 + brake * 2.6 + surge * 1.3;
        width = .35;
        facing = heading + Math.PI;
        halo = .3;
      } else if (kind === 'head') {
        // The lamp on the side that took the blow is gone.
        power = !sim.wrecked ? 1 + 3 * beams : Math.sign(x) === (this.heroData[8]! || 1) ? 0 : this.dying;
        if (!power) continue;
        look = headLook;
        warm = beams;
        width = .12 + .2 * beams;
      } else continue;
      const gx = px + rx * x + fx * z, gy = py + ry * x + fy * z, gz = pz + rz * x + fz * z, o = slot++ * LIGHT_STRIDE;
      lights[o] = gx + ux * h; lights[o + 1] = gy + uy * h; lights[o + 2] = gz + uz * h; lights[o + 3] = width;
      lights[o + 4] = look.color[0] * power * (1 + .3 * warm); lights[o + 5] = look.color[1] * power; lights[o + 6] = look.color[2] * power * (1 - .35 * warm);
      lights[o + 7] = look.halo * halo * haloGain;
      lights[o + 8] = gx; lights[o + 9] = gy; lights[o + 10] = gz; lights[o + 11] = facing;
    }
    if (rev || burn > .004) {
      const frame = shared.uFrame.value, sr = frame[48]!, sg = frame[49]!, sb = frame[50]!;
      const exLook = LIGHT_LOOKS.exhaust!, ec = exLook.color, ew = exLook.width + .05 * surge, eh = exLook.halo + .25 * surge;
      const power = rev * rev, fire = 3.6 * burn, back = heading + Math.PI;
      const cr = ec[0] * power + sr * fire, cg = ec[1] * power + sg * fire, cb = ec[2] * power + sb * fire;
      for (let i = 0; i < this.pipes.length; i++) {
        const pipe = this.pipes[i]!, x = pipe[0], h = pipe[1], z = pipe[2];
        const gx = px + rx * x + fx * z, gy = py + ry * x + fy * z, gz = pz + rz * x + fz * z, o = slot++ * LIGHT_STRIDE;
        lights[o] = gx + ux * h; lights[o + 1] = gy + uy * h; lights[o + 2] = gz + uz * h; lights[o + 3] = ew;
        lights[o + 4] = cr; lights[o + 5] = cg; lights[o + 6] = cb; lights[o + 7] = eh;
        lights[o + 8] = gx; lights[o + 9] = gy; lights[o + 10] = gz; lights[o + 11] = back;
      }
    }
    return slot;
  }
}
