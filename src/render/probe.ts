import {
  BufferAttribute, BufferGeometry, type Camera, CubeCamera, HalfFloatType, InterleavedBuffer, InterleavedBufferAttribute, type IUniform,
  LinearMipmapLinearFilter, type Mesh, type RawShaderMaterial, Scene, Vector3, WebGLCubeRenderTarget, type WebGLRenderer,
} from 'three';
import type { Track } from '../world/track';
import { PROBE_RADIUS as RADIUS, PROBE_STRIDE as STRIDE, type ProbeData } from './sceneData';
import { materialDefines, materialUniforms, plainMesh, shader, shared } from './shaders';

/** Depth-tested local radiance. Linear mip levels integrate progressively wider
 * reflection cones. Alpha carries radial distance for parallax and occlusion. */
export class DistrictProbe {
  readonly scene = new Scene();
  private current = new WebGLCubeRenderTarget(128, {
    type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter,
  });
  private next = this.current.clone();
  private readonly camera = new CubeCamera(.15, 1350, this.current);
  private readonly shore: Mesh<BufferGeometry, RawShaderMaterial>;
  private readonly probeMesh: Mesh<BufferGeometry, RawShaderMaterial>;
  private face = 0;
  private pendingFace = -1;
  private readonly f = new Float64Array([0, NaN, 0, 0, 0, 0, 0, 0]);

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
    this.probeMesh = plainMesh(geometry, shader({
      vert: 'probe', defines: materialDefines, uniforms: { ...materialUniforms, ...uniforms, uProbeCam }, doubleSided: true,
    }), 0);
    this.scene.add(this.probeMesh);
  }

  /** A cut needs all directions immediately. On the road, integrate one face
   * per frame from one fixed origin, swapping only when all mips are ready. */
  capture(renderer: WebGLRenderer, s: number, origin: Vector3 | Float64Array, forward: Vector3, speed: number): void {
    const f = this.f;
    let ox: number, oy: number, oz: number;
    if (origin instanceof Float64Array) {
      ox = origin[0]!; oy = origin[1]!; oz = origin[2]!;
    } else {
      ox = origin.x; oy = origin.y; oz = origin.z;
    }
    const lastS = f[1]!;
    const dx = f[2]! - ox, dy = f[3]! - oy, dz = f[4]! - oz;
    const firstRun = lastS !== lastS;
    const cut = firstRun || dx * dx + dy * dy + dz * dz > 576;
    f[2] = ox; f[3] = oy; f[4] = oz;
    this.shore.visible = firstRun || (s > 22200 && s < 31500);
    let travel: number;
    if (cut) travel = speed / 120;
    else {
      const L = this.track.length, half = L * 0.5;
      let ds = s - lastS;
      if (ds > half) ds -= L;
      else if (ds < -half) ds += L;
      travel = .8 * f[0]! + .2 * ds;
    }
    f[0] = travel;
    f[1] = s;
    if (cut || this.face === 0) {
      const px = f[5]! - ox, py = f[6]! - oy, pz = f[7]! - oz;
      if (!cut && px * px + py * py + pz * pz < .25) return;
      const lead = cut ? 0 : travel * 7.5 < 24 ? travel * 7.5 : 24;
      const L = this.track.length;
      let ws = s + lead - RADIUS;
      if (ws < 0) ws += L;
      else if (ws >= L) ws -= L;
      const start = Math.floor(ws), first = this.starts[start]!;
      this.geometry.setDrawRange(first, this.starts[start + 2 * RADIUS]! - first);
      if (cut) {
        this.camera.position.set(ox, oy, oz);
        this.probeCam[0] = ox; this.probeCam[1] = oy; this.probeCam[2] = oz;
        this.camera.renderTarget = this.current;
        this.camera.update(renderer, this.scene);
        this.face = 0;
        this.pendingFace = -1;
        f[5] = ox; f[6] = oy; f[7] = oz;
        const frame = shared.uFrame.value;
        frame[44] = ox; frame[45] = oy; frame[46] = oz;
        shared.uDistrict.value = this.current.texture;
        return;
      }
      const cx = ox + forward.x * lead, cy = oy + forward.y * lead, cz = oz + forward.z * lead;
      this.camera.position.set(cx, cy, cz);
      this.probeCam[0] = cx; this.probeCam[1] = cy; this.probeCam[2] = cz;
      this.camera.updateMatrixWorld();
    }
    if (this.face < 5) {
      this.pendingFace = this.face++;
      return;
    }
    this.pendingFace = -1;
    this.next.texture.mipmapsAutoUpdate = true;
    renderer.setRenderTarget(this.next, 5);
    renderer.render(this.scene, this.camera.children[5] as Camera);
    const old = this.current;
    this.current = this.next;
    this.next = old;
    const cp = this.camera.position;
    f[5] = cp.x; f[6] = cp.y; f[7] = cp.z;
    const frame = shared.uFrame.value;
    frame[44] = cp.x; frame[45] = cp.y; frame[46] = cp.z;
    shared.uDistrict.value = this.current.texture;
    this.face = 0;
  }

  /** Draw a deferred probe face (0..4) while WebGLRenderer's render state is already active. */
  drawPending(renderer: WebGLRenderer): void {
    const face = this.pendingFace;
    if (face < 0) return;
    this.pendingFace = -1;
    const noGroup = null as unknown as Parameters<WebGLRenderer['renderBufferDirect']>[5];
    const cam = this.camera.children[face] as Camera;
    this.next.texture.mipmapsAutoUpdate = false;
    renderer.setRenderTarget(this.next, face);
    renderer.clear();
    if (this.shore.visible) renderer.renderBufferDirect(cam, this.scene, this.shore.geometry, this.shore.material, this.shore, noGroup);
    renderer.renderBufferDirect(cam, this.scene, this.geometry, this.probeMesh.material, this.probeMesh, noGroup);
  }
}
