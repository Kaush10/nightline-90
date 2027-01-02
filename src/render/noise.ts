import { rng } from '../sim/rng';

const SIZE = 256;

const xI0 = new Uint16Array(SIZE);
const xI1 = new Uint16Array(SIZE);
const xA = new Float64Array(SIZE);

function addOctave(sum: Float32Array, random: () => number, cells: number, gain: number): void {
  const len = cells * cells, lattice = new Float32Array(len);
  for (let i = 0; i < len; i++) lattice[i] = random();
  const scale = cells / SIZE;
  for (let x = 0; x < SIZE; x++) {
    const u = x * scale, i = Math.floor(u), t = u - i;
    xI0[x] = i % cells;
    xI1[x] = (i + 1) % cells;
    xA[x] = t * t * (3 - 2 * t);
  }
  for (let y = 0; y < SIZE; y++) {
    const v = y * scale, j = Math.floor(v), t = v - j, b = t * t * (3 - 2 * t), b1 = 1 - b;
    const row0 = (j % cells) * cells, row1 = ((j + 1) % cells) * cells, outRow = y * SIZE;
    for (let x = 0; x < SIZE; x++) {
      const i0 = xI0[x]!, i1 = xI1[x]!, a = xA[x]!, a1 = 1 - a;
      const top = lattice[row0 + i0]! * a1 + lattice[row0 + i1]! * a;
      const bottom = lattice[row1 + i0]! * a1 + lattice[row1 + i1]! * a;
      sum[outRow + x] = sum[outRow + x]! + Math.fround(top * b1 + bottom * b) * gain;
    }
  }
}

function stackInto(data: Uint8Array, channel: number, random: () => number, cells: number, octaves: number): void {
  const n = SIZE * SIZE, sum = new Float32Array(n);
  let gain = 1;
  for (let o = 0; o < octaves; o++, gain *= 0.52) addOctave(sum, random, Math.min(SIZE, cells << o), gain);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = sum[i]!;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = hi - lo;
  for (let i = 0; i < n; i++) data[i * 4 + channel] = Math.round(Math.fround((sum[i]! - lo) / span) * 255);
}

export function noiseTexture(): Uint8Array {
  const random = rng(4711);
  const data = new Uint8Array(SIZE * SIZE * 4);
  stackInto(data, 0, random, 4, 6);
  stackInto(data, 1, random, 16, 4);
  stackInto(data, 2, random, 6, 3);
  stackInto(data, 3, random, 128, 2);
  return data;
}

export function aggregateTexture(): Uint8Array {
  const random = rng(363), cells = 96, total = cells * cells * 5, seeds = new Float32Array(total);
  for (let i = 0; i < total; i++) seeds[i] = random();
  const pixels = new Uint8Array(SIZE * SIZE * 4), scale = cells / SIZE;
  for (let y = 0; y < SIZE; y++) {
    const v = y * scale, vj = Math.floor(v), yOff = y * SIZE;
    const j0 = ((vj - 1 + cells) % cells) * cells;
    const j1 = ((vj + cells) % cells) * cells;
    const j2 = ((vj + 1 + cells) % cells) * cells;
    for (let x = 0; x < SIZE; x++) {
      const u = x * scale, ui = Math.floor(u);
      const i0 = (ui - 1 + cells) % cells, i1 = (ui + cells) % cells, i2 = (ui + 1 + cells) % cells;
      let first = 4, second = 4, facet = 0;
      for (let r = 0; r < 3; r++) {
        const j = vj - 1 + r, jr = r === 0 ? j0 : r === 1 ? j1 : j2;
        for (let c = 0; c < 3; c++) {
          const i = ui - 1 + c, id = 5 * (jr + (c === 0 ? i0 : c === 1 ? i1 : i2));
          const dx = i + seeds[id]! - u, dy = j + seeds[id + 1]! - v;
          const distance = dx * dx + dy * dy;
          if (distance < first) {
            second = first;
            first = distance;
            facet = id;
          } else if (distance < second) second = distance;
        }
      }
      const at = (x + yOff) * 4, d = (second - first) * 6, rock = d < 1 ? d : 1;
      pixels[at] = seeds[facet + 2]! * 255;
      pixels[at + 1] = seeds[facet + 3]! * 255;
      pixels[at + 2] = 30 + rock * (65 + 160 * seeds[facet + 4]!);
      pixels[at + 3] = random() * 255;
    }
  }
  return pixels;
}

export function drops(): Uint8Array {
  const n = 768, data = new Uint8Array(n * n * 4), random = rng(97);
  for (let i = 0; i < 5300; i++) {
    const x = random() * n, y = random() * n, r = 1.1 + 6 * random() ** 4, invR = 1 / r;
    const threshold = (random() * .84 + .02 * r) * 255;
    const run = r > 5 && random() < .35 ? r * (2 + random() * 6) : 0;
    const dx = (Math.round(x) - x) * invR;
    const vMin = Math.floor(y - r - run), vMax = y + r, uMin = Math.floor(x - r), uMax = x + r;
    for (let v = vMin; v <= vMax; v++) {
      const b = (v - y) * invR, b2 = b * b;
      const tail = (y - v) * invR;
      const radius = tail > .9 && run ? .22 * (1 - tail * r / run) : 0;
      const vRow = ((v + n) % n) * n;
      for (let u = uMin; u <= uMax; u++) {
        const a = (u - x) * invR;
        const head = 1 - Math.sqrt(a * a + b2);
        const side = radius - Math.abs(a - dx);
        const raw = (head > side ? head : side) * r;
        if (raw <= 0) continue;
        const cover = raw < 1 ? raw : 1;
        const at = (vRow + (u + n) % n) * 4;
        data[at] = 128 + 126 * a;
        data[at + 1] = 128 + 126 * (head > 0 ? b : .12);
        data[at + 2] = 255 * cover;
        data[at + 3] = threshold;
      }
    }
  }
  return data;
}
