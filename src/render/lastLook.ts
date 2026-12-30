import { Matrix4, type PerspectiveCamera, Vector3 } from 'three';

/** Metres the lens and our car can move in one frame, and how far the tangent of half the view can, before the picture counts as a cut. */
const JUMP = 4, ZOOM = .04;

/** What the last frame was seen through, for finding on this screen what its mirror holds. */
export class LastLook {
  /**
   * Six vec3 for `before` in road.frag.glsl. The first three turn a place on this screen into one on the last.
   * Then how far the lens has come since, and how far a car does at 1 m/s in x and in z.
   */
  readonly uBefore = { value: new Float32Array(18) };
  /** Of our own car, in the world. */
  readonly velocity = new Vector3();
  private readonly car = new Vector3();
  private readonly view = new Matrix4();
  /** Unboxed: the tangents of half the view across and up, and the seconds driven since the last frame. */
  private readonly f = new Float64Array(3);
  private inside = false;

  /** The mirror has been emptied. */
  forget(): void {
    this.f[1] = 0;
  }

  /** The world has moved on by `seconds`, and our own car to `position`. */
  drive(seconds: number, position: Vector3): void {
    if (!seconds) return;
    this.velocity.subVectors(position, this.car);
    this.velocity.multiplyScalar(this.velocity.lengthSq() > JUMP * JUMP ? 0 : 1 / seconds);
    this.car.copy(position);
    this.f[2] = this.f[2]! + seconds;
  }

  /** Move on to this frame. False if there was a cut, and what the last one saw is no use to it. */
  next(camera: PerspectiveCamera, inside: boolean): boolean {
    const { view, velocity, f, uBefore: { value } } = this, c = camera.matrixWorld.elements, l = view.elements;
    const up = Math.tan(camera.fov * Math.PI / 360), across = up * camera.aspect;
    const dx = c[12]! - l[12]!, dy = c[13]! - l[13]!, dz = c[14]! - l[14]!;
    const same = inside === this.inside && dx * dx + dy * dy + dz * dz <= JUMP * JUMP && Math.abs(up - f[1]!) <= ZOOM;
    if (same) {
      // Everyone climbs with the road, as steeply as we do.
      const t = f[2]!, climb = t * velocity.y / (velocity.x * velocity.x + velocity.z * velocity.z || 1);
      for (let i = 0; i < 3; i++) {
        value[i] = 2 * across * c[i]!;
        value[i + 3] = 2 * up * c[i + 4]!;
        value[i + 6] = -across * c[i]! - up * c[i + 4]! - c[i + 8]!;
      }
      value[9] = dx; value[10] = dy; value[11] = dz;
      value[12] = t; value[13] = climb * velocity.x; value[14] = 0;
      value[15] = 0; value[16] = climb * velocity.z; value[17] = t;
      // From a direction in the world to its place on the last screen times its depth, then the depth.
      for (let o = 0; o < 18; o += 3) {
        const x = value[o]!, y = value[o + 1]!, z = value[o + 2]!, depth = -(l[8]! * x + l[9]! * y + l[10]! * z);
        value[o] = .5 * ((l[0]! * x + l[1]! * y + l[2]! * z) / f[0]! + depth);
        value[o + 1] = .5 * ((l[4]! * x + l[5]! * y + l[6]! * z) / f[1]! + depth);
        value[o + 2] = depth;
      }
    }
    view.copy(camera.matrixWorld);
    this.inside = inside;
    f[0] = across;
    f[1] = up;
    f[2] = 0;
    return same;
  }
}
