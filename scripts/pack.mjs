import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const STORED = 'EXT_meshopt_compression', CODEC = 'KHR_meshopt_compression', QUANTIZED = 'KHR_mesh_quantization';
const SHORT = 5122, NORMAL_BITS = 10, STRIDE = 8, LEVEL = 3, VERSION = 1;
const JSON_CHUNK = 0x4e4f534a, BIN_CHUNK = 0x004e4942;
const align = (n) => n + 3 & ~3;

function chunk(type, data, pad) {
  const out = Buffer.alloc(8 + align(data.length), pad);
  out.writeUInt32LE(align(data.length), 0);
  out.writeUInt32LE(type, 4);
  out.set(data, 8);
  return out;
}

const encode = (bytes, count, stride) => MeshoptEncoder.encodeVertexBufferLevel(bytes, count, stride, LEVEL, VERSION);

function decode(packed, { count, byteStride, mode }, filter) {
  const bytes = new Uint8Array(count * byteStride);
  MeshoptDecoder.decodeGltfBuffer(bytes, count, byteStride, packed, mode, filter);
  return bytes;
}

function octahedral(packed, coded) {
  const { count } = coded, xyz = new Float32Array(decode(packed, coded, coded.filter).buffer), xyzw = new Float32Array(count * 4);
  for (let v = 0; v < count; v++) xyzw.set(xyz.subarray(v * 3, v * 3 + 3), v * 4);
  return encode(MeshoptEncoder.encodeFilterOct(xyzw, count, STRIDE, NORMAL_BITS), count, STRIDE);
}

export async function slim(glb) {
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
  const head = glb.readUInt32LE(12), gltf = JSON.parse(glb.toString('utf8', 20, 20 + head)), bin = glb.subarray(28 + head);
  const normals = new Set(gltf.meshes.flatMap(({ primitives }) => primitives.map(({ attributes }) => attributes.NORMAL)));
  const views = new Set([...normals].map((id) => gltf.accessors[id].bufferView));
  for (const id of normals) Object.assign(gltf.accessors[id], { componentType: SHORT, normalized: true });
  const [file, heap] = gltf.buffers, streams = gltf.bufferViews.map((view, i) => {
    const { [STORED]: coded } = view.extensions, stored = bin.subarray(coded.byteOffset, coded.byteOffset + coded.byteLength);
    view.extensions = { [CODEC]: coded };
    if (coded.mode !== 'ATTRIBUTES') return { view, coded, data: stored };
    if (!views.has(i)) return { view, coded, data: encode(decode(stored, coded, 'NONE'), coded.count, coded.byteStride) };
    const data = octahedral(stored, coded);
    Object.assign(coded, { byteStride: STRIDE, filter: 'OCTAHEDRAL' });
    Object.assign(view, { byteStride: STRIDE, byteLength: coded.count * STRIDE });
    return { view, coded, data };
  });
  for (const buffer of gltf.buffers) {
    buffer.byteLength = 0;
    if (buffer.extensions) buffer.extensions = { [CODEC]: buffer.extensions[STORED] };
  }
  const kind = ({ coded }) => `${coded.mode} ${coded.filter}`;
  const body = streams.sort((a, b) => kind(a).localeCompare(kind(b))).map(({ view, coded, data }) => {
    Object.assign(coded, { byteOffset: file.byteLength, byteLength: data.length });
    view.byteOffset = heap.byteLength;
    file.byteLength += align(data.length);
    heap.byteLength += align(view.byteLength);
    return Buffer.concat([data], align(data.length));
  });
  for (const list of [gltf.extensionsUsed, gltf.extensionsRequired]) list.splice(list.indexOf(STORED), 1, CODEC, QUANTIZED);
  const out = Buffer.concat([glb.subarray(0, 12), chunk(JSON_CHUNK, Buffer.from(JSON.stringify(gltf)), 0x20), chunk(BIN_CHUNK, Buffer.concat(body), 0)]);
  out.writeUInt32LE(out.length, 8);
  return out;
}

export const pack = async (glb) => promisify(gzip)(await slim(glb), { level: 9 });

export const packModels = () => ({
  name: 'pack-models',
  apply: 'build',
  async writeBundle({ dir }) {
    const models = join(dir, 'models');
    for (const name of await readdir(models, { recursive: true })) {
      if (name.endsWith('.glb')) await writeFile(join(models, name), await pack(await readFile(join(models, name))));
    }
  },
});
