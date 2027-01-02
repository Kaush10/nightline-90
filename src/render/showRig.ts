/** Radians a second the car turns by itself in the garage, and the seconds it waits after a hand has let go of it. */
const TURNTABLE = .12, REST = 3.5;
/** What a pixel of drag is worth: round the car and up it in metres, then the driver's head to the side and up. */
const ROUND = .009, RISE = .018, GLANCE = .0042, NOD = .0034;
/** How fast a drag becomes a spin, how fast a spin dies away, and how fast one gives in to the turntable, per second. */
const GRAB = 18, FRICTION = 2.6, WIND = .9;
/** Lowest and highest lens, metres. The highest clears the beams of the tunnel. */
const FLOOR = .42, CEILING = 4.2;
/** How near and how far the lens goes, as a share of its place in the shot, and the narrowest view from the seat. */
const NEAR = .64, FAR = 1.25, NARROW = .6;
/** How far the driver's head turns, looks down and looks up. The cabins are built as far back as the seat. */
const SIDE = .75, DOWN = -.3, UP = .35;

export const enum Sh { Yaw, Lift, Zoom, LiftTo, ZoomTo, Spin, Way, Idle, Look, Tilt, Near, LookTo, TiltTo, NearTo, Count }

const clamp = (x: number, least: number, most: number) => Math.max(least, Math.min(most, x));

/** The hand on the car in the garage. It turns the car while the lens is outside, and the driver's head from the seat. */
export class ShowRig {
  /** A finger or a mouse button is down on the picture. */
  held = false;
  /** On show at all, and seen from the seat. */
  on = false;
  cabin = false;
  /** Unboxed, because it moves every frame. Offsets from the shot the garage has picked. */
  readonly f = new Float64Array(Sh.Count);
  /** Height of the lens in that shot, metres. */
  private height = 1;

  constructor() {
    this.enter(false, false, 1);
    this.f[Sh.Near] = 1;
  }

  /** Start from the framing of a new shot. A turned head comes back as the lens moves. */
  enter(on: boolean, cabin: boolean, height: number): void {
    const { f } = this;
    this.on = on;
    this.cabin = cabin;
    this.height = height;
    f[Sh.Yaw] = f[Sh.Lift] = f[Sh.LiftTo] = f[Sh.Spin] = f[Sh.LookTo] = f[Sh.TiltTo] = 0;
    f[Sh.Zoom] = f[Sh.ZoomTo] = f[Sh.NearTo] = f[Sh.Way] = 1;
    f[Sh.Idle] = REST;
  }

  /** Dragged by so many pixels. */
  turn(right: number, down: number): void {
    const { f } = this;
    f[Sh.Idle] = 0;
    if (this.cabin) {
      f[Sh.LookTo] = clamp(f[Sh.LookTo]! - right * GLANCE, -SIDE, SIDE);
      f[Sh.TiltTo] = clamp(f[Sh.TiltTo]! + down * NOD, DOWN, UP);
      return;
    }
    const yaw = -right * ROUND;
    f[Sh.Yaw] = f[Sh.Yaw]! + yaw;
    f[Sh.Spin] = f[Sh.Spin]! + yaw * GRAB;
    f[Sh.LiftTo] = clamp(f[Sh.LiftTo]! + down * RISE, FLOOR - this.height, CEILING - this.height);
  }

  dolly(scale: number): void {
    const { f } = this;
    f[Sh.Idle] = 0;
    if (this.cabin) f[Sh.NearTo] = clamp(f[Sh.NearTo]! * scale, NARROW, 1);
    else f[Sh.ZoomTo] = clamp(f[Sh.ZoomTo]! * scale, NEAR, FAR);
  }

  /** Coast after a flick, then hand back to the turntable. In calm motion the car only moves while it is being moved. */
  glide(dt: number, calm: boolean): void {
    const { f, held } = this, idle = f[Sh.Idle] = held ? 0 : f[Sh.Idle]! + dt;
    if (!this.on && !held && !f[Sh.Yaw] && !f[Sh.Lift] && !f[Sh.LiftTo] && !f[Sh.Spin] && !f[Sh.Look] && !f[Sh.LookTo] && !f[Sh.Tilt] && !f[Sh.TiltTo] && f[Sh.Zoom] === 1 && f[Sh.ZoomTo] === 1 && f[Sh.Near] === 1 && f[Sh.NearTo] === 1) return;
    const resting = this.on && !calm && idle >= REST;
    if (calm) f[Sh.Spin] = 0;
    else if (held) f[Sh.Spin] = f[Sh.Spin]! * Math.exp(-GRAB * dt);
    else {
      if (Math.abs(f[Sh.Spin]!) > TURNTABLE) f[Sh.Way] = Math.sign(f[Sh.Spin]!);
      const pace = resting && !this.cabin ? TURNTABLE * f[Sh.Way]! : 0;
      f[Sh.Spin] = pace + (f[Sh.Spin]! - pace) * Math.exp(-(resting ? WIND : FRICTION) * dt);
      f[Sh.Yaw] = f[Sh.Yaw]! + f[Sh.Spin]! * dt;
    }
    if (resting && this.cabin) {
      const left = Math.exp(-1.4 * dt);
      f[Sh.LookTo] = f[Sh.LookTo]! * left;
      f[Sh.TiltTo] = f[Sh.TiltTo]! * left;
      f[Sh.NearTo] = 1 + (f[Sh.NearTo]! - 1) * left;
    }
    const left = calm ? 0 : Math.exp(-14 * dt);
    f[Sh.Lift] = f[Sh.LiftTo]! + (f[Sh.Lift]! - f[Sh.LiftTo]!) * left;
    f[Sh.Zoom] = f[Sh.ZoomTo]! + (f[Sh.Zoom]! - f[Sh.ZoomTo]!) * left;
    f[Sh.Look] = f[Sh.LookTo]! + (f[Sh.Look]! - f[Sh.LookTo]!) * left;
    f[Sh.Tilt] = f[Sh.TiltTo]! + (f[Sh.Tilt]! - f[Sh.TiltTo]!) * left;
    f[Sh.Near] = f[Sh.NearTo]! + (f[Sh.Near]! - f[Sh.NearTo]!) * left;
  }
}
