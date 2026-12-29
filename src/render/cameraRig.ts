import { type PerspectiveCamera, Vector3 } from 'three';
import { Pl } from '../sim/player';
import { Po, type Sim } from '../sim/sim';
import { pavement, tunnelAt } from '../world/fork';
import { Fr, makeFrame, makeSection, sectionAt, type Track } from '../world/track';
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
  constructor(private readonly stiff: number, private readonly damping: number, private readonly onset: number) {}
  strike(speed: number): void {
    if (Math.abs(speed) > Math.abs(this.f[2]!)) this.f[2] = speed;
  }
  still(): void { this.f.fill(0); }
  step(dt: number): void {
    let at = this.f[0]!, speed = this.f[1]!, blow = this.f[2]!;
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

const ease = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const damp = (x: number, goal: number, rate: number, dt: number) => goal + (x - goal) * Math.exp(-rate * dt);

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
  private readonly seat = new Vector3();
  private readonly gaze = new Vector3();
  private readonly lean = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  private readonly left = new Vector3();
  private readonly bumper = new Vector3();
  private readonly frame = makeFrame();
  private readonly section = makeSection();
  private readonly edges = { left: 0, right: 0 };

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
    const { player } = sim, pf = sim.pose.f, plf = player.f, { camera, f } = this;
    const poseS = pf[Po.S]!, poseD = pf[Po.D]!, poseV = pf[Po.V]!, posePsi = pf[Po.Psi]!;
    f[0] = Math.min(1, f[0]! + dt / f[1]!);
    f[8] = f[8]! + dt;
    const t = this.replay ? sim.time : (f[7] = (f[7]! + dt) % 3600);
    this.climb();
    f[9] = damp(f[9]!, Number(this.shot === 'drive'), 3, dt);
    f[16] = damp(f[16]!, player.tune.length, 7, dt);
    f[17] = damp(f[17]!, Number(this.show.on), 5, dt);
    this.show.glide(dt, this.calm);
    this.punch.step(dt);
    this.jolt.step(dt);

    const verge = pavement(poseS, poseD, sectionAt(poseS, this.section), this.edges);
    this.open = verge.right - poseD > poseD - verge.left ? 1 : -1;
    // The walls are for the menus' shots. A run does without them.
    if (f[9]! < .999) this.feel(poseS, poseD, dt);
    else f[12] = Infinity;
    const pace = Math.min(1.15, poseV / 94);
    f[13] = damp(f[13]!, Math.max(-12, Math.min(9, plf[Pl.Ax]!)), 6.5, dt);
    f[14] = damp(f[14]!, plf[Pl.Ay]!, 7.5, dt);
    const trauma = f[15] = Math.max(0, f[15]! - dt * 1.5);

    let fov: number;
    if (this.photo.active) fov = this.aspectFov(this.photo.aim(sim, camera.aspect, this.position, this.target, this.up));
    else if (this.trackside) fov = this.watch(sim, hero);
    else {
      const bolt = f[2]!;
      if (bolt < 1) fov = this.follow(sim, dt);
      else {
        fov = 0;
        // Keep the boom's idea of the lane up to date, so it has nothing to catch up with later.
        f[10] = poseD;
        f[11] = posePsi;
      }
      if (bolt > 0) fov = mix(fov, this.ride(sim, hero, dt), bolt);
      fov += this.punch.at;
      const push = this.jolt.at;
      this.position.addScaledVector(hero.body.right, push);
      this.target.addScaledVector(hero.body.right, -push * 1.5);
      this.up.addScaledVector(hero.body.right, push * .5);
    }

    // Nothing the car goes through shakes a lens it is not carrying. Its operator's hands do, a little.
    const buzz = this.photo.active ? 0 : this.trackside ? .0009 : 0.0028 * Math.max(0, pace - 0.45) + trauma * trauma * 0.045 + (player.contact.side ? 0.006 : 0);
    const quick = this.trackside ? .045 : 1;
    const jx = buzz * (Math.sin(t * 71.3 * quick) + Math.sin(t * 43.7 * quick + 1.3)) * 0.5, jy = buzz * (Math.sin(t * 83.1 * quick + 0.7) + Math.sin(t * 37.9 * quick)) * 0.5;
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

  /** Follow the walls beside the car. A divider starts and stops all at once, so they ease in from down the road and out again behind. */
  private feel(poseS: number, poseD: number, dt: number): void {
    const { f, track } = this;
    let s = track.wrap(poseS - 15);
    const { left, right } = pavement(s, poseD, sectionAt(s, this.section), this.edges);
    s = track.wrap(poseS + 90);
    const down = pavement(s, poseD, sectionAt(s, this.section), this.edges), wallL = Math.max(left, down.left), wallR = Math.min(right, down.right);
    const cut = f[12] === Infinity, most = 12 * dt, near = 1 - Math.exp(-3 * dt);
    f[18] = cut ? wallL : f[18]! + Math.max(-most, Math.min(most, (wallL - f[18]!) * near));
    f[12] = cut ? wallR : f[12]! + Math.max(-most, Math.min(most, (wallR - f[12]!) * near));
    const roomL = poseD - wallL, roomR = wallR - poseD, tight = Math.min(roomL, roomR) > 3.5 || Math.abs(roomL - roomR) < 1 ? 0 : roomR < roomL ? 1 : -1;
    // Keep a change of side pending until the hand lets go.
    if (tight === this.tight || this.show.held) return;
    this.tight = tight;
    if (this.show.on && tight * Math.sin(this.boom[B.Orbit]! + this.show.f[Sh.Yaw]!) > .1) this.cross(cut || this.calm);
  }

  /** Move between the boom and the car's own mounts. Going in the boom leads, and coming out the mount lets go first. */
  private climb(): void {
    const { f, mounted } = this, held = f[8]!, swingTime = f[1]!, span = Math.min(CLIMB, swingTime * .8);
    const hood = this.shot === 'drive' && mounted ? Number(this.lens !== 'cockpit') : this.shot === 'cabin' ? 0 : f[5]!;
    if (f[0] === 1) {
      f[2] = Number(mounted);
      f[3] = hood;
      return;
    }
    f[2] = mix(f[4]!, Number(mounted), ease((mounted && !f[4]! ? held - swingTime + span : held) / span));
    f[3] = mix(f[5]!, hood, ease(held / swingTime));
  }

  /** On the car: from the driver's head to the base of the windshield. Joins the boom's view by how far the lens is bolted on. */
  private ride(sim: Sim, hero: Hero, dt: number): number {
    const { right, up, fwd, position } = hero.body, { pose } = sim, { f, seat, gaze, lean } = this, { eye } = hero;
    const bolt = f[2]!, hood = f[3]!;
    const low = this.lens === 'bumper', bonnet = low ? this.bumper.set(0, .4, -sim.player.tune.length / 2 - .06) : hero.bonnet;
    const study = f[6] = damp(f[6]!, Number(this.shot === 'cabin'), 9, dt);
    seat.copy(position).addScaledVector(right, mix(eye.x - f[14]! * .0032, bonnet.x, hood))
      // Over the roof rather than through it on the way to the hood.
      .addScaledVector(up, mix(eye.y, bonnet.y, hood) + pose.heave * mix(.45, 1, hood) + .36 * hood * Math.sin(bolt * Math.PI))
      .addScaledVector(fwd, -mix(eye.z + f[13]! * .0055, bonnet.z, hood));
    // The driver looks into the bend, and down the road a little. In the garage the lens tips down to take in the dash, and on a tall screen less far where there is something to read on the windshield.
    const fr = this.track.sampleAt(pose.s, pose.d, this.frame), road = 1 - study;
    const glance = Math.max(-0.12, Math.min(0.12, fr.kappa * 26 + pose.steer * 0.022)) * road;
    const { f: hand } = this.show, look = hand[Sh.Look]!;
    gaze.copy(seat).addScaledVector(fwd, 10 * Math.cos(look)).addScaledVector(right, 10 * (Math.sin(look) + glance))
      .addScaledVector(up, 10 * hand[Sh.Tilt]! + mix(mix(-.94, low ? .1 : -.55, hood), this.camera.aspect < 1 ? hero.headUp ? -8.2 : -10 : -4.4, study));
    lean.copy(up).addScaledVector(right, f[14]! * 0.0018);
    if (bolt === 1) {
      this.position.copy(seat);
      this.target.copy(gaze);
      this.up.copy(lean);
    } else {
      this.position.lerp(seat, bolt);
      this.target.lerp(gaze, bolt);
      this.up.lerp(lean, bolt);
    }
    return this.aspectFov(mix(62 - 3 * study, 66, hood)) * hand[Sh.Near]! + this.rush.haste * mix(9, 14, hood) * road;
  }

  /** From the roadside, on a long lens that opens up as the car comes in, so it fills about as much of the picture all the way. */
  private watch(sim: Sim, hero: Hero): number {
    const { pose } = sim, { track, target } = this, { body } = hero;
    const beat = Math.floor((track.delta(this.finish, pose.s) + FINISH) / BEAT), verge = beat % 2 === 0;
    const s = this.post = track.wrap(this.finish - FINISH + beat * BEAT + (verge ? VERGE : OVER));
    const f = track.sampleAt(s, pose.d, this.frame), section = sectionAt(s, this.section), { left, right } = pavement(s, pose.d, section, this.edges);
    let d = (left + right) / 2, h = tunnelAt(s, pose.d) ? 4.1 : 4.8;
    if (verge) {
      // On the outside of a bend, where it can see further, and never behind the barrels of a closed lane.
      // The last lens stands on the side the car ends up, with no traffic in between.
      const before = track.wrap(s - 110), last = Math.floor(section.lanes + .03) - 1;
      let outside = beat ? f.kappa > 4e-4 || (f.kappa > -4e-4 && beat % 4 === 0) : this.finishD < d;
      if (sim.lanes.openAhead(outside ? 0 : last, before) < 230 && sim.lanes.openAhead(outside ? last : 0, before) >= 230) outside = !outside;
      d = outside ? left + .6 : right - .6;
      h = .62;
    }
    this.foot.set(f.px + f.rx * d, f.py + f.ry * d, f.pz + f.rz * d);
    this.up.set(f.ux, f.uy, f.uz);
    this.position.copy(this.foot).addScaledVector(this.up, h);
    target.copy(body.position).addScaledVector(body.up, .62);
    this.facing = (target.x - this.position.x) * f.fx + (target.z - this.position.z) * f.fz > 0 ? 1 : -1;
    const half = Math.atan((verge ? 2.9 : 3.6) / this.position.distanceTo(target)) * 180 / Math.PI;
    return this.aspectFov(2 * Math.max(verge ? 3.2 : 2.6, Math.min(31, half)));
  }

  /** Where the boom belongs in the current shot. */
  private get goal(): Boom {
    return this.shot !== 'drive' ? SHOTS[this.shot] : this.mounted ? ROAD.hatch : this.lens === 'far' ? ROAD.far : ROAD.close;
  }

  private follow(sim: Sim, dt: number): number {
    const pf = sim.pose.f, poseS = pf[Po.S]!, poseD = pf[Po.D]!, posePsi = pf[Po.Psi]!;
    const { boom, from, track, f: rf, goal } = this, wreck = this.shot === 'wreck';
    const swing = rf[0]!, held = rf[8]!, loose = rf[9]!;
    const t = ease(swing), rate = 1 - Math.exp(-5 * dt), swinging = swing < 1;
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
    const { aspect } = this.camera, still = 1 - loose, wide = Math.max(0, Math.min(1, (aspect - .9) * 2)), tall = Math.max(0, Math.min(1, (1 - aspect) * 2));
    const { f: hand } = this.show, length = rf[16]!, nearest = Math.min(boom[B.Radius]!, length / 2 + CLEAR);
    let radius = Math.max(nearest, boom[B.Radius]! * hand[Sh.Zoom]!), aim = boom[B.Aim]!;
    const orbit = boom[B.Orbit]! + hand[Sh.Yaw]!, ahead = boom[B.Ahead]!, boomAside = boom[B.Aside]!;
    const panel = wide > 0 ? this.panel : 0;
    // Held upright, a phone shows a car's width of road from the usual distance. Stand back and look down a little.
    const upright = tall * loose;
    // On show, a long car needs more room, and so does any car beside a panel on a squarer screen.
    const long = Math.max(0, length / LENGTH - 1);
    const room = 1.5 * long + (boomAside ? wide * Math.max(0, 1.95 / aspect - 1) : 0);
    radius *= 1 + still * (Math.max(1, .68 / aspect) - 1 + panel * .5 + room) + .42 * upright;
    aim -= 1.5 * upright;
    // On the road it takes a higher, longer boom to see past a big one.
    let height = (boom[B.Height]! + hand[Sh.Lift]!) * (1 + .32 * upright) + 2.4 * long * loose;
    // A panel takes the left of a wide screen and the bottom of a tall one. The car stands clear of it.
    const aside = boomAside * radius * wide * (1 + 1.05 * panel);

    // The lens opens and the boom comes in under it, so the road stretches away while the car keeps its place in the picture.
    // As a boost swells the car runs out ahead of the boom, and it falls back to it as the boost dies away.
    const { haste, rate: shove } = this.rush;
    radius += (rf[13]! * 0.055 - haste * .5 + shove * (this.calm ? 0 : .11) + 4 * long) * loose;
    height -= .13 * haste * loose;
    const fov = boom[B.Fov]! + haste * 16 * loose;

    const sideD = rf[10] = damp(rf[10]!, poseD, 9, dt);
    const heading = rf[11] = damp(rf[11]!, sim.wrecked ? 0 : posePsi, 9, dt);
    // Walls close in along the way, so the lens keeps to the road where it stands and not where the car is.
    // What a wall takes off the boom's reach across the road goes into its reach along it.
    const sine = Math.sin(orbit), along = Math.cos(orbit) * radius;
    let across = sine * radius;
    let s = track.wrap(poseS - along), edge = pavement(s, poseD, sectionAt(s, this.section), this.edges);
    if (still > .001) this.close(edge);
    let beside = Math.max(edge.left + .45, Math.min(edge.right - .45, poseD + across)) - poseD;
    const spare = Math.sqrt(Math.max(radius * radius - beside * beside, along * along)) - Math.abs(along);
    let back = along + spare * Math.max(-1, Math.min(1, (along / radius) * 3)), reach = radius;
    const shown = rf[17]!;
    if (shown > .001) {
      // On show it goes round the car as far as the wall and then along the wall. The drag is shared out evenly over the whole way,
      // so none of it is lost against a wall. A lens with no room beside the car goes up over it, and slows down there.
      const room = Math.max(.5, Math.min(radius, sine > 0 ? rf[12]! - .45 - poseD : poseD - rf[18]! - .45));
      const slow = room + (radius - room) * Math.max(0, Math.min(1, room / radius * 4 - .4));
      const corner = Math.asin(room / radius), whole = corner + Math.asinh(Math.sqrt(radius * radius - room * room) / slow);
      const way = Math.atan2(Math.abs(sine), Math.abs(along) / radius) * whole / (Math.PI / 2), round = way < corner;
      const over = Math.sign(sine) * (round ? Math.sin(way) * radius : room);
      across += (over - across) * shown;
      beside += (over - beside) * shown;
      back += (Math.sign(along) * (round ? Math.cos(way) * radius : Math.sinh(whole - way) * slow) - back) * shown;
      reach = Math.sqrt(back * back + beside * beside);
      height += shown * Math.max(0, Math.min(OVERHEAD - height, Math.max(.12 * (radius - reach), 1.7 * (nearest - reach) - height)));
    }
    s = track.wrap(poseS - back);
    edge = pavement(s, poseD, sectionAt(s, this.section), this.edges);
    if (still > .001) this.close(edge);
    const d = Math.max(edge.left + 0.45, Math.min(edge.right - 0.45, sideD + across));
    const fd = track.sampleAt(s, d, this.frame).f;
    this.position.set(fd[Fr.Px]! + fd[Fr.Rx]! * d + fd[Fr.Ux]! * height, fd[Fr.Py]! + fd[Fr.Ry]! * d + fd[Fr.Uy]! * height, fd[Fr.Pz]! + fd[Fr.Rz]! * d + fd[Fr.Uz]! * height);
    this.up.set(fd[Fr.Ux]!, fd[Fr.Uy]!, fd[Fr.Uz]!).addScaledVector(this.target.set(fd[Fr.Rx]!, fd[Fr.Ry]!, fd[Fr.Rz]!), rf[14]! * 0.0022);
    // Near a barrier the boom cannot extend to full length. Keep enough horizontal
    // field for the entire car at the actual distance to the lens.
    let view = this.aspectFov(fov);
    // Brought nearer by a wall, it opens up to keep the car the same size.
    if (shown > .001) {
      const rise = height - aim, want = Math.sqrt(radius * radius + rise * rise) - NOSE, have = Math.sqrt(reach * reach + rise * rise) - NOSE;
      const wider = 1 + shown * (Math.max(1, want / have) - 1);
      view = Math.max(view, Math.min(86, Math.atan(Math.tan(view * Math.PI / 360) * wider) * 360 / Math.PI));
    }
    const dd = d - poseD, level = Math.sqrt(back * back + dd * dd), rise = height - aim, distance = Math.sqrt(level * level + rise * rise);
    let drop = 0;
    if (tall && boomAside) {
      const framed = Math.min(98, Math.atan(2.8 * (1 + 2 * long) / ((distance - NOSE) * aspect)) * 360 / Math.PI);
      view += still * Math.max(0, framed - view) * tall;
      drop = .58 * tall;
    }
    if (shown > .001) {
      // From close by, its near end hangs lower in the picture. Lift it back to where it is from a full boom away.
      const hang = Math.tan(Math.atan((height - .3) / Math.max(.8, level - NOSE - .6)) - Math.atan(rise / level)) / Math.tan(view * Math.PI / 360);
      drop += shown * Math.max(0, Math.min(.3, hang - .3 + .2 * tall));
    }
    drop *= Math.tan(view * Math.PI / 360) * distance;
    // Past the nose of a fork the other road is somewhere else entirely, so the aim stays on this one.
    s = track.wrap(poseS + ahead);
    edge = pavement(s, poseD, sectionAt(s, this.section), this.edges);
    const td = Math.max(edge.left, Math.min(edge.right, poseD + (sideD - poseD) * 0.35 + heading * ahead * 0.3));
    const ad = track.sampleAt(s, td, this.frame).f;
    this.target.set(ad[Fr.Px]! + ad[Fr.Rx]! * td + ad[Fr.Ux]! * aim, ad[Fr.Py]! + ad[Fr.Ry]! * td + ad[Fr.Uy]! * aim, ad[Fr.Pz]! + ad[Fr.Rz]! * td + ad[Fr.Uz]! * aim);
    if (aside || drop) {
      // Across and up the picture, whichever way the lens looks.
      const { left, lean } = this;
      const steep = -lean.copy(this.target).sub(this.position).normalize().dot(this.up);
      left.copy(lean).cross(this.up).normalize();
      lean.crossVectors(left, lean).normalize();
      this.target.addScaledVector(left, -aside).addScaledVector(lean, -drop);
      // Aimed back past straight down, the picture stays the right way up.
      this.up.lerp(lean, Math.max(0, Math.min(1, steep * 4 - 2.6)));
    }
    return view;
  }

  /** In the menus the lens keeps off the walls the car is coming to as well as the ones it stands between. */
  private close(edge: { left: number; right: number }): void {
    const { f } = this, still = 1 - f[9]!;
    edge.left += Math.max(0, f[18]! - edge.left) * still;
    edge.right -= Math.max(0, edge.right - f[12]!) * still;
  }

  /** On a tall screen a fixed vertical angle would show a slit of road, so widen it. */
  private aspectFov(fov: number): number {
    const { aspect } = this.camera;
    return aspect >= 1.3 ? fov : Math.min(88, fov * (1 + (1.3 - aspect) * 0.42));
  }
}
