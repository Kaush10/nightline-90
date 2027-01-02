import { FORK } from '../world/corridor';
import { DECK, deckHeight, GORE_D, peeled } from '../world/fork';
import type { Layout } from '../world/layout';
import { Fr, type Frame, type FrameData, type Track } from '../world/track';

const REACH = 95;
const CELL = 10;
const FORK_LEN = FORK.to - FORK.from;
const FORK_HALF = FORK_LEN * 0.5;
const FORK_OVER = FORK_LEN * 0.42;
const RAMP_MAX_D = (FORK.gore + 3) * 3.7 + 6;
/** Lamps this close together along the road pass over a car as one. */
const CLUSTER = 9;

export type StreetLights = ReturnType<typeof streetLights>;

interface Posts { at: Float64Array; from: Uint16Array; lamps: Uint16Array }

interface LampGroup {
  readonly s: Float64Array;
  readonly d: Float64Array;
  readonly h: Float64Array;
  readonly p: Float64Array;
  readonly first: Int32Array;
  readonly last: Int32Array;
}

function buildGroup(
  along: Float64Array, offset: Float64Array, height: Float64Array, power: Float64Array,
  under: Uint8Array, deck: Int8Array, trackLen: number, cells: number, wantUpper: boolean, wantUnder: number,
): LampGroup {
  const skipDeck = wantUpper ? -1 : 1, n = along.length;
  let pre = 0, mid = 0, post = 0;
  for (let i = 0; i < n; i++) {
    if (deck[i] === skipDeck || under[i] !== wantUnder || !power[i]) continue;
    mid++;
    if (along[i]! >= trackLen - REACH) pre++;
    if (along[i]! <= REACH) post++;
  }
  const total = pre + mid + post;
  const gs = new Float64Array(total), gd = new Float64Array(total), gh = new Float64Array(total), gp = new Float64Array(total);
  let k = 0;
  if (pre) {
    for (let i = 0; i < n; i++) {
      if (deck[i] === skipDeck || under[i] !== wantUnder || !power[i] || along[i]! < trackLen - REACH) continue;
      gs[k] = along[i]! - trackLen; gd[k] = offset[i]!; gh[k] = height[i]!; gp[k] = power[i]!;
      k++;
    }
  }
  for (let i = 0; i < n; i++) {
    if (deck[i] === skipDeck || under[i] !== wantUnder || !power[i]) continue;
    gs[k] = along[i]!; gd[k] = offset[i]!; gh[k] = height[i]!; gp[k] = power[i]!;
    k++;
  }
  if (post) {
    for (let i = 0; i < n; i++) {
      if (deck[i] === skipDeck || under[i] !== wantUnder || !power[i] || along[i]! > REACH) continue;
      gs[k] = along[i]! + trackLen; gd[k] = offset[i]!; gh[k] = height[i]!; gp[k] = power[i]!;
      k++;
    }
  }
  const first = new Int32Array(cells), last = new Int32Array(cells);
  let lo = 0, hi = 0;
  for (let c = 0; c < cells; c++) {
    const minS = c * CELL - REACH, maxS = (c + 1) * CELL + REACH;
    while (lo < total && gs[lo]! < minS) lo++;
    while (hi < total && gs[hi]! <= maxS) hi++;
    first[c] = lo;
    last[c] = hi;
  }
  return { s: gs, d: gd, h: gh, p: gp, first, last };
}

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
  private readonly coverEnd: Uint16Array;
  private readonly coverHasSpan: Uint8Array;
  private readonly crossings: Float32Array;
  private readonly lowerSky: LampGroup;
  private readonly lowerRoof: LampGroup;
  private readonly upperSky: LampGroup;
  private readonly upperRoof: LampGroup;
  private readonly lower: Posts;
  private readonly upper: Posts;
  private readonly rowSkyD = new Float64Array(256);
  private readonly rowSkyH = new Float64Array(256);
  private readonly rowSkyP = new Float64Array(256);
  private readonly rowSkyDs2 = new Float64Array(256);
  private readonly rowRoofD = new Float64Array(256);
  private readonly rowRoofH = new Float64Array(256);
  private readonly rowRoofP = new Float64Array(256);
  private readonly rowRoofDs2 = new Float64Array(256);
  private readonly rowRoofW = new Float64Array(256);
  private rowSkyN = 0;
  private rowRoofN = 0;
  private rowS = 0;
  private rowInFork = false;
  private rowConstOpen = -1;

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
    this.coverStart = new Uint16Array(cells);
    this.coverEnd = new Uint16Array(cells);
    this.coverHasSpan = new Uint8Array(cells);
    for (let c = 0, cover = 0; c < cells; c++) {
      while (cover < m && this.coverTo[cover]! + 7 <= c * CELL) cover++;
      this.coverStart[c] = cover;
      const limit = (c + 1) * CELL + 7;
      let end = cover, hasSpan = 0;
      while (end < m && this.coverFrom[end]! < limit) {
        if (this.coverSpan[end]) hasSpan = 1;
        end++;
      }
      this.coverEnd[c] = end;
      this.coverHasSpan[c] = hasSpan;
      const s = (c + 0.5) * CELL;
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
    const L = track.length;
    this.lowerSky = buildGroup(this.along, this.offset, this.height, this.power, this.under, this.deck, L, cells, false, 0);
    this.lowerRoof = buildGroup(this.along, this.offset, this.height, this.power, this.under, this.deck, L, cells, false, 1);
    this.upperSky = buildGroup(this.along, this.offset, this.height, this.power, this.under, this.deck, L, cells, true, 0);
    this.upperRoof = buildGroup(this.along, this.offset, this.height, this.power, this.under, this.deck, L, cells, true, 1);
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

  overhead(frame: Frame, out: Float32Array, o = 0, way = 1): void {
    const fd = (frame as FrameData).f;
    const s = fd ? fd[Fr.S]! : frame.s, d = fd ? fd[Fr.D]! : frame.d;
    const upper = s > DECK.from && s < DECK.to && d > DECK.divider && d < 21;
    let aside = 0;
    if (!upper && s > FORK.from && s < FORK.to && d > GORE_D && d < RAMP_MAX_D) {
      const u = s - FORK.from, raw = (u < FORK_HALF ? u : FORK_LEN - u) / FORK_OVER, t = raw < 1 ? raw : 1;
      aside = t * t * t * (t * (t * 6 - 15) + 10);
    }
    const ld = d + aside * FORK.spread, lh = 1 + aside * FORK.lift;
    const rawCell = Math.floor(s / CELL), cell = rawCell < this.coverStart.length ? rawCell : this.coverStart.length - 1;
    const sg = upper ? this.upperSky : this.lowerSky;
    const ss = sg.s, sd = sg.d, sh = sg.h, sp = sg.p;
    let sky = 0, roof = 0;
    for (let i = sg.first[cell]!, end = sg.last[cell]!; i < end; i++) {
      const ds = ss[i]! - s;
      if (ds < -REACH) continue;
      if (ds > REACH) break;
      const hi = sh[i]!, dd = sd[i]! - ld, up = hi - lh > 1 ? hi - lh : 1, r2 = ds * ds + dd * dd + up * up;
      sky += (sp[i]! * up * hi * 9) / (r2 * Math.sqrt(r2) * 0.55 + 260);
    }
    const rg = upper ? this.upperRoof : this.lowerRoof;
    const rStart = rg.first[cell]!, rEnd = rg.last[cell]!;
    if (rStart < rEnd) {
      const rs = rg.s, rd = rg.d, rh = rg.h, rp = rg.p;
      for (let i = rStart; i < rEnd; i++) {
        const ds = rs[i]! - s;
        if (ds < -REACH) continue;
        if (ds > REACH) break;
        const hi = rh[i]!, dd = rd[i]! - ld, up = hi - lh > 1 ? hi - lh : 1, ds2 = ds * ds, r2 = ds2 + dd * dd + up * up;
        roof += ((rp[i]! * up * hi * 9) / (r2 * Math.sqrt(r2) * 0.55 + 260)) * 2.1 / (1 + ds2 / 30);
      }
    }
    let open = 1;
    if (!upper && sky > 0) {
      const cStart = this.coverStart[cell]!, cEnd = this.coverEnd[cell]!;
      if (cStart < cEnd) {
        const coverFrom = this.coverFrom, coverTo = this.coverTo, coverSpan = this.coverSpan;
        const limit = s + 7;
        for (let i = cStart; i < cEnd; i++) {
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
    }
    out[o + 3] = roof + sky * (0.055 + 0.945 * open);
    if (upper) {
      out[o] = (14.2 - d) * way; out[o + 1] = 13; out[o + 2] = (Math.round((s - DECK.from - 40) / 43) * 43 + DECK.from + 40 - s) * way;
      return;
    }
    const i = this.nearestIndex[cell]!, L = this.track.length, half = L * 0.5;
    let ds = this.along[i]! - s;
    if (ds > half) ds -= L;
    else if (ds < -half) ds += L;
    out[o] = (this.offset[i]! - ld) * way; out[o + 1] = this.height[i]! - aside * FORK.lift; out[o + 2] = ds * way;
  }

  /**
   * The lamp a car goes under. Writes where it hangs as the car faces it (right, up, forward) to `out[0..2]`, how squarely the
   * car is under it to `out[4]`, and the gap between lamps to `out[6]`. A lamp has faded to nothing half way to the next,
   * where that one takes over. Returns which post it is on.
   */
  passing(frame: Frame, out: Float32Array): number {
    const fd = (frame as FrameData).f;
    const s = fd ? fd[Fr.S]! : frame.s, d = fd ? fd[Fr.D]! : frame.d;
    const { track, offset, height } = this;
    const upper = s > DECK.from && s < DECK.to && d > DECK.divider && d < 21;
    const { at, from, lamps } = upper ? this.upper : this.lower;
    let aside = 0;
    if (!upper && s > FORK.from && s < FORK.to && d > GORE_D && d < RAMP_MAX_D) {
      const u = s - FORK.from, raw = (u < FORK_HALF ? u : FORK_LEN - u) / FORK_OVER, t = raw < 1 ? raw : 1;
      aside = t * t * t * (t * (t * 6 - 15) + 10);
    }
    const ld = d + aside * FORK.spread, L = track.length;
    const next = this.lowerBound(s, at), last = (next || at.length) - 1;
    let ahead = at[next]! - s;
    if (ahead < 0) ahead += L;
    else if (ahead >= L) ahead -= L;
    let behind = s - at[last]!;
    if (behind < 0) behind += L;
    else if (behind >= L) behind -= L;
    const sum = ahead + behind, gap = sum < 60 ? sum : 60;
    const post = ahead < behind ? next : last;
    let lamp = lamps[from[post]!]!;
    for (let k = from[post]! + 1; k < from[post + 1]!; k++) if (Math.abs(offset[lamps[k]!]! - ld) < Math.abs(offset[lamp]! - ld)) lamp = lamps[k]!;
    out[0] = offset[lamp]! - ld; out[1] = height[lamp]! - aside * FORK.lift; out[2] = ahead < behind ? ahead : -behind;
    const near = ahead < behind ? ahead : behind, lo = .35 * gap, hi = .5 * gap;
    let sm: number;
    if (near <= lo) sm = 0;
    else if (near >= hi) sm = 1;
    else {
      const x = (near - lo) / (hi - lo);
      sm = x * x * (3 - 2 * x);
    }
    const h = out[1]! * 0.5 - 1;
    out[4] = (1 - sm) * (h < 0 ? 0 : h > 1 ? 1 : h);
    out[6] = gap;
    return lamps[from[post]!]!;
  }

  open(s: number, d = 9): number {
    const cell = Math.floor(s / CELL);
    const cStart = this.coverStart[cell]!, cEnd = this.coverEnd[cell]!;
    if (cStart >= cEnd) return 1;
    let light = 1;
    const coverFrom = this.coverFrom, coverTo = this.coverTo, coverSpan = this.coverSpan;
    const limit = s + 7;
    let roadD = d, computedRoadD = false;
    for (let i = cStart; i < cEnd; i++) {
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

  prepareRow(s: number, upper = false): void {
    const rawCell = Math.floor(s / CELL), cell = rawCell < this.coverStart.length ? rawCell : this.coverStart.length - 1;
    this.rowS = s;
    this.rowInFork = s > FORK.from && s < FORK.to;
    if (upper || this.coverStart[cell]! >= this.coverEnd[cell]!) this.rowConstOpen = 1;
    else if (!this.coverHasSpan[cell]) this.rowConstOpen = this.open(s, 0);
    else this.rowConstOpen = -1;

    const sg = upper ? this.upperSky : this.lowerSky;
    const ss = sg.s, sd = sg.d, sh = sg.h, sp = sg.p;
    const rsd = this.rowSkyD, rsh = this.rowSkyH, rsp = this.rowSkyP, rsd2 = this.rowSkyDs2;
    let sn = 0;
    for (let i = sg.first[cell]!, end = sg.last[cell]!; i < end; i++) {
      const ds = ss[i]! - s;
      if (ds < -REACH) continue;
      if (ds > REACH) break;
      rsd[sn] = sd[i]!;
      rsh[sn] = sh[i]!;
      rsp[sn] = sp[i]!;
      rsd2[sn] = ds * ds;
      sn++;
    }
    this.rowSkyN = sn;

    const rg = upper ? this.upperRoof : this.lowerRoof;
    const rs = rg.s, rd = rg.d, rh = rg.h, rp = rg.p;
    const rrd = this.rowRoofD, rrh = this.rowRoofH, rrp = this.rowRoofP, rrd2 = this.rowRoofDs2, rrw = this.rowRoofW;
    let rn = 0;
    for (let i = rg.first[cell]!, end = rg.last[cell]!; i < end; i++) {
      const ds = rs[i]! - s;
      if (ds < -REACH) continue;
      if (ds > REACH) break;
      const ds2 = ds * ds;
      rrd[rn] = rd[i]!;
      rrh[rn] = rh[i]!;
      rrp[rn] = rp[i]!;
      rrd2[rn] = ds2;
      rrw[rn] = 2.1 / (1 + ds2 / 30);
      rn++;
    }
    this.rowRoofN = rn;
  }

  openRow(d: number): number {
    return this.rowConstOpen >= 0 ? this.rowConstOpen : this.open(this.rowS, d);
  }

  atRow(d: number, h = 0): number {
    const open = this.rowConstOpen >= 0 ? this.rowConstOpen : this.open(this.rowS, d);
    if (this.rowInFork) {
      const aside = peeled(this.rowS, d);
      if (aside) {
        d += aside * FORK.spread;
        h += aside * FORK.lift;
      }
    }
    let sky = 0, roof = 0;
    const sn = this.rowSkyN;
    if (sn) {
      const rsd = this.rowSkyD, rsh = this.rowSkyH, rsp = this.rowSkyP, rsd2 = this.rowSkyDs2;
      for (let i = 0; i < sn; i++) {
        const hi = rsh[i]!, dd = rsd[i]! - d, up = hi - h > 1 ? hi - h : 1, r2 = rsd2[i]! + dd * dd + up * up;
        sky += (rsp[i]! * up * hi * 9) / (r2 * Math.sqrt(r2) * 0.55 + 260);
      }
    }
    const rn = this.rowRoofN;
    if (rn) {
      const rrd = this.rowRoofD, rrh = this.rowRoofH, rrp = this.rowRoofP, rrd2 = this.rowRoofDs2, rrw = this.rowRoofW;
      for (let i = 0; i < rn; i++) {
        const hi = rrh[i]!, dd = rrd[i]! - d, up = hi - h > 1 ? hi - h : 1, r2 = rrd2[i]! + dd * dd + up * up;
        roof += ((rrp[i]! * up * hi * 9) / (r2 * Math.sqrt(r2) * 0.55 + 260)) * rrw[i]!;
      }
    }
    return roof + sky * (0.055 + 0.945 * open);
  }

  crossing(s: number): number {
    let lo = 0, hi = this.crossings.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.crossings[mid]! < s) lo = mid + 1;
      else hi = mid;
    }
    const ahead = lo < this.crossings.length ? this.crossings[lo]! - s : 20;
    const behind = lo ? s - this.crossings[lo - 1]! : 20;
    const a = ahead / 19, b = behind / 7, m = 1 - (a < b ? a : b);
    return m > 0 ? m : 0;
  }

  at(s: number, d: number, h = 0, upper = false): number {
    const rawCell = Math.floor(s / CELL), cell = rawCell < this.coverStart.length ? rawCell : this.coverStart.length - 1;
    let ld = d, lh = h;
    if (s > FORK.from && s < FORK.to) {
      const aside = peeled(s, d);
      if (aside) {
        ld += aside * FORK.spread;
        lh += aside * FORK.lift;
      }
    }
    let sky = 0, roof = 0;
    const sg = upper ? this.upperSky : this.lowerSky;
    const ss = sg.s, sd = sg.d, sh = sg.h, sp = sg.p;
    for (let i = sg.first[cell]!, end = sg.last[cell]!; i < end; i++) {
      const ds = ss[i]! - s;
      if (ds < -REACH) continue;
      if (ds > REACH) break;
      const hi = sh[i]!, dd = sd[i]! - ld, up = hi - lh > 1 ? hi - lh : 1, r2 = ds * ds + dd * dd + up * up;
      sky += (sp[i]! * up * hi * 9) / (r2 * Math.sqrt(r2) * 0.55 + 260);
    }
    const rg = upper ? this.upperRoof : this.lowerRoof;
    const rStart = rg.first[cell]!, rEnd = rg.last[cell]!;
    if (rStart < rEnd) {
      const rs = rg.s, rd = rg.d, rh = rg.h, rp = rg.p;
      for (let i = rStart; i < rEnd; i++) {
        const ds = rs[i]! - s;
        if (ds < -REACH) continue;
        if (ds > REACH) break;
        const hi = rh[i]!, dd = rd[i]! - ld, up = hi - lh > 1 ? hi - lh : 1, ds2 = ds * ds, r2 = ds2 + dd * dd + up * up;
        roof += ((rp[i]! * up * hi * 9) / (r2 * Math.sqrt(r2) * 0.55 + 260)) * 2.1 / (1 + ds2 / 30);
      }
    }
    const open = upper || sky === 0 ? 1 : this.open(s, d);
    return roof + sky * (0.055 + 0.945 * open);
  }
}

export class Sweep {
  readonly lamp = new Float32Array(8);
  private readonly now = new Float32Array(8);
  private readonly previous = new Float32Array(8);
  private post = 0;
  private readonly state = new Float64Array([NaN]);

  constructor(private readonly field: LampField) {}

  /** The car has been set down somewhere else. */
  cut(): void {
    this.state[0] = NaN;
  }

  step(f: Frame, v: number, dt: number, calm: boolean, commit = true): void {
    const { lamp, now, field, previous, state } = this;
    const fd = (f as FrameData).f, fs = fd ? fd[Fr.S]! : f.s;
    field.overhead(f, now);
    const light = now[3]!, post = field.passing(f, now);
    const lastS = state[0]!;
    let gone = dt;
    if (lastS !== lastS) gone = Infinity;
    else {
      const L = field.track.length, half = L * 0.5;
      let ds = fs - lastS;
      if (ds > half) ds -= L;
      else if (ds < -half) ds += L;
      if (ds > 20 || ds < -20) gone = Infinity;
    }
    const follow = post === this.post ? 1 - Math.exp(-5 * gone) : 1;
    let swing = 1;
    if (!calm) {
      const rate = v / now[6]!;
      let sm: number;
      if (rate <= 2) sm = 0;
      else if (rate >= 5) sm = 1;
      else {
        const x = (rate - 2) / 3;
        sm = x * x * (3 - 2 * x);
      }
      swing = 1 - .8 * sm;
    }
    lamp[5] = calm ? 0 : previous[5]! + (swing - previous[5]!) * (1 - Math.exp(-4 * gone));
    lamp[3] = previous[3]! + (light - previous[3]!) * (1 - Math.exp(-(3 + 27 * lamp[5]!) * gone));
    lamp[0] = previous[0]! + (now[0]! - previous[0]!) * follow;
    lamp[1] = previous[1]! + (now[1]! - previous[1]!) * follow;
    lamp[2] = now[2]!;
    lamp[4] = now[4]! * lamp[5]!;
    const row = 1 - Math.exp(-8 * gone);
    lamp[6] = previous[6]! + (now[6]! - previous[6]!) * row;
    const h = now[1]! > 1 ? now[1]! : 1;
    lamp[7] = calm ? 0 : previous[7]! + (now[0]! / h - previous[7]!) * row;
    if (commit) {
      previous.set(lamp);
      this.post = post;
      state[0] = fs;
    }
  }
}
