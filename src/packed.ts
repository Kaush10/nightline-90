import { type GLTF, GLTFLoader as Loader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export async function unpack(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const [first, second] = new Uint8Array(bytes, 0, 2);
  if (first !== 0x1f || second !== 0x8b) return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

export class GLTFLoader extends Loader {
  override async loadAsync(url: string): Promise<GLTF> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url.split('/').at(-1)} answered ${response.status}`);
    return this.parseAsync(await unpack(await response.arrayBuffer()), '');
  }
}
