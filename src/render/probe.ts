import {
  BufferAttribute, BufferGeometry, type Camera, CubeCamera, HalfFloatType, InterleavedBuffer, InterleavedBufferAttribute, type IUniform,
  LinearMipmapLinearFilter, type Mesh, Scene, Vector3, WebGLCubeRenderTarget, type WebGLRenderer,
} from 'three';
import type { Track } from '../world/track';
import { PROBE_RADIUS as RADIUS, PROBE_STRIDE as STRIDE, type ProbeData } from './sceneData';
import { materialDefines, materialUniforms, plainMesh, shader, shared } from './shaders';

/** Depth-tested local radiance. Linear mip levels integrate progressively wider
 * reflection cones. Alpha carries radial distance for parallax and occlusion. */
export class DistrictProbe {
  private readonly scene = new Scene();
  private current = new WebGLCubeRenderTarget(128, {
    type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter,
  });
  private next = this.current.clone();
  private readonly camera = new CubeCamera(.15, 1350, this.current);
  private readonly shore: Mesh;
  private face = 0;
  private lastS: number | undefined;
  private travel = 0;
  private readonly lastOrigin = new Vector3();

  private readonly geometry = new BufferGeometry();
  private readonly starts: Uint32Array;
  private readonly probeCam = new Float32Array(4);

  constructor(private readonly track: Track, { vertices, indices, starts, waterfront }: ProbeData, uniforms: Record<string, IUniform>) {
    this.starts = starts;
    const buffer = new InterleavedBuffer(vertices, STRIDE);
    const geometry = this.geometry, shore = new BufferGeometry();
    geometry.setIndex(new BufferAttribute(indices, 1));
    geometry.setAttribute('position', new InterleavedBufferAttribute(buffer, 3, 0));
    geometry.setAttribute('uv', new InterleavedBufferAttribute(buffer, 2, 3));
    geometry.setAttribute('aSurface', new InterleavedBufferAttribute(buffer, 2, 5));
    shore.setAttribute('position', geometry.getAttribute('position'));
    shore.setAttribute('uv', geometry.getAttribute('uv'));
    shore.setAttribute('aMat', new InterleavedBufferAttribute(buffer, 1, 5));
    shore.setIndex(new BufferAttribute(waterfront, 1));
    const uProbeCam = { value: this.probeCam };
    this.shore = plainMesh(shore, shader({
      vert: 'skyline', defines: { ...materialDefines, SHORE: 1 }, doubleSided: true,
      uniforms: { ...materialUniforms, uProbeCam },
    }), -1);
    this.scene.matrixWorldAutoUpdate = false;
    this.scene.add(this.shore);
    this.scene.add(plainMesh(geometry, shader({
      vert: 'probe', defines: materialDefines, uniforms: { ...materialUniforms, ...uniforms, uProbeCam }, doubleSided: true,
    }), 0));
  }

  /** A cut needs all directions immediately. On the road, integrate one face
   * per frame from one fixed origin, swapping only when all mips are ready. */
  capture(renderer: WebGLRenderer, s: number, origin: Vector3, forward: Vector3, speed: number): void {
    const cut = this.lastS === undefined || this.lastOrigin.distanceToSquared(origin) > 24 ** 2;
    this.lastOrigin.copy(origin);
    // Include the far bank in the initial shader warm-up.
    this.shore.visible = this.lastS === undefined || (s > 22200 && s < 31500);
    // Five more frames to complete this cube, then another 2.5 to its
    // midpoint of use. Measure actual travel so the lead follows frame rate.
    this.travel = cut ? speed / 120 : .8 * this.travel + .2 * this.track.delta(this.lastS!, s);
    this.lastS = s;
    if (cut || this.face === 0) {
      if (!cut && shared.uProbe.value.distanceToSquared(origin) < .25) return;
      const lead = cut ? 0 : Math.min(24, this.travel * 7.5);
      const start = Math.floor(this.track.wrap(s + lead - RADIUS)), first = this.starts[start]!;
      this.geometry.setDrawRange(first, this.starts[start + 2 * RADIUS]! - first);
      this.camera.position.copy(origin);
      if (cut) {
        this.camera.position.toArray(this.probeCam, 0);
        this.camera.renderTarget = this.current;
        this.camera.update(renderer, this.scene);
        this.face = 0;
        shared.uProbe.value.copy(origin).toArray(shared.uFrame.value, 44);
        shared.uDistrict.value = this.current.texture;
        return;
      }
      this.camera.position.addScaledVector(forward, lead);
      this.camera.position.toArray(this.probeCam, 0);
      this.camera.updateMatrixWorld();
    }
    this.next.texture.mipmapsAutoUpdate = this.face === 5;
    renderer.setRenderTarget(this.next, this.face);
    renderer.render(this.scene, this.camera.children[this.face] as Camera);
    if (++this.face === 6) {
      const old = this.current;
      this.current = this.next;
      this.next = old;
      shared.uProbe.value.copy(this.camera.position).toArray(shared.uFrame.value, 44);
      shared.uDistrict.value = this.current.texture;
      this.face = 0;
    }
  }
}
