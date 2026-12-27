import { FORK } from '../world/corridor';
import { DECK, GORE_D, peeled } from '../world/fork';
import type { Layout } from '../world/layout';
import type { Frame, Track } from '../world/track';

const REACH = 95;
const CELL = 10;
const FORK_LEN = FORK.to - FORK.from;
const FORK_HALF = FORK_LEN * 0.5;
const FORK_OVER = FORK_LEN * 0.42;
const RAMP_MAX_D = (FORK.gore + 3) * 3.7 + 6;

export type StreetLights = ReturnType<typeof streetLights>;

export function streetLights({ lamps, placements, covers }: Layout) {
  const crossings = covers.filter(c => !c.span || Math.abs(c.span[0].d - 9) < 12).map(c => c.from);
  for (const p of placements) {
    if (p.asset.startsWith('gantry_') || p.asset === 'toll_arch') crossings.push(p.s);
  }
  return {
    along: Float64Array.from(lamps, l => l.s), offset: Float64Array.from(lamps, l => l.d),
    height: Float64Array.from(lamps, l => l.h), power: Float64Array.from(lamps, l => l.power),
    under: Uint8Array.from(lamps, l => +l.under), covers, crossings: Float32Array.from(crossings).sort(),
  };
}

/** Street-lamp light at any point of the corridor, for baking the road and lighting moving cars. */
export class LampField {
  private readonly nearestIndex: Int16Array;
  private readonly along: Float64Array;
  private readonly offset: Float64Array;
  private readonly height: Float64Array;
  private readonly power: Float64Array;
  private readonly under: Uint8Array;
  private readonly coverFrom: Float64Array;
  private readonly coverTo: Float64Array;
  private readonly coverSpan: Uint8Array;
  private readonly spanAS: Float64Array;
  private readonly spanAD: Float32Array;
  private readonly spanDS: Float32Array;
  private readonly spanDD: Float32Array;
  private readonly spanInvLen2: Float32Array;
  private readonly spanSoft: Float32Array;
  private readonly spanInv2Soft: Float32Array;
  private readonly coverStart: Uint16Array;
  private readonly crossings: Float32Array;
  private readonly first: Int32Array;

  constructor(private readonly track: Track, layout: Layout | StreetLights) {
    const data = 'lamps' in layout ? streetLights(layout) : layout;
    this.along = data.along;
    this.offset = data.offset;
    this.height = data.height;
    this.power = data.power;
    this.under = data.under;
    const covers = data.covers, m = covers.length;
    this.coverFrom = new Float64Array(m);
    this.coverTo = new Float64Array(m);
    this.coverSpan = new Uint8Array(m);
    this.spanAS = new Float64Array(m);
    this.spanAD = new Float32Array(m);
    this.spanDS = new Float32Array(m);
    this.spanDD = new Float32Array(m);
    this.spanInvLen2 = new Float32Array(m);
    this.spanSoft = new Float32Array(m);
    this.spanInv2Soft = new Float32Array(m);
    for (let i = 0; i < m; i++) {
      const c = covers[i]!;
      this.coverFrom[i] = c.from;
      this.coverTo[i] = c.to;
      if (c.span) {
        const a = c.span[0], b = c.span[1], ds = b.s - a.s, dd = b.d - a.d;
        const soft = Math.max(1.5, a.h * .16);
        this.coverSpan[i] = 1;
        this.spanAS[i] = a.s;
        this.spanAD[i] = a.d;
        this.spanDS[i] = ds;
        this.spanDD[i] = dd;
        this.spanInvLen2[i] = 1 / (ds * ds + dd * dd);
        this.spanSoft[i] = soft;
        this.spanInv2Soft[i] = 1 / (2 * soft);
      }
    }
    this.crossings = data.crossings;
    const cells = Math.ceil(track.length / CELL);
    this.nearestIndex = new Int16Array(cells);
    this.first = new Int32Array(cells);
    this.coverStart = new Uint16Array(cells);
    for (let c = 0, cover = 0; c < cells; c++) {
      while (cover < m && this.coverTo[cover]! + 7 <= c * CELL) cover++;
      this.coverStart[c] = cover;
      const s = (c + 0.5) * CELL;
      this.first[c] = this.lowerBound(track.wrap(c * CELL - REACH));
      // Walk outwards from the cell centre. Once the road distance
      // exceeds the best weighted distance, no farther lamp can win.
      const next = this.lowerBound(s), n = this.along.length;
      let best = 0, distance = Infinity;
      for (let step = -1; step <= 1; step += 2) {
        for (let k = 0; k < n; k++) {
          const i = (next + (step < 0 ? -1 - k : k) + n) % n;
          const ds = Math.abs(track.delta(s, this.along[i]!));
          if (ds > distance) break;
          const gap = ds + (this.height[i]! > 20 ? 200 : 0) + Math.abs(this.offset[i]! - 9) * .3;
          if (gap < distance || (gap === distance && i < best)) {
            distance = gap;
            best = i;
          }
        }
      }
      this.nearestIndex[c] = best;
    }
  }

  private lowerBound(s: number): number {
    let lo = 0, hi = this.along.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.along[mid]! < s) lo = mid + 1;
      else hi = mid;
    }
    return lo % this.along.length;
  }

  /** Nearest lamp in road coordinates as `way` faces it, plus irradiance at vehicle height, written to `out` from `o`. */
  overhead(frame: Frame, out: Float32Array, o = 0, way = 1): void {
    const s = frame.s, d = frame.d;
    const upper = s > DECK.from && s < DECK.to && d > DECK.divider && d < 21;
    let aside = 0;
    if (!upper && s > FORK.from && s < FORK.to && d > GORE_D && d < RAMP_MAX_D) {
      const u = s - FORK.from, raw = (u < FORK_HALF ? u : FORK_LEN - u) / FORK_OVER, t = raw < 1 ? raw : 1;
      aside = t * t * t * (t * (t * 6 - 15) + 10);
    }
    const ld = d + aside * FORK.spread, lh = 1 + aside * FORK.lift;
    const cell = Math.floor(s / CELL);
    let open = 1;
    if (!upper) {
      const coverFrom = this.coverFrom, coverTo = this.coverTo, coverSpan = this.coverSpan, cn = coverFrom.length;
      const limit = s + 7;
      for (let i = this.coverStart[cell]!; i < cn; i++) {
        const from = coverFrom[i]!;
        if (from >= limit) break;
        if (coverSpan[i]) {
          const as = this.spanAS[i]!, ad = this.spanAD[i]!, sds = this.spanDS[i]!, sdd = this.spanDD[i]!;
          let t = ((s - as) * sds + (ld - ad) * sdd) * this.spanInvLen2[i]!;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
          const x = s - as - sds * t, y = ld - ad - sdd * t;
          const v = (Math.sqrt(x * x + y * y) - 4.9 + this.spanSoft[i]!) * this.spanInv2Soft[i]!;
          const c = v > 0 ? v : 0;
          if (c < open) open = c;
          continue;
        }
        const a = s - from, b = coverTo[i]! - s, inside = a < b ? a : b;
        if (inside > -7) {
          const shade = (inside + 7) / 9;
          const c = 1 - (shade < 1 ? shade : 1);
          if (c < open) open = c;
        }
      }
    }
    const along = this.along, offset = this.offset, height = this.height, power = this.power, under = this.under;
    const n = along.length, L = this.track.length, half = L * 0.5;
    const start = this.first[cell < this.first.length ? cell : this.first.length - 1]!;
    let sky = 0, roof = 0;
    for (let k = 0; k < n; k++) {
      let i = start + k;
      if (i >= n) i -= n;
      let ds = along[i]! - s;
      if (ds > half) ds -= L;
      else if (ds < -half) ds += L;
      if (ds < -REACH) continue;
      if (ds > REACH) break;
      if (upper && under[i]!) continue;
      const hi = height[i]!, dd = offset[i]! - ld, up = hi - lh > 1 ? hi - lh : 1, r2 = ds * ds + dd * dd + up * up;
      const light = (power[i]! * up * hi * 9) / (r2 * Math.sqrt(r2) * 0.55 + 260);
      if (under[i]!) roof += light * 2.1 / (1 + ds * ds / 30);
      else sky += light;
    }
    out[o + 3] = roof + sky * (0.055 + 0.945 * open);
    if (upper) {
      out[o] = (14.2 - d) * way; out[o + 1] = 13; out[o + 2] = (Math.round((s - DECK.from - 40) / 43) * 43 + DECK.from + 40 - s) * way;
      return;
    }
    const i = this.nearestIndex[cell]!;
    let ds = along[i]! - s;
    if (ds > half) ds -= L;
    else if (ds < -half) ds += L;
    out[o] = (offset[i]! - ld) * way; out[o + 1] = height[i]! - aside * FORK.lift; out[o + 2] = ds * way;
  }

  /** Sky-side occlusion: 1 in the open, falling to 0 under a bridge deck. */
  open(s: number, d = 9): number {
    let light = 1;
    const coverFrom = this.coverFrom, coverTo = this.coverTo, coverSpan = this.coverSpan, n = coverFrom.length;
    const limit = s + 7;
    let roadD = d, computedRoadD = false;
    for (let i = this.coverStart[Math.floor(s / CELL)]!; i < n; i++) {
      const from = coverFrom[i]!;
      if (from >= limit) break;
      if (coverSpan[i]) {
        if (!computedRoadD) {
          roadD = d + peeled(s, d) * FORK.spread;
          computedRoadD = true;
        }
        const as = this.spanAS[i]!, ad = this.spanAD[i]!, ds = this.spanDS[i]!, dd = this.spanDD[i]!;
        let t = ((s - as) * ds + (roadD - ad) * dd) * this.spanInvLen2[i]!;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const x = s - as - ds * t, y = roadD - ad - dd * t;
        const distance = Math.sqrt(x * x + y * y);
        const v = (distance - 4.9 + this.spanSoft[i]!) * this.spanInv2Soft[i]!;
        const c = v > 0 ? v : 0;
        if (c < light) light = c;
        continue;
      }
      const a = s - from, b = coverTo[i]! - s, inside = a < b ? a : b;
      if (inside > -7) {
        const shade = (inside + 7) / 9;
        const c = 1 - (shade < 1 ? shade : 1);
        if (c < light) light = c;
      }
    }
    return light;
  }

  /** Air displaced by an overhead structure. Peak just before the leading edge. */
  crossing(s: number): number {
    let lo = 0, hi = this.crossings.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.crossings[mid]! < s) lo = mid + 1;
      else hi = mid;
    }
    const ahead = lo < this.crossings.length ? this.crossings[lo]! - s : 20;
    const behind = lo ? s - this.crossings[lo - 1]! : 20;
    return Math.max(0, 1 - Math.min(ahead / 19, behind / 7));
  }

  /** Irradiance on a flat surface at road coordinates (s, d, h), including shade from bridges. */
  at(s: number, d: number, h = 0, upper = false): number {
    let sky = 0, roof = 0;
    const open = upper ? 1 : this.open(s, d);
    const aside = peeled(s, d);
    d += aside * FORK.spread;
    h += aside * FORK.lift;
    const along = this.along, offset = this.offset, height = this.height, power = this.power, under = this.under;
    const n = along.length, L = this.track.length, half = L * 0.5;
    const cell = Math.floor(s / CELL);
    const start = this.first[cell < this.first.length ? cell : this.first.length - 1]!;
    for (let k = 0; k < n; k++) {
      let i = start + k;
      if (i >= n) i -= n;
      let ds = along[i]! - s;
      if (ds > half) ds -= L;
      else if (ds < -half) ds += L;
      if (ds < -REACH) continue;
      if (ds > REACH) break;
      if (upper && under[i]!) continue;
      const hi = height[i]!, dd = offset[i]! - d, up = hi - h > 1 ? hi - h : 1, r2 = ds * ds + dd * dd + up * up;
      // Luminaires throw sideways along the road, so falloff is gentler than a bare bulb.
      const light = (power[i]! * up * hi * 9) / (r2 * Math.sqrt(r2) * 0.55 + 260);
      // Recessed luminaires have a narrow distribution along the ceiling.
      if (under[i]!) roof += light * 2.1 / (1 + ds * ds / 30);
      else sky += light;
    }
    return roof + sky * (0.055 + 0.945 * open);
  }
}
