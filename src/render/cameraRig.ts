import { type PerspectiveCamera, Vector3 } from 'three';
import { Pl } from '../sim/player';
import { Po, type Sim } from '../sim/sim';
import { pavementInto, tunnelAt } from '../world/fork';
import { Fr, makeFrame, makeSection, Sec, sectionAt, type Track } from '../world/track';
import type { Hero } from './hero';
import { PhotoRig } from './photoRig';
import type { Rush } from './rush';
import { Sh, ShowRig } from './showRig';

export const CAMERA_MODES = ['close', 'far', 'cockpit', 'hood'] as const;
export type CameraMode = (typeof CAMERA_MODES)[number];
export const CAMERA_NAMES: Record<CameraMode, string> = { close: 'Chase', far: 'Far', cockpit: 'Cockpit', hood: 'Hood' };
/** The cameras of a replay. Two of them the driver knows, one stands beside the road and one hangs under the front bumper. */
export const REPLAY_VIEWS = ['close', 'gantry', 'hood', 'bumper'] as const;
export type ReplayView = (typeof REPLAY_VIEWS)[number];
export const REPLAY_NAMES: Record<ReplayView, string> = { close: 'Chase', gantry: 'Trackside', hood: 'Hood', bumper: 'Bumper' };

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
  /** How far the car stands clear of a panel on the left, or below 0 on the right, as a share of the radius. On a tall screen it moves up instead. */
  aside: number;
}
const ROAD = {
  close: { orbit: 0, radius: 5.95, height: 1.62, ahead: 9, aim: 0.98, fov: 60, aside: 0 },
  far: { orbit: 0, radius: 9.1, height: 2.75, ahead: 13, aim: 1.15, fov: 56, aside: 0 },
  /** Where the camera slips through the roof on its way in or out of the car. */
  hatch: { orbit: 0, radius: 1.1, height: 1.62, ahead: 11, aim: .98, fov: 60, aside: 0 },
} satisfies Record<string, Boom>;

/** How each screen frames the car. The camera swings between them and never cuts. */
const SHOTS = {
  hub: { orbit: .56, radius: 7.6, height: .92, ahead: .8, aim: 1.12, fov: 40, aside: .22 },
  /** The hub again, stood clear of a drawer on the right. */
  drawer: { orbit: .56, radius: 8.6, height: .92, ahead: .8, aim: 1.12, fov: 40, aside: -.2 },
  garage: { orbit: 2.24, radius: 8.6, height: 1.18, ahead: 0, aim: .72, fov: 32, aside: .155 },
  tail: { orbit: .58, radius: 8.8, height: 1.32, ahead: 0, aim: .74, fov: 32, aside: .16 },
  wheels: { orbit: 2.05, radius: 6.2, height: .62, ahead: .6, aim: .52, fov: 30, aside: .16 },
  sills: { orbit: 1.05, radius: 9, height: .82, ahead: 0, aim: .42, fov: 31, aside: .16 },
  cabin: ROAD.hatch,
  career: { orbit: 2.86, radius: 12.5, height: 3.3, ahead: -4, aim: 2.2, fov: 40, aside: 0 },
  radio: { orbit: 2.52, radius: 8.8, height: .80, ahead: .1, aim: .92, fov: 32, aside: .15 },
  results: { orbit: 2.30, radius: 9.2, height: 1.35, ahead: 0, aim: .85, fov: 34, aside: .13 },
  /** Behind and to one side, for the start of a run. */
  grid: { orbit: .95, radius: 10.5, height: 2.7, ahead: 4, aim: .9, fov: 44, aside: 0 },
  wreck: { orbit: .86, radius: 7.6, height: 2.15, ahead: 0, aim: .62, fov: 46, aside: .11 },
} satisfies Record<string, Boom>;
/** `drive` is the player's own view of the road. */
export type Shot = keyof typeof SHOTS | 'drive';
/** The shots of the garage, where the driver can take hold of the car. */
const SHOWROOM: ReadonlySet<Shot> = new Set<Shot>(['garage', 'tail', 'wheels', 'sills', 'cabin']);
/** Metres kept between the lens and the bumper in the garage, and the highest it goes over the car where walls leave it no room beside. */
const CLEAR = 1.7, OVERHEAD = 4.3;
/** Metres from the middle of the car to the part that fills most of the picture, its near end. */
const NOSE = 1.6;
/**
 * Two roadside cameras take turns, a beat of road each: one low on the verge that the car tears past, one hung over the lanes
 * that it comes in to meet. They stand this far into their beats, and a clip ends this far into a low one, just short of the lens.
 */
const BEAT = 210, VERGE = 100, OVER = 222, FINISH = 84;
/** Every shot is framed for a car this long, metres. */
const LENGTH = 4.8;
/** Seconds the lens takes between the boom and its mount in the car. */
const CLIMB = .36;
const TURN = Math.PI * 2;
const enum B { Orbit, Radius, Height, Ahead, Aim, Fov, Aside, Count }
function packBoom(b: Boom, out: Float64Array): void {
  out[B.Orbit] = b.orbit; out[B.Radius] = b.radius; out[B.Height] = b.height;
  out[B.Ahead] = b.ahead; out[B.Aim] = b.aim; out[B.Fov] = b.fov; out[B.Aside] = b.aside;
}

/** Struck, it swings and settles. The blow lands over a few hundredths of a second, and of two at once only the harder one counts. */
class Spring {
  /** Where it is, how fast it is going, and how much of the blow has yet to land. */
  private readonly f = new Float64Array(3);
  get at(): number { return this.f[0]!; }
  get active(): boolean { return this.f[0]! !== 0 || this.f[1]! !== 0 || this.f[2]! !== 0; }
  constructor(private readonly stiff: number, private readonly damping: number, private readonly onset: number) {}
  strike(speed: number): void {
    if (Math.abs(speed) > Math.abs(this.f[2]!)) this.f[2] = speed;
  }
  still(): void { this.f.fill(0); }
  step(dt: number): void {
    let at = this.f[0]!, speed = this.f[1]!, blow = this.f[2]!;
    if (!at && !speed && !blow) return;
    for (let left = dt; left > 1e-6; left -= 1 / 120) {
      const h = left < 1 / 120 ? left : 1 / 120, landed = blow * (1 - Math.exp(-this.onset * h));
      blow -= landed;
      speed += landed - (at * this.stiff + speed * this.damping) * h;
      at += speed * h;
    }
    this.f[0] = at;
    this.f[1] = speed;
    this.f[2] = blow;
  }
}


/** Every view in the game: the screens' framing of the car, both chase cameras, cockpit, hood and the wreck drift. */
export class CameraRig {
  mode: CameraMode = 'close';
  /** The camera of the replay that is running, which stands in for the driver's own view. */
  replay: ReplayView | null = null;
  /** Where on the loop the replay ends. The roadside cameras are set out back from there. */
  finish = 0;
  /** Which side of the road it ends on. */
  finishD = 0;
  /** The roadside camera in use: its place on the loop, the road under it, and 1 looking on up the road or -1 back down it. */
  post = 0;
  readonly foot = new Vector3();
  facing: 1 | -1 = -1;
  /** Less shaking, for people who have asked their system for less motion. */
  private reducedMotion = false;
  get calm(): boolean { return this.reducedMotion; }
  set calm(value: boolean) {
    this.reducedMotion = value;
    if (value && this.show.on && this.f[0]! < 1) this.swing(this.f[1]!, true);
  }
  readonly photo: PhotoRig;
  readonly show = new ShowRig();
  readonly position = new Vector3();
  panel = 0;
  private shot: Shot = 'hub';
  private shotBoom: Boom = SHOTS.hub;
  private readonly boom = new Float64Array([SHOTS.hub.orbit, SHOTS.hub.radius, SHOTS.hub.height, SHOTS.hub.ahead, SHOTS.hub.aim, SHOTS.hub.fov, SHOTS.hub.aside]);
  private readonly from = new Float64Array(this.boom);
  /** Unboxed per-frame rig scalars: 0=swing, 1=swingTime, 2=bolt, 3=hood, 4=boltFrom, 5=hoodFrom, 6=study, 7=clock, 8=held, 9=loose, 10=sideD, 11=heading, 12=wallRight, 13=pull, 14=sway, 15=trauma, 16=length of the car, 17=on show, 18=wallLeft. */
  private readonly f = new Float64Array([1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, Infinity, 0, 0, 0, LENGTH, 0, 0]);
  /** The side of the car with more road beside it, and the side the wreck is seen from. */
  open: -1 | 1 = 1;
  /** The side with no room for a lens beside the car, where there is one: 1 right, -1 left. */
  private tight: -1 | 0 | 1 = 0;
  private side: -1 | 1 = 1;
  private readonly punch = new Spring(110, 20, 14);
  private readonly jolt = new Spring(260, 19, 60);
  private readonly target = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  private readonly vec = new Float64Array(9);
  private readonly frame = makeFrame();
  private readonly section = makeSection();
  private readonly edges = new Float64Array(2);

  constructor(private readonly track: Track, private readonly camera: PerspectiveCamera, private readonly rush: Rush, covered: (s: number, d: number) => boolean) {
    this.photo = new PhotoRig(track, covered);
  }

  /** On the car, or more than half way there. */
  get rigid(): boolean {
    return !this.photo.active && this.f[2]! > .5;
  }

  /** Beside the road, watching the car go by. */
  get trackside(): boolean {
    return !this.photo.active && this.replay === 'gantry' && this.driving;
  }

  /** Following the player, not showing the car off. */
  get driving(): boolean {
    return this.shot === 'drive';
  }

  /** In the player's view with no swing left to finish. */
  get settled(): boolean {
    return this.driving && this.f[0] === 1;
  }

  /** Inside the cabin, looking out through the glass. */
  get seated(): boolean {
    return this.rigid && this.f[3]! < .5;
  }

  /** How much of what the driver hears the lens does, 0 outside to 1 in the seat. */
  get cabin(): number {
    return this.photo.active ? 0 : this.f[2]! * (1 - this.f[3]!);
  }

  private get lens(): CameraMode | ReplayView {
    return this.replay ?? this.mode;
  }

  private get mounted(): boolean {
    const { lens } = this;
    return this.shot === 'cabin' || (this.shot === 'drive' && (lens === 'cockpit' || lens === 'hood' || lens === 'bumper'));
  }

  /** Swing to another shot from wherever the camera is now, even half way through the last one. */
  go(shot: Shot, seconds: number): void {
    if (shot === this.shot && shot !== 'drive') return;
    const { boom, f } = this, still = this.calm && (SHOWROOM.has(shot) || SHOWROOM.has(this.shot));
    if (SHOWROOM.has(shot) && (!this.show.on || this.shot === 'cabin')) this.side = this.tight > 0 ? -1 : 1;
    this.shot = shot;
    if (shot !== 'drive') this.shotBoom = SHOTS[shot];
    this.present();
    if (shot === 'wreck') {
      this.side = this.open;
      // Nobody rides this out in the seat. The cut lands with the blow.
      if (f[2]!) packBoom(ROAD.close, boom);
      f[2] = 0;
    }
    this.swing(seconds, still);
  }

  /** Start for the current shot from here, or be there at once. */
  private swing(seconds: number, still: boolean): void {
    const { boom, f } = this;
    const orbit = this.goal.orbit * (this.show.on ? this.side : 1);
    boom[B.Orbit] = boom[B.Orbit]! - TURN * Math.round((boom[B.Orbit]! - orbit) / TURN);
    this.from.set(boom);
    f[4] = f[2]!;
    f[5] = f[2]! ? f[3]! : Number(this.mode === 'hood');
    f[0] = f[8] = 0;
    f[1] = seconds;
    if (!still) return;
    f[0] = 1;
    f[17] = Number(this.show.on);
    f[6] = Number(this.shot === 'cabin');
    packBoom(this.goal, boom);
    boom[B.Orbit] = orbit;
  }

  /** The car has changed lanes, or its road has narrowed, and left the lens no room. Show the car from the same angle on its other side. */
  private cross(still: boolean): void {
    const { boom, show: { f } } = this;
    boom[B.Orbit] = boom[B.Orbit]! + 2 * f[Sh.Yaw]!;
    f[Sh.Yaw] = -f[Sh.Yaw]!;
    f[Sh.Spin] = -f[Sh.Spin]!;
    f[Sh.Way] = -f[Sh.Way]!;
    this.side = this.side === 1 ? -1 : 1;
    this.swing(1.8, still);
  }

  /** Take the framing the driver has turned the car to into the boom, so the next swing starts from there. */
  private present(): void {
    const { boom, shot, show } = this, hand = show.f, on = SHOWROOM.has(shot);
    boom[B.Orbit] = boom[B.Orbit]! + hand[Sh.Yaw]!;
    boom[B.Height] = boom[B.Height]! + hand[Sh.Lift]!;
    boom[B.Radius] = boom[B.Radius]! * hand[Sh.Zoom]!;
    show.enter(on, shot === 'cabin', on ? this.goal.height : 1);
  }

  /** Change the player's view. */
  view(mode: CameraMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    if (this.shot === 'drive') this.go('drive', .5);
  }

  /** Be in a shot at once, with no lag or shake, after the car has been moved elsewhere. */
  cut(sim: Sim, shot: Shot = 'drive'): void {
    const { f } = this;
    this.shot = shot;
    if (shot !== 'drive') this.shotBoom = SHOTS[shot];
    this.present();
    this.show.glide(0, true);
    this.side = 1;
    this.tight = 0;
    f[16] = sim.player.tune.length;
    f[17] = Number(this.show.on);
    f[12] = Infinity;
    f[0] = 1;
    f[8] = f[15] = f[13] = f[14] = 0;
    f[6] = Number(shot === 'cabin');
    f[10] = sim.pose.d;
    f[11] = sim.pose.psi;
    if (this.replay) f[9] = 1;
    else if (shot === 'grid') f[9] = 0;
    this.punch.still();
    this.jolt.still();
    this.climb();
    packBoom(this.goal, this.boom);
  }

  shake(amount: number): void {
    this.f[15] = Math.min(1, this.f[15]! + amount * (this.calm ? .25 : 1));
  }

  /** The view opens for a moment, degrees at its widest. */
  kick(degrees: number): void {
    if (!this.calm) this.punch.strike(degrees * 34);
  }

  /** Thrown to one side, metres. */
  knock(side: number, metres: number): void {
    if (!this.calm) this.jolt.strike(side * metres * 32);
  }

  update(sim: Sim, hero: Hero, dt: number): void {
    const { player } = sim, pf = sim.pose.f, plf = player.f, { camera, f, vec } = this;
    const poseS = pf[Po.S]!, poseD = pf[Po.D]!, poseV = pf[Po.V]!, posePsi = pf[Po.Psi]!;
    const sNext = f[0]! + dt / f[1]!;
    f[0] = sNext < 1 ? sNext : 1;
    f[8] = f[8]! + dt;
    const t = this.replay ? sim.time : (f[7] = (f[7]! + dt) % 3600);
    this.climb();
    const driveGoal = this.shot === 'drive' ? 1 : 0;
    f[9] = driveGoal + (f[9]! - driveGoal) * Math.exp(-3 * dt);
    const lenGoal = player.tune.length;
    f[16] = lenGoal + (f[16]! - lenGoal) * Math.exp(-7 * dt);
    const showGoal = this.show.on ? 1 : 0;
    f[17] = showGoal + (f[17]! - showGoal) * Math.exp(-5 * dt);
    this.show.glide(dt, this.calm);
    if (this.punch.active) this.punch.step(dt);
    if (this.jolt.active) this.jolt.step(dt);

    sectionAt(poseS, this.section);
    pavementInto(poseS, poseD, this.section, this.edges);
    this.open = this.edges[1]! - poseD > poseD - this.edges[0]! ? 1 : -1;
    if (f[9]! < .999) this.feel(poseS, poseD, dt);
    else f[12] = Infinity;
    const pRatio = poseV / 94, pace = pRatio < 1.15 ? pRatio : 1.15;
    const rawAx = plf[Pl.Ax]!, axGoal = rawAx < -12 ? -12 : rawAx > 9 ? 9 : rawAx;
    f[13] = axGoal + (f[13]! - axGoal) * Math.exp(-6.5 * dt);
    const ayGoal = plf[Pl.Ay]!;
    f[14] = ayGoal + (f[14]! - ayGoal) * Math.exp(-7.5 * dt);
    const rawTrauma = f[15]! - dt * 1.5, trauma = f[15] = rawTrauma > 0 ? rawTrauma : 0;

    let fov: number;
    if (this.photo.active) {
      fov = this.aspectFov(this.photo.aim(sim, camera.aspect, this.position, this.target, this.up));
      vec[0] = this.position.x; vec[1] = this.position.y; vec[2] = this.position.z;
      vec[3] = this.target.x; vec[4] = this.target.y; vec[5] = this.target.z;
      vec[6] = this.up.x; vec[7] = this.up.y; vec[8] = this.up.z;
    } else if (this.trackside) {
      fov = this.watch(sim, hero);
    } else {
      const bolt = f[2]!;
      if (bolt < 1) fov = this.follow(sim, dt);
      else {
        fov = 0;
        f[10] = poseD;
        f[11] = posePsi;
      }
      if (bolt > 0) fov = fov + (this.ride(sim, hero, dt) - fov) * bolt;
      fov += this.punch.at;
      const push = this.jolt.at;
      if (push !== 0) {
        const hr = hero.body.right, hrx = hr.x, hry = hr.y, hrz = hr.z;
        vec[0]! += hrx * push; vec[1]! += hry * push; vec[2]! += hrz * push;
        vec[3]! -= hrx * push * 1.5; vec[4]! -= hry * push * 1.5; vec[5]! -= hrz * push * 1.5;
        vec[6]! += hrx * push * .5; vec[7]! += hry * push * .5; vec[8]! += hrz * push * .5;
      }
    }

    const paceExcess = pace > 0.45 ? pace - 0.45 : 0;
    const buzz = this.photo.active ? 0 : this.trackside ? .0009 : 0.0028 * paceExcess + trauma * trauma * 0.045 + (player.contact.side ? 0.006 : 0);
    if (buzz > 0) {
      const quick = this.trackside ? .045 : 1;
      const jx = buzz * (Math.sin(t * 71.3 * quick) + Math.sin(t * 43.7 * quick + 1.3)) * 0.5;
      const jy = buzz * (Math.sin(t * 83.1 * quick + 0.7) + Math.sin(t * 37.9 * quick)) * 0.5;
      const rdx = vec[0]! - vec[3]!, rdy = vec[1]! - vec[4]!, rdz = vec[2]! - vec[5]!;
      const reach = Math.sqrt(rdx * rdx + rdy * rdy + rdz * rdz);
      vec[3]! += jx * reach;
      vec[4]! += jy * reach;
    }

    const cp = camera.position, cu = camera.up, ct = this.target;
    cp.x = vec[0]!; cp.y = vec[1]!; cp.z = vec[2]!;
    cu.x = vec[6]!; cu.y = vec[7]!; cu.z = vec[8]!;
    ct.x = vec[3]!; ct.y = vec[4]!; ct.z = vec[5]!;
    camera.lookAt(ct);
    if (Math.abs(camera.fov - fov) > 0.001) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }

  private feel(poseS: number, poseD: number, dt: number): void {
    const { f, track, edges } = this, L = track.length;
    let s = poseS - 15;
    if (s < 0) s += L;
    sectionAt(s, this.section);
    pavementInto(s, poseD, this.section, edges);
    const left = edges[0]!, right = edges[1]!;
    s = poseS + 90;
    if (s >= L) s -= L;
    sectionAt(s, this.section);
    pavementInto(s, poseD, this.section, edges);
    const dLeft = edges[0]!, dRight = edges[1]!;
    const wallL = left > dLeft ? left : dLeft, wallR = right < dRight ? right : dRight;
    const cut = f[12] === Infinity, most = 12 * dt, near = 1 - Math.exp(-3 * dt);
    if (cut) {
      f[18] = wallL;
      f[12] = wallR;
    } else {
      const dl = (wallL - f[18]!) * near, dr = (wallR - f[12]!) * near;
      f[18] = f[18]! + (dl < -most ? -most : dl > most ? most : dl);
      f[12] = f[12]! + (dr < -most ? -most : dr > most ? most : dr);
    }
    const roomL = poseD - wallL, roomR = wallR - poseD, minRoom = roomL < roomR ? roomL : roomR;
    const tight = minRoom > 3.5 || Math.abs(roomL - roomR) < 1 ? 0 : roomR < roomL ? 1 : -1;
    if (tight === this.tight || this.show.held) return;
    this.tight = tight;
    if (this.show.on && tight * Math.sin(this.boom[B.Orbit]! + this.show.f[Sh.Yaw]!) > .1) this.cross(cut || this.calm);
  }

  private climb(): void {
    const { f, mounted } = this, held = f[8]!, swingTime = f[1]!, sw8 = swingTime * .8, span = CLIMB < sw8 ? CLIMB : sw8;
    const hood = this.shot === 'drive' && mounted ? Number(this.lens !== 'cockpit') : this.shot === 'cabin' ? 0 : f[5]!;
    if (f[0] === 1) {
      f[2] = Number(mounted);
      f[3] = hood;
      return;
    }
    const t0 = (mounted && !f[4]! ? held - swingTime + span : held) / span;
    const u0 = t0 < 0 ? 0 : t0 > 1 ? 1 : t0;
    const e0 = u0 * u0 * u0 * (u0 * (u0 * 6 - 15) + 10);
    const t1 = held / swingTime;
    const u1 = t1 < 0 ? 0 : t1 > 1 ? 1 : t1;
    const e1 = u1 * u1 * u1 * (u1 * (u1 * 6 - 15) + 10);
    f[2] = f[4]! + (Number(mounted) - f[4]!) * e0;
    f[3] = f[5]! + (hood - f[5]!) * e1;
  }

  private ride(sim: Sim, hero: Hero, dt: number): number {
    const { right, up, fwd, position } = hero.body, pf = sim.pose.f, { f, vec } = this, { eye } = hero;
    const bolt = f[2]!, hood = f[3]!;
    const low = this.lens === 'bumper';
    const bx = low ? 0 : hero.bonnet.x, by = low ? .4 : hero.bonnet.y, bz = low ? -sim.player.tune.length / 2 - .06 : hero.bonnet.z;
    const studyGoal = this.shot === 'cabin' ? 1 : 0;
    const study = f[6] = studyGoal + (f[6]! - studyGoal) * Math.exp(-9 * dt);
    const rOff = (eye.x - f[14]! * .0032) + (bx - (eye.x - f[14]! * .0032)) * hood;
    const uOff = eye.y + (by - eye.y) * hood + pf[Po.Heave]! * (.45 + .55 * hood) + .36 * hood * Math.sin(bolt * Math.PI);
    const fOff = -((eye.z + f[13]! * .0055) + (bz - (eye.z + f[13]! * .0055)) * hood);
    const sx = position.x + right.x * rOff + up.x * uOff + fwd.x * fOff;
    const sy = position.y + right.y * rOff + up.y * uOff + fwd.y * fOff;
    const sz = position.z + right.z * rOff + up.z * uOff + fwd.z * fOff;
    const fd = this.frame.f, L = this.track.length;
    let ps = pf[Po.S]!;
    if (ps < 0 || ps >= L) { ps %= L; if (ps < 0) ps += L; }
    fd[Fr.S] = ps;
    fd[Fr.D] = pf[Po.D]!;
    this.track.resolve(this.frame);
    const road = 1 - study;
    const rawGlance = fd[Fr.Kappa]! * 26 + pf[Po.Steer]! * 0.022;
    const glance = (rawGlance < -0.12 ? -0.12 : rawGlance > 0.12 ? 0.12 : rawGlance) * road;
    const { f: hand } = this.show, look = hand[Sh.Look]!;
    const cLook = 10 * Math.cos(look), sLook = 10 * (Math.sin(look) + glance);
    const aimBase = -.94 + ((low ? .1 : -.55) + .94) * hood;
    const studyAim = this.camera.aspect < 1 ? (hero.headUp ? -8.2 : -10) : -4.4;
    const uAim = 10 * hand[Sh.Tilt]! + aimBase + (studyAim - aimBase) * study;
    const gx = sx + fwd.x * cLook + right.x * sLook + up.x * uAim;
    const gy = sy + fwd.y * cLook + right.y * sLook + up.y * uAim;
    const gz = sz + fwd.z * cLook + right.z * sLook + up.z * uAim;
    const leanK = f[14]! * 0.0018;
    const lx = up.x + right.x * leanK, ly = up.y + right.y * leanK, lz = up.z + right.z * leanK;
    if (bolt === 1) {
      vec[0] = sx; vec[1] = sy; vec[2] = sz;
      vec[3] = gx; vec[4] = gy; vec[5] = gz;
      vec[6] = lx; vec[7] = ly; vec[8] = lz;
    } else {
      vec[0] = vec[0]! + (sx - vec[0]!) * bolt; vec[1] = vec[1]! + (sy - vec[1]!) * bolt; vec[2] = vec[2]! + (sz - vec[2]!) * bolt;
      vec[3] = vec[3]! + (gx - vec[3]!) * bolt; vec[4] = vec[4]! + (gy - vec[4]!) * bolt; vec[5] = vec[5]! + (gz - vec[5]!) * bolt;
      vec[6] = vec[6]! + (lx - vec[6]!) * bolt; vec[7] = vec[7]! + (ly - vec[7]!) * bolt; vec[8] = vec[8]! + (lz - vec[8]!) * bolt;
    }
    const baseFov = (62 - 3 * study) + (66 - (62 - 3 * study)) * hood;
    const aspect = this.camera.aspect;
    const afov = aspect >= 1.3 ? baseFov : baseFov * (1 + (1.3 - aspect) * 0.42);
    return (afov < 88 || aspect >= 1.3 ? afov : 88) * hand[Sh.Near]! + this.rush.haste * (9 + 5 * hood) * road;
  }

  private watch(sim: Sim, hero: Hero): number {
    const pf = sim.pose.f, poseS = pf[Po.S]!, poseD = pf[Po.D]!;
    const { track, edges, vec } = this, { body } = hero, L = track.length;
    const beat = Math.floor((track.delta(this.finish, poseS) + FINISH) / BEAT), verge = beat % 2 === 0;
    let s = this.finish - FINISH + beat * BEAT + (verge ? VERGE : OVER);
    if (s < 0 || s >= L) { s %= L; if (s < 0) s += L; }
    this.post = s;
    const fd = this.frame.f;
    fd[Fr.S] = s;
    fd[Fr.D] = poseD;
    track.resolve(this.frame);
    sectionAt(s, this.section);
    pavementInto(s, poseD, this.section, edges);
    const left = edges[0]!, right = edges[1]!;
    let d = (left + right) / 2, h = tunnelAt(s, poseD) ? 4.1 : 4.8;
    if (verge) {
      let before = s - 110;
      if (before < 0) before += L;
      const last = Math.floor(this.section.f[Sec.Lanes]! + .03) - 1, kappa = fd[Fr.Kappa]!;
      let outside = beat ? kappa > 4e-4 || (kappa > -4e-4 && beat % 4 === 0) : this.finishD < d;
      if (sim.lanes.openAhead(outside ? 0 : last, before) < 230 && sim.lanes.openAhead(outside ? last : 0, before) >= 230) outside = !outside;
      d = outside ? left + .6 : right - .6;
      h = .62;
    }
    const fpx = fd[Fr.Px]! + fd[Fr.Rx]! * d, fpy = fd[Fr.Py]! + fd[Fr.Ry]! * d, fpz = fd[Fr.Pz]! + fd[Fr.Rz]! * d;
    const ux = fd[Fr.Ux]!, uy = fd[Fr.Uy]!, uz = fd[Fr.Uz]!;
    this.foot.set(fpx, fpy, fpz);
    const px = fpx + ux * h, py = fpy + uy * h, pz = fpz + uz * h;
    const tx = body.position.x + body.up.x * .62, ty = body.position.y + body.up.y * .62, tz = body.position.z + body.up.z * .62;
    vec[0] = px; vec[1] = py; vec[2] = pz;
    vec[3] = tx; vec[4] = ty; vec[5] = tz;
    vec[6] = ux; vec[7] = uy; vec[8] = uz;
    this.facing = (tx - px) * fd[Fr.Fx]! + (tz - pz) * fd[Fr.Fz]! > 0 ? 1 : -1;
    const dist = Math.sqrt((px - tx) * (px - tx) + (py - ty) * (py - ty) + (pz - tz) * (pz - tz));
    const half = Math.atan((verge ? 2.9 : 3.6) / dist) * 180 / Math.PI;
    const lo = verge ? 3.2 : 2.6, clamped = half < lo ? lo : half > 31 ? 31 : half;
    const raw = 2 * clamped, aspect = this.camera.aspect;
    if (aspect >= 1.3) return raw;
    const widened = raw * (1 + (1.3 - aspect) * 0.42);
    return widened < 88 ? widened : 88;
  }

  private get goal(): Boom {
    return this.shot !== 'drive' ? this.shotBoom : this.mounted ? ROAD.hatch : this.lens === 'far' ? ROAD.far : ROAD.close;
  }

  private follow(sim: Sim, dt: number): number {
    const pf = sim.pose.f, poseS = pf[Po.S]!, poseD = pf[Po.D]!, posePsi = pf[Po.Psi]!;
    const { boom, from, track, f: rf, goal, edges, vec } = this, wreck = this.shot === 'wreck', L = track.length;
    const swing = rf[0]!, held = rf[8]!, loose = rf[9]!;
    const u = swing < 0 ? 0 : swing > 1 ? 1 : swing;
    const t = u * u * u * (u * (u * 6 - 15) + 10), rate = 1 - Math.exp(-5 * dt), swinging = swing < 1;
    const toOrbit = wreck ? this.side * (goal.orbit + .26 * Math.sin(held * .3)) : this.show.on ? this.side * goal.orbit : goal.orbit + (1 - loose) * .16 * Math.sin(held * .09);
    if (swinging) {
      boom[B.Orbit] = from[B.Orbit]! + (toOrbit - from[B.Orbit]!) * t;
      boom[B.Radius] = from[B.Radius]! + (goal.radius - from[B.Radius]!) * t;
      boom[B.Height] = from[B.Height]! + (goal.height - from[B.Height]!) * t;
      boom[B.Ahead] = from[B.Ahead]! + (goal.ahead - from[B.Ahead]!) * t;
      boom[B.Aim] = from[B.Aim]! + (goal.aim - from[B.Aim]!) * t;
      boom[B.Fov] = from[B.Fov]! + (goal.fov - from[B.Fov]!) * t;
      boom[B.Aside] = from[B.Aside]! + (goal.aside - from[B.Aside]!) * t;
    } else {
      boom[B.Orbit] = boom[B.Orbit]! + (toOrbit - boom[B.Orbit]!) * rate;
      boom[B.Radius] = boom[B.Radius]! + (goal.radius - boom[B.Radius]!) * rate;
      boom[B.Height] = boom[B.Height]! + (goal.height - boom[B.Height]!) * rate;
      boom[B.Ahead] = boom[B.Ahead]! + (goal.ahead - boom[B.Ahead]!) * rate;
      boom[B.Aim] = boom[B.Aim]! + (goal.aim - boom[B.Aim]!) * rate;
      boom[B.Fov] = boom[B.Fov]! + (goal.fov - boom[B.Fov]!) * rate;
      boom[B.Aside] = boom[B.Aside]! + (goal.aside - boom[B.Aside]!) * rate;
    }
    const { aspect } = this.camera, still = 1 - loose;
    const rawWide = (aspect - .9) * 2, wide = rawWide < 0 ? 0 : rawWide > 1 ? 1 : rawWide;
    const rawTall = (1 - aspect) * 2, tall = rawTall < 0 ? 0 : rawTall > 1 ? 1 : rawTall;
    const { f: hand } = this.show, length = rf[16]!;
    const br = boom[B.Radius]!, lc = length * .5 + CLEAR, nearest = br < lc ? br : lc;
    const zRad = br * hand[Sh.Zoom]!;
    let radius = nearest > zRad ? nearest : zRad, aim = boom[B.Aim]!;
    const orbit = boom[B.Orbit]! + hand[Sh.Yaw]!, ahead = boom[B.Ahead]!, boomAside = boom[B.Aside]!;
    const panel = wide > 0 ? this.panel : 0;
    const upright = tall * loose;
    const rawLong = length / LENGTH - 1, long = rawLong > 0 ? rawLong : 0;
    const a195 = 1.95 / aspect - 1;
    const room = 1.5 * long + (boomAside ? wide * (a195 > 0 ? a195 : 0) : 0);
    const a68 = .68 / aspect;
    radius *= 1 + still * ((a68 > 1 ? a68 : 1) - 1 + panel * .5 + room) + .42 * upright;
    aim -= 1.5 * upright;
    let height = (boom[B.Height]! + hand[Sh.Lift]!) * (1 + .32 * upright) + 2.4 * long * loose;
    const aside = boomAside * radius * wide * (1 + 1.05 * panel);

    const { haste, rate: shove } = this.rush;
    radius += (rf[13]! * 0.055 - haste * .5 + shove * (this.calm ? 0 : .11) + 4 * long) * loose;
    height -= .13 * haste * loose;
    const fov = boom[B.Fov]! + haste * 16 * loose;

    const e9 = Math.exp(-9 * dt);
    const sideD = rf[10] = poseD + (rf[10]! - poseD) * e9;
    const headGoal = sim.wrecked ? 0 : posePsi;
    const heading = rf[11] = headGoal + (rf[11]! - headGoal) * e9;
    const sine = Math.sin(orbit), along = Math.cos(orbit) * radius;
    let across = sine * radius;
    let s = poseS - along;
    if (s < 0) s += L;
    else if (s >= L) s -= L;
    sectionAt(s, this.section);
    pavementInto(s, poseD, this.section, edges);
    if (still > .001) {
      const dl = rf[18]! - edges[0]!, dr = edges[1]! - rf[12]!;
      if (dl > 0) edges[0]! += dl * still;
      if (dr > 0) edges[1]! -= dr * still;
    }
    const clampedD0 = poseD + across, eL0 = edges[0]! + .45, eR0 = edges[1]! - .45;
    let beside = (clampedD0 < eL0 ? eL0 : clampedD0 > eR0 ? eR0 : clampedD0) - poseD;
    const sq0 = radius * radius - beside * beside, sq1 = along * along;
    const spare = Math.sqrt(sq0 > sq1 ? sq0 : sq1) - Math.abs(along);
    const ar3 = (along / radius) * 3;
    let back = along + spare * (ar3 < -1 ? -1 : ar3 > 1 ? 1 : ar3), reach = radius;
    const shown = rf[17]!;
    if (shown > .001) {
      const sideRoom = sine > 0 ? rf[12]! - .45 - poseD : poseD - rf[18]! - .45;
      const wallRoom = sideRoom < radius ? sideRoom : radius;
      const rRoom = wallRoom > .5 ? wallRoom : .5;
      const slowT = rRoom / radius * 4 - .4;
      const slow = rRoom + (radius - rRoom) * (slowT < 0 ? 0 : slowT > 1 ? 1 : slowT);
      const corner = Math.asin(rRoom / radius), whole = corner + Math.asinh(Math.sqrt(radius * radius - rRoom * rRoom) / slow);
      const way = Math.atan2(Math.abs(sine), Math.abs(along) / radius) * whole / (Math.PI / 2), round = way < corner;
      const over = (sine < 0 ? -1 : sine > 0 ? 1 : 0) * (round ? Math.sin(way) * radius : rRoom);
      across += (over - across) * shown;
      beside += (over - beside) * shown;
      back += ((along < 0 ? -1 : along > 0 ? 1 : 0) * (round ? Math.cos(way) * radius : Math.sinh(whole - way) * slow) - back) * shown;
      reach = Math.sqrt(back * back + beside * beside);
      const h1 = .12 * (radius - reach), h2 = 1.7 * (nearest - reach) - height, hm = h1 > h2 ? h1 : h2, oh = OVERHEAD - height;
      const hLift = hm < oh ? hm : oh;
      if (hLift > 0) height += shown * hLift;
    }
    s = poseS - back;
    if (s < 0) s += L;
    else if (s >= L) s -= L;
    sectionAt(s, this.section);
    pavementInto(s, poseD, this.section, edges);
    if (still > .001) {
      const dl = rf[18]! - edges[0]!, dr = edges[1]! - rf[12]!;
      if (dl > 0) edges[0]! += dl * still;
      if (dr > 0) edges[1]! -= dr * still;
    }
    const rawD = sideD + across, eL1 = edges[0]! + 0.45, eR1 = edges[1]! - 0.45;
    const d = rawD < eL1 ? eL1 : rawD > eR1 ? eR1 : rawD;
    const fd = this.frame.f;
    fd[Fr.S] = s;
    fd[Fr.D] = d;
    track.resolve(this.frame);
    const frx = fd[Fr.Rx]!, fry = fd[Fr.Ry]!, frz = fd[Fr.Rz]!;
    const fux = fd[Fr.Ux]!, fuy = fd[Fr.Uy]!, fuz = fd[Fr.Uz]!;
    const px = fd[Fr.Px]! + frx * d + fux * height;
    const py = fd[Fr.Py]! + fry * d + fuy * height;
    const pz = fd[Fr.Pz]! + frz * d + fuz * height;
    const sway = rf[14]! * 0.0022;
    let ux = fux + frx * sway, uy = fuy + fry * sway, uz = fuz + frz * sway;
    let view = aspect >= 1.3 ? fov : fov * (1 + (1.3 - aspect) * 0.42);
    if (aspect < 1.3 && view > 88) view = 88;
    if (shown > .001) {
      const rise = height - aim, want = Math.sqrt(radius * radius + rise * rise) - NOSE, have = Math.sqrt(reach * reach + rise * rise) - NOSE;
      const wh = want / have, wider = 1 + shown * ((wh > 1 ? wh : 1) - 1);
      const vW = Math.atan(Math.tan(view * Math.PI / 360) * wider) * 360 / Math.PI;
      const vCap = vW < 86 ? vW : 86;
      if (vCap > view) view = vCap;
    }
    const dd = d - poseD, level = Math.sqrt(back * back + dd * dd), rise = height - aim, distance = Math.sqrt(level * level + rise * rise);
    let drop = 0;
    if (tall && boomAside) {
      const rawFramed = Math.atan(2.8 * (1 + 2 * long) / ((distance - NOSE) * aspect)) * 360 / Math.PI;
      const framed = rawFramed < 98 ? rawFramed : 98;
      if (framed > view) view += still * (framed - view) * tall;
      drop = .58 * tall;
    }
    if (shown > .001) {
      const lev = level - NOSE - .6;
      const hang = Math.tan(Math.atan((height - .3) / (lev > .8 ? lev : .8)) - Math.atan(rise / level)) / Math.tan(view * Math.PI / 360);
      const hd = hang - .3 + .2 * tall;
      if (hd > 0) drop += shown * (hd < .3 ? hd : .3);
    }
    drop *= Math.tan(view * Math.PI / 360) * distance;
    s = poseS + ahead;
    if (s < 0) s += L;
    else if (s >= L) s -= L;
    sectionAt(s, this.section);
    pavementInto(s, poseD, this.section, edges);
    const rawTd = poseD + (sideD - poseD) * 0.35 + heading * ahead * 0.3;
    const td = rawTd < edges[0]! ? edges[0]! : rawTd > edges[1]! ? edges[1]! : rawTd;
    fd[Fr.S] = s;
    fd[Fr.D] = td;
    track.resolve(this.frame);
    let tx = fd[Fr.Px]! + fd[Fr.Rx]! * td + fd[Fr.Ux]! * aim;
    let ty = fd[Fr.Py]! + fd[Fr.Ry]! * td + fd[Fr.Uy]! * aim;
    let tz = fd[Fr.Pz]! + fd[Fr.Rz]! * td + fd[Fr.Uz]! * aim;
    if (aside || drop) {
      let lx = tx - px, ly = ty - py, lz = tz - pz;
      let inv = 1 / (Math.sqrt(lx * lx + ly * ly + lz * lz) || 1);
      lx *= inv; ly *= inv; lz *= inv;
      const steep = -(lx * ux + ly * uy + lz * uz);
      let sx = ly * uz - lz * uy, sy = lz * ux - lx * uz, sz = lx * uy - ly * ux;
      inv = 1 / (Math.sqrt(sx * sx + sy * sy + sz * sz) || 1);
      sx *= inv; sy *= inv; sz *= inv;
      let nx = sy * lz - sz * ly, ny = sz * lx - sx * lz, nz = sx * ly - sy * lx;
      inv = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      nx *= inv; ny *= inv; nz *= inv;
      tx -= sx * aside + nx * drop;
      ty -= sy * aside + ny * drop;
      tz -= sz * aside + nz * drop;
      const blend = steep * 4 - 2.6;
      if (blend > 0) {
        const k = blend < 1 ? blend : 1;
        ux += (nx - ux) * k;
        uy += (ny - uy) * k;
        uz += (nz - uz) * k;
      }
    }
    vec[0] = px; vec[1] = py; vec[2] = pz;
    vec[3] = tx; vec[4] = ty; vec[5] = tz;
    vec[6] = ux; vec[7] = uy; vec[8] = uz;
    return view;
  }

  private aspectFov(fov: number): number {
    const { aspect } = this.camera;
    return aspect >= 1.3 ? fov : Math.min(88, fov * (1 + (1.3 - aspect) * 0.42));
  }
}
