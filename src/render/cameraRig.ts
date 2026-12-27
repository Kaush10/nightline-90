import { type PerspectiveCamera, Vector3 } from 'three';
import type { Sim } from '../sim/sim';
import { pavement, tunnelAt } from '../world/fork';
import { makeFrame, makeSection, sectionAt, type Track } from '../world/track';
import type { Hero } from './hero';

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
  /** How far the car stands clear of a panel on the left, as a share of the radius. On a tall screen it moves up instead. */
  aside: number;
}
const ROAD = {
  close: { orbit: 0, radius: 5.7, height: 1.62, ahead: 9, aim: 0.98, fov: 60, aside: 0 },
  far: { orbit: 0, radius: 8.8, height: 2.75, ahead: 13, aim: 1.15, fov: 56, aside: 0 },
  /** Where the camera slips through the roof on its way in or out of the car. */
  hatch: { orbit: 0, radius: 1.1, height: 1.62, ahead: 11, aim: .98, fov: 60, aside: 0 },
} satisfies Record<string, Boom>;

/** How each screen frames the car. The camera swings between them and never cuts. */
const SHOTS = {
  hub: { orbit: .56, radius: 7.6, height: .92, ahead: .8, aim: 1.12, fov: 40, aside: .22 },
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

/** Struck, it swings and settles. */
class Spring {
  at = 0;
  private speed = 0;
  constructor(private readonly stiff: number, private readonly damping: number) {}
  strike(speed: number): void { this.speed += speed; }
  still(): void { this.at = this.speed = 0; }
  step(dt: number): void {
    for (let left = dt; left > 1e-6; left -= 1 / 120) {
      const h = Math.min(left, 1 / 120);
      this.speed -= (this.at * this.stiff + this.speed * this.damping) * h;
      this.at += this.speed * h;
    }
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
  calm = false;
  readonly photo = { active: false, orbit: .55, radius: 7, height: 1.8, ev: 0, mm: 26, freeze: true, rainTime: 0 };
  readonly position = new Vector3();
  panel = 0;
  private shot: Shot = 'hub';
  private readonly boom = new Float64Array([SHOTS.hub.orbit, SHOTS.hub.radius, SHOTS.hub.height, SHOTS.hub.ahead, SHOTS.hub.aim, SHOTS.hub.fov, SHOTS.hub.aside]);
  private readonly from = new Float64Array(this.boom);
  /** Progress of the swing to the current shot, 0 to 1, and how long it takes. */
  private swing = 1;
  private swingTime = 1;
  /** Where the lens is mounted: 0 on the boom to 1 on the car, and there 0 at the driver's eye to 1 on the hood. */
  private bolt = 0;
  private hood = 0;
  private boltFrom = 0;
  private hoodFrom = 0;
  /** 1 looking down over the dash in the garage. */
  private study = 0;
  /** The side of the car with more road beside it, and the side the wreck is seen from. */
  private open: -1 | 1 = 1;
  private side: -1 | 1 = 1;
  private clock = 0;
  /** Seconds in this shot, and how much of the road's push and pull reaches the lens. */
  private held = 0;
  private loose = 0;
  private readonly punch = new Spring(210, 17);
  private readonly jolt = new Spring(260, 15);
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
  private sideD = 0;
  private heading = 0;
  private rush = 0;
  private pull = 0;
  private sway = 0;
  private trauma = 0;

  constructor(private readonly track: Track, private readonly camera: PerspectiveCamera) {}

  /** On the car, or more than half way there. */
  get rigid(): boolean {
    return !this.photo.active && this.bolt > .5;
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
    return this.driving && this.swing === 1;
  }

  /** Inside the cabin, looking out through the glass. */
  get seated(): boolean {
    return this.rigid && this.hood < .5;
  }

  /** How much of what the driver hears the lens does, 0 outside to 1 in the seat. */
  get cabin(): number {
    return this.photo.active ? 0 : this.bolt * (1 - this.hood);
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
    const { boom } = this;
    this.shot = shot;
    if (shot === 'wreck') {
      this.side = this.open;
      // Nobody rides this out in the seat. The cut lands with the blow.
      if (this.bolt) packBoom(ROAD.close, boom);
      this.bolt = 0;
    }
    boom[B.Orbit] = boom[B.Orbit]! - TURN * Math.round((boom[B.Orbit]! - this.goal.orbit) / TURN);
    this.from.set(boom);
    this.boltFrom = this.bolt;
    this.hoodFrom = this.bolt ? this.hood : Number(this.mode === 'hood');
    this.swing = this.held = 0;
    this.swingTime = seconds;
  }

  /** Change the player's view. */
  view(mode: CameraMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    if (this.shot === 'drive') this.go('drive', .5);
  }

  /** Be in a shot at once, with no lag or shake, after the car has been moved elsewhere. */
  cut(sim: Sim, shot: Shot = 'drive'): void {
    this.shot = shot;
    this.swing = 1;
    this.held = this.trauma = this.pull = this.sway = 0;
    this.study = Number(shot === 'cabin');
    this.sideD = sim.pose.d;
    this.heading = sim.pose.psi;
    this.punch.still();
    this.jolt.still();
    packBoom(this.goal, this.boom);
  }

  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount * (this.calm ? .25 : 1));
  }

  /** The view opens for a moment, degrees at its widest. */
  kick(degrees: number): void {
    if (!this.calm) this.punch.strike(degrees * 24);
  }

  /** Thrown to one side, metres. */
  knock(side: number, metres: number): void {
    if (!this.calm) this.jolt.strike(side * metres * 27);
  }

  update(sim: Sim, hero: Hero, dt: number): void {
    const { pose, player } = sim, { camera } = this;
    this.swing = Math.min(1, this.swing + dt / this.swingTime);
    this.held += dt;
    this.clock = (this.clock + dt) % 3600;
    this.climb();
    this.loose = damp(this.loose, Number(this.shot === 'drive'), 3, dt);
    this.punch.step(dt);
    this.jolt.step(dt);

    const verge = pavement(pose.s, pose.d, sectionAt(pose.s, this.section), this.edges);
    this.open = verge.right - pose.d > pose.d - verge.left ? 1 : -1;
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
    } else if (this.trackside) fov = this.watch(sim, hero);
    else {
      const { bolt } = this;
      if (bolt < 1) fov = this.follow(sim, dt);
      else {
        fov = 0;
        // Keep the boom's idea of the lane up to date, so it has nothing to catch up with later.
        this.sideD = pose.d;
        this.heading = pose.psi;
      }
      if (bolt > 0) fov = mix(fov, this.ride(sim, hero, dt), bolt);
      fov += this.punch.at;
      const push = this.jolt.at;
      this.position.addScaledVector(hero.body.right, push);
      this.target.addScaledVector(hero.body.right, -push * 1.5);
      this.up.addScaledVector(hero.body.right, push * .5);
    }

    // Nothing the car goes through shakes a lens it is not carrying. Its operator's hands do, a little.
    const buzz = this.photo.active ? 0 : this.trackside ? .0009 : 0.0028 * Math.max(0, pace - 0.45) + this.trauma * this.trauma * 0.045 + (player.contact.side ? 0.006 : 0);
    const t = this.clock;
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

  /** Move between the boom and the car's own mounts. Going in the boom leads, and coming out the mount lets go first. */
  private climb(): void {
    const { held, swingTime, mounted } = this, span = Math.min(CLIMB, swingTime * .8);
    const hood = this.shot === 'drive' && mounted ? Number(this.lens !== 'cockpit') : this.shot === 'cabin' ? 0 : this.hoodFrom;
    if (this.swing === 1) {
      this.bolt = Number(mounted);
      this.hood = hood;
      return;
    }
    this.bolt = mix(this.boltFrom, Number(mounted), ease((mounted && !this.boltFrom ? held - swingTime + span : held) / span));
    this.hood = mix(this.hoodFrom, hood, ease(held / swingTime));
  }

  /** On the car: from the driver's head to the base of the windshield. Joins the boom's view by how far the lens is bolted on. */
  private ride(sim: Sim, hero: Hero, dt: number): number {
    const { right, up, fwd, position } = hero.body, { pose } = sim, { bolt, hood, seat, gaze, lean } = this, { eye } = hero;
    const low = this.lens === 'bumper', bonnet = low ? this.bumper.set(0, .4, -sim.player.tune.length / 2 - .06) : hero.bonnet;
    this.study = damp(this.study, Number(this.shot === 'cabin'), 9, dt);
    seat.copy(position).addScaledVector(right, mix(eye.x - this.sway * .0032, bonnet.x, hood))
      // Over the roof rather than through it on the way to the hood.
      .addScaledVector(up, mix(eye.y, bonnet.y, hood) + pose.heave * mix(.45, 1, hood) + .36 * hood * Math.sin(bolt * Math.PI))
      .addScaledVector(fwd, -mix(eye.z + this.pull * .0055, bonnet.z, hood));
    // The driver looks into the bend, and down the road a little. In the garage the lens tips down to take in the dash.
    const f = this.track.sampleAt(pose.s, pose.d, this.frame), road = 1 - this.study;
    const glance = Math.max(-0.12, Math.min(0.12, f.kappa * 26 + pose.steer * 0.022)) * road;
    gaze.copy(seat).addScaledVector(fwd, 10).addScaledVector(right, glance * 10)
      .addScaledVector(up, mix(mix(-.94, low ? .1 : -.55, hood), this.camera.aspect < 1 ? -10 : -4.4, this.study));
    lean.copy(up).addScaledVector(right, this.sway * 0.0018);
    if (bolt === 1) {
      this.position.copy(seat);
      this.target.copy(gaze);
      this.up.copy(lean);
    } else {
      this.position.lerp(seat, bolt);
      this.target.lerp(gaze, bolt);
      this.up.lerp(lean, bolt);
    }
    return this.aspectFov(mix(62 - 3 * this.study, 66, hood)) + this.rush * mix(9, 15, hood) * road;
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
    const { pose } = sim, { boom, from, track, held, loose, goal } = this, wreck = this.shot === 'wreck';
    const t = ease(this.swing), rate = 1 - Math.exp(-5 * dt), swinging = this.swing < 1;
    const toOrbit = wreck ? this.side * (goal.orbit + .26 * Math.sin(held * .3)) : goal.orbit + (1 - loose) * .16 * Math.sin(held * .09);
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
    let radius = boom[B.Radius]!, aim = boom[B.Aim]!;
    const orbit = boom[B.Orbit]!, ahead = boom[B.Ahead]!, boomAside = boom[B.Aside]!;
    const panel = wide > 0 ? this.panel : 0;
    // Held upright, a phone shows a car's width of road from the usual distance. Stand back and look down a little.
    const upright = tall * loose;
    // On show, a long car needs more room, and so does any car beside a panel on a squarer screen.
    const long = Math.max(0, sim.player.tune.length / LENGTH - 1);
    const room = 1.5 * long + (boomAside ? wide * Math.max(0, 1.95 / aspect - 1) : 0);
    radius *= 1 + still * (Math.max(1, .68 / aspect) - 1 + panel * .5 + room) + .42 * upright;
    aim -= 1.5 * upright;
    // On the road it takes a higher, longer boom to see past a big one.
    const height = boom[B.Height]! * (1 + .32 * upright) + 2.4 * long * loose;
    // A panel takes the left of a wide screen and the bottom of a tall one. The car stands clear of it.
    const aside = boomAside * radius * wide * (1 + 1.05 * panel);

    radius += (this.pull * 0.055 + this.rush * 0.35 + 4 * long) * loose;
    const fov = boom[B.Fov]! + this.rush * 17 * loose;

    this.sideD = damp(this.sideD, pose.d, 9, dt);
    this.heading = damp(this.heading, sim.wrecked ? 0 : pose.psi, 9, dt);
    // Walls close in along the way, so the lens keeps to the road where it stands and not where the car is.
    // What a wall takes off the boom's reach across the road goes into its reach along it.
    const across = Math.sin(orbit) * radius, along = Math.cos(orbit) * radius;
    let s = track.wrap(pose.s - along), edge = pavement(s, pose.d, sectionAt(s, this.section), this.edges);
    const beside = Math.max(edge.left + .45, Math.min(edge.right - .45, pose.d + across)) - pose.d;
    const spare = Math.sqrt(Math.max(radius * radius - beside * beside, along * along)) - Math.abs(along);
    const back = along + spare * Math.max(-1, Math.min(1, (along / radius) * 3));
    s = track.wrap(pose.s - back);
    edge = pavement(s, pose.d, sectionAt(s, this.section), this.edges);
    const d = Math.max(edge.left + 0.45, Math.min(edge.right - 0.45, this.sideD + across));
    const f = track.sampleAt(s, d, this.frame);
    this.position.set(f.px + f.rx * d + f.ux * height, f.py + f.ry * d + f.uy * height, f.pz + f.rz * d + f.uz * height);
    this.up.set(f.ux, f.uy, f.uz).addScaledVector(this.target.set(f.rx, f.ry, f.rz), this.sway * 0.0022);
    // Near a barrier the boom cannot extend to full length. Keep enough horizontal
    // field for the entire car at the actual distance to the lens.
    let view = this.aspectFov(fov);
    if (tall && boomAside) {
      const dd = d - pose.d, distance = Math.sqrt(back * back + dd * dd);
      const framed = Math.min(98, Math.atan(3.3 * (1 + 2 * long) / (distance * aspect)) * 360 / Math.PI);
      view += still * Math.max(0, framed - view) * tall;
      aim -= .56 * Math.tan(view * Math.PI / 360) * distance * tall;
    }
    // Past the nose of a fork the other road is somewhere else entirely, so the aim stays on this one.
    s = track.wrap(pose.s + ahead);
    edge = pavement(s, pose.d, sectionAt(s, this.section), this.edges);
    const td = Math.max(edge.left, Math.min(edge.right, pose.d + (this.sideD - pose.d) * 0.35 + this.heading * ahead * 0.3));
    const at = track.sampleAt(s, td, this.frame);
    this.target.set(at.px + at.rx * td + at.ux * aim, at.py + at.ry * td + at.uy * aim, at.pz + at.rz * td + at.uz * aim);
    if (aside) this.target.addScaledVector(this.left.copy(this.target).sub(this.position).cross(this.up).normalize(), -aside);
    return view;
  }

  /** On a tall screen a fixed vertical angle would show a slit of road, so widen it. */
  private aspectFov(fov: number): number {
    const { aspect } = this.camera;
    return aspect >= 1.3 ? fov : Math.min(88, fov * (1 + (1.3 - aspect) * 0.42));
  }
}
