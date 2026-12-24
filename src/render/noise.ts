import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType } from 'three';
import { rng } from '../sim/rng';

const SIZE = 256;

/** One octave of tiling value noise. */
function octave(random: () => number, cells: number): Float32Array {
  const lattice = Float32Array.from({ length: cells * cells }, random);
  const out = new Float32Array(SIZE * SIZE);
  const ease = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = (x / SIZE) * cells, v = (y / SIZE) * cells;
      const i = Math.floor(u), j = Math.floor(v), a = ease(u - i), b = ease(v - j);
      const at = (p: number, q: number) => lattice[(q % cells) * cells + (p % cells)]!;
      const top = at(i, j) * (1 - a) + at(i + 1, j) * a, bottom = at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a;
      out[y * SIZE + x] = top * (1 - b) + bottom * b;
    }
  }
  return out;
}

function stack(random: () => number, cells: number, octaves: number): Float32Array {
  const sum = new Float32Array(SIZE * SIZE);
  let gain = 1;
  for (let o = 0; o < octaves; o++, gain *= 0.52) {
    const layer = octave(random, Math.min(SIZE, cells << o));
    for (let i = 0; i < sum.length; i++) sum[i]! += layer[i]! * gain;
  }
  let lo = Infinity, hi = -Infinity;
  for (const v of sum) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  return sum.map((v) => (v - lo) / (hi - lo));
}

/** Tiling detail shared by the road, sky, facades and spray: soft, medium and blotchy noise plus grain. */
export function noiseTexture(): DataTexture {
  const random = rng(4711);
  const channels = [stack(random, 4, 6), stack(random, 16, 4), stack(random, 6, 3), stack(random, 128, 2)];
  const data = new Uint8Array(SIZE * SIZE * 4);
  channels.forEach((channel, c) => channel.forEach((v, i) => { data[i * 4 + c] = Math.round(v * 255); }));
  return tile(data);
}

function tile(data: Uint8Array): DataTexture {
  const texture = new DataTexture(data, SIZE, SIZE, RGBAFormat, UnsignedByteType);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/** A 1.28 metre asphalt sample. Each crushed stone has a facet normal,
 * mineral value and a dark bitumen gap at the boundary with its neighbour. */
export function aggregateTexture(): DataTexture {
  const random = rng(363), cells = 96, seeds = Float32Array.from({ length: cells * cells * 5 }, random);
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const u = x * cells / SIZE, v = y * cells / SIZE;
    let first = 4, second = 4, facet = 0;
    for (let j = Math.floor(v) - 1; j <= Math.floor(v) + 1; j++) {
      for (let i = Math.floor(u) - 1; i <= Math.floor(u) + 1; i++) {
        const id = 5 * ((j + cells) % cells * cells + (i + cells) % cells);
        const distance = (i + seeds[id]! - u) ** 2 + (j + seeds[id + 1]! - v) ** 2;
        if (distance < first) {
          second = first;
          first = distance;
          facet = id;
        } else second = Math.min(second, distance);
      }
    }
    const at = (x + y * SIZE) * 4, rock = Math.min(1, (second - first) * 6);
    pixels[at] = seeds[facet + 2]! * 255;
    pixels[at + 1] = seeds[facet + 3]! * 255;
    pixels[at + 2] = 30 + rock * (65 + 160 * seeds[facet + 4]!);
    pixels[at + 3] = random() * 255;
  }
  return tile(pixels);
}
