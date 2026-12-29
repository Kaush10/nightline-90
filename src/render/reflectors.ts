import { MathUtils, Vector3 } from 'three';
import registry from '../../assets/materials.json';
import type { Track } from '../world/track';
import type { Model } from './assets';
import { PROBE_RADIUS as RADIUS, PROBE_STRIDE as STRIDE, type ProbeData } from './sceneData';

type Slice = { s: number; vertices: Float32Array; indices: number[] };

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
    if (!/^(lamp_|halogen|tower_|slab_|podium_|gantry_|sign_large|signal_head|billboard|blade_|skyway_|skybridge|sky_truss|overpass|bridge_|oasis|toll_|tunnel_|wall_|lake_|rail_viaduct|campus_|loft_|midrise)/.test(model.name)) return;
    const faces = reflectingFaces(model);
    if (!faces.length) return;
    // All instances share the same topology. Transform each referenced vertex once,
    // keeping hard edges and UV seams exactly as they are in the original mesh.
    const used = [...new Set(faces)], local = new Uint32Array(model.lod0.getAttribute('position').count);
    used.forEach((j, i) => local[j] = i);
    const indices = faces.map(j => local[j]!);
    const p = model.lod0.getAttribute('position'), mat = model.lod0.getAttribute('aMat'), uv = model.lod0.getAttribute('uv');
    const normal = model.lod0.getAttribute('normal');
    const a = new Vector3(), b = new Vector3(), forward = new Vector3(), right = new Vector3(), end = new Vector3(), up = new Vector3(), point = new Vector3();
    for (const { s, values } of records) {
      const vertices = new Float32Array(used.length * STRIDE);
      a.fromArray(values);
      b.fromArray(values, 4);
      end.fromArray(values, 12);
      forward.subVectors(b, a);
      let i = 0;
      for (const j of used) {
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
        // Only the underside of the Oasis carries slots. Elsewhere on the concrete the same UVs run up the piers.
        const plain = model.name === 'oasis' && registry[mat.getX(j)]!.fx === 'concrete' && normal.getY(j) >= -.9;
        vertices[i + 6] = plain ? 0 : values[7]!;
        i += STRIDE;
      }
      this.slices.push({ s, vertices, indices });
    }
  }

  build(track: Track, lights: readonly { s: number; values: Float32Array; bulb?: number }[]): ProbeData {
    const list = this.slices.sort((a, b) => a.s - b.s);
    const seam = list.filter(({ s }) => s < RADIUS * 2).map(slice => ({ ...slice, s: slice.s + track.length }));
    list.push(...seam);
    const lamps = lights.filter(({ s, bulb }) => s >= 23000 && s <= 30500 && bulb !== undefined);
    const buffer = new Float32Array(list.reduce((n, item) => n + item.vertices.length, lamps.length * 4 * STRIDE));
    const indices = new Uint32Array(list.reduce((n, item) => n + item.indices.length, 0));
    const starts = new Uint32Array(Math.ceil(track.length + 2 * RADIUS) + 1);
    const waterfront: number[] = [];
    let cursor = 0, count = 0, metre = 0;
    for (const { s, vertices, indices: local } of list) {
      while (metre <= s) starts[metre++] = count;
      const base = cursor / STRIDE;
      for (let i = 0; i < local.length; i++) indices[count + i] = base + local[i]!;
      // Shoreline facades remain visible across the water beyond the local light field.
      if (s >= 23000 && s <= 30500) {
        for (let i = 0; i < local.length; i += 3) {
          const fx = registry[vertices[local[i]! * STRIDE + 5]!]!.fx;
          if (fx?.startsWith('facade_')) waterfront.push(indices[count + i]!, indices[count + i + 1]!, indices[count + i + 2]!);
        }
      }
      buffer.set(vertices, cursor);
      cursor += vertices.length;
      count += local.length;
    }
    starts.fill(count, metre);
    // Keep subpixel luminaires visible across the bay. Only the shore index
    // reaches these quads, after the last local draw range.
    for (const { values, bulb } of lamps) {
      const j = cursor / STRIDE;
      waterfront.push(j, j + 1, j + 2, j, j + 2, j + 3);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        buffer.set([values[0]!, values[1]!, values[2]!, x, y, bulb!, 0], cursor);
        cursor += STRIDE;
      }
    }
    return { vertices: buffer, indices, starts, waterfront: Uint32Array.from(waterfront) };
  }
}
