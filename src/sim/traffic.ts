import { FORK, LANE } from '../world/corridor';
import { branchMask, DECK, GORE_HALF, laneRank, lanesInReach, nearFork, splitAt } from '../world/fork';
import { laneCentre, MAX_LANES, type LaneSchedule } from '../world/lanes';
import { makeFrame, makeSection, sectionAt, type Track } from '../world/track';
import { carOf, ROLLING, type Tune } from './cars';
import { FLEET, HAULER, PATROL, RIVAL } from './fleet';
import { CHANGE_ROWS, ROWS, scanGaps, SLICE } from './gaps';
import { RIVALS } from './rivals';
import { rng } from './rng';
import { NEEDLE_ROOM } from './scoring';
import type { Storm } from './storm';

export const MAX_TRAFFIC = 96;
/** Vehicles per kilometre of open lane. */
const DENSITY = 8;
/** How busy a quick run can be. The gap solver is best effort, so the busiest asks no more of it than the career's Kennedy Rush Hour. */
export const CROWDS: readonly { readonly name: string; readonly crowd: number }[] =
  [{ name: 'Light', crowd: .65 }, { name: 'Regular', crowd: 1 }, { name: 'Rush Hour', crowd: 1.3 }];
const BEHIND = -190;
const AHEAD = 1500;
/** Spawn positions are centres. Leave room for either end of the longest vehicle. */
const HALF_LENGTH = Math.max(...FLEET.map(({ length }) => length)) / 2;
/** A lane that shuts sooner than this takes no more traffic, so it has emptied before a fast car gets there and nobody has to merge in front of it. */
const CLOSING = 1500;
/** Decisions run at 30 Hz, motion at the full step rate. */
const THINK_EVERY = 4;
/** Seconds of turn signal before a driver moves over, and before one answering high beams does. */
const SIGNAL_LEAD = 1.7, YIELD_LEAD = 0.55;
/** Gaps are judged for a player doing at least this much, m/s. */
const PACE = 45;
/** The solver moves vehicles by these distances, at most PLAN_MOVES of them per decision. */
const SHIFTS = [26, -26, 13, -13] as const;
const PLAN_MOVES = 4;
/** Rows either side of a dead end searched for a vehicle to move. */
const PLAN_REACH = 12;

/** Share of drivers headed for the flyover's lanes who actually take them. */
const QUIET = 0.2;

/** Seconds between looks at who has left the road and who should join it. */
const RECYCLE = 0.12;
/** Seconds from the start to the first patrol escort, and between one and the next. */
const FIRST_ESCORT = 24, NEXT_ESCORT = 85;
/** How far up the road an escort joins, the clear lane it needs there, and how far the patrol car starts behind its charge, metres. */
const ESCORT = { ahead: 1380, room: 75, gap: 34, pace: 29 } as const;
/** A rival's signal, headway in seconds, the braking it plans on, m/s2, and the clear road it needs to join, metres. */
const RACER = { signal: .3, headway: .4, brakes: 9, room: 40 } as const;
/** Seconds between two flashes of a rival's beams at a car in its way, and how long each lasts. */
const ASK = { every: 2.6, lit: .25 } as const;

/** What a driver is doing about lanes. */
export const enum Move { Cruise, Signal, Change }

/** The rightmost of `lanes` that is wide enough to drive in. */
const laneAtEdge = (lanes: number) => Math.floor(lanes + 0.03) - 1;

const TOTAL_SHARE = FLEET.reduce((sum, f) => sum + f.share, 0);
const FLEET_HVY = Uint8Array.from(FLEET, (f) => (f.heavy ? 1 : 0));
const isHeavy = (kind: number) => FLEET_HVY[kind] === 1;

export interface PlayerView { s: number; d: number; v: number; sprawl: number; tune: Pick<Tune, 'length'> }

/** Same-direction traffic in flat arrays. When a vehicle leaves, the last one takes over its index. */
export class Traffic {
  count = 0;
  readonly s = new Float64Array(MAX_TRAFFIC);
  readonly d = new Float32Array(MAX_TRAFFIC);
  readonly prevS = new Float64Array(MAX_TRAFFIC);
  readonly prevD = new Float32Array(MAX_TRAFFIC);
  readonly v = new Float32Array(MAX_TRAFFIC);
  readonly accel = new Float32Array(MAX_TRAFFIC);
  readonly cruise = new Float32Array(MAX_TRAFFIC);
  readonly lane = new Int8Array(MAX_TRAFFIC);
  readonly target = new Int8Array(MAX_TRAFFIC);
  readonly move = new Uint8Array(MAX_TRAFFIC);
  readonly moveT = new Float32Array(MAX_TRAFFIC);
  readonly kind = new Uint8Array(MAX_TRAFFIC);
  readonly seed = new Float32Array(MAX_TRAFFIC);
  readonly length = new Float32Array(MAX_TRAFFIC);
  readonly width = new Float32Array(MAX_TRAFFIC);
  /** 1 while the vehicle is ahead of the player. It flips when one passes the other. */
  readonly ahead = new Uint8Array(MAX_TRAFFIC);
  /** Seconds left of a push from the gap solver, signed: positive sprints, negative eases off. */
  readonly nudge = new Float32Array(MAX_TRAFFIC);
  /** Seconds a flashed driver keeps trying to clear the lane. */
  readonly yielding = new Float32Array(MAX_TRAFFIC);
  /** One more than the lane this driver is leaving because the player flashed. 0 for everyone else. */
  readonly opening = new Uint8Array(MAX_TRAFFIC);
  /** Closest approach while alongside. A negative gap disqualifies this vehicle after contact. */
  readonly clearance = new Float32Array(MAX_TRAFFIC);
  /** How far the body is leaning on its springs from passing air or a knock, positive to the right, and how fast. */
  readonly rock = new Float32Array(MAX_TRAFFIC);
  private readonly rockV = new Float32Array(MAX_TRAFFIC);
  /** 1 once the wreck has hit this vehicle. Its driver brakes to a stop with the hazards on. */
  readonly struck = new Uint8Array(MAX_TRAFFIC);
  /** Seconds a driver who has just been passed too close stays on the brake lights. */
  readonly startled = new Float32Array(MAX_TRAFFIC);
  private readonly patience = new Float32Array(MAX_TRAFFIC);
  private readonly columns = [this.s, this.d, this.prevS, this.prevD, this.v, this.accel, this.cruise, this.lane, this.target,
    this.move, this.moveT, this.kind, this.seed, this.length, this.width, this.ahead, this.nudge, this.yielding, this.opening, this.clearance, this.rock, this.rockV, this.struck, this.startled, this.patience];

  /** How much busier than usual the road is. */
  crowd = 1;

  /** Unboxed per-think snapshot of player (s, d, v, sprawl, length) to avoid getter churn inside loops. */
  private readonly p = new Float64Array(5);
  private readonly f = new Float64Array([FIRST_ESCORT, 0, PACE]);
  /** Seconds until the next patrol escort is due. */
  get escortT(): number { return this.f[0]!; }
  set escortT(v: number) { this.f[0] = v; }

  /** Index in RIVALS of the one on the road, and whether its high beams are on. */
  rival = 0;
  beams = 0;

  /** Rows of clear line ahead of the player at the latest think, before the solver acts. */
  clearRows = ROWS;

  private readonly free = new Uint8Array(ROWS);
  private readonly curFree = new Uint8Array(ROWS);
  private readonly occ = new Uint8Array(ROWS * MAX_LANES);
  private readonly cFrom = new Uint8Array(MAX_TRAFFIC);
  private readonly cTo = new Uint8Array(MAX_TRAFFIC);
  private readonly cMask = new Uint8Array(MAX_TRAFFIC);
  private readonly span = new Int32Array(3);
  private readonly order = new Int16Array(MAX_TRAFFIC);
  private readonly rankOf = new Int16Array(MAX_TRAFFIC);
  private readonly rel = new Float32Array(MAX_TRAFFIC);
  private readonly section = makeSection();
  private readonly bend = makeFrame();
  private random: () => number;
  private tick = 0;
  private sweepReady = false;
  private maxV = 0;

  constructor(
    private readonly track: Track,
    private readonly lanes: LaneSchedule,
    private readonly storm: Storm,
    seed: number,
  ) {
    this.random = rng(seed);
  }

  /** Clear the road and fill it around the player, leaving a calm pocket right ahead. */
  reset(player: PlayerView, seed?: number): void {
    if (seed !== undefined) this.random = rng(seed);
    this.count = this.beams = 0;
    this.tick = 0;
    this.f[1] = 0;
    this.f[0] = FIRST_ESCORT;
    const goal = this.goal(player.s);
    for (let tries = 0; this.count < goal && tries < 4000; tries++) {
      const at = BEHIND + this.random() * (AHEAD - BEHIND);
      if (at >= -20 - HALF_LENGTH && at <= 80 + HALF_LENGTH) continue;
      this.trySpawn(player, at);
    }
    this.think(player);
  }

  step(dt: number, player: PlayerView): void {
    if (this.tick++ % THINK_EVERY === 0) this.think(player);
    const L = this.track.length, count = this.count;
    const { s: ss, d: dd, prevS, prevD, v: vv, accel, nudge, move, moveT, yielding, patience, startled, rock, rockV, lane, target, seed, kind, cruise } = this;
    const driftK = dt * 1.5 < 1 ? dt * 1.5 : 1, changeK = dt * 14 < 1 ? dt * 14 : 1;
    for (let i = 0; i < count; i++) {
      const si = ss[i]!, di = dd[i]!;
      prevS[i] = si;
      prevD[i] = di;
      const vi = vv[i]! + accel[i]! * dt;
      const v = vi > 0 ? vi : 0;
      vv[i] = v;
      let ns = si + v * dt;
      if (ns >= L) ns -= L;
      else if (ns < 0) ns += L;
      ss[i] = ns;
      const ni = nudge[i]!;
      if (ni > 0) nudge[i] = ni > dt ? ni - dt : 0;
      else if (ni < 0) nudge[i] = ni < -dt ? ni + dt : 0;
      const mi = move[i]!;
      if (mi !== Move.Change) {
        const yi = yielding[i]!;
        if (yi > 0) yielding[i] = yi > dt ? yi - dt : 0;
      }
      const pi = patience[i]!;
      if (pi > 0) patience[i] = pi > dt ? pi - dt : 0;
      const sti = startled[i]!;
      if (sti > 0) startled[i] = sti > dt ? sti - dt : 0;
      let nd = di;
      if (mi === Move.Cruise) {
        const drift = Math.sin(ns * 0.011 + seed[i]! * 40) * 0.16;
        nd += ((lane[i]! + 0.5) * LANE + drift - nd) * driftK;
      } else if (mi === Move.Signal) {
        moveT[i] = moveT[i]! + dt;
      } else {
        const ki = kind[i]!, time = ki === RIVAL ? RIVALS[this.rival]!.weave : FLEET_HVY[ki] === 1 ? 3.4 : yielding[i]! > 0 ? 1.42 : 2.3;
        const rawT = moveT[i]! / time + dt / time, t = rawT < 1 ? rawT : 1;
        moveT[i] = t * time;
        const from = (lane[i]! + 0.5) * LANE, to = (target[i]! + 0.5) * LANE;
        const goal = from + (to - from) * (t * t * (3 - 2 * t));
        nd += (goal - nd) * changeK;
        if (t >= 1) {
          lane[i] = target[i]!;
          move[i] = Move.Cruise;
          yielding[i] = 0;
          cruise[i] = this.settle(i, lane[i]!);
          patience[i] = ki === RIVAL ? 0 : 4 + this.random() * 9;
        }
      }
      const rv = rockV[i]! - (rock[i]! * 58 + rockV[i]! * 2.6) * dt;
      rockV[i] = rv;
      rock[i] = rock[i]! + rv * dt;
      nd += rv * dt * 0.05;
      if (ns > 11480 && ns < 22612) {
        const split = splitAt(ns);
        if (split) {
          const room = GORE_HALF + this.width[i]! * 0.5;
          if (di > split.divider) { const lim = split.divider + room; if (nd < lim) nd = lim; }
          else { const lim = split.divider - room; if (nd > lim) nd = lim; }
        }
      }
      dd[i] = nd;
    }
    const spawnT = this.f[1]! - dt;
    if (spawnT <= 0) {
      this.f[1] = RECYCLE;
      this.recycle(player);
      const escortT = this.f[0] = this.f[0]! - RECYCLE;
      if (escortT <= 0) this.escort(player);
    } else this.f[1] = spawnT;
  }

  /** Someone flashed their high beams: the nearest car ahead in the same lane makes room. Returns it, or -1. */
  flash(player: Pick<PlayerView, 's' | 'd'>): number {
    const split = splitAt(player.s);
    let best = -1, nearest = 170;
    for (let i = 0; i < this.count; i++) {
      const gap = this.track.delta(player.s, this.s[i]!);
      if (split && (this.d[i]! > split.divider) !== (player.d > split.divider)) continue;
      if (gap > 0 && gap < nearest && this.kind[i] !== RIVAL && this.move[i] !== Move.Change && Math.abs(this.d[i]! - player.d) < LANE * 0.6) {
        best = i;
        nearest = gap;
      }
    }
    if (best >= 0) {
      this.yielding[best] = 6;
      this.patience[best] = 0;
      if (this.sweepReady && this.move[best] === Move.Signal) this.updateVehicleSweep(best);
    }
    return best;
  }

  /** Set vehicle i rocking away from whatever went past or hit it. */
  shove(i: number, side: -1 | 1, strength: number): void {
    this.rockV[i]! += side * strength * (isHeavy(this.kind[i]!) ? 3.2 : 6.4);
  }

  /** Bring vehicle i to a halt where it is, for good. */
  stop(i: number): void {
    this.struck[i] = 1;
    if (this.move[i] === Move.Signal) this.move[i] = Move.Cruise;
  }

  private think(player: PlayerView): void {
    const { order, rel, s: ss, p } = this, L = this.track.length, half = L * 0.5;
    const ps = p[0] = player.s;
    p[1] = player.d;
    p[2] = player.v;
    p[3] = player.sprawl;
    p[4] = player.tune.length;
    let maxV = 0;
    for (let i = 0; i < this.count; i++) {
      let r = ss[i]! - ps;
      if (r > half) r -= L;
      else if (r < -half) r += L;
      rel[i] = r;
      order[i] = i;
      const vi = this.v[i]!;
      if (vi > maxV) maxV = vi;
    }
    this.maxV = maxV;
    for (let a = 1; a < this.count; a++) {
      const i = order[a]!, r = rel[i]!;
      let b = a - 1;
      for (; b >= 0 && rel[order[b]!]! > r; b--) order[b + 1] = order[b]!;
      order[b + 1] = i;
    }
    for (let rank = 0; rank < this.count; rank++) this.rankOf[order[rank]!] = rank;
    this.prepareGaps(player);
    for (let rank = 0; rank < this.count; rank++) {
      const i = order[rank]!;
      if (this.struck[i]) {
        this.accel[i] = -6.5;
        continue;
      }
      this.follow(i, rank, player);
      if (this.move[i] === Move.Cruise) this.considerLane(i, player);
      else if (this.move[i] === Move.Signal && this.moveT[i]! >= this.lead(i)) this.finishSignal(i, player);
    }
    this.solveGaps();
  }

  /** Seconds vehicle i signals before it moves over, and seconds the move takes. */
  private lead(i: number): number {
    return this.kind[i] === RIVAL ? RACER.signal : this.yielding[i]! > 0 ? YIELD_LEAD : SIGNAL_LEAD;
  }

  private crossing(i: number): number {
    return this.kind[i] === RIVAL ? RIVALS[this.rival]!.weave : isHeavy(this.kind[i]!) ? 3.4 : this.yielding[i]! > 0 ? 1.42 : 2.3;
  }

  private occupies(i: number, lane: number): boolean {
    return this.lane[i] === lane || (this.move[i] !== Move.Cruise && this.target[i] === lane);
  }

  private follow(i: number, rank: number, player: PlayerView): void {
    const ki = this.kind[i]!;
    if (ki === RIVAL) {
      this.accel[i] = this.chase(i, player);
      return;
    }
    const v = this.v[i]!, lane = this.lane[i]!;
    const heavy = FLEET_HVY[ki] === 1;
    const nudge = this.nudge[i]!;
    const wish = this.cruise[i]! * (nudge > 0 ? 1.42 : nudge < 0 ? .84 : 1);
    const strong = nudge > 0 ? 5.5 : heavy ? 1.1 : 2.2;
    const headway = nudge > 0 || ki === PATROL ? 0.6 : 1.5;
    const inv2Sqrt = 1 / (2 * Math.sqrt(strong * 3.2)), baseWant = 4 + v * headway;
    const { order, rel, length, v: vv, count, move, target } = this;
    const relI = rel[i]!, lenI = length[i]!, changing = move[i] === Move.Change, tgtI = target[i]!;
    let worst = 0, seen = 0;
    for (let k = rank + 1; k < count && seen < 2; k++) {
      const j = order[k]!;
      const gap = rel[j]! - relI - (length[j]! + lenI) * 0.5;
      if (gap > 160) break;
      const same = this.occupies(j, lane) || (changing && this.occupies(j, tgtI));
      if (!same) continue;
      const want = baseWant + v * (v - vv[j]!) * inv2Sqrt;
      const r = want > 0 ? want / (gap > 0.6 ? gap : 0.6) : 0;
      if (r > worst) worst = r;
      seen++;
    }
    const p = this.p;
    const toPlayer = -relI - (lenI + p[4]!) * 0.5;
    if (toPlayer > -2 && toPlayer < 120 && Math.abs(p[1]! - this.d[i]!) < 1.9 + p[3]!) {
      const want = baseWant + v * (v - p[2]!) * inv2Sqrt;
      const r = want > 0 ? want / (toPlayer > 0.6 ? toPlayer : 0.6) : 0;
      if (r > worst) worst = r;
    }
    const open = this.lanes.openAhead(lane, this.s[i]!);
    if (open < 170 && !changing) {
      const want = baseWant + v * v * inv2Sqrt;
      const og = open - 25, r = want > 0 ? want / (og > 1 ? og : 1) : 0;
      if (r > worst) worst = r;
    }
    const vw = v / wish, vw2 = vw * vw;
    const a = strong * (1 - vw2 * vw2 - worst * worst);
    this.accel[i] = a > -8.5 ? a : -8.5;
  }

  /** A rival drives what its own engine, brakes and tyres allow, and never harder for being behind. */
  private chase(i: number, player: PlayerView): number {
    const { car, pace } = RIVALS[this.rival]!, { tune } = carOf(car), { bend, track } = this, v = this.v[i]!, lane = this.lane[i]!;
    const grip = tune.grip * (1 - tune.wetLoss * this.storm.intensity) * .8;
    // The gap solver may hold it back, or hurry it along up to its own pace and no further.
    const nudge = this.nudge[i]!;
    let wish = nudge < 0 ? this.cruise[i]! * .84 : nudge > 0 ? Math.max(this.cruise[i]!, Math.min(pace, this.cruise[i]! * 1.42)) : this.cruise[i]!;
    for (let ahead = 0; ahead <= 180; ahead += 60) {
      bend.s = track.wrap(this.s[i]! + ahead);
      bend.d = this.d[i]!;
      track.resolve(bend);
      const curve = Math.abs(bend.kappa), hold = grip + Math.sign(bend.kappa) * 9.81 * Math.sin(bend.bank);
      if (curve * wish * wish > hold) wish = Math.min(wish, Math.sqrt(hold / curve + 2 * RACER.brakes * .6 * ahead));
    }
    const pull = Math.max(.5, Math.min(tune.traction * .8, tune.power / Math.max(v, 12)) - tune.drag * v * v - ROLLING);
    wish = Math.min(wish, this.prospect(i, lane, player), this.move[i] === Move.Change ? this.prospect(i, this.target[i]!, player) : Infinity);
    return Math.max(-tune.brakes * (1 - tune.wetLoss * this.storm.intensity), Math.min(pull, (wish - v) * (wish < v ? 3.5 : 1.6)));
  }

  /** The speed vehicle i can carry in `lane`: what lets it slow for the next car there, or for the end of the lane, or its own pace. */
  private prospect(i: number, lane: number, player: PlayerView): number {
    const { headway, brakes } = RACER, half = this.length[i]! / 2, at = this.rel[i]!, own = this.v[i]!;
    const behind = (pace: number, gap: number) => pace + (gap < 5 ? gap - 5 : Math.sqrt(brakes * Math.max(0, gap - 5 - headway * Math.min(own, pace))));
    let pace = Math.min(this.cruise[i]!, Math.sqrt(brakes * Math.max(0, this.lanes.openAhead(lane, this.s[i]!) - 40)));
    const { order, rel, length, v, count } = this;
    for (let k = this.rankOf[i]! + 1; k < count; k++) {
      const j = order[k]!;
      if (rel[j]! <= at) continue;
      const gap = rel[j]! - at - half - length[j]! / 2;
      if (gap >= 240) {
        if (rel[j]! - at - half - HALF_LENGTH >= 240) break;
        continue;
      }
      if (this.occupies(j, lane)) pace = Math.min(pace, behind(v[j]!, gap));
    }
    if (at < 0 && Math.abs(player.d - laneCentre(lane)) < 2.2 + player.sprawl) pace = Math.min(pace, behind(player.v, -at - half - player.tune.length / 2));
    return Math.max(0, pace);
  }

  /** Trucks stay on the expressway even when yielding or merging out of a closing lane. */
  private reach(i: number): number {
    const s = this.s[i]!;
    return isHeavy(this.kind[i]!) && nearFork(s) ? (1 << FORK.gore) - 1 : lanesInReach(s, this.d[i]!);
  }

  /** Room for vehicle i in `lane`, looking `scale` times the usual safety distance. */
  private fits(i: number, lane: number, scale: number, _player: PlayerView): boolean {
    const s = this.s[i]!, v = this.v[i]!, reaction = this.kind[i] === RIVAL ? this.crossing(i) * .8 / scale : 2.4;
    if (!(this.reach(i) & (1 << lane))) return false;
    if (this.lanes.openAhead(lane, s) < Math.min(720, this.lanes.openAhead(this.lane[i]!, s) + 200)) return false;
    const { order, rel, length, v: vv, count } = this, relI = rel[i]!, lenI = length[i]!, rank = this.rankOf[i]!;
    const maxAhead = lenI * 0.5 + HALF_LENGTH + scale * (7 + v * reaction);
    for (let k = rank + 1; k < count; k++) {
      const j = order[k]!, gap = rel[j]! - relI;
      if (gap >= maxAhead) break;
      if (!this.occupies(j, lane)) continue;
      const bodies = (lenI + length[j]!) / 2;
      const closing = v - vv[j]!;
      if (gap < bodies + scale * (7 + (closing > 0 ? closing : 0) * reaction)) return false;
    }
    const maxBackClose = this.maxV > v ? this.maxV - v : 0;
    const maxBehind = lenI * 0.5 + HALF_LENGTH + scale * (7 + maxBackClose * reaction);
    for (let k = rank - 1; k >= 0; k--) {
      const j = order[k]!, dist = relI - rel[j]!;
      if (dist >= maxBehind) break;
      if (!this.occupies(j, lane)) continue;
      const bodies = (lenI + length[j]!) / 2;
      const closing = dist > 0 ? vv[j]! - v : v - vv[j]!;
      if (dist < bodies + scale * (7 + (closing > 0 ? closing : 0) * reaction)) return false;
    }
    const p = this.p, toPlayer = -relI;
    const lateral = Math.abs(p[1]! - laneCentre(lane));
    if (lateral < LANE * 0.95) {
      const pv = p[2]!;
      const reach = toPlayer < 0 ? 14 + Math.max(0, pv - v) * 3.2 : Math.min(16, 5 + pv) + Math.max(0, v - pv) * 2;
      if (Math.abs(toPlayer) < reach + lenI / 2) return false;
    }
    return true;
  }

  private begin(i: number, lane: number): void {
    this.target[i] = lane;
    this.move[i] = Move.Signal;
    this.moveT[i] = 0;
    if (this.sweepReady) this.updateVehicleSweep(i);
  }

  private finishSignal(i: number, player: PlayerView): void {
    const scale = this.kind[i] === RIVAL ? RIVALS[this.rival]!.nerve : this.lanes.openAhead(this.lane[i]!, this.s[i]!) < 220 ? .3 : 1;
    if (this.fits(i, this.target[i]!, scale, player)) {
      this.move[i] = Move.Change;
      this.moveT[i] = 0;
      if (this.sweepReady) this.updateVehicleSweep(i);
    } else if (this.moveT[i]! > 6) {
      this.move[i] = Move.Cruise;
      this.target[i] = this.lane[i]!;
      if (this.sweepReady) this.updateVehicleSweep(i);
    }
  }

  /** A rival takes whichever lane beside it is quicker, or leads to one that is. */
  private weave(i: number, player: PlayerView): void {
    const lane = this.lane[i]!, { nerve } = RIVALS[this.rival]!;
    let best = this.prospect(i, lane, player) + 1.5, next = lane;
    for (let way = -1; way <= 1; way += 2) {
      if (!this.fits(i, lane + way, nerve, player)) continue;
      const pace = Math.max(this.prospect(i, lane + way, player), Math.min(this.v[i]! - 2, this.prospect(i, lane + 2 * way, player) - 5));
      if (pace > best && this.keepsLineOpen(i, lane + way)) {
        best = pace;
        next = lane + way;
      }
    }
    this.beams = this.patience[i]! > ASK.every - ASK.lit ? 1 : 0;
    if (next !== lane) return this.begin(i, next);
    // Boxed in, it asks the car ahead to move over, as the player can.
    if (best < this.cruise[i]! - 6 && !this.patience[i]) {
      this.patience[i] = ASK.every;
      this.flash({ s: this.s[i]!, d: this.d[i]! });
    }
  }

  private considerLane(i: number, player: PlayerView): void {
    if (this.kind[i] === RIVAL) return this.weave(i, player);
    const lane = this.lane[i]!, s = this.s[i]!;
    const open = this.lanes.openAhead(lane, s);
    if (open < 700) {
      const scale = open < 220 ? 0.25 : 0.7;
      const first = this.seed[i]! < 0.5 ? -1 : 1;
      if (this.fits(i, lane + first, scale, player)) return this.begin(i, lane + first);
      if (this.fits(i, lane - first, scale, player)) return this.begin(i, lane - first);
      return;
    }
    if (this.yielding[i]! > 0) {
      // Signal at once so the driver behind sees the answer, then move over when the gap comes.
      const reach = this.reach(i);
      this.nudge[i] = Math.max(this.nudge[i]!, 1);
      for (let next = lane + 1; next >= lane - 1; next -= 2) {
        if ((reach & (1 << next)) && this.lanes.openAhead(next, s) > 720) return this.begin(i, next);
      }
      return;
    }
    if (this.patience[i]! > 0 || this.kind[i] === PATROL) return;
    this.patience[i] = 0.6 + this.random() * 1.2;
    const slowed = this.cruise[i]! - this.v[i]! > 2;
    if (isHeavy(this.kind[i]!)) {
      const last = nearFork(s) ? FORK.gore - 1 : sectionAt(s, this.section).lanes - 2.5;
      const next = lane < last ? lane + 1 : nearFork(s) && lane > last ? lane - 1 : lane;
      if (next !== lane && this.fits(i, next, 0.7, player)) this.begin(i, next);
      return;
    }
    // Hold the line between dividers. Forced merges and the high beams take priority above.
    if (lanesInReach(s, this.d[i]!) !== ~0 || (!slowed && this.random() >= 0.05)) return;
    const first = slowed || this.random() < 0.5 ? -1 : 1;
    for (let sign = 1; sign >= -1; sign -= 2) {
      const next = lane + first * sign;
      if (this.fits(i, next, slowed ? 0.7 : 1, player) && this.keepsLineOpen(i, next)) return this.begin(i, next);
    }
  }

  /** Metres each vehicle is expected to move ahead (or back) once its current nudge plays out. */
  private readonly shift = new Float32Array(MAX_TRAFFIC);
  /** Open lanes per row before any vehicle is placed. */
  private readonly base = new Uint8Array(ROWS);

  /** Seconds until the player draws level with vehicle i after it moves by `extra` metres. */
  private meets(i: number, extra: number): number {
    return (this.rel[i]! + extra) / Math.max(3, this.f[2]! - this.v[i]!);
  }

  private spanOf(i: number, extra: number, extraLane: number): void {
    const pace = this.f[2]!, maxT = ROWS * SLICE, out = this.span;
    const gapV = pace - this.v[i]!, closing = gapV > 3 ? gapV : 3;
    const rawHalf = (this.length[i]! + 6.5) / (2 * closing), half = rawHalf > SLICE / 2 ? rawHalf : SLICE / 2;
    const at = (this.rel[i]! + extra) / closing;
    if (at + half < 0 || at - half > maxT) {
      out[0] = 0; out[1] = 0; out[2] = 0;
      return;
    }
    let mask = 1 << this.lane[i]!;
    const mv = this.move[i]!;
    if (mv !== Move.Cruise) {
      const changing = mv === Move.Change, duration = this.crossing(i);
      const start = changing ? -this.moveT[i]! : Math.max(0, this.lead(i) - this.moveT[i]!);
      if (changing && at - half > start + duration * .7) mask = 0;
      if (at + half > start + duration * .3) mask |= 1 << this.target[i]!;
    }
    if (extraLane >= 0) mask |= 1 << extraLane;
    out[0] = Math.max(0, Math.round((at - half) / SLICE));
    out[1] = Math.min(ROWS, Math.round((at + half) / SLICE));
    out[2] = mask;
  }

  private addSpan(from: number, to: number, mask: number): void {
    if (from >= to || !mask) return;
    const { occ, curFree } = this;
    for (let m = mask; m; m &= m - 1) {
      const l = 31 - Math.clz32(m & -m), bit = 1 << l, off = l * ROWS;
      for (let r = from; r < to; r++) {
        occ[off + r] = occ[off + r]! + 1;
        curFree[r] = curFree[r]! & ~bit;
      }
    }
  }

  private removeSpan(from: number, to: number, mask: number): void {
    if (from >= to || !mask) return;
    const { occ, curFree, base } = this;
    for (let m = mask; m; m &= m - 1) {
      const l = 31 - Math.clz32(m & -m), bit = 1 << l, off = l * ROWS;
      for (let r = from; r < to; r++) {
        const c = occ[off + r]! - 1;
        occ[off + r] = c;
        if (c === 0 && (base[r]! & bit)) curFree[r] = curFree[r]! | bit;
      }
    }
  }

  private buildSweep(): void {
    this.occ.fill(0);
    this.curFree.set(this.base);
    const { count, shift, cFrom, cTo, cMask, span, occ, curFree } = this;
    for (let i = 0; i < count; i++) {
      this.spanOf(i, shift[i]!, -1);
      const from = cFrom[i] = span[0]!, to = cTo[i] = span[1]!, mask = cMask[i] = span[2]!;
      if (from >= to || !mask) continue;
      if ((mask & (mask - 1)) === 0) {
        const off = (31 - Math.clz32(mask)) * ROWS, clear = ~mask;
        for (let r = from; r < to; r++) {
          occ[off + r] = occ[off + r]! + 1;
          curFree[r] = curFree[r]! & clear;
        }
      } else this.addSpan(from, to, mask);
    }
    this.sweepReady = true;
  }

  private quickSweep(): number {
    const { count, length, v, rel, lane, target, move, moveT, free, base } = this, pace = this.f[2]!, maxT = ROWS * SLICE;
    free.set(base);
    for (let i = 0; i < count; i++) {
      const gapV = pace - v[i]!, closing = gapV > 3 ? gapV : 3;
      const rawHalf = (length[i]! + 6.5) / (2 * closing), half = rawHalf > SLICE / 2 ? rawHalf : SLICE / 2;
      const at = rel[i]! / closing;
      if (at + half < 0 || at - half > maxT) continue;
      let mask = 1 << lane[i]!;
      const mv = move[i]!;
      if (mv !== Move.Cruise) {
        const changing = mv === Move.Change, duration = this.crossing(i);
        const start = changing ? -moveT[i]! : Math.max(0, this.lead(i) - moveT[i]!);
        if (changing && at - half > start + duration * .7) mask = 0;
        if (at + half > start + duration * .3) mask |= 1 << target[i]!;
      }
      if (!mask) continue;
      const from = Math.max(0, Math.round((at - half) / SLICE)), to = Math.min(ROWS, Math.round((at + half) / SLICE)), clear = ~mask;
      for (let r = from; r < to; r++) free[r] = free[r]! & clear;
    }
    return scanGaps(free, MAX_LANES);
  }

  private updateVehicleSweep(i: number): void {
    const oFrom = this.cFrom[i]!, oTo = this.cTo[i]!, oMask = this.cMask[i]!;
    this.spanOf(i, this.shift[i]!, -1);
    const nFrom = this.span[0]!, nTo = this.span[1]!, nMask = this.span[2]!;
    if (oFrom === nFrom && oTo === nTo && oMask === nMask) return;
    this.removeSpan(oFrom, oTo, oMask);
    this.cFrom[i] = nFrom;
    this.cTo[i] = nTo;
    this.cMask[i] = nMask;
    this.addSpan(nFrom, nTo, nMask);
  }

  private sweep(moved = -1, extra = 0, extraLane = -1): number {
    if (moved < 0) {
      if (this.sweepReady) return scanGaps(this.curFree, MAX_LANES);
      return this.quickSweep();
    }
    if (!this.sweepReady) this.buildSweep();
    const { free, curFree, occ, base, cFrom, cTo, cMask, span } = this;
    const oFrom = cFrom[moved]!, oTo = cTo[moved]!, oMask = cMask[moved]!;
    if (extra === 0 && extraLane >= 0) {
      const bit = 1 << extraLane;
      if (oFrom >= oTo || (oMask & bit)) return scanGaps(curFree, MAX_LANES);
      free.set(curFree);
      for (let r = oFrom; r < oTo; r++) free[r] = free[r]! & ~bit;
      return scanGaps(free, MAX_LANES);
    }
    this.spanOf(moved, extra, extraLane);
    const nFrom = span[0]!, nTo = span[1]!, nMask = span[2]!;
    if (oFrom === nFrom && oTo === nTo && oMask === nMask) return scanGaps(curFree, MAX_LANES);
    free.set(curFree);
    if (oFrom < oTo && oMask) {
      if ((oMask & (oMask - 1)) === 0) {
        const off = (31 - Math.clz32(oMask)) * ROWS;
        for (let r = oFrom; r < oTo; r++) {
          if (occ[off + r] === 1 && (base[r]! & oMask)) free[r] = free[r]! | oMask;
        }
      } else {
        for (let m = oMask; m; m &= m - 1) {
          const l = 31 - Math.clz32(m & -m), bit = 1 << l, off = l * ROWS;
          for (let r = oFrom; r < oTo; r++) {
            if (occ[off + r] === 1 && (base[r]! & bit)) free[r] = free[r]! | bit;
          }
        }
      }
    }
    if (nFrom < nTo && nMask) {
      const clear = ~nMask;
      for (let r = nFrom; r < nTo; r++) free[r] = free[r]! & clear;
    }
    return scanGaps(free, MAX_LANES);
  }

  private keepsLineOpen(i: number, lane: number): boolean {
    const at = this.meets(i, 0);
    return at < 0 || at > ROWS * SLICE || this.sweep(i, 0, lane) === ROWS;
  }

  private prepareGaps(_player: PlayerView): void {
    const p = this.p, ps = p[0]!, pd = p[1]!, pace = this.f[2] = Math.max(PACE, p[2]!);
    const wave = this.storm.waveActive, L = this.track.length, stepS = SLICE * pace, lanes = this.lanes;
    for (let row = 0; row < ROWS; row++) {
      let s = ps + row * stepS;
      while (s >= L) s -= L;
      while (s < 0) s += L;
      let mask = lanes.maskAt(s);
      if (wave && this.storm.washes(s, row * SLICE)) mask &= ~(1 << laneAtEdge(sectionAt(s, this.section).lanes));
      const split = s > 11480 && s < 22612 ? splitAt(s) : undefined;
      this.base[row] = split ? mask & branchMask(split, pd) : mask;
    }
    this.shift.fill(0);
    this.sweepReady = false;
  }

  private solveGaps(): void {
    this.clearRows = this.sweep();
    if (this.clearRows === ROWS) return;
    if (!this.sweepReady) this.buildSweep();
    for (let i = 0; i < this.count; i++) {
      const s = this.nudge[i]! * 9;
      if (s !== 0) {
        this.shift[i] = s;
        this.updateVehicleSweep(i);
      }
    }
    let reached = this.sweep();
    for (let k = 0; k < PLAN_MOVES && reached < ROWS; k++) {
      let best = -1, bestShift = 0, furthest = reached;
      for (let i = 0; i < this.count; i++) {
        if (Math.abs(this.meets(i, this.shift[i]!) - reached * SLICE) > PLAN_REACH * SLICE) continue;
        const leaving = this.cruise[i]! > this.v[i]! + 3 && this.roomFor(i, SHIFTS[0]) >= 0;
        for (let m = 0; m < SHIFTS.length; m++) {
          const move = SHIFTS[m]!;
          if (Math.abs(move) <= Math.abs(this.shift[i]!)) continue;
          if (this.nudge[i]! * move < 0 || ((leaving || splitAt(this.s[i]!)) && move < 0) || this.roomFor(i, move) < 0) continue;
          const score = this.sweep(i, move) - (isHeavy(this.kind[i]!) ? 1 : 0) + (leaving ? 0.5 : 0);
          if (score > furthest) {
            furthest = score;
            best = i;
            bestShift = move;
          }
        }
      }
      if (best < 0) return;
      this.shift[best] = bestShift;
      this.nudge[best] = Math.sign(bestShift) * 1.4;
      this.updateVehicleSweep(best);
      reached = this.sweep();
    }
  }

  private roomFor(i: number, shift: number): number {
    let room = 400;
    const headway = shift > 0 ? 4 + .6 * this.v[i]! : 6;
    const laneI = this.lane[i]!, relI = this.rel[i]!, lenI = this.length[i]!, absShift = Math.abs(shift);
    const { order, rel, length, lane, move, target, count } = this, rank = this.rankOf[i]!;
    const maxExtra = absShift + lenI * 0.5 + HALF_LENGTH + headway;
    if (shift > 0) {
      for (let k = rank + 1; k < count; k++) {
        const j = order[k]!, gap = rel[j]! - relI;
        if (gap <= 0) continue;
        if (gap - maxExtra >= room) break;
        if (lane[j] !== laneI && (move[j] === Move.Cruise || target[j] !== laneI)) continue;
        const r = gap - absShift - (lenI + length[j]!) * 0.5 - headway;
        if (r < room) {
          room = r;
          if (room < 0) return room;
        }
      }
    } else {
      for (let k = rank - 1; k >= 0; k--) {
        const j = order[k]!, gap = relI - rel[j]!;
        if (gap <= 0) continue;
        if (gap - maxExtra >= room) break;
        if (lane[j] !== laneI && (move[j] === Move.Cruise || target[j] !== laneI)) continue;
        const r = gap - absShift - (lenI + length[j]!) * 0.5 - headway;
        if (r < room) {
          room = r;
          if (room < 0) return room;
        }
      }
    }
    return room;
  }

  private recycle(player: PlayerView): void {
    const L = this.track.length, half = L * 0.5, ps = player.s, ss = this.s;
    for (let i = this.count - 1; i >= 0; i--) {
      let rel = ss[i]! - ps;
      if (rel > half) rel -= L;
      else if (rel < -half) rel += L;
      if (rel < BEHIND - 10 || rel > AHEAD + 60) this.remove(i);
    }
    const goal = this.goal(player.s);
    for (let k = 0; k < 3 && this.count < goal; k++) {
      const behind = player.v < 36 && this.random() < 0.4;
      this.trySpawn(player, behind ? BEHIND + this.random() * 40 : AHEAD - 260 * this.random());
    }
  }

  private remove(i: number): void {
    const last = --this.count;
    if (i === last) return;
    for (let c = 0; c < this.columns.length; c++) {
      const a = this.columns[c]!;
      a[i] = a[last]!;
    }
  }

  /** Speed driver i settles at in `lane`: 55-65 MPH on the right, up to about 100 on the left. */
  private settle(i: number, lane: number): number {
    const own = this.seed[i]! - 0.5;
    // Similar speeds preserve the stagger on the two-lane flyover.
    if (nearFork(this.s[i]!) && lane > FORK.gore && this.kind[i] !== RIVAL) return 36 + own * 2;
    if (this.kind[i] === PATROL) return ESCORT.pace;
    if (this.kind[i] === RIVAL) return this.cruise[i]!;
    if (isHeavy(this.kind[i]!)) return 27 + own * 3;
    return 28.5 + (1 - laneRank(this.s[i]!, lane, sectionAt(this.s[i]!, this.section).lanes)) * 13 + own * 4;
  }

  /** How many vehicles the road around s should carry, from the lanes open there. */
  private goal(s: number): number {
    let open = 0;
    const samples = 12;
    for (let k = 0; k < samples; k++) {
      const at = s + BEHIND + ((AHEAD - BEHIND) * k) / samples;
      for (let l = 0; l < MAX_LANES; l++) if (this.lanes.openAhead(l, at) > CLOSING) open++;
    }
    return Math.min(MAX_TRAFFIC, Math.round(((open / samples) * DENSITY * this.crowd * (AHEAD - BEHIND)) / 1000));
  }

  private pickKind(): number {
    let roll = this.random() * TOTAL_SHARE;
    let kind = 0;
    while (roll >= FLEET[kind]!.share) roll -= FLEET[kind++]!.share;
    return kind;
  }

  private trySpawn(player: PlayerView, at: number): void {
    const s = this.track.wrap(player.s + at);
    const laneCount = laneAtEdge(sectionAt(s, this.section).lanes) + 1;
    const kind = this.pickKind();
    const heavy = isHeavy(kind);
    // Trucks keep out of the flyover, which is signed for cars only and stays quiet: the fast way round, for fewer passes.
    const fork = nearFork(s), roll = this.random();
    const lane = !heavy ? Math.floor(roll * laneCount) : fork ? Math.min(FORK.gore, laneCount) - 1 : laneCount - 1 - Math.floor(roll * 2);
    if (this.lanes.openAhead(lane, s) < CLOSING || (fork && lane > FORK.gore && this.random() > QUIET)) return;
    const { length } = FLEET[kind]!;
    const branch = lanesInReach(s, laneCentre(lane));
    // On a two-lane branch, stagger adjacent lanes by a full weave at 50 m/s closing speed.
    const narrow = branch === 0b11 || splitAt(s) === DECK || (fork && lane > FORK.gore);
    const spread = !fork ? 1 : lane > FORK.gore ? 3 : 1.8;
    for (let j = 0; j < this.count; j++) {
      const adjacent = narrow && Math.abs(lane - this.lane[j]!) === 1 && (branch & (1 << this.lane[j]!));
      const same = this.occupies(j, lane);
      if (!adjacent && !same) continue;
      const gap = Math.abs(this.track.delta(this.s[j]!, s)) - (length + this.length[j]!) / 2;
      if (adjacent && gap < player.tune.length + CHANGE_ROWS * SLICE * 50) return;
      if (same && gap < (20 + this.random() * 24) * spread) return;
    }
    const i = this.draft(kind, s, this.random()), speed = this.settle(i, lane);
    if (at < 0 && speed < player.v + 1) return;
    // Leave room to match the next car's pace on a rolling start in rain.
    if (at > 0 && Math.abs(laneCentre(lane) - player.d) < LANE / 2 &&
        at < 15 + Math.max(0, player.v - speed) ** 2 / (2 * 9)) return;
    this.join(i, lane, speed, at > 0, this.random() * 6);
  }

  /** Write down a vehicle that may yet join the road at `s`. Returns the place it would take. */
  private draft(kind: number, s: number, seed: number): number {
    const i = this.count;
    this.kind[i] = kind;
    this.seed[i] = seed;
    this.s[i] = s;
    return i;
  }

  /** Put the drafted vehicle i on the road. */
  private join(i: number, lane: number, speed: number, ahead: boolean, patience: number): void {
    const { length, width } = this.kind[i] === RIVAL ? carOf(RIVALS[this.rival]!.car).tune : FLEET[this.kind[i]!]!;
    this.count++;
    this.prevS[i] = this.s[i]!;
    this.d[i] = this.prevD[i] = laneCentre(lane);
    this.v[i] = this.cruise[i] = speed;
    this.accel[i] = 0;
    this.lane[i] = this.target[i] = lane;
    this.move[i] = Move.Cruise;
    this.moveT[i] = 0;
    this.length[i] = length;
    this.width[i] = width;
    this.ahead[i] = ahead ? 1 : 0;
    this.clearance[i] = NEEDLE_ROOM;
    this.nudge[i] = this.yielding[i] = this.opening[i] = this.rock[i] = this.rockV[i] = this.struck[i] = this.startled[i] = 0;
    this.patience[i] = patience;
  }

  /**
   * A patrol car with its roof lights going sees a driverless hauler through town. Both are traffic like any other, so the
   * solver keeps a line open past them. They wait for a clear stretch of the lane trucks keep to, far enough off to be seen coming.
   */
  private escort(player: PlayerView): void {
    for (let i = 0; i < this.count; i++) if (this.kind[i] === PATROL) return;
    const s = this.track.wrap(player.s + ESCORT.ahead), behind = this.track.wrap(s - ESCORT.gap);
    const lane = laneAtEdge(sectionAt(s, this.section).lanes) - 1;
    if (this.count + 2 > MAX_TRAFFIC || nearFork(s) || this.lanes.openAhead(lane, behind) < 900) return;
    for (let j = 0; j < this.count; j++) if (this.occupies(j, lane) && Math.abs(this.track.delta(s, this.s[j]!)) < ESCORT.room) return;
    this.escortT = NEXT_ESCORT;
    // The seeds only choose the paint: a white trailer and a white car.
    this.join(this.draft(HAULER, s, .1), lane, ESCORT.pace - 2, true, 0);
    this.join(this.draft(PATROL, behind, .37), lane, ESCORT.pace, true, 0);
  }

  /** Index of the rival's car, or -1 with none on the road. */
  rivalAt(): number {
    for (let i = 0; i < this.count; i++) if (this.kind[i] === RIVAL) return i;
    return -1;
  }

  /** Put a rival on the player's road, `at` metres from the player, in the lane there with the most room. False when none has enough. */
  send(rival: number, player: PlayerView, at: number, speed: number): boolean {
    const s = this.track.wrap(player.s + at), reach = lanesInReach(player.s, player.d);
    let best = -1, most: number = RACER.room;
    for (let lane = 0; lane < MAX_LANES; lane++) {
      if (!(reach & (1 << lane)) || this.lanes.openAhead(lane, s) < 900) continue;
      let room = 200;
      for (let j = 0; j < this.count; j++) if (this.occupies(j, lane)) room = Math.min(room, Math.abs(this.track.delta(s, this.s[j]!)));
      if (room > most) {
        most = room;
        best = lane;
      }
    }
    if (best < 0 || this.count === MAX_TRAFFIC) return false;
    this.rival = rival;
    this.beams = 0;
    this.join(this.draft(RIVAL, s, .5), best, speed, at > 0, 0);
    return true;
  }
}

export const MAX_ONCOMING = 56;

/** Opposite carriageway. Scenery only, so it just streams past at constant speed. */
export class Oncoming {
  readonly s = new Float64Array(MAX_ONCOMING);
  readonly prevS = new Float64Array(MAX_ONCOMING);
  readonly d = new Float32Array(MAX_ONCOMING);
  readonly v = new Float32Array(MAX_ONCOMING);
  readonly kind = new Uint8Array(MAX_ONCOMING);
  readonly seed = new Float32Array(MAX_ONCOMING);
  readonly lane = new Uint8Array(MAX_ONCOMING);

  constructor(private readonly track: Track, seed: number) {
    const random = rng(seed);
    for (let i = 0; i < MAX_ONCOMING; i++) {
      this.seed[i] = random();
      this.lane[i] = i % 3;
      this.kind[i] = i % 9 === 2 ? 6 : i % 13 === 5 ? 5 : i % 11 === 7 ? 7 + (i % 3) : Math.floor(random() * 5);
      this.v[i] = 34 - this.lane[i]! * 3 + random() * 1.5;
    }
  }

  reset(playerS: number): void {
    for (let i = 0; i < MAX_ONCOMING; i++) {
      this.put(i, this.track.wrap(playerS - 150 + ((i + this.seed[i]! * 0.7) / MAX_ONCOMING) * 1650));
    }
  }

  /** Stand car i at `s` without interpolating from its previous position. */
  put(i: number, s: number): void {
    this.s[i] = this.prevS[i] = s;
    this.d[i] = 2 * this.track.medianAt(s) - (this.lane[i]! + .5) * LANE;
  }

  step(dt: number, playerS: number): void {
    const { s: ss, prevS, v, d, lane } = this, L = this.track.length, half = L * 0.5, med = this.track.median;
    for (let i = 0; i < MAX_ONCOMING; i++) {
      const prev = ss[i]!;
      prevS[i] = prev;
      let s = prev - v[i]! * dt;
      if (s < 0) s += L;
      else if (s >= L) s -= L;
      let rel = s - playerS;
      if (rel > half) rel -= L;
      else if (rel < -half) rel += L;
      if (rel < -150) {
        s += 1650;
        if (s >= L) s -= L;
        prevS[i] = s;
      }
      ss[i] = s;
      const j = s | 0, m = med[j]!;
      d[i] = 2 * (m + (med[j + 1]! - m) * (s - j)) - (lane[i]! + .5) * LANE;
    }
  }
}
