import { BufferAttribute, BufferGeometry, Matrix4, Mesh, Vector3, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { materialIndex } from './materials';
import type { Emitter, Model, Part } from './assets';

/** Fold every primitive under a node into one geometry that carries its material as a vertex attribute. */
function merge(node: Object3D): BufferGeometry | null {
  const meshes: Mesh[] = [];
  node.traverse((o) => { if (o instanceof Mesh) meshes.push(o); });
  if (!meshes.length) return null;
  node.updateMatrixWorld(true);
  const toNode = node.matrixWorld.clone().invert();
  let vertices = 0, indices = 0;
  for (const { geometry } of meshes) {
    vertices += geometry.getAttribute('position').count;
    indices += geometry.index!.count;
  }
  const position = new Float32Array(vertices * 3), normal = new Int8Array(vertices * 4);
  const uv = new Float32Array(vertices * 2), mat = new Uint8Array(vertices);
  const index = vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
  const v = new Vector3(), m = new Matrix4();
  let base = 0, cursor = 0;
  for (const mesh of meshes) {
    const { geometry } = mesh;
    const name = (mesh.material as { name: string }).name;
    const id = materialIndex.get(name);
    if (id === undefined) throw new Error(`Model ${node.name} uses unknown material "${name}"`);
    m.multiplyMatrices(toNode, mesh.matrixWorld);
    const p = geometry.getAttribute('position'), n = geometry.getAttribute('normal'), t = geometry.getAttribute('uv');
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m).toArray(position, (base + i) * 3);
      v.fromBufferAttribute(n, i).transformDirection(m).multiplyScalar(127);
      const at = base + i;
      normal[at * 4] = Math.round(v.x);
      normal[at * 4 + 1] = Math.round(v.y);
      normal[at * 4 + 2] = Math.round(v.z);
      /* glTF counts v from the top of an image. Blender and our shaders count from the bottom. */
      if (t) {
        uv[at * 2] = t.getX(i);
        uv[at * 2 + 1] = 1 - t.getY(i);
      }
      mat[at] = id;
    }
    const source = geometry.index!;
    for (let i = 0; i < source.count; i++) index[cursor++] = source.getX(i) + base;
    base += p.count;
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(position, 3));
  out.setAttribute('normal', new BufferAttribute(normal, 4, true));
  out.setAttribute('uv', new BufferAttribute(uv, 2));
  out.setAttribute('aMat', new BufferAttribute(mat, 1));
  out.setIndex(new BufferAttribute(index, 1));
  return out;
}

/** Neighbouring lamps of one kind read as a single glow, so a flood ring costs one light, not eight. */
function cluster(raw: Emitter[]): Emitter[] {
  const out: Emitter[] = [];
  for (const e of raw) {
    const i = out.findIndex((o) => o.kind === e.kind && Math.hypot(o.right - e.right, o.up - e.up, o.fwd - e.fwd) < (e.kind === 'sodium' || e.kind === 'led' ? 3 : 0.45));
    const o = out[i];
    if (!o) {
      out.push(e);
      continue;
    }
    const n = o.count + 1, mix = (a: number, b: number) => (a * o.count + b) / n;
    out[i] = { ...o, count: n, right: mix(o.right, e.right), up: mix(o.up, e.up), fwd: mix(o.fwd, e.fwd) };
  }
  return out;
}

function toModel(root: Object3D): Model {
  root.position.set(0, 0, 0);
  root.updateMatrixWorld(true);
  const raw: Emitter[] = [];
  const parts = new Map<string, Part>();
  let lod0: BufferGeometry | null = null, lod1: BufferGeometry | null = null;
  for (const child of root.children) {
    // Blender numbers the second object of a name, and every car has its own `steering`.
    const name = child.name.replace(/\d{3}$/, '');
    const emitter = /^emit_([a-z]+(?:_[lr])?)/.exec(child.name);
    if (emitter) {
      const f = child.userData.facing as [number, number, number] | undefined;
      raw.push({
        kind: emitter[1]!, right: child.position.x, up: child.position.y, fwd: -child.position.z,
        count: 1, facing: f ? { right: f[0], fwd: -f[2] } : null,
      });
    } else if (child.name.endsWith('_LOD0')) lod0 = merge(child);
    else if (child.name.endsWith('_LOD1')) lod1 = merge(child);
    else parts.set(name, { geometry: merge(child), matrix: child.matrix.clone(), extras: child.userData });
  }
  if (!lod0) throw new Error(`Model ${root.name} has no LOD0`);
  return { name: root.name, lod0, lod1, length: (root.userData.length as number | undefined) ?? 1, emitters: cluster(raw), parts };
}

/** Load one kit. A missing or broken file rejects, and the boot screen reports it. */
export async function loadKit(url: string): Promise<ReadonlyMap<string, Model>> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.loadAsync(url);
  const roots = [...scene.children];
  return new Map(roots.map((root) => [root.name, toModel(root)]));
}
