import { FORK } from '../world/corridor';
import { DECK, peeled, upperDeck } from '../world/fork';
import type { Lamp, Layout } from '../world/layout';
import type { Frame, Track } from '../world/track';

const REACH = 95;
const CELL = 10;

/** Street-lamp light at any point of the corridor, for baking the road and lighting moving cars. */
export class LampField {
  private readonly nearestIndex: Int16Array;
  private readonly lamps: readonly Lamp[];
  private readonly covers: Layout['covers'];
  private readonly coverStart: Uint16Array;
  private readonly crossings: Float32Array;
  private readonly first: Int32Array;

  constructor(private readonly track: Track, layout: Layout) {
    this.lamps = layout.lamps;
    this.covers = layout.covers;
    const crossings = layout.covers.filter(c => !c.span || Math.abs(c.span[0].d - 9) < 12).map(c => c.from);
    for (const p of layout.placements) {
      if (p.asset.startsWith('gantry_') || p.asset === 'toll_arch') crossings.push(p.s);
    }
    this.crossings = Float32Array.from(crossings).sort();
    const cells = Math.ceil(track.length / CELL);
    this.nearestIndex = new Int16Array(cells);
    this.first = new Int32Array(cells);
    this.coverStart = new Uint16Array(cells);
    for (let c = 0, cover = 0; c < cells; c++) {
      while (cover < layout.covers.length && layout.covers[cover]!.to + 7 <= c * CELL) cover++;
      this.coverStart[c] = cover;
      const s = (c + 0.5) * CELL;
      let best = 0, distance = Infinity;
      this.lamps.forEach((lamp, i) => {
        // Nearest row on the driver's side: high masts light the ground but do not slide over the bodywork.
        const gap = Math.abs(track.delta(s, lamp.s)) + (lamp.h > 20 ? 200 : 0) + Math.abs(lamp.d - 9) * 0.3;
        if (gap < distance) {
          distance = gap;
          best = i;
        }
      });
      this.nearestIndex[c] = best;
      const start = track.wrap(c * CELL - REACH);
      let i = this.lamps.findIndex((lamp) => lamp.s >= start);
      this.first[c] = i < 0 ? 0 : i;
    }
  }

  /** Nearest lamp in road coordinates as `way` faces it, plus irradiance at vehicle height, written to `out` from `o`. */
  overhead({ s, d }: Frame, out: Float32Array, o = 0, way = 1): void {
    const upper = upperDeck(s, d);
    out[o + 3] = this.at(s, d, 1, upper);
    if (upper) {
      out[o] = (14.2 - d) * way; out[o + 1] = 13; out[o + 2] = (Math.round((s - DECK.from - 40) / 43) * 43 + DECK.from + 40 - s) * way;
      return;
    }
    const lamp = this.lamps[this.nearestIndex[Math.floor(s / CELL)]!]!, aside = peeled(s, d);
    out[o] = (lamp.d - d - aside * FORK.spread) * way; out[o + 1] = lamp.h - aside * FORK.lift; out[o + 2] = this.track.delta(s, lamp.s) * way;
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
    const n = this.lamps.length;
    const start = this.first[Math.min(this.first.length - 1, Math.floor(s / CELL))]!;
    for (let k = 0; k < n; k++) {
      const lamp = this.lamps[(start + k) % n]!;
      const ds = this.track.delta(s, lamp.s);
      if (ds < -REACH) continue;
      if (ds > REACH) break;
      if (upper && lamp.under) continue;
      const dd = lamp.d - d, up = Math.max(1, lamp.h - h), r2 = ds * ds + dd * dd + up * up;
      // Luminaires throw sideways along the road, so falloff is gentler than a bare bulb.
      const light = (lamp.power * up * lamp.h * 9) / (r2 * Math.sqrt(r2) * 0.55 + 260);
      // Recessed luminaires have a narrow distribution along the ceiling.
      if (lamp.under) roof += light * 2.1 / (1 + ds * ds / 30);
      else sky += light;
    }
    return roof + sky * (0.055 + 0.945 * open);
  }
}
