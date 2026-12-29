import { Box3, BufferAttribute, BufferGeometry, MathUtils, Matrix4, type Mesh, type PerspectiveCamera, Sphere, Vector3 } from 'three';
import { indoors, TUNNEL } from '../world/corridor';
import { makeFrame, type Track } from '../world/track';
import { materialDefines, materialUniforms, plainMesh, shader } from './shaders';
import type { View } from './stream';

/** Metres of tunnel at each end from which some sky still shows. */
const GLIMPSE = 80, SHAFTS = 320;
const RANGE_INDICES = 512 * 3;
/** The furnaces the Skyway runs towards. */
const MILLS = new Vector3(600, 0, -1700);

/** The horizon stays at fixed route coordinates. */
export class Backdrop {
  readonly sky: Mesh;
  readonly skyline: Mesh;
  readonly unproject = { value: new Matrix4() };
  private readonly centre = new Vector3();
  private readonly toward = new Vector3();
  private readonly frame = makeFrame();
  private readonly view = new Matrix4();
  private readonly ranges: Sphere[] = [];

  constructor(private readonly track: Track, skyline: BufferGeometry) {
    const triangle = new BufferGeometry();
    triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.sky = plainMesh(triangle, shader({ vert: 'sky', uniforms: { uUnproject: this.unproject }, depthWrite: false }), 25);
    const f = track.sample(17900, makeFrame());
    this.centre.set(f.px, 0, f.pz);
    const index = skyline.index, position = skyline.getAttribute('position'), point = new Vector3();
    for (let start = 0; index && start < index.count; start += RANGE_INDICES) {
      const end = Math.min(start + RANGE_INDICES, index.count), box = new Box3();
      for (let i = start; i < end; i++) box.expandByPoint(point.fromBufferAttribute(position, index.getX(i)));
      this.ranges.push(box.getBoundingSphere(new Sphere()));
    }
    this.skyline = plainMesh(skyline, shader({
      vert: 'skyline', defines: materialDefines, doubleSided: true, uniforms: materialUniforms,
    }), 24);
  }

  update(camera: PerspectiveCamera, glow: Vector3, s: number, upper: boolean, tilt = 0): void {
    // Stabilise the lens against gravity on the shore, leaving the road
    // bank and the actual water plane untouched while preserving any intentional photo tilt.
    if (s > 22600 && s < 36800) {
      const weight = MathUtils.smoothstep(s, 22600, 23000) * (1 - MathUtils.smoothstep(s, 36400, 36800));
      const basis = camera.matrixWorld.elements;
      camera.rotateZ(-(Math.atan2(basis[1], basis[5]) + tilt) * weight);
      camera.updateMatrixWorld();
    }
    glow.subVectors(this.centre, camera.position).setY(0).normalize();
    // Along the lake the city lights the cloud from the left of the road, and over the Skyway the mills do from ahead.
    // The blend is left short on the way between two of them: one fades as the other comes up, and nothing swings round the sky.
    const { toward, frame: f } = this;
    const city = MathUtils.smoothstep(s, 22700, 23200) * (1 - MathUtils.smoothstep(s, 30000, 30700));
    if (city) {
      this.track.sample(s, f);
      glow.lerp(toward.set(.82 * f.fx + .57 * f.fz, 0, .82 * f.fz - .57 * f.fx).normalize(), city);
    }
    const mills = MathUtils.smoothstep(s, 30300, 31300) * (1 - MathUtils.smoothstep(s, 35000, 36100));
    if (mills) glow.lerp(toward.subVectors(MILLS, camera.position).setY(0).normalize(), mills);
    this.skyline.visible = upper || indoors(s) < 1;
    this.sky.visible = upper || s < TUNNEL.from + GLIMPSE || s > TUNNEL.emerald - SHAFTS;
    this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.unproject.value.copy(this.view).invert();
  }

  /** Keep one draw, including any hidden blocks between the visible ones. */
  cull(view: View): void {
    const { skyline, ranges } = this;
    if (!skyline.visible || !ranges.length) return;
    let first = 0, end = ranges.length;
    while (first < end && outside(view, ranges[first]!)) first++;
    while (first < end && outside(view, ranges[end - 1]!)) end--;
    skyline.visible = first < end;
    skyline.geometry.setDrawRange(first * RANGE_INDICES, (end - first) * RANGE_INDICES);
  }
}

function outside(view: View, { center, radius }: Sphere): boolean {
  return view.outside(center.x, center.y, center.z, radius + 1);
}
