import {
  BufferGeometry, type Camera, CubeCamera, HalfFloatType, InterleavedBuffer, InterleavedBufferAttribute, type IUniform,
  LinearMipmapLinearFilter, Scene, Vector3, WebGLCubeRenderTarget, type WebGLRenderer,
} from 'three';
import registry from '../../assets/materials.json';
import type { Track } from '../world/track';
import type { Model } from './assets';
import { materialDefines, materialUniforms, plainMesh, shader, shared } from './shaders';

const RADIUS = 165, STRIDE = 7;
type Slice = { s: number; vertices: Float32Array };

/** Keep the actual lit faces and the large surfaces that can hide them. Small trim
 * and sub-pixel features would cost six vertex transforms each in the cube. */
function reflectingFaces({ lod0: mesh }: Model): number[] {
  const p = mesh.getAttribute('position'), mat = mesh.getAttribute('aMat'), ids = mesh.index!.array;
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), faces = [];
  for (let i = 0; i < ids.length; i += 3) {
    const j = ids[i]!, k = ids[i + 1]!, l = ids[i + 2]!;
    const m = registry[mat.getX(j)]!;
    a.fromBufferAttribute(p, j);
    b.fromBufferAttribute(p, k).sub(a);
    c.fromBufferAttribute(p, l).sub(a);
    const bright = m.emit || m.fx === 'tube' || m.fx === 'signal';
    if (b.cross(c).lengthSq() > (bright ? .001 : 36) || m.fx === 'sign' || m.fx === 'neon') faces.push(j, k, l);
  }
  return faces;
}

/** Batch a district's reflectors into a contiguous range, including the lap seam.
 * Use the same two end frames, UVs, material and seed as the visible instance. */
export class ProbeGeometry {
  private readonly slices: Slice[] = [];

  add(model: Model, records: readonly { s: number; values: Float32Array }[]): void {
    if (!/^(lamp_|halogen|tower_|slab_|podium_|gantry_|sign_large|signal_head|billboard|blade_|skyway_|skybridge|sky_truss|overpass|bridge_|toll_|tunnel_|wall_|lake_|rail_viaduct|campus_|loft_|midrise)/.test(model.name)) return;
    const faces = reflectingFaces(model);
    if (!faces.length) return;
    const p = model.lod0.getAttribute('position'), mat = model.lod0.getAttribute('aMat'), uv = model.lod0.getAttribute('uv');
    const a = new Vector3(), b = new Vector3(), right = new Vector3(), end = new Vector3(), up = new Vector3(), point = new Vector3();
    for (const { s, values } of records) {
      const vertices = new Float32Array(faces.length * STRIDE);
      a.fromArray(values);
      b.fromArray(values, 4);
      end.fromArray(values, 12);
      up.crossVectors(right.fromArray(values, 8), point.subVectors(b, a)).normalize();
      let i = 0;
      for (const j of faces) {
        const t = -p.getZ(j) / model.length;
        right.fromArray(values, 8).lerp(end, Math.min(1, Math.max(t, 0)));
        point.copy(a).lerp(b, t).addScaledVector(right, p.getX(j)).addScaledVector(up, p.getY(j) * values[3]!);
        point.toArray(vertices, i);
        vertices[i + 3] = uv.getX(j);
        vertices[i + 4] = uv.getY(j);
        vertices[i + 5] = mat.getX(j);
        vertices[i + 6] = values[7]!;
        i += STRIDE;
      }
      this.slices.push({ s, vertices });
    }
  }

  build(track: Track, uniforms: Record<string, IUniform>): DistrictProbe {
    const list = this.slices.sort((a, b) => a.s - b.s);
    const seam = list.filter(({ s }) => s < RADIUS * 2).map(({ s, vertices }) => ({ s: s + track.length, vertices }));
    list.push(...seam);
    const buffer = new InterleavedBuffer(new Float32Array(list.reduce((n, item) => n + item.vertices.length, 0)), STRIDE);
    const geometry = new BufferGeometry();
    const starts = new Uint32Array(Math.ceil(track.length + 2 * RADIUS) + 1);
    let cursor = 0, metre = 0;
    for (const { s, vertices } of list) {
      buffer.array.set(vertices, cursor);
      while (metre <= s) starts[metre++] = cursor / STRIDE;
      cursor += vertices.length;
    }
    geometry.setAttribute('position', new InterleavedBufferAttribute(buffer, 3, 0));
    geometry.setAttribute('uv', new InterleavedBufferAttribute(buffer, 2, 3));
    geometry.setAttribute('aSurface', new InterleavedBufferAttribute(buffer, 2, 5));
    starts.fill(cursor / STRIDE, metre);
    return new DistrictProbe(track, geometry, starts, uniforms);
  }
}

/** Depth-tested local radiance. Linear mip levels integrate progressively wider
 * reflection cones. Alpha carries radial distance for parallax and occlusion. */
export class DistrictProbe {
  private readonly scene = new Scene();
  private current = new WebGLCubeRenderTarget(128, {
    type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter,
  });
  private next = this.current.clone();
  private readonly camera = new CubeCamera(.15, 320, this.current);
  private face = 0;
  private ready = false;

  constructor(private readonly track: Track, private readonly geometry: BufferGeometry, private readonly starts: Uint32Array, uniforms: Record<string, IUniform>) {
    this.scene.add(plainMesh(geometry, shader({
      vert: 'probe', defines: materialDefines, uniforms: { ...materialUniforms, ...uniforms, uProbe: { value: this.camera.position } }, doubleSided: true,
    }), 0));
  }

  /** A cut needs all directions immediately. On the road, integrate one face
   * per frame from one fixed origin, swapping only when all mips are ready. */
  capture(renderer: WebGLRenderer, s: number, origin: Vector3, forward: Vector3, speed: number): void {
    const gap = shared.uProbe.value.distanceToSquared(origin);
    const cut = !this.ready || gap > 24 ** 2;
    if (cut || this.face === 0) {
      if (!cut && gap < .25) return;
      const start = Math.floor(this.track.wrap(s - RADIUS)), first = this.starts[start]!;
      this.geometry.setDrawRange(first, this.starts[start + 2 * RADIUS]! - first);
      this.camera.position.copy(origin);
      if (cut) {
        this.camera.renderTarget = this.current;
        this.camera.update(renderer, this.scene);
        this.ready = true;
        this.face = 0;
        shared.uProbe.value.copy(origin);
        shared.uDistrict.value = this.current.texture;
        return;
      }
      this.camera.position.addScaledVector(forward, speed * .05);
      this.camera.updateMatrixWorld();
    }
    this.next.texture.mipmapsAutoUpdate = this.face === 5;
    renderer.setRenderTarget(this.next, this.face);
    renderer.render(this.scene, this.camera.children[this.face] as Camera);
    if (++this.face === 6) {
      const old = this.current;
      this.current = this.next;
      this.next = old;
      shared.uProbe.value.copy(this.camera.position);
      shared.uDistrict.value = this.current.texture;
      this.face = 0;
    }
  }
}
