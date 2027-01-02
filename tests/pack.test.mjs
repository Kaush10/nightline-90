import { globSync, readFileSync } from 'node:fs';
import { Mesh } from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { afterEach, expect, it, vi } from 'vitest';
import { pack } from '../scripts/pack.mjs';
import { GLTFLoader, unpack } from '../src/packed';

const KITS = globSync('**/*.glb', { cwd: 'public/models' }).sort();
const source = (kit) => readFileSync(`public/models/${kit}`);
const STEPS = 127;

async function load(bytes) {
  vi.stubGlobal('fetch', async () => new Response(bytes));
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('kit.glb');
  const meshes = [];
  scene.traverse((node) => { if (node instanceof Mesh) meshes.push(node); });
  return meshes;
}

afterEach(() => vi.unstubAllGlobals());

it.each(KITS)('packs %s to under half its size with every mesh where it was and no normal more than one step off once the game has rounded it', async (kit) => {
  const raw = source(kit), packed = await pack(raw);
  expect(packed.length).toBeLessThan(raw.length / 2);
  const [before, after] = [await load(raw), await load(packed)];
  expect(after.map(({ name }) => name)).toEqual(before.map(({ name }) => name));
  let worst = 0;
  before.forEach(({ geometry: a }, i) => {
    const b = after[i].geometry, from = a.getAttribute('normal'), to = b.getAttribute('normal');
    expect(Buffer.compare(Buffer.from(a.index.array.buffer), Buffer.from(b.index.array.buffer))).toBe(0);
    for (const name of ['position', 'uv']) if (a.getAttribute(name)) expect(Buffer.compare(Buffer.from(a.getAttribute(name).array.buffer), Buffer.from(b.getAttribute(name).array.buffer)), name).toBe(0);
    for (let v = 0; v < from.count; v++) {
      for (const axis of ['getX', 'getY', 'getZ']) worst = Math.max(worst, Math.abs(Math.round(from[axis](v) * STEPS) - Math.round(to[axis](v) * STEPS)));
    }
  });
  expect(worst).toBeLessThanOrEqual(1);
});

it('leaves a model that is not packed alone, for the dev server and for a host that unpacks it first', async () => {
  const raw = new Uint8Array([0x67, 0x6c, 0x54, 0x46]).buffer;
  expect(await unpack(raw)).toBe(raw);
});

it('says which model is missing', async () => {
  vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
  await expect(new GLTFLoader().loadAsync('/embed/models/cars/gt90.glb')).rejects.toThrow('gt90.glb answered 404');
});
