import { Box3, BufferAttribute, BufferGeometry, Matrix4, type Mesh, type PerspectiveCamera, Sphere, Vector3 } from 'three';
import { indoors, TUNNEL } from '../world/corridor';
import { Fr, makeFrame, type Track } from '../world/track';
import { materialDefines, materialUniforms, plainMesh, shader } from './shaders';
import type { View } from './stream';

/** Metres of tunnel at each end from which some sky still shows. */
const GLIMPSE = 80, SHAFTS = 320;
const RANGE_INDICES = 512 * 3;
const MILLS_X = 600, MILLS_Z = -1700;

function smooth(x: number, lo: number, hi: number): number {
  if (x <= lo) return 0;
  if (x >= hi) return 1;
  const t = (x - lo) / (hi - lo);
  return t * t * (3 - 2 * t);
}

/** The horizon stays at fixed route coordinates. */
export class Backdrop {
  readonly sky: Mesh;
  readonly skyline: Mesh;
  readonly unproject = { value: new Matrix4() };
  private readonly centreX: number;
  private readonly centreZ: number;
  private readonly frame = makeFrame();
  private readonly view = new Matrix4();
  private readonly ranges: Float32Array;
  private readonly rangeCount: number;

  constructor(private readonly track: Track, skyline: BufferGeometry) {
    const triangle = new BufferGeometry();
    triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.sky = plainMesh(triangle, shader({ vert: 'sky', uniforms: { uUnproject: this.unproject }, depthWrite: false }), 25);
    const f = track.sample(17900, makeFrame());
    this.centreX = f.px;
    this.centreZ = f.pz;
    const index = skyline.index, position = skyline.getAttribute('position'), point = new Vector3(), box = new Box3(), sphere = new Sphere();
    const count = index ? Math.ceil(index.count / RANGE_INDICES) : 0;
    const ranges = new Float32Array(count * 4);
    for (let r = 0, start = 0; index && start < index.count; r++, start += RANGE_INDICES) {
      const end = Math.min(start + RANGE_INDICES, index.count);
      box.makeEmpty();
      for (let i = start; i < end; i++) box.expandByPoint(point.fromBufferAttribute(position, index.getX(i)));
      box.getBoundingSphere(sphere);
      const o = r * 4;
      ranges[o] = sphere.center.x;
      ranges[o + 1] = sphere.center.y;
      ranges[o + 2] = sphere.center.z;
      ranges[o + 3] = sphere.radius + 1;
    }
    this.ranges = ranges;
    this.rangeCount = count;
    this.skyline = plainMesh(skyline, shader({
      vert: 'skyline', defines: materialDefines, doubleSided: true, uniforms: materialUniforms,
    }), 24);
  }

  update(camera: PerspectiveCamera, glow: Float32Array | Vector3, s: number, upper: boolean, tilt = 0): void {
    // Stabilise the lens against gravity on the shore, leaving the road
    // bank and the actual water plane untouched while preserving any intentional photo tilt.
    if (s > 22600 && s < 36800) {
      const weight = smooth(s, 22600, 23000) * (1 - smooth(s, 36400, 36800));
      const basis = camera.matrixWorld.elements;
      camera.rotateZ(-(Math.atan2(basis[1]!, basis[5]!) + tilt) * weight);
      camera.updateMatrixWorld();
    }
    const camPos = camera.position;
    let gx = this.centreX - camPos.x, gz = this.centreZ - camPos.z;
    let inv = 1 / (Math.sqrt(gx * gx + gz * gz) || 1);
    gx *= inv; gz *= inv;
    // Along the lake the city lights the cloud from the left of the road, and over the Skyway the mills do from ahead.
    // The blend is left short on the way between two of them: one fades as the other comes up, and nothing swings round the sky.
    const city = smooth(s, 22700, 23200) * (1 - smooth(s, 30000, 30700));
    if (city) {
      const fd = this.frame.f;
      fd[Fr.S] = s;
      fd[Fr.D] = 0;
      this.track.resolve(this.frame);
      const ffx = fd[Fr.Fx]!, ffz = fd[Fr.Fz]!;
      let tx = .82 * ffx + .57 * ffz, tz = .82 * ffz - .57 * ffx;
      inv = 1 / (Math.sqrt(tx * tx + tz * tz) || 1);
      gx += (tx * inv - gx) * city;
      gz += (tz * inv - gz) * city;
    }
    const mills = smooth(s, 30300, 31300) * (1 - smooth(s, 35000, 36100));
    if (mills) {
      const tx = MILLS_X - camPos.x, tz = MILLS_Z - camPos.z;
      inv = 1 / (Math.sqrt(tx * tx + tz * tz) || 1);
      gx += (tx * inv - gx) * mills;
      gz += (tz * inv - gz) * mills;
    }
    if (glow instanceof Float32Array) {
      glow[20] = gx; glow[21] = 0; glow[22] = gz;
    } else glow.set(gx, 0, gz);
    this.skyline.visible = upper || indoors(s) < 1;
    this.sky.visible = upper || s < TUNNEL.from + GLIMPSE || s > TUNNEL.emerald - SHAFTS;
    this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.unproject.value.copy(this.view).invert();
  }

  /** Keep one draw, including any hidden blocks between the visible ones. */
  cull(view: View): void {
    const { skyline, ranges, rangeCount } = this;
    if (!skyline.visible || !rangeCount) return;
    const { eye, forward: vf, right: vr } = view;
    const ex = eye.x, ey = eye.y, ez = eye.z;
    const fx = vf.x, fy = vf.y, fz = vf.z;
    const rx = vr.x, ry = vr.y, rz = vr.z;
    let first = 0, end = rangeCount;
    while (first < end) {
      const o = first * 4;
      const dx = ranges[o]! - ex, dy = ranges[o + 1]! - ey, dz = ranges[o + 2]! - ez;
      if (Math.abs(dx * rx + dy * ry + dz * rz) <= dx * fx + dy * fy + dz * fz + ranges[o + 3]!) break;
      first++;
    }
    while (first < end) {
      const o = (end - 1) * 4;
      const dx = ranges[o]! - ex, dy = ranges[o + 1]! - ey, dz = ranges[o + 2]! - ez;
      if (Math.abs(dx * rx + dy * ry + dz * rz) <= dx * fx + dy * fy + dz * fz + ranges[o + 3]!) break;
      end--;
    }
    skyline.visible = first < end;
    skyline.geometry.setDrawRange(first * RANGE_INDICES, (end - first) * RANGE_INDICES);
  }
}
