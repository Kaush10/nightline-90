import { Euler, Matrix4, type BufferGeometry, type IUniform, type Mesh, type RawShaderMaterial, type Vector3 } from 'three';
import { coatOf, FINISHES, GLOWS } from '../career/shop';
import { RIVALS } from '../sim/rivals';
import type { Sim } from '../sim/sim';
import { type Frame, makeFrame } from '../world/track';
import type { CarKit } from './assets';
import type { Cars } from './cars';
import { WHEEL_RADIUS } from './garage';
import { type LampField, Sweep } from './lamps';
import { flatten, type Lamps } from './lightRecord';
import { materialDefines, materialUniforms, plainMesh, shader } from './shaders';
import { Slot } from './slot';

/** Whoever is racing the player, in the same paintwork and by the same program as the player's own car, all in one draw. */
export class RivalCar {
  readonly mesh: Mesh<BufferGeometry, RawShaderMaterial>;
  /** The road under it from the lens, and the light it throws there. The last number is 0 with nobody to light. */
  readonly road = new Float32Array(16);
  readonly glow = new Float32Array(4);
  private readonly slot;
  /** Packed uHero[7]: [0..3] uState, [4..7] uGlint, [8..11] uCrush, [12..15] uTint, [16..19] uLivery, [20..22] uTrim, [23] uShow, [24..26] uStitch, [27] uHeat. */
  private readonly hero = new Float32Array(28);
  /** Where each wheel goes and how much taller it is than it was drawn, then how far round they all are. */
  private readonly hubs = new Float32Array(20);
  readonly sweep: Sweep;
  lamps!: Lamps;
  private readonly frame = makeFrame();
  private wearing = -1;

  constructor(private readonly cars: Cars, field: LampField, uniforms: Record<string, IUniform>) {
    this.sweep = new Sweep(field);
    this.hero.set([0, 0, 0, 1, 9, 0, 9, 0, 0, 0, 0, 0]);
    this.slot = new Slot(cars.kit.whole);
    this.mesh = plainMesh(this.slot.parts.car, shader({
      vert: 'solid', defines: materialDefines, doubleSided: true,
      uniforms: {
        ...materialUniforms, ...uniforms, uHero: { value: this.hero }, uLamp: { value: this.sweep.lamp }, uHubs: { value: this.hubs },
      },
    }), 5);
    this.mesh.matrixWorldAutoUpdate = false;
    this.fit(cars.kit);
  }

  private fit({ whole, fittings: { hubs, lamps } }: CarKit): void {
    this.slot.fill(whole);
    this.lamps = flatten(lamps);
    hubs.forEach((hub, i) => this.hubs.set([hub[0]!, hub[1]!, hub[2]!, hub[1]! / WHEEL_RADIUS], i * 4));
  }

  /** Swap one rival's car for another in the same buffers. Only ever done far from the player. */
  private dress(rival: number): void {
    if (rival === this.wearing) return;
    this.sweep.cut();
    this.wearing = rival;
    const { id, car } = RIVALS[rival]!, { color, finish, livery } = coatOf(id), h = this.hero;
    h[12] = color[0]; h[13] = color[1]; h[14] = color[2]; h[15] = FINISHES.indexOf(finish) + .22;
    h[16] = livery![0]; h[17] = livery![1]; h[18] = livery![2]; h[19] = livery![3];
    h[20] = h[24] = color[0]; h[21] = h[25] = color[1]; h[22] = h[26] = color[2];
    this.cars.bring(car, (kit) => { if (this.wearing === rival) this.fit(kit); });
  }

  /** Keep the light moving even off camera, including the unseen frames of a seek. */
  light({ traffic, track, alpha }: Sim, dt: number, calm: boolean, commit: boolean): void {
    const i = traffic.rivalAt();
    if (i < 0) return this.sweep.cut();
    this.dress(traffic.rival);
    const s = traffic.prevS[i]!, d = traffic.prevD[i]!;
    this.frame.s = track.wrap(s + track.delta(s, traffic.s[i]!) * alpha);
    this.frame.d = d + (traffic.d[i]! - d) * alpha;
    this.sweep.step(this.frame, traffic.v[i]!, dt, calm, commit);
  }

  /** Stand it on the road at `f`, `x`, `y`, `z`, nose along `fx`, `fy`, `fz`. `lean` and `dive` tip the body and `turned` is how far its wheels have rolled, metres. */
  place(f: Frame, x: number, y: number, z: number, fx: number, fy: number, fz: number, lean: number, dive: number, turned: number, brake: number, turn: number, beams: number, camera: Vector3): void {
    const { road, glow, hero, hubs } = this, { color } = GLOWS[RIVALS[this.wearing]!.id];
    const rx = fy * f.uz - fz * f.uy, ry = fz * f.ux - fx * f.uz, rz = fx * f.uy - fy * f.ux;
    basis.set(rx, f.ux, -fx, x - camera.x, ry, f.uy, -fy, y - camera.y, rz, f.uz, -fz, z - camera.z, 0, 0, 0, 1).toArray(road);
    this.mesh.matrixWorld.copy(basis).multiply(tip.makeRotationFromEuler(euler.set(dive, 0, lean)));
    this.mesh.visible = true;
    hero[0] = brake;
    hero[1] = turn < 0 || turn > 1 ? 1 : 0;
    hero[2] = turn > 0 ? 1 : 0;
    hubs[16] = -(turned / hubs[1]!) % (Math.PI * 2);
    for (let i = 0; i < 3; i++) glow[i] = color[i]!;
    glow[3] = .9 + 1.6 * beams;
  }

  hide(): void {
    this.mesh.visible = false;
    this.glow[3] = 0;
  }
}
const basis = new Matrix4(), tip = new Matrix4(), euler = new Euler();
