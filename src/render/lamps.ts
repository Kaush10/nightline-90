import { FORK } from '../world/corridor';
import { DECK, peeled, upperDeck } from '../world/fork';
import type { Layout } from '../world/layout';
import type { Frame, Track } from '../world/track';

const REACH = 95;
const CELL = 10;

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
  private readonly covers: Layout['covers'];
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
    this.covers = data.covers;
    this.crossings = data.crossings;
    const cells = Math.ceil(track.length / CELL);
    this.nearestIndex = new Int16Array(cells);
    this.first = new Int32Array(cells);
    this.coverStart = new Uint16Array(cells);
    for (let c = 0, cover = 0; c < cells; c++) {
      while (cover < layout.covers.length && layout.covers[cover]!.to + 7 <= c * CELL) cover++;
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
  overhead({ s, d }: Frame, out: Float32Array, o = 0, way = 1): void {
    const upper = upperDeck(s, d);
    out[o + 3] = this.at(s, d, 1, upper);
    if (upper) {
      out[o] = (14.2 - d) * way; out[o + 1] = 13; out[o + 2] = (Math.round((s - DECK.from - 40) / 43) * 43 + DECK.from + 40 - s) * way;
      return;
    }
    const i = this.nearestIndex[Math.floor(s / CELL)]!, aside = peeled(s, d);
    out[o] = (this.offset[i]! - d - aside * FORK.spread) * way; out[o + 1] = this.height[i]! - aside * FORK.lift; out[o + 2] = this.track.delta(s, this.along[i]!) * way;
  }

  /** Sky-side occlusion: 1 in the open, falling to 0 under a bridge deck. */
  open(s: number, d = 9): number {
    let light = 1;
    const covers = this.covers;
    for (let i = this.coverStart[Math.floor(s / CELL)]!; i < covers.length; i++) {
      const { from, to, span } = covers[i]!;
      if (from >= s + 7) break;
      if (span) {
        const [a, b] = span, ds = b.s - a.s, dd = b.d - a.d;
        const roadD = d + peeled(s, d) * FORK.spread;
        const t = Math.max(0, Math.min(1, ((s - a.s) * ds + (roadD - a.d) * dd) / (ds * ds + dd * dd)));
        const x = s - a.s - ds * t, y = roadD - a.d - dd * t;
        const distance = Math.sqrt(x * x + y * y);
        const softness = Math.max(1.5, a.h * .16);
        light = Math.min(light, Math.max(0, (distance - 4.9 + softness) / (2 * softness)));
        continue;
      }
      const inside = Math.min(s - from, to - s);
      if (inside > -7) light = Math.min(light, 1 - Math.min(1, (inside + 7) / 9));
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
    const n = this.along.length;
    const start = this.first[Math.min(this.first.length - 1, Math.floor(s / CELL))]!;
    for (let k = 0; k < n; k++) {
      const i = (start + k) % n;
      const ds = this.track.delta(s, this.along[i]!);
      if (ds < -REACH) continue;
      if (ds > REACH) break;
      if (upper && this.under[i]!) continue;
      const dd = this.offset[i]! - d, up = Math.max(1, this.height[i]! - h), r2 = ds * ds + dd * dd + up * up;
      // Luminaires throw sideways along the road, so falloff is gentler than a bare bulb.
      const light = (this.power[i]! * up * this.height[i]! * 9) / (r2 * Math.sqrt(r2) * 0.55 + 260);
      // Recessed luminaires have a narrow distribution along the ceiling.
      if (this.under[i]!) roof += light * 2.1 / (1 + ds * ds / 30);
      else sky += light;
    }
    return roof + sky * (0.055 + 0.945 * open);
  }
}
