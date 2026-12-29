import { Vector3 } from 'three';
import type { Sim } from '../sim/sim';
import { pavement, tunnelAt } from '../world/fork';
import { HAZARDS } from '../world/hazards';
import { makeFrame, makeSection, sectionAt, type Track } from '../world/track';

/** Where the photographer stands and how the camera is held. An orbit of 0 is straight behind the car. */
export interface Framing {
  orbit: number;
  radius: number;
  height: number;
  /** Metres to the right of the car and above it that the lens is aimed. */
  across: number;
  above: number;
  /** Degrees. */
  roll: number;
  /** Full-frame equivalent focal length. */
  mm: number;
}
/** The framings one tap away, in the order of their keys. Photo mode opens on Hero. */
export const PRESETS = {
  hero: { orbit: .55, radius: 7, height: 1.8, across: 0, above: 0, roll: 0, mm: 26 },
  low: { orbit: 2.5, radius: 5.4, height: .45, across: .5, above: .1, roll: 5, mm: 22 },
  side: { orbit: Math.PI / 2, radius: 6, height: .9, across: 0, above: -.1, roll: 0, mm: 20 },
  chase: { orbit: .4, radius: 9, height: 3.4, across: 0, above: -.4, roll: 0, mm: 32 },
} as const satisfies Record<string, Framing>;
export type Preset = keyof typeof PRESETS;
export const isPreset = (action: string): action is Preset => action in PRESETS;
const KEYS = Object.keys(PRESETS.hero) as (keyof Framing)[], ROUND = 2 * Math.PI;
/** Lowest and highest lens over open road, metres. The upper limit under a tunnel roof, a bridge or a gantry's signs is LOW_ROOF. */
const FLOOR = .35, SKY = 12, LOW_ROOF = 4.6;
/** Metres kept between the lens and a barrier, and between it and the bumper of the car. */
const EDGE = .4, CLEAR = 1.7;
/** How high the lens has to stand to see over what is in a closed lane. */
const OVER = { barrel: 1.5, cushion: 1.5, truck: 4.5 } as const;

const clamp = (x: number, least: number, most: number) => Math.max(least, Math.min(most, x));

/** The camera of photo mode. It works in road space, as the driving cameras do, so it follows bends and never leaves the pavement. */
export class PhotoRig {
  active = false;
  ev = 0;
  /** Share of the storm's rain that is drawn. */
  rain = 1;
  freeze = true;
  rainTime = 0;
  /** What the controls ask for, and how far the camera has got towards it. */
  readonly goal: Framing = { ...PRESETS.hero };
  private readonly at: Framing = { ...PRESETS.hero };
  private readonly frame = makeFrame();
  private readonly section = makeSection();
  private readonly edges = { left: 0, right: 0 };
  private readonly look = new Vector3();
  private readonly side = new Vector3();

  /** `covered` says whether anything hangs over the road at a point. */
  constructor(private readonly track: Track, private readonly covered: (s: number, d: number) => boolean) {}

  /** Current smoothed Dutch tilt, radians. */
  get tilt(): number {
    return this.at.roll * Math.PI / 180;
  }

  get facing(): 1 | -1 {
    const { look, frame } = this;
    return look.x * frame.fx + look.z * frame.fz < 0 ? -1 : 1;
  }

  /** The vertical angle of the lens on a 16:9 crop, radians. */
  private get angle(): number {
    return 2 * Math.atan(10.125 / this.at.mm);
  }

  turn(orbit: number, lift: number): void {
    this.goal.orbit += orbit;
    this.goal.height = clamp(this.goal.height + lift, FLOOR, SKY);
  }

  dolly(scale: number): void {
    this.goal.radius = clamp(this.goal.radius * scale, 4.2, 16);
  }

  /** Slide the picture by a share of its height. */
  pan(right: number, down: number): void {
    const { goal } = this, metres = 2 * goal.radius * Math.tan(this.angle / 2);
    goal.across = clamp(goal.across - right * metres, -3, 3);
    goal.above = clamp(goal.above + down * metres, -.6, 2.6);
  }

  open(time: number): void {
    this.active = true;
    this.rainTime = time % 3600;
    Object.assign(this.at, this.goal);
  }

  reset(): void {
    Object.assign(this.goal, PRESETS.hero);
    Object.assign(this.at, PRESETS.hero);
  }

  /** Ask for a preset. All but Hero are taken from `side`, the one with more road beside the car: 1 right, -1 left. */
  take(preset: Preset, side: 1 | -1): void {
    const { at, goal } = this;
    Object.assign(goal, PRESETS[preset]);
    if (preset !== 'hero') {
      goal.orbit *= side;
      goal.across *= side;
      goal.roll *= side;
    }
    // The short way there, however often the car has been circled.
    at.orbit += Math.round((goal.orbit - at.orbit) / ROUND) * ROUND;
  }

  /** Ease towards the controls, or go straight there for people who have asked for less motion. */
  glide(dt: number, calm: boolean): void {
    const { at, goal } = this, left = calm ? 0 : Math.exp(-16 * dt);
    for (const key of KEYS) at[key] = goal[key] + (at[key] - goal[key]) * left;
  }

  /** Stand the camera on the road and point it at the car. Returns the vertical angle of the lens, degrees. */
  aim({ pose, player }: Sim, aspect: number, position: Vector3, target: Vector3, up: Vector3): number {
    const { at, track, frame: f, look, side } = this;
    // A tall screen needs more distance to hold the width of the car.
    const radius = Math.max(at.radius, player.tune.length / 2 + CLEAR) * Math.max(1, .61 / aspect);
    const s = track.wrap(pose.s - Math.cos(at.orbit) * radius), wanted = pose.d + Math.sin(at.orbit) * radius;
    const { left, right } = pavement(s, pose.d, sectionAt(s, this.section), this.edges), d = clamp(wanted, left + EDGE, right - EDGE);
    // Next to a wall the lens goes up instead of into the car.
    let height = Math.max(at.height, Math.min(4, Math.abs(wanted - d)));
    for (const h of HAZARDS) {
      if (Math.abs(track.delta(h.s, s)) < h.halfLength + EDGE && Math.abs(h.d - d) < h.halfWidth + EDGE) height = Math.max(height, OVER[h.kind]);
    }
    if (tunnelAt(s, d) || this.covered(s, d)) height = Math.min(height, LOW_ROOF);
    track.sampleAt(s, d, f);
    position.set(f.px + f.rx * d + f.ux * height, f.py + f.ry * d + f.uy * height, f.pz + f.rz * d + f.uz * height);
    up.set(f.ux, f.uy, f.uz);
    track.sampleAt(pose.s, pose.d, f);
    target.set(f.px + f.rx * pose.d + f.ux * .8, f.py + f.ry * pose.d + f.uy * .8, f.pz + f.rz * pose.d + f.uz * .8);
    side.crossVectors(look.copy(target).sub(position), up).normalize();
    target.addScaledVector(side, at.across).addScaledVector(up, at.above);
    up.applyAxisAngle(look.copy(target).sub(position).normalize(), at.roll * Math.PI / 180);
    return this.angle * 180 / Math.PI;
  }
}
