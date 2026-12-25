import {
  BufferGeometry, type Camera, CubeCamera, HalfFloatType, InterleavedBuffer, InterleavedBufferAttribute, type IUniform,
  LinearMipmapLinearFilter, MathUtils, type Mesh, Scene, Vector3, WebGLCubeRenderTarget, type WebGLRenderer,
} from 'three';
import registry from '../../assets/materials.json';
import type { Track } from '../world/track';
import type { Model } from './assets';
import { handOver, materialDefines, materialUniforms, plainMesh, shader, shared } from './shaders';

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
    const a = new Vector3(), b = new Vector3(), forward = new Vector3(), right = new Vector3(), end = new Vector3(), up = new Vector3(), point = new Vector3();
    for (const { s, values } of records) {
      const vertices = new Float32Array(faces.length * STRIDE);
      a.fromArray(values);
      b.fromArray(values, 4);
      end.fromArray(values, 12);
      forward.subVectors(b, a);
      let i = 0;
      for (const j of faces) {
        const t = -p.getZ(j) / model.length;
        right.fromArray(values, 8).lerp(end, Math.min(1, Math.max(t, 0)));
        up.crossVectors(right, forward).normalize();
        let y = p.getY(j);
        if (model.name === 'sky_truss') {
          const span = (Math.floor(values[7]!) + t) / 14 - 1;
          y += MathUtils.smoothstep(y, 13.1, 14.3) * 7 * (1 - span * span);
        }
        point.copy(a).lerp(b, t).addScaledVector(right, p.getX(j)).addScaledVector(up, y * values[3]!);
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

  build(track: Track, uniforms: Record<string, IUniform>, lights: readonly { s: number; values: Float32Array; bulb?: number }[]): DistrictProbe {
    const list = this.slices.sort((a, b) => a.s - b.s);
    const seam = list.filter(({ s }) => s < RADIUS * 2).map(({ s, vertices }) => ({ s: s + track.length, vertices }));
    list.push(...seam);
    const lamps = lights.filter(({ s, bulb }) => s >= 23000 && s <= 30500 && bulb !== undefined);
    const buffer = new InterleavedBuffer(new Float32Array(list.reduce((n, item) => n + item.vertices.length, lamps.length * 4 * STRIDE)), STRIDE);
    const geometry = new BufferGeometry();
    const starts = new Uint32Array(Math.ceil(track.length + 2 * RADIUS) + 1);
    const waterfront: number[] = [];
    let cursor = 0, metre = 0;
    for (const { s, vertices } of list) {
      // Index just the shoreline facades into the same vertex store.
      // These blocks remain visible in the water beyond the local light field.
      if (s >= 23000 && s <= 30500) {
        for (let i = 0; i < vertices.length; i += 3 * STRIDE) {
          const fx = registry[vertices[i + 5]!]!.fx;
          if (!fx?.startsWith('facade_')) continue;
          const j = (cursor + i) / STRIDE;
          waterfront.push(j, j + 1, j + 2);
        }
      }
      buffer.array.set(vertices, cursor);
      while (metre <= s) starts[metre++] = cursor / STRIDE;
      cursor += vertices.length;
    }
    geometry.setAttribute('position', new InterleavedBufferAttribute(buffer, 3, 0));
    geometry.setAttribute('uv', new InterleavedBufferAttribute(buffer, 2, 3));
    geometry.setAttribute('aSurface', new InterleavedBufferAttribute(buffer, 2, 5));
    starts.fill(cursor / STRIDE, metre);
    // Keep subpixel luminaires visible across the bay. Only the shore index
    // reaches these quads, after the last local draw range.
    for (const { values, bulb } of lamps) {
      const j = cursor / STRIDE;
      waterfront.push(j, j + 1, j + 2, j, j + 2, j + 3);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        buffer.array.set([values[0]!, values[1]!, values[2]!, x, y, bulb!, 0], cursor);
        cursor += STRIDE;
      }
    }
    const shore = new BufferGeometry();
    shore.setAttribute('position', geometry.getAttribute('position'));
    shore.setAttribute('uv', geometry.getAttribute('uv'));
    shore.setAttribute('aMat', new InterleavedBufferAttribute(buffer, 1, 5));
    shore.setIndex(waterfront);
    handOver(buffer);
    return new DistrictProbe(track, geometry, starts, uniforms, shore);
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
  private readonly camera = new CubeCamera(.15, 1350, this.current);
  private readonly shore: Mesh;
  private face = 0;
  private lastS: number | undefined;
  private travel = 0;

  constructor(private readonly track: Track, private readonly geometry: BufferGeometry, private readonly starts: Uint32Array, uniforms: Record<string, IUniform>, shore: BufferGeometry) {
    this.shore = plainMesh(shore, shader({
      vert: 'skyline', defines: { ...materialDefines, SHORE: 1 }, doubleSided: true,
      uniforms: { ...materialUniforms, uCam: { value: this.camera.position } },
    }), -1);
    this.scene.add(this.shore);
    this.scene.add(plainMesh(geometry, shader({
      vert: 'probe', defines: materialDefines, uniforms: { ...materialUniforms, ...uniforms, uOrigin: { value: this.camera.position } }, doubleSided: true,
    }), 0));
  }

  /** A cut needs all directions immediately. On the road, integrate one face
   * per frame from one fixed origin, swapping only when all mips are ready. */
  capture(renderer: WebGLRenderer, s: number, origin: Vector3, forward: Vector3, speed: number): void {
    const gap = shared.uProbe.value.distanceToSquared(origin);
    const cut = this.lastS === undefined || gap > 24 ** 2;
    // Include the far bank in the initial shader warm-up.
    this.shore.visible = this.lastS === undefined || (s > 22200 && s < 31500);
    // Five more frames to complete this cube, then another 2.5 to its
    // midpoint of use. Measure actual travel so the lead follows frame rate.
    this.travel = cut ? speed / 120 : .8 * this.travel + .2 * this.track.delta(this.lastS!, s);
    this.lastS = s;
    if (cut || this.face === 0) {
      if (!cut && gap < .25) return;
      const lead = cut ? 0 : Math.min(16, this.travel * 7.5);
      const start = Math.floor(this.track.wrap(s + lead - RADIUS)), first = this.starts[start]!;
      this.geometry.setDrawRange(first, this.starts[start + 2 * RADIUS]! - first);
      this.camera.position.copy(origin);
      if (cut) {
        this.camera.renderTarget = this.current;
        this.camera.update(renderer, this.scene);
        this.face = 0;
        shared.uProbe.value.copy(origin).toArray(shared.uFrame.value, 44);
        shared.uDistrict.value = this.current.texture;
        return;
      }
      this.camera.position.addScaledVector(forward, lead);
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
