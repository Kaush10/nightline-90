import { type PerspectiveCamera, Vector3 } from 'three';
import type { Sim } from '../sim/sim';
import { pavement, tunnelAt } from '../world/fork';
import { makeFrame, makeSection, sectionAt, type Track } from '../world/track';
import type { Hero } from './hero';

export const CAMERA_MODES = ['close', 'far', 'cockpit', 'hood'] as const;
export type CameraMode = (typeof CAMERA_MODES)[number];
export const CAMERA_NAMES: Record<CameraMode, string> = { close: 'Chase close', far: 'Chase far', cockpit: 'Cockpit', hood: 'Hood' };

/**
 * A camera on a boom around the car, in road space so it follows bends and never leaves the pavement.
 * `orbit` is the angle around the car: 0 straight behind, a half turn straight ahead.
 */
interface Boom {
  orbit: number;
  radius: number;
  height: number;
  /** The point looked at: metres ahead of the car and above the road. */
  ahead: number;
  aim: number;
  fov: number;
}
const BOOMS = {
  close: { orbit: 0, radius: 5.7, height: 1.62, ahead: 9, aim: 0.98, fov: 60 },
  far: { orbit: 0, radius: 8.8, height: 2.75, ahead: 13, aim: 1.15, fov: 56 },
} satisfies Record<string, Boom>;

const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const damp = (x: number, goal: number, rate: number, dt: number) => goal + (x - goal) * Math.exp(-rate * dt);

/** Every view in the game: title orbit, both chase cameras, cockpit, hood and the wreck drift. */
export class CameraRig {
  mode: CameraMode = 'close';
  /** 0 on the title orbit, 1 in the player's hands. The Play button sweeps it across. */
  handover = 0;
  readonly photo = { active: false, orbit: .55, radius: 7, height: 1.8, ev: 0, mm: 26, freeze: true, rainTime: 0 };
  readonly position = new Vector3();
  private readonly boom: Boom = { ...BOOMS.close };
  private readonly target = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  private readonly left = new Vector3();
  private readonly frame = makeFrame();
  private readonly section = makeSection();
  private readonly edges = { left: 0, right: 0 };
  private sideD = 0;
  private rush = 0;
  private pull = 0;
  private sway = 0;
  private trauma = 0;
  private wreckT = 0;
  private titleT = 0;

  constructor(private readonly track: Track, private readonly camera: PerspectiveCamera) {}

  get rigid(): boolean {
    return !this.photo.active && this.handover === 1 && (this.mode === 'cockpit' || this.mode === 'hood');
  }

  /** In the driver's seat, looking out through the glass. */
  get seated(): boolean {
    return this.rigid && this.mode === 'cockpit';
  }

  /** Forget lag and shake, after the car has been moved elsewhere. */
  cut(sim: Sim): void {
    this.sideD = sim.pose.d;
    this.trauma = this.wreckT = this.pull = 0;
  }

  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  update(sim: Sim, hero: Hero, dt: number, sweeping: boolean): void {
    const { pose, player } = sim, { camera } = this;
    if (sweeping && this.handover < 1) this.handover = Math.min(1, this.handover + dt / 2.3);
    if (this.handover === 0) this.titleT += dt;
    this.wreckT = sim.wrecked ? this.wreckT + dt : 0;

    const pace = Math.min(1.15, pose.v / 94);
    this.rush = damp(this.rush, Math.pow(pace, 1.6) + player.draft * .14 + (player.boosting ? 0.32 : 0), 3.2, dt);
    this.pull = damp(this.pull, Math.max(-12, Math.min(9, player.ax)), 6.5, dt);
    this.sway = damp(this.sway, player.ay, 7.5, dt);
    this.trauma = Math.max(0, this.trauma - dt * 1.5);

    let fov: number;
    if (this.photo.active) {
      const { orbit, height } = this.photo, body = hero.body;
      const radius = this.photo.radius * Math.max(1, .61 / camera.aspect);
      const { left, right } = pavement(pose.s, pose.d, sectionAt(pose.s, this.section), this.edges);
      const lift = Math.min(height, tunnelAt(pose.s, pose.d) ? 4.6 : 12);
      const across = Math.sin(orbit) * radius;
      const lateral = Math.max(left + .4 - pose.d, Math.min(right - .4 - pose.d, across));
      // On the shoulder, lift the lens above the barrier instead of pushing it into the car.
      this.position.copy(body.position).addScaledVector(body.fwd, -Math.cos(orbit) * radius)
        .addScaledVector(body.right, lateral).addScaledVector(body.up, Math.max(lift, Math.min(4, Math.abs(across - lateral))));
      this.target.copy(body.position).addScaledVector(body.up, .8);
      this.up.copy(body.up);
      // Full-frame equivalent focal length, using the 16:9 sensor crop.
      fov = this.aspectFov(360 / Math.PI * Math.atan(10.125 / this.photo.mm));
    } else if (this.rigid && !sim.wrecked) fov = this.ride(sim, hero);
    else fov = this.follow(sim, dt);

    const buzz = this.photo.active ? 0 : 0.0028 * Math.max(0, pace - 0.45) + this.trauma * this.trauma * 0.045 + (player.contact.side ? 0.006 : 0);
    const t = sim.time;
    const jx = buzz * (Math.sin(t * 71.3) + Math.sin(t * 43.7 + 1.3)) * 0.5, jy = buzz * (Math.sin(t * 83.1 + 0.7) + Math.sin(t * 37.9)) * 0.5;
    const reach = this.position.distanceTo(this.target);
    this.target.x += jx * reach;
    this.target.y += jy * reach;

    camera.position.copy(this.position);
    camera.up.copy(this.up);
    camera.lookAt(this.target);
    if (Math.abs(camera.fov - fov) > 0.001) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }

  /** Bolted to the car: driver's head or the base of the windshield. */
  private ride(sim: Sim, hero: Hero): number {
    const { right, up, fwd, position } = hero.body, { pose } = sim;
    const inside = this.mode === 'cockpit';
    const x = inside ? hero.eye.x - this.sway * 0.0032 : 0;
    const y = (inside ? hero.eye.y : 1.05) + pose.heave * (inside ? 0.45 : 1);
    const z = inside ? -hero.eye.z - this.pull * 0.0055 : 1.02;
    this.position.copy(position).addScaledVector(right, x).addScaledVector(up, y).addScaledVector(fwd, z);
    // The driver looks into the bend, and down the road a little.
    const f = this.track.sampleAt(pose.s, pose.d, this.frame);
    const glance = Math.max(-0.12, Math.min(0.12, f.kappa * 26 + pose.steer * 0.022));
    this.target.copy(this.position).addScaledVector(fwd, 10).addScaledVector(right, glance * 10).addScaledVector(up, inside ? -0.62 : -0.55);
    this.up.copy(up).addScaledVector(right, this.sway * 0.0018);
    return this.aspectFov(inside ? 62 : 66) + this.rush * (inside ? 9 : 15);
  }

  private follow(sim: Sim, dt: number): number {
    const { pose } = sim, { boom, track } = this;
    const goal = this.mode === 'far' ? BOOMS.far : BOOMS.close;
    const rate = 1 - Math.exp(-5 * dt);
    boom.orbit += (goal.orbit - boom.orbit) * rate;
    boom.radius += (goal.radius - boom.radius) * rate;
    boom.height += (goal.height - boom.height) * rate;
    boom.ahead += (goal.ahead - boom.ahead) * rate;
    boom.aim += (goal.aim - boom.aim) * rate;
    boom.fov += (goal.fov - boom.fov) * rate;
    let { orbit, radius, height, ahead, aim, fov } = boom, aside = 0;
    radius += this.pull * 0.055 + this.rush * 0.35;
    fov += this.rush * 17;

    if (this.wreckT > 0) {
      const t = ease(Math.min(1, this.wreckT / 2.6));
      orbit += t * 0.9 + this.wreckT * 0.08;
      radius += t * 2.4;
      height += t * 1.9;
      ahead *= 1 - t;
      aim -= t * 0.5;
      fov -= t * 12;
    } else if (this.handover < 1) {
      const t = ease(this.handover), slow = this.titleT;
      const portrait = Math.max(1, .66 / this.camera.aspect);
      orbit += (2.47 + .23 * Math.sin(slow * .075) - orbit) * (1 - t);
      radius += ((6.35 + .36 * Math.sin(slow * .11 + 1)) * portrait - radius) * (1 - t);
      height += (1.05 + .29 * Math.sin(slow * .09 + 2) - height) * (1 - t) + Math.sin(t * Math.PI) * .55;
      ahead += (.1 - ahead) * (1 - t);
      aim += (.85 - aim) * (1 - t);
      fov += (43 - fov) * (1 - t);
      // The menu takes the left of a wide title screen and the bottom of a tall one. The car stands clear of it.
      const { aspect } = this.camera;
      aside = (1 - t) * 0.145 * radius * Math.max(-.18, Math.min(1, aspect - .9));
      aim -= (1 - t) * 0.26 * radius * Math.max(0, Math.min(1, (1 - aspect) * 2));
    }

    this.sideD = damp(this.sideD, pose.d, 9, dt);
    const { left, right } = pavement(pose.s, pose.d, sectionAt(pose.s, this.section), this.edges);
    const d = Math.max(left + 0.45, Math.min(right - 0.45, this.sideD + Math.sin(orbit) * radius));
    const f = track.sampleAt(pose.s - Math.cos(orbit) * radius, d, this.frame);
    this.position.set(f.px + f.rx * d + f.ux * height, f.py + f.ry * d + f.uy * height, f.pz + f.rz * d + f.uz * height);
    this.up.set(f.ux, f.uy, f.uz).addScaledVector(this.target.set(f.rx, f.ry, f.rz), this.sway * 0.0022);
    const td = pose.d + (this.sideD - pose.d) * 0.35 + pose.psi * ahead * 0.3, at = track.sampleAt(pose.s + ahead, td, this.frame);
    this.target.set(at.px + at.rx * td + at.ux * aim, at.py + at.ry * td + at.uy * aim, at.pz + at.rz * td + at.uz * aim);
    if (aside) this.target.addScaledVector(this.left.copy(this.target).sub(this.position).cross(this.up).normalize(), -aside);
    return this.aspectFov(fov);
  }

  /** On a tall screen a fixed vertical angle would show a slit of road, so widen it. */
  private aspectFov(fov: number): number {
    const { aspect } = this.camera;
    return aspect >= 1.3 ? fov : Math.min(88, fov * (1 + (1.3 - aspect) * 0.42));
  }
}
