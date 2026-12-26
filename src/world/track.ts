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

const enum F { S, D, Px, Py, Pz, Fx, Fy, Fz, Rx, Ry, Rz, Ux, Uy, Uz, Kappa, Grade, Bank, Run, Count }

class FrameData implements Frame {
  readonly f = new Float64Array(F.Count);
  constructor() {
    this.f[F.Fz] = -1;
    this.f[F.Rx] = 1;
    this.f[F.Uy] = 1;
    this.f[F.Run] = 1;
  }
  get s() { return this.f[F.S]!; } set s(v: number) { this.f[F.S] = v; }
  get d() { return this.f[F.D]!; } set d(v: number) { this.f[F.D] = v; }
  get px() { return this.f[F.Px]!; } set px(v: number) { this.f[F.Px] = v; }
  get py() { return this.f[F.Py]!; } set py(v: number) { this.f[F.Py] = v; }
  get pz() { return this.f[F.Pz]!; } set pz(v: number) { this.f[F.Pz] = v; }
  get fx() { return this.f[F.Fx]!; } set fx(v: number) { this.f[F.Fx] = v; }
  get fy() { return this.f[F.Fy]!; } set fy(v: number) { this.f[F.Fy] = v; }
  get fz() { return this.f[F.Fz]!; } set fz(v: number) { this.f[F.Fz] = v; }
  get rx() { return this.f[F.Rx]!; } set rx(v: number) { this.f[F.Rx] = v; }
  get ry() { return this.f[F.Ry]!; } set ry(v: number) { this.f[F.Ry] = v; }
  get rz() { return this.f[F.Rz]!; } set rz(v: number) { this.f[F.Rz] = v; }
  get ux() { return this.f[F.Ux]!; } set ux(v: number) { this.f[F.Ux] = v; }
  get uy() { return this.f[F.Uy]!; } set uy(v: number) { this.f[F.Uy] = v; }
  get uz() { return this.f[F.Uz]!; } set uz(v: number) { this.f[F.Uz] = v; }
  get kappa() { return this.f[F.Kappa]!; } set kappa(v: number) { this.f[F.Kappa] = v; }
  get grade() { return this.f[F.Grade]!; } set grade(v: number) { this.f[F.Grade] = v; }
  get bank() { return this.f[F.Bank]!; } set bank(v: number) { this.f[F.Bank] = v; }
  get run() { return this.f[F.Run]!; } set run(v: number) { this.f[F.Run] = v; }
}

export const makeFrame = (): Frame => new FrameData();

const STRIDE = 15;
const SPACING = 2;
const CONTROL_SPACING = 120;
const MAX_BANK = (7.5 * Math.PI) / 180;
const G = 9.81;

const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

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

  sample(s: number, out: Frame): Frame {
    return this.sampleAt(s, 0, out);
  }

  /** The frame under road coordinates (s, d), including either branch of a split. */
  sampleAt(s: number, d: number, out: Frame): Frame {
    out.s = this.wrap(s);
    out.d = d;
    return this.resolve(out);
  }

  /** Traffic already has wrapped coordinates. Keep them in the same record as the basis. */
  resolve(out: Frame): Frame {
    const f = (out as FrameData).f;
    const s = f[F.S]!, d = f[F.D]!;
    const u = s / this.spacing;
    const i = Math.floor(u), t = u - i;
    const a = (i % this.count) * STRIDE, b = ((i + 1) % this.count) * STRIDE;
    const D = this.data;
    f[F.Px] = D[a]! + (D[b]! - D[a]!) * t;
    f[F.Py] = D[a + 1]! + (D[b + 1]! - D[a + 1]!) * t;
    f[F.Pz] = D[a + 2]! + (D[b + 2]! - D[a + 2]!) * t;
    f[F.Fx] = D[a + 3]! + (D[b + 3]! - D[a + 3]!) * t;
    f[F.Fy] = D[a + 4]! + (D[b + 4]! - D[a + 4]!) * t;
    f[F.Fz] = D[a + 5]! + (D[b + 5]! - D[a + 5]!) * t;
    f[F.Rx] = D[a + 6]! + (D[b + 6]! - D[a + 6]!) * t;
    f[F.Ry] = D[a + 7]! + (D[b + 7]! - D[a + 7]!) * t;
    f[F.Rz] = D[a + 8]! + (D[b + 8]! - D[a + 8]!) * t;
    f[F.Ux] = D[a + 9]! + (D[b + 9]! - D[a + 9]!) * t;
    f[F.Uy] = D[a + 10]! + (D[b + 10]! - D[a + 10]!) * t;
    f[F.Uz] = D[a + 11]! + (D[b + 11]! - D[a + 11]!) * t;
    f[F.Kappa] = D[a + 12]! + (D[b + 12]! - D[a + 12]!) * t;
    f[F.Grade] = D[a + 13]! + (D[b + 13]! - D[a + 13]!) * t;
    f[F.Bank] = D[a + 14]! + (D[b + 14]! - D[a + 14]!) * t;
    f[F.Run] = 1;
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

const enum Sec { Lanes, ShoulderL, ShoulderR, Median, Oncoming, Trench, Raised, Count }

class SectionData implements Section {
  readonly f = new Float64Array(Sec.Count);
  get lanes() { return this.f[Sec.Lanes]!; } set lanes(v: number) { this.f[Sec.Lanes] = v; }
  get shoulderL() { return this.f[Sec.ShoulderL]!; } set shoulderL(v: number) { this.f[Sec.ShoulderL] = v; }
  get shoulderR() { return this.f[Sec.ShoulderR]!; } set shoulderR(v: number) { this.f[Sec.ShoulderR] = v; }
  get median() { return this.f[Sec.Median]!; } set median(v: number) { this.f[Sec.Median] = v; }
  get oncoming() { return this.f[Sec.Oncoming]!; } set oncoming(v: number) { this.f[Sec.Oncoming] = v; }
  get trench() { return this.f[Sec.Trench]!; } set trench(v: number) { this.f[Sec.Trench] = v; }
  get raised() { return this.f[Sec.Raised]!; } set raised(v: number) { this.f[Sec.Raised] = v; }
}

export const makeSection = (): Section => new SectionData();

/** Cross-section at s (already wrapped to the loop). */
export function sectionAt(s: number, out: Section): Section {
  let i = SECTIONS.length - 1;
  while (i > 0 && SECTIONS[i]!.at > s) i--;
  const key = SECTIONS[i]!, prev = SECTIONS[(i + SECTIONS.length - 1) % SECTIONS.length]!;
  const t = s >= key.at + key.over ? 1 : smooth((s - key.at) / key.over);
  const f = (out as SectionData).f;
  f[Sec.Lanes] = prev.lanes + (key.lanes - prev.lanes) * t;
  f[Sec.ShoulderL] = prev.shoulderL + (key.shoulderL - prev.shoulderL) * t;
  f[Sec.ShoulderR] = prev.shoulderR + (key.shoulderR - prev.shoulderR) * t;
  f[Sec.Median] = prev.median + (key.median - prev.median) * t;
  f[Sec.Oncoming] = prev.oncoming + (key.oncoming - prev.oncoming) * t;
  f[Sec.Trench] = prev.trench + (key.trench - prev.trench) * t;
  f[Sec.Raised] = prev.raised + (key.raised - prev.raised) * t;
  return out;
}

