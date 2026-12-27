import { Euler, Matrix4, type BufferGeometry, type IUniform, type Mesh, type RawShaderMaterial, type Vector3, Vector4 } from 'three';
import { coatOf, FINISHES, GLOWS } from '../career/shop';
import { RIVALS } from '../sim/rivals';
import type { Frame } from '../world/track';
import type { CarData } from './assets';
import { WHEEL_RADIUS } from './garage';
import type { LampField } from './lamps';
import { materialDefines, materialUniforms, plainMesh, shader } from './shaders';
import { Slot } from './slot';

/** Whoever is racing the player, in the same paintwork and by the same program as the player's own car, all in one draw. */
export class RivalCar {
  readonly mesh: Mesh<BufferGeometry, RawShaderMaterial>;
  /** The road under it from the lens, and the light it throws there. The last number is 0 with nobody to light. */
  readonly road = new Float32Array(16);
  readonly glow = new Float32Array(4);
  private readonly slot;
  private readonly hero = new Float32Array([0, 0, 0, 1, 9, 0, 9, 0, 0, 0, 0, 0]);
  /** Where each wheel goes and how much taller it is than it was drawn, then how far round they all are. */
  private readonly hubs = new Float32Array(20);
  private readonly tint = new Vector4();
  private readonly livery = new Vector4();
  private readonly lamp = new Float32Array(4);
  private wearing = -1;

  constructor(private readonly cars: CarData, private readonly field: LampField, uniforms: Record<string, IUniform>) {
    this.slot = new Slot(cars.rivals, RIVALS[0].id);
    this.mesh = plainMesh(this.slot.parts.car, shader({
      vert: 'solid', defines: materialDefines, doubleSided: true,
      uniforms: {
        ...materialUniforms, ...uniforms, uHero: { value: this.hero }, uTint: { value: this.tint }, uLivery: { value: this.livery }, uLamp: { value: this.lamp }, uHubs: { value: this.hubs },
        uTrim: { value: this.tint }, uStitch: { value: this.tint }, uShow: { value: 0 }, uHeat: { value: 0 },
      },
    }), 5);
    this.mesh.matrixWorldAutoUpdate = false;
    this.dress(0);
  }

  /** Swap one rival's car for another in the same buffers. Only ever done far from the player. */
  dress(rival: number): void {
    if (rival === this.wearing) return;
    this.wearing = rival;
    const { id, car } = RIVALS[rival]!, { color, finish, livery } = coatOf(id);
    this.slot.fill(id);
    this.tint.set(...color, FINISHES.indexOf(finish) + .22);
    this.livery.fromArray(livery!);
    this.cars.fittings[car].hubs.forEach((hub, i) => this.hubs.set([hub[0]!, hub[1]!, hub[2]!, hub[1]! / WHEEL_RADIUS], i * 4));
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
    this.field.overhead(f, this.lamp);
  }

  hide(): void {
    this.mesh.visible = false;
    this.glow[3] = 0;
  }
}
const basis = new Matrix4(), tip = new Matrix4(), euler = new Euler();
