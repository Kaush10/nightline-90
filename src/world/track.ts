import { ELEVATION, LEGS, SECTIONS, type Leg, type Section } from './corridor';
import { onRamp, peelOff, raiseDeck, upperDeck } from './fork';

/** Orthonormal road frame at one point of the centreline, plus what the driver feels there. */
export interface Frame {
  /** Wrapped distance and lateral offset of the sample. */
  s: number; d: number;
  px: number; py: number; pz: number;
  /** forward */
  fx: number; fy: number; fz: number;
  /** right */
  rx: number; ry: number; rz: number;
  /** up */
  ux: number; uy: number; uz: number;
  /** curvature in 1/m, positive to the right */
  kappa: number;
  /** sine of the climb angle */
  grade: number;
  /** superelevation in radians, positive when the right side is lower */
  bank: number;
  /** metres of pavement along d = 0 for each metre of s. 1 except on the ramp, which takes a longer way round */
  run: number;
}

export const enum Fr { S, D, Px, Py, Pz, Fx, Fy, Fz, Rx, Ry, Rz, Ux, Uy, Uz, Kappa, Grade, Bank, Run, Count }

export class FrameData implements Frame {
  readonly f = new Float64Array(Fr.Count);
  constructor() {
    this.f[Fr.Fz] = -1;
    this.f[Fr.Rx] = 1;
    this.f[Fr.Uy] = 1;
    this.f[Fr.Run] = 1;
  }
  get s() { return this.f[Fr.S]!; } set s(v: number) { this.f[Fr.S] = v; }
  get d() { return this.f[Fr.D]!; } set d(v: number) { this.f[Fr.D] = v; }
  get px() { return this.f[Fr.Px]!; } set px(v: number) { this.f[Fr.Px] = v; }
  get py() { return this.f[Fr.Py]!; } set py(v: number) { this.f[Fr.Py] = v; }
  get pz() { return this.f[Fr.Pz]!; } set pz(v: number) { this.f[Fr.Pz] = v; }
  get fx() { return this.f[Fr.Fx]!; } set fx(v: number) { this.f[Fr.Fx] = v; }
  get fy() { return this.f[Fr.Fy]!; } set fy(v: number) { this.f[Fr.Fy] = v; }
  get fz() { return this.f[Fr.Fz]!; } set fz(v: number) { this.f[Fr.Fz] = v; }
  get rx() { return this.f[Fr.Rx]!; } set rx(v: number) { this.f[Fr.Rx] = v; }
  get ry() { return this.f[Fr.Ry]!; } set ry(v: number) { this.f[Fr.Ry] = v; }
  get rz() { return this.f[Fr.Rz]!; } set rz(v: number) { this.f[Fr.Rz] = v; }
  get ux() { return this.f[Fr.Ux]!; } set ux(v: number) { this.f[Fr.Ux] = v; }
  get uy() { return this.f[Fr.Uy]!; } set uy(v: number) { this.f[Fr.Uy] = v; }
  get uz() { return this.f[Fr.Uz]!; } set uz(v: number) { this.f[Fr.Uz] = v; }
  get kappa() { return this.f[Fr.Kappa]!; } set kappa(v: number) { this.f[Fr.Kappa] = v; }
  get grade() { return this.f[Fr.Grade]!; } set grade(v: number) { this.f[Fr.Grade] = v; }
  get bank() { return this.f[Fr.Bank]!; } set bank(v: number) { this.f[Fr.Bank] = v; }
  get run() { return this.f[Fr.Run]!; } set run(v: number) { this.f[Fr.Run] = v; }
}

export const makeFrame = (): FrameData => new FrameData();

const STRIDE = 15;
const SPACING = 2;
const CONTROL_SPACING = 120;
const MAX_BANK = (7.5 * Math.PI) / 180;
const G = 9.81;

function elevationAt(s: number, length: number): number {
  const n = ELEVATION.length;
  for (let i = n - 1; i >= 0; i--) {
    const [s0, y0] = ELEVATION[i]!;
    if (s < s0) continue;
    const [s1, y1] = i + 1 < n ? ELEVATION[i + 1]! : [length, ELEVATION[0]![1]];
    return y0 + (y1 - y0) * (0.5 - 0.5 * Math.cos((Math.PI * (s - s0)) / (s1 - s0)));
  }
  return ELEVATION[0]![1];
}

/** Control polygon: walk the legs, then spread the small closing error evenly along the loop. */
function controlPoints(legs: readonly Leg[]): Float64Array {
  const length = legs.reduce((sum, l) => sum + l.len, 0);
  const count = Math.round(length / CONTROL_SPACING);
  const step = length / count;
  const points = new Float64Array(count * 3);
  let x = 0, z = 0, heading = 0, travelled = 0, next = 0;
  const ds = 0.5;
  for (const { len, turn } of legs) {
    const rate = (turn * Math.PI) / 180 / len;
    for (let u = 0; u < len; u += ds) {
      if (next < count && travelled >= next * step) {
        points.set([x, elevationAt(travelled, length), z], next * 3);
        next++;
      }
      const du = Math.min(ds, len - u);
      heading += rate * du;
      x += Math.sin(heading) * du;
      z -= Math.cos(heading) * du;
      travelled += du;
    }
  }
  for (let i = 0; i < count; i++) {
    points[i * 3]! -= (x * i) / count;
    points[i * 3 + 2]! -= (z * i) / count;
  }
  return points;
}

export interface TrackTable {
  length: number;
  data: Float32Array;
  median: Float32Array;
}

/** Closed uniform cubic B-spline (C2 everywhere, seam included) resampled at even arc length. */
export class Track {
  readonly length: number;
  readonly count: number;
  readonly spacing: number;
  private readonly data: Float32Array;
  private readonly median: Float32Array;

  /** Transfer the sampled loop with the scenery built against it. */
  get table(): TrackTable {
    return { length: this.length, data: this.data, median: this.median };
  }

  constructor(source: readonly Leg[] | TrackTable = LEGS) {
    if ('data' in source) {
      this.length = source.length;
      this.data = source.data;
      this.median = source.median;
      this.count = this.data.length / STRIDE;
      this.spacing = this.length / this.count;
      return;
    }
    const control = controlPoints(source);
    const n = control.length / 3;
    const sub = 240;
    const dense = new Float64Array(n * sub * 3 + 3);
    const arc = new Float64Array(n * sub + 1);
    for (let i = 0; i <= n * sub; i++) {
      const seg = Math.floor(i / sub), t = i / sub - seg, t2 = t * t, t3 = t2 * t;
      const w0 = (1 - 3 * t + 3 * t2 - t3) / 6, w1 = (4 - 6 * t2 + 3 * t3) / 6;
      const w2 = (1 + 3 * t + 3 * t2 - 3 * t3) / 6, w3 = t3 / 6;
      for (let c = 0; c < 3; c++) {
        const at = (k: number) => control[((seg + k + n) % n) * 3 + c]!;
        dense[i * 3 + c] = w0 * at(-1) + w1 * at(0) + w2 * at(1) + w3 * at(2);
      }
      if (i > 0) {
        arc[i] = arc[i - 1]! + Math.hypot(
          dense[i * 3]! - dense[i * 3 - 3]!, dense[i * 3 + 1]! - dense[i * 3 - 2]!, dense[i * 3 + 2]! - dense[i * 3 - 1]!,
        );
      }
    }
    this.length = arc[n * sub]!;
    const section = makeSection();
    this.median = new Float32Array(Math.ceil(this.length) + 1);
    for (let s = 0; s < this.median.length; s++) {
      sectionAt(s, section);
      this.median[s] = -section.shoulderL - section.median / 2;
    }
    this.count = Math.round(this.length / SPACING);
    this.spacing = this.length / this.count;

    const N = this.count;
    const pos = new Float64Array(N * 3);
    for (let i = 0, j = 0; i < N; i++) {
      const target = i * this.spacing;
      while (arc[j + 1]! < target) j++;
      const t = (target - arc[j]!) / (arc[j + 1]! - arc[j]!);
      for (let c = 0; c < 3; c++) pos[i * 3 + c] = dense[j * 3 + c]! + (dense[j * 3 + 3 + c]! - dense[j * 3 + c]!) * t;
    }

    const wrap = (i: number) => ((i % N) + N) % N;
    const heading = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const a = wrap(i - 1) * 3, b = wrap(i + 1) * 3;
      heading[i] = Math.atan2(pos[b]! - pos[a]!, pos[a + 2]! - pos[b + 2]!);
    }
    const raw = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const dh = heading[wrap(i + 1)]! - heading[wrap(i - 1)]!;
      raw[i] = Math.atan2(Math.sin(dh), Math.cos(dh)) / (2 * this.spacing);
    }
    const kappa = blur(raw, 8);
    const bank = blur(raw.map((k) => Math.max(-MAX_BANK, Math.min(MAX_BANK, Math.atan((k * 36 * 36) / G) * 0.55))), 30);

    this.data = new Float32Array(N * STRIDE);
    for (let i = 0; i < N; i++) {
      const a = wrap(i - 1) * 3, b = wrap(i + 1) * 3;
      let fx = pos[b]! - pos[a]!, fy = pos[b + 1]! - pos[a + 1]!, fz = pos[b + 2]! - pos[a + 2]!;
      const fl = Math.hypot(fx, fy, fz);
      fx /= fl; fy /= fl; fz /= fl;
      const flat = Math.hypot(fx, fz);
      const hx = -fz / flat, hz = fx / flat;
      const vx = -hz * fy, vy = hz * fx - hx * fz, vz = hx * fy;
      const cb = Math.cos(bank[i]!), sb = Math.sin(bank[i]!);
      this.data.set([
        pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!, fx, fy, fz,
        hx * cb - vx * sb, -vy * sb, hz * cb - vz * sb,
        vx * cb + hx * sb, vy * cb, vz * cb + hz * sb,
        kappa[i]!, fy, bank[i]!,
      ], i * STRIDE);
    }
  }

  /** Signed centre of the median at a wrapped distance. Trains and opposing lanes share this profile. */
  medianAt(s: number): number {
    const j = Math.floor(s), d = this.median[j]!;
    return d + (this.median[j + 1]! - d) * (s - j);
  }

  wrap(s: number): number {
    if (s >= 0 && s < this.length) return s;
    const r = s % this.length;
    return r < 0 ? r + this.length : r;
  }

  /** Signed shortest distance from a to b along the loop. */
  delta(a: number, b: number): number {
    const half = this.length / 2;
    let r = b - a;
    if (r > this.length || r < -this.length) r %= this.length;
    if (r > half) r -= this.length;
    else if (r < -half) r += this.length;
    return r;
  }

  sample<T extends Frame>(s: number, out: T): T {
    return this.sampleAt(s, 0, out);
  }

  /** The frame under road coordinates (s, d), including either branch of a split. */
  sampleAt<T extends Frame>(s: number, d: number, out: T): T {
    const f = (out as unknown as FrameData).f;
    f[Fr.S] = this.wrap(s);
    f[Fr.D] = d;
    return this.resolve(out);
  }

  /** Traffic already has wrapped coordinates. Keep them in the same record as the basis. */
  resolve<T extends Frame>(out: T): T {
    const f = (out as unknown as FrameData).f;
    const s = f[Fr.S]!, d = f[Fr.D]!;
    const u = s / this.spacing;
    const i = Math.floor(u), t = u - i;
    const a = (i % this.count) * STRIDE, b = ((i + 1) % this.count) * STRIDE;
    const D = this.data;
    f[Fr.Px] = D[a]! + (D[b]! - D[a]!) * t;
    f[Fr.Py] = D[a + 1]! + (D[b + 1]! - D[a + 1]!) * t;
    f[Fr.Pz] = D[a + 2]! + (D[b + 2]! - D[a + 2]!) * t;
    f[Fr.Fx] = D[a + 3]! + (D[b + 3]! - D[a + 3]!) * t;
    f[Fr.Fy] = D[a + 4]! + (D[b + 4]! - D[a + 4]!) * t;
    f[Fr.Fz] = D[a + 5]! + (D[b + 5]! - D[a + 5]!) * t;
    f[Fr.Rx] = D[a + 6]! + (D[b + 6]! - D[a + 6]!) * t;
    f[Fr.Ry] = D[a + 7]! + (D[b + 7]! - D[a + 7]!) * t;
    f[Fr.Rz] = D[a + 8]! + (D[b + 8]! - D[a + 8]!) * t;
    f[Fr.Ux] = D[a + 9]! + (D[b + 9]! - D[a + 9]!) * t;
    f[Fr.Uy] = D[a + 10]! + (D[b + 10]! - D[a + 10]!) * t;
    f[Fr.Uz] = D[a + 11]! + (D[b + 11]! - D[a + 11]!) * t;
    f[Fr.Kappa] = D[a + 12]! + (D[b + 12]! - D[a + 12]!) * t;
    f[Fr.Grade] = D[a + 13]! + (D[b + 13]! - D[a + 13]!) * t;
    f[Fr.Bank] = D[a + 14]! + (D[b + 14]! - D[a + 14]!) * t;
    f[Fr.Run] = 1;
    if (onRamp(s, d)) peelOff(s, out);
    else if (upperDeck(s, d)) raiseDeck(s, out);
    return out;
  }
}

/** Gaussian smoothing of a periodic signal, sigma in samples. */
function blur(signal: Float64Array, sigma: number): Float64Array {
  const reach = Math.ceil(sigma * 3), n = signal.length;
  const weights = Array.from({ length: reach * 2 + 1 }, (_, k) => Math.exp(-((k - reach) ** 2) / (2 * sigma * sigma)));
  const sum = weights.reduce((a, b) => a + b);
  return signal.map((_, i) => {
    let v = 0;
    for (let k = -reach; k <= reach; k++) v += signal[(i + k + n) % n]! * weights[k + reach]!;
    return v / sum;
  });
}

export const enum Sec { Lanes, ShoulderL, ShoulderR, Median, Oncoming, Trench, Raised, Count }

export class SectionData implements Section {
  readonly f = new Float64Array(Sec.Count);
  get lanes() { return this.f[Sec.Lanes]!; } set lanes(v: number) { this.f[Sec.Lanes] = v; }
  get shoulderL() { return this.f[Sec.ShoulderL]!; } set shoulderL(v: number) { this.f[Sec.ShoulderL] = v; }
  get shoulderR() { return this.f[Sec.ShoulderR]!; } set shoulderR(v: number) { this.f[Sec.ShoulderR] = v; }
  get median() { return this.f[Sec.Median]!; } set median(v: number) { this.f[Sec.Median] = v; }
  get oncoming() { return this.f[Sec.Oncoming]!; } set oncoming(v: number) { this.f[Sec.Oncoming] = v; }
  get trench() { return this.f[Sec.Trench]!; } set trench(v: number) { this.f[Sec.Trench] = v; }
  get raised() { return this.f[Sec.Raised]!; } set raised(v: number) { this.f[Sec.Raised] = v; }
}

export const makeSection = (): SectionData => new SectionData();

const SECTION_STRIDE = 9;
const SECTION_COUNT = SECTIONS.length;
const SECTION_DATA = new Float64Array(SECTION_COUNT * SECTION_STRIDE);
for (let i = 0; i < SECTION_COUNT; i++) {
  const k = SECTIONS[i]!, o = i * SECTION_STRIDE;
  SECTION_DATA[o] = k.at;
  SECTION_DATA[o + 1] = k.over;
  SECTION_DATA[o + 2] = k.lanes;
  SECTION_DATA[o + 3] = k.shoulderL;
  SECTION_DATA[o + 4] = k.shoulderR;
  SECTION_DATA[o + 5] = k.median;
  SECTION_DATA[o + 6] = k.oncoming;
  SECTION_DATA[o + 7] = k.trench;
  SECTION_DATA[o + 8] = k.raised;
}

/** Cross-section at s (already wrapped to the loop). */
export function sectionAt<T extends Section>(s: number, out: T): T {
  let i = SECTION_COUNT - 1;
  while (i > 0 && SECTION_DATA[i * SECTION_STRIDE]! > s) i--;
  const ko = i * SECTION_STRIDE, po = (i ? i - 1 : SECTION_COUNT - 1) * SECTION_STRIDE;
  const at = SECTION_DATA[ko]!, over = SECTION_DATA[ko + 1]!;
  let t = 1;
  if (s < at + over) {
    const u = (s - at) / over;
    t = u * u * u * (u * (u * 6 - 15) + 10);
  }
  const f = (out as unknown as SectionData).f;
  const p2 = SECTION_DATA[po + 2]!, p3 = SECTION_DATA[po + 3]!, p4 = SECTION_DATA[po + 4]!;
  const p5 = SECTION_DATA[po + 5]!, p6 = SECTION_DATA[po + 6]!, p7 = SECTION_DATA[po + 7]!, p8 = SECTION_DATA[po + 8]!;
  f[Sec.Lanes] = p2 + (SECTION_DATA[ko + 2]! - p2) * t;
  f[Sec.ShoulderL] = p3 + (SECTION_DATA[ko + 3]! - p3) * t;
  f[Sec.ShoulderR] = p4 + (SECTION_DATA[ko + 4]! - p4) * t;
  f[Sec.Median] = p5 + (SECTION_DATA[ko + 5]! - p5) * t;
  f[Sec.Oncoming] = p6 + (SECTION_DATA[ko + 6]! - p6) * t;
  f[Sec.Trench] = p7 + (SECTION_DATA[ko + 7]! - p7) * t;
  f[Sec.Raised] = p8 + (SECTION_DATA[ko + 8]! - p8) * t;
  return out;
}

