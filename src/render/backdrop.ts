import { BufferAttribute, BufferGeometry, MathUtils, Matrix4, type Mesh, type PerspectiveCamera, Vector3 } from 'three';
import { indoors, TUNNEL } from '../world/corridor';
import { makeFrame, type Track } from '../world/track';
import { skyline } from './cityKit';
import { materialDefines, materialUniforms, plainMesh, shader } from './shaders';

/** Metres of tunnel at each end from which some sky still shows. */
const GLIMPSE = 80, SHAFTS = 320;

/** The distant blocks stay at fixed route coordinates. Only the
 * cloud glow and inverse projection depend on the eye. */
export class Backdrop {
  readonly sky: Mesh;
  readonly skyline: Mesh;
  readonly unproject = { value: new Matrix4() };
  private readonly centre = new Vector3();
  private readonly view = new Matrix4();

  constructor(track: Track) {
    const triangle = new BufferGeometry();
    triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.sky = plainMesh(triangle, shader({ vert: 'sky', uniforms: { uUnproject: this.unproject }, depthWrite: false }), 25);
    const f = track.sample(17900, makeFrame());
    this.centre.set(f.px, 0, f.pz);
    this.skyline = plainMesh(skyline(track), shader({
      vert: 'skyline', defines: materialDefines, doubleSided: true, uniforms: materialUniforms,
    }), 24);
  }

  update(camera: PerspectiveCamera, glow: Vector3, s: number, upper: boolean): void {
    // Stabilise the lens against gravity on the shore, leaving the road
    // bank and the actual water plane untouched. Reproject the sky with it.
    if (s > 22600 && s < 36800) {
      const weight = MathUtils.smoothstep(s, 22600, 23000) * (1 - MathUtils.smoothstep(s, 36400, 36800));
      const basis = camera.matrixWorld.elements;
      camera.rotateZ(-Math.atan2(basis[1], basis[5]) * weight);
      camera.updateMatrixWorld();
    }
    glow.subVectors(this.centre, camera.position).setY(0).normalize();
    this.skyline.visible = (upper || indoors(s) < 1) && camera.position.distanceToSquared(this.centre) < 8500 ** 2;
    this.sky.visible = upper || s < TUNNEL.from + GLIMPSE || s > TUNNEL.emerald - SHAFTS;
    this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.unproject.value.copy(this.view).invert();
  }
}
