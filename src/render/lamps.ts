import { MathUtils } from 'three';
import { FORK } from '../world/corridor';
import { DECK, deckHeight, GORE_D, peeled, upperDeck } from '../world/fork';
import type { Layout } from '../world/layout';
import type { Frame, Track } from '../world/track';

const REACH = 95;
const CELL = 10;
const FORK_LEN = FORK.to - FORK.from;
const FORK_HALF = FORK_LEN * 0.5;
const FORK_OVER = FORK_LEN * 0.42;
const RAMP_MAX_D = (FORK.gore + 3) * 3.7 + 6;
/** Lamps this close together along the road pass over a car as one. */
const CLUSTER = 9;

export type StreetLights = ReturnType<typeof streetLights>;

/** Where along the road the lamps that wash over a car stand, and which they are. The ones at post `p` are `lamps[from[p]]` up to the next post's. */
interface Posts { at: Float64Array; from: Uint16Array; lamps: Uint16Array }

export function streetLights({ lamps, placements, covers }: Layout) {
  const crossings = covers.filter(c => !c.span || Math.abs(c.span[0].d - 9) < 12).map(c => c.from);
  for (const p of placements) {
    if (p.asset.startsWith('gantry_') || p.asset === 'toll_arch') crossings.push(p.s);
  }
  return {
    along: Float64Array.from(lamps, l => l.s), offset: Float64Array.from(lamps, l => l.d),
    height: Float64Array.from(lamps, l => l.h), power: Float64Array.from(lamps, l => l.power),
    under: Uint8Array.from(lamps, l => +(l.mount === 'under')),
    // At the forks the two roads still share a pool of light. Once apart, each has its own fixtures.
    deck: Int8Array.from(lamps, l => deckHeight(l.s) < 2 ? 0 : l.mount === 'upper' ? 1 : -1),
    covers, crossings: Float32Array.from(crossings).sort(),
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
  private readonly deck: Int8Array;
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
  private readonly lower: Posts;
  private readonly upper: Posts;

  constructor(readonly track: Track, layout: Layout | StreetLights) {
    const data = 'lamps' in layout ? streetLights(layout) : layout;
    this.along = data.along;
    this.offset = data.offset;
    this.height = data.height;
    this.power = data.power;
    this.under = data.under;
    this.deck = data.deck;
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
          if (this.deck[i] === 1) continue;
          const gap = ds + (this.height[i]! > 20 ? 200 : 0) + Math.abs(this.offset[i]! - 9) * .3;
          if (gap < distance || (gap === distance && i < best)) {
            distance = gap;
            best = i;
          }
        }
      }
      this.nearestIndex[c] = best;
    }
    this.lower = this.posts(false);
    this.upper = this.posts(true);
  }

  /** The lamps a driver goes under above the tunnel or in it. Everywhere else the two are the same. */
  private posts(upper: boolean): Posts {
    const at: number[] = [], from: number[] = [], lamps: number[] = [];
    for (let i = 0, start = -Infinity; i < this.along.length; i++) {
      const s = this.along[i]!;
      // High masts, dead tubes and the far carriageway's lamps throw nothing on a car that a driver would see go by.
      if (this.height[i]! > 20 || !this.power[i] || this.offset[i]! < -12) continue;
      if (this.deck[i] === (upper ? -1 : 1)) continue;
      if (s - start > CLUSTER) {
        start = s;
        at.push(s);
        from.push(lamps.length);
      } else {
        const others = lamps.slice(from.at(-1)), power = others.reduce((sum, k) => sum + this.power[k]!, 0);
        at[at.length - 1]! += (s - at.at(-1)!) * this.power[i]! / (power + this.power[i]!);
      }
      lamps.push(i);
    }
    return { at: Float64Array.from(at), from: Uint16Array.from([...from, lamps.length]), lamps: Uint16Array.from(lamps) };
  }

  private lowerBound(s: number, along = this.along): number {
    let lo = 0, hi = along.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (along[mid]! < s) lo = mid + 1;
      else hi = mid;
    }
    return lo % along.length;
  }

  /** Nearest lamp in road coordinates as `way` faces it, plus irradiance at vehicle height, written to `out` from `o`. */
  overhead(frame: Frame, out: Float32Array, o = 0, way = 1): void {
    const s = frame.s, d = frame.d;
    const upper = upperDeck(s, d);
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
      if (this.deck[i] === (upper ? -1 : 1)) continue;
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

  /**
   * The lamp a car goes under. Writes where it hangs as the car faces it (right, up, forward) to `out[0..2]`, how squarely the
   * car is under it to `out[4]`, and the gap between lamps to `out[6]`. A lamp has faded to nothing half way to the next,
   * where that one takes over. Returns which post it is on.
   */
  passing({ s, d }: Frame, out: Float32Array): number {
    const { track, offset, height } = this, { at, from, lamps } = upperDeck(s, d) ? this.upper : this.lower, aside = peeled(s, d), ld = d + aside * FORK.spread;
    const next = this.lowerBound(s, at), last = (next || at.length) - 1;
    const ahead = track.wrap(at[next]! - s), behind = track.wrap(s - at[last]!), gap = Math.min(60, ahead + behind);
    const post = ahead < behind ? next : last;
    let lamp = lamps[from[post]!]!;
    for (let k = from[post]! + 1; k < from[post + 1]!; k++) if (Math.abs(offset[lamps[k]!]! - ld) < Math.abs(offset[lamp]! - ld)) lamp = lamps[k]!;
    out[0] = offset[lamp]! - ld; out[1] = height[lamp]! - aside * FORK.lift; out[2] = ahead < behind ? ahead : -behind;
    // The ramp climbs past the heads of the lamps beside the road below.
    out[4] = (1 - MathUtils.smoothstep(Math.min(ahead, behind), .35 * gap, .5 * gap)) * MathUtils.clamp(out[1]! / 2 - 1, 0, 1);
    out[6] = gap;
    // The two routes number their posts differently after the tunnel.
    return lamps[from[post]!]!;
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
      if (this.deck[i] === (upper ? -1 : 1)) continue;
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

/** How much of the light on a car swings from lamp to lamp. Lamps that go by faster than the eye can follow run together into one steady light from overhead, and in calm motion all of them do. */
const swingAt = (v: number, gap: number) => 1 - .8 * MathUtils.smoothstep(v / gap, 2, 5);

/**
 * The street light that washes over a car as it goes under each lamp, packed for its shader: where the lamp is (right, up,
 * forward) and the light on the car, then how squarely the car is under it, how much the light swings from one lamp to the
 * next, the spacing of the reflected bulbs and the slope of their reflection across the paint.
 */
export class Sweep {
  readonly lamp = new Float32Array(8);
  private readonly now = new Float32Array(8);
  private readonly previous = new Float32Array(8);
  private post = 0;
  private lastS: number | null = null;

  constructor(private readonly field: LampField) {}

  /** The car has been set down somewhere else. */
  cut(): void {
    this.lastS = null;
  }

  step(f: Frame, v: number, dt: number, calm: boolean, commit = true): void {
    const { lamp, now, field, previous } = this;
    field.overhead(f, now);
    const light = now[3]!, post = field.passing(f, now);
    // Even a frame spanning a tenth of a second cannot carry a car 20 m. A respawn can.
    const gone = this.lastS === null || Math.abs(field.track.delta(this.lastS, f.s)) > 20 ? Infinity : dt;
    // One post can carry a street lamp beside a low one under a bridge. Glide from one to the other in a change of lanes.
    const follow = post === this.post ? 1 - Math.exp(-5 * gone) : 1;
    lamp[5] = calm ? 0 : previous[5]! + (swingAt(v, now[6]!) - previous[5]!) * (1 - Math.exp(-4 * gone));
    lamp[3] = previous[3]! + (light - previous[3]!) * (1 - Math.exp(-(3 + 27 * lamp[5]!) * gone));
    lamp[0] = previous[0]! + (now[0]! - previous[0]!) * follow;
    lamp[1] = previous[1]! + (now[1]! - previous[1]!) * follow;
    lamp[2] = now[2]!;
    lamp[4] = now[4]! * lamp[5]!;
    // The continuous stripe outlives the individual pass, even at a dead bulb or a change of side.
    const row = 1 - Math.exp(-8 * gone);
    lamp[6] = previous[6]! + (now[6]! - previous[6]!) * row;
    lamp[7] = calm ? 0 : previous[7]! + (now[0]! / Math.max(1, now[1]!) - previous[7]!) * row;
    if (commit) {
      previous.set(lamp);
      this.post = post;
      this.lastS = f.s;
    }
  }
}
