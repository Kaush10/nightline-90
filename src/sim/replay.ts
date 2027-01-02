import { LANE } from '../world/corridor';
import type { Track } from '../world/track';
import type { CarId } from './cars';
import { FLEET, RIVAL } from './fleet';
import { Pl, type Player, STATE } from './player';
import { COMBO_TIME, Sc } from './scoring';
import type { Sim, SimEvent } from './sim';
import { SKY } from './storm';
import { MAX_ONCOMING, MAX_TRAFFIC } from './traffic';

const FLEET_LEN = Float32Array.from(FLEET, (f) => f.length);

/** Steps per second. */
const RATE = 120;
const EVERY = 12; // Ten samples per second at 120 Hz.
export const CAPACITY = 36000 * 3;

/** The tape films every second step and holds the last fifteen seconds. */
const FILM_EVERY = 2, FRAMES = 900;
/** Seconds between two frames of it. */
export const FRAME = FILM_EVERY / RATE;
/** Seconds filmed after a run ends, while the pieces come to rest. */
const AFTERMATH = 4;
/** Events the tape can hold. A busy fifteen seconds has about a hundred. */
const NOTES = 512;
/** The road stays alive after the finish, but the driver has stopped scoring. */
export const afterFinish = (e: SimEvent): boolean =>
  e.kind === 'pass' || e.kind === 'thunder' || e.kind === 'wave' || e.kind === 'barrel' || e.kind === 'crunch';
const enum M { Time, Ticks, Traffic, Wrecked, Side, Count }
const enum C { Rel, D, V, Accel, Rock, Startled, MoveT, Seed, Bits, Count }

export interface Replay {
  readonly car: CarId;
  readonly speed: number;
  /** Road position in centimetres and heading relative to the road in milliradians. */
  readonly path: readonly number[];
}

export class Recorder {
  private readonly data = new Int32Array(CAPACITY);
  private speed = 0;
  ticks = 0;
  /** The tape: the whole scene, in rings that run over their own beginning. */
  private readonly marks = new Float64Array(FRAMES * M.Count);
  /** Three extra seconds let the boost spring settle before the oldest visible frame. */
  private readonly boosts = new Uint8Array(FRAMES + 3 / FRAME);
  private readonly body = new Float64Array(FRAMES * STATE);
  private readonly sky = new Float64Array(FRAMES * SKY);
  private readonly cars = new Float32Array(FRAMES * MAX_TRAFFIC * C.Count);
  private readonly oncoming = new Float32Array(FRAMES * MAX_ONCOMING);
  private readonly notes = new Array<SimEvent>(NOTES);
  private readonly noteSteps = new Int32Array(NOTES);
  /** Steps lived through since the tape was started, frames and events put on it, and the step it stops at. */
  private steps = 0;
  private frames = 0;
  private noted = 0;
  private last = Infinity;

  start(player: Player): void {
    this.speed = player.v;
    this.ticks = 0;
    this.write(player, 0);
    this.rewind();
  }

  rewind(): void {
    this.steps = this.frames = this.noted = 0;
    this.last = Infinity;
  }

  step(player: Player): void {
    if (++this.ticks % EVERY === 0) this.write(player, this.ticks / EVERY * 3);
  }

  private write(player: Player, i: number): void {
    if (i >= CAPACITY) return;
    this.data[i] = Math.round(player.s * 100);
    this.data[i + 1] = Math.round(player.d * 100);
    this.data[i + 2] = Math.round(player.psi * 1000);
  }

  save(car: CarId): Replay | undefined {
    if (this.ticks < EVERY) return;
    return { car, speed: this.speed, path: Array.from(this.data.subarray(0, (1 + Math.floor(this.ticks / EVERY)) * 3)) };
  }

  /** The run is over. Film a little more, then keep what is on the tape. */
  wrap(): void {
    // Stop on a filmed step so no note can outlive the last frame.
    this.last = this.steps - this.steps % FILM_EVERY + AFTERMATH * RATE;
  }

  /** True once the tape has everything it is going to have. */
  get wrapped(): boolean {
    return this.steps >= this.last;
  }

  /** Something happened during the step about to be filmed. */
  note(e: SimEvent): void {
    if (this.wrapped || this.last !== Infinity && !afterFinish(e)) return;
    const i = this.noted++ % NOTES;
    this.notes[i] = e;
    this.noteSteps[i] = this.steps + 1;
  }

  /** Film the step the simulation has just taken. */
  film({ time, wrecked, player, storm, traffic, oncoming, track }: Sim): void {
    if (this.wrapped || ++this.steps % FILM_EVERY) return;
    this.boosts[this.frames % this.boosts.length] = Number(player.boosting);
    const frame = this.frames++ % FRAMES, { marks, cars } = this, m = frame * M.Count;
    marks[m + M.Time] = time;
    marks[m + M.Ticks] = this.ticks;
    marks[m + M.Traffic] = traffic.count;
    marks[m + M.Wrecked] = wrecked ? 1 : 0;
    marks[m + M.Side] = player.contact.side;
    this.body.set(player.f, frame * STATE);
    this.sky.set(storm.f, frame * SKY);
    // Positions fit single precision once they are measured from the car.
    const { s, d, v, accel, rock, startled, moveT, seed, kind, move, lane, target, yielding, struck } = traffic;
    const L = track.length, half = L / 2, from = player.s;
    for (let i = 0, o = frame * MAX_TRAFFIC * C.Count; i < traffic.count; i++, o += C.Count) {
      const rel = s[i]! - from;
      cars[o + C.Rel] = rel > half ? rel - L : rel < -half ? rel + L : rel;
      cars[o + C.D] = d[i]!;
      cars[o + C.V] = v[i]!;
      cars[o + C.Accel] = accel[i]!;
      cars[o + C.Rock] = rock[i]!;
      cars[o + C.Startled] = startled[i]!;
      cars[o + C.MoveT] = moveT[i]!;
      cars[o + C.Seed] = seed[i]!;
      cars[o + C.Bits] = kind[i]! | move[i]! << 4 | lane[i]! << 6 | target[i]! << 9 | (yielding[i]! > 0 ? 1 : 0) << 12 | struck[i]! << 13
        | (kind[i] === RIVAL ? traffic.rival << 14 | traffic.beams << 17 : 0);
    }
    for (let i = 0, o = frame * MAX_ONCOMING; i < MAX_ONCOMING; i++) {
      const rel = oncoming.s[i]! - from;
      this.oncoming[o + i] = rel > half ? rel - L : rel < -half ? rel + L : rel;
    }
  }

  private get held(): number {
    return Math.min(this.frames, FRAMES);
  }

  get firstBoostFrame(): number {
    return this.held - Math.min(this.frames, this.boosts.length);
  }

  boostingAt(frame: number): boolean {
    return this.boosts[(this.frames - this.held + frame) % this.boosts.length] !== 0;
  }

  /** Use the same tick clock as noteTime so a note on the last frame is reachable. */
  get length(): number {
    return Math.max(0, this.held - 1) * FILM_EVERY / RATE;
  }

  /** Events on the tape run from `firstNote` up to `lastNote`, oldest first. */
  get firstNote(): number {
    return Math.max(0, this.noted - NOTES);
  }

  get lastNote(): number {
    return this.noted;
  }

  noteAt(n: number): SimEvent {
    return this.notes[n % NOTES]!;
  }

  /** Seconds into the tape event `n` happened. Negative for one the tape has already run over. */
  noteTime(n: number): number {
    return (this.noteSteps[n % NOTES]! - (this.frames - this.held + 1) * FILM_EVERY) / RATE;
  }

  /** Make `sim` the scene `seconds` into the tape, between the two frames either side of it. */
  read(seconds: number, sim: Sim, full = true): void {
    // Discrete state belongs to the frame reached, including the very last one.
    const last = this.held - 1, u = Math.max(0, Math.min(last, seconds / FRAME));
    const k = Math.floor(u + 1e-10), t = Math.max(0, u - k);
    const a = (this.frames - this.held + k) % FRAMES, b = k === last ? a : (a + 1) % FRAMES, { marks, body, sky, cars, oncoming } = this;
    const { player, storm, traffic, track, f: sf } = sim, plf = player.f, stf = storm.f, m = a * M.Count, n = b * M.Count;
    const L = track.length, half = L * .5;
    sf[2] = marks[m + M.Time]! + (marks[n + M.Time]! - marks[m + M.Time]!) * t;
    sf[1] = marks[m + M.Ticks]! + (marks[n + M.Ticks]! - marks[m + M.Ticks]!) * t;
    sim.wrecked = marks[m + M.Wrecked]! > 0;
    player.boosting = this.boostingAt(k);
    player.contact.side = marks[m + M.Side]! as -1 | 0 | 1;
    for (let i = 0, p = a * STATE, q = b * STATE; i < STATE; i++) plf[i] = body[p + i]! + (body[q + i]! - body[p + i]!) * t;
    for (let i = 0, p = a * SKY, q = b * SKY; i < SKY; i++) stf[i] = sky[p + i]! + (sky[q + i]! - sky[p + i]!) * t;
    // The next wave rears up somewhere else altogether. There is nothing to see half way to it.
    if (sky[b * SKY + 8]! < sky[a * SKY + 8]!) for (let i = 7; i < 9; i++) stf[i] = sky[a * SKY + i]!;
    sim.scoring.f[Sc.Draft] = plf[Pl.Draft]!;
    // The first number in the state is the way along the loop, which starts again at its end.
    const from = body[a * STATE]!;
    let moved = body[b * STATE]! - from;
    if (moved > half) moved -= L;
    else if (moved < -half) moved += L;
    let ps = from + moved * t;
    if (ps < 0 || ps >= L) {
      ps %= L;
      if (ps < 0) ps += L;
    }
    plf[Pl.S] = ps;

    // Between displayed frames only the rival needs a pose, for the light moving across its paint.
    const count = marks[m + M.Traffic]!, after = marks[n + M.Traffic]!;
    const { s: ts, prevS: tPrevS, d: td, prevD: tPrevD, v: tv, accel: tAccel, rock: tRock, startled: tStartled, moveT: tMoveT, seed: tSeed, kind: tKind, length: tLen, move: tMove, lane: tLane, target: tTarget, yielding: tYield, struck: tStruck } = traffic;
    traffic.count = 0;
    for (let car = 0, p = a * MAX_TRAFFIC * C.Count, q = b * MAX_TRAFFIC * C.Count; car < count; car++, p += C.Count, q += C.Count) {
      const bits = cars[p + C.Bits]!, kind = bits & 15;
      if (!full && kind !== RIVAL) continue;
      const i = traffic.count++, v = cars[p + C.V]!;
      // When a vehicle leaves, another takes its place in the list. Let this one roll on for the rest of the frame.
      const same = car < after && cars[q + C.Seed] === cars[p + C.Seed];
      const along = same ? moved + cars[q + C.Rel]! - cars[p + C.Rel]! : v * FRAME, aside = same ? cars[q + C.D]! - cars[p + C.D]! : 0;
      let cs = from + cars[p + C.Rel]! + along * t;
      if (cs < 0 || cs >= L) {
        cs %= L;
        if (cs < 0) cs += L;
      }
      ts[i] = tPrevS[i] = cs;
      const cd = td[i] = cars[p + C.D]! + aside * t;
      // One step's worth, which is what turns the nose into a lane change.
      tPrevD[i] = cd - aside / FILM_EVERY;
      tv[i] = v;
      tAccel[i] = cars[p + C.Accel]!;
      tRock[i] = cars[p + C.Rock]! + (same ? cars[q + C.Rock]! - cars[p + C.Rock]! : 0) * t;
      tStartled[i] = cars[p + C.Startled]!;
      tMoveT[i] = cars[p + C.MoveT]!;
      tSeed[i] = cars[p + C.Seed]!;
      tKind[i] = kind;
      tLen[i] = FLEET_LEN[kind]!;
      if (kind === RIVAL) {
        traffic.rival = bits >> 14 & 7;
        traffic.beams = bits >> 17 & 1;
      }
      tMove[i] = bits >> 4 & 3;
      tLane[i] = bits >> 6 & 7;
      tTarget[i] = bits >> 9 & 7;
      tYield[i] = bits >> 12 & 1;
      tStruck[i] = bits >> 13 & 1;
    }
    if (!full) return;
    const { s: onS, prevS: onPrevS, d: onD, lane: onLane } = sim.oncoming, med = track.median;
    for (let i = 0, p = a * MAX_ONCOMING, q = b * MAX_ONCOMING; i < MAX_ONCOMING; i++) {
      const rel = oncoming[p + i]!, step = moved + oncoming[q + i]! - rel;
      // One that has gone by comes round again far up the road.
      let os = from + rel + (step > -10 && step < 10 ? step : 0) * t;
      if (os < 0 || os >= L) {
        os %= L;
        if (os < 0) os += L;
      }
      onS[i] = onPrevS[i] = os;
      const j = os | 0, mv = med[j]!;
      onD[i] = 2 * (mv + (med[j + 1]! - mv) * (os - j)) - (onLane[i]! + .5) * LANE;
    }
  }
}

/** A part of a clip worth going straight to, and the second it starts. */
export type Moment = { readonly at: number } & (
  | { readonly kind: 'trap'; readonly mph: number }
  | { readonly kind: 'razor'; readonly passes: number }
  | { readonly kind: 'needle' | 'beaten' | 'overtake' | 'wreck' });

type Notes = readonly (readonly [e: SimEvent, seconds: number])[];

/** The event of a kind that paid the most, and the first of those that paid the same. */
function richest(notes: Notes, kind: 'needle' | 'beaten' | 'overtake'): Moment | undefined {
  let best: Moment | undefined, most = 0;
  for (const [e, at] of notes) if (e.kind === kind && e.points > most) {
    most = e.points;
    best = { kind, at };
  }
  return best;
}

/** The fastest speed trap, the longest run of razor-close passes, the best gap threaded, the rival beaten or else overtaken, and the wreck, in the order they happen. */
export function moments(notes: Notes): Moment[] {
  let trap: Moment & { kind: 'trap' } | undefined, razor: Moment & { kind: 'razor' } | undefined, wreck: Moment | undefined;
  let from = 0, passes = 0, last = -Infinity;
  for (const [e, at] of notes) {
    if (e.kind === 'wreck') wreck = { kind: 'wreck', at };
    if (e.kind === 'trap' && e.mph > (trap?.mph ?? 0)) trap = { kind: 'trap', at, mph: e.mph };
    if (e.kind !== 'near-miss' || e.grade !== 'razor') continue;
    // Compare tape ticks so a pass exactly at expiry starts a new chain.
    const tick = Math.round(at * RATE);
    if (tick - last >= COMBO_TIME * RATE) {
      from = at;
      passes = 0;
    }
    last = tick;
    if (++passes > (razor?.passes ?? 0)) razor = { kind: 'razor', at: from, passes };
  }
  return [trap, razor, richest(notes, 'needle'), richest(notes, 'beaten') ?? richest(notes, 'overtake'), wreck].filter((moment) => moment !== undefined).sort((a, b) => a.at - b.at);
}

export interface GhostPose { s: number; d: number; psi: number }

export function replayAt(track: Track, path: readonly number[], ticks: number, out: GhostPose): boolean {
  const u = ticks / EVERY, i = Math.floor(u) * 3, t = u - Math.floor(u);
  if (i + 5 >= path.length) return false;
  const s = path[i]! / 100;
  out.s = track.wrap(s + track.delta(s, path[i + 3]! / 100) * t);
  out.d = (path[i + 1]! * (1 - t) + path[i + 4]! * t) / 100;
  out.psi = (path[i + 2]! * (1 - t) + path[i + 5]! * t) / 1000;
  return true;
}
