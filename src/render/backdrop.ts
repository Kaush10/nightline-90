import { BufferAttribute, BufferGeometry, type IUniform, Matrix4, type Mesh, type PerspectiveCamera, Vector3, Vector4 } from 'three';
import { makeFrame, type Track } from '../world/track';
import { need, type Model } from './assets';
import { materialDefines, materialUniforms, plainMesh, shader } from './shaders';

/** Downtown sits past the end of the Kennedy straight. */
const LOOKING_FROM = 12500, BEYOND = 4300, LEFT = 560;
/** Drawn larger than life, the way a long lens stacks a skyline over the road. */
const LOOM = 2.3;
/** Depth it is drawn at. Scaling it towards the camera keeps the picture and spares the depth buffer. */
const DRAWN_AT = 2300;

/** The sky dome and the Loop on the horizon, both out of reach of the streaming window. */
export class Backdrop {
  readonly sky: Mesh;
  readonly skyline: Mesh;
  readonly unproject = { value: new Matrix4() };
  private readonly model = { value: new Matrix4() };
  private readonly fade = { value: 0 };
  private readonly at = new Vector3();
  private readonly axes = new Matrix4();
  private readonly offset = new Vector3();
  private readonly view = new Matrix4();

  constructor(track: Track, architecture: ReadonlyMap<string, Model>, uniforms: Record<string, IUniform>) {
    const triangle = new BufferGeometry();
    triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.sky = plainMesh(triangle, shader({ vert: 'sky', uniforms: { uUnproject: this.unproject }, depthWrite: false }), 25);
    const f = track.sample(LOOKING_FROM, makeFrame()), flat = Math.hypot(f.fx, f.fz), fx = f.fx / flat, fz = f.fz / flat;
    this.at.set(f.px + fx * BEYOND + fz * LEFT, -20, f.pz + fz * BEYOND - fx * LEFT);
    this.axes.makeBasis(new Vector3(-fz, 0, fx), new Vector3(0, 1, 0), new Vector3(-fx, 0, -fz));
    this.skyline = plainMesh(need(architecture, 'skyline').lod0, shader({
      vert: 'solid', defines: materialDefines, doubleSided: true,
      uniforms: {
        ...materialUniforms, ...uniforms, uModel: this.model, uFade: this.fade, uState: { value: new Vector4(0, 0, 0, 1) }, uTint: { value: new Vector4(1, 0.37, 1, 0) }, uLamp: { value: new Vector4(0, 9, 0, 0) },
      },
    }), 24);
  }

  /** Direction from the camera to downtown, for the glow in the clouds. */
  update(camera: PerspectiveCamera, glow: Vector3): void {
    this.offset.copy(this.at).sub(camera.position);
    const far = Math.hypot(this.offset.x, this.offset.z);
    glow.set(this.offset.x / far, 0, this.offset.z / far);
    const k = Math.min(1, DRAWN_AT / far);
    this.model.value.copy(this.axes).scale(this.scale.setScalar(k * LOOM)).setPosition(this.offset.multiplyScalar(k));
    const near = Math.max(0, Math.min(1, (8200 - far) / 4000));
    this.fade.value = 0.12 + 0.62 * near;
    this.skyline.visible = far < 8600;
    this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.unproject.value.copy(this.view).invert();
  }
  private readonly scale = new Vector3();
}
