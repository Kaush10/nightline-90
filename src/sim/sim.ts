import { LANE } from '../world/corridor';
import { type Branch, branchAt, lanesInReach, pavement, ROUTES, splitAt, tunnelAt } from '../world/fork';
import { type Hazard, HAZARDS } from '../world/hazards';
import { LaneSchedule, laneCentre, laneAt, MAX_LANES } from '../world/lanes';
import { TRAPS } from '../world/traps';
import { makeFrame, makeSection, sectionAt, type Track } from '../world/track';
import { CARS } from './cars';
import { FLEET } from './fleet';
import { type Controls, MPH, Player } from './player';
import { Recorder } from './replay';
import { Duel, type DuelEvent } from './rivals';
import { NEEDLE_ROOM, type ScoreEvent, Scoring } from './scoring';
import { Storm, Windshield } from './storm';
import { Move, Oncoming, Traffic } from './traffic';

export const STEP = 1 / 120;
const MAX_CATCH_UP = 0.1;
/** Centre lines nearer than this meet nose to tail. Any further apart and the bodies glance off each other. */
const CORE = 0.9;
/** Closing speed at which a nose-to-tail hit ends the run in the fastback, m/s. */
const SLAM = 24;
/** A wreck slides on all four tyres: one fixed force against the way it is going, m/s2. */
const SCRUB = 12.5;
/** How much of a knock comes back, and how easily a heavy vehicle or a car is moved by one that weighs what the fastback does. */
const BOUNCE = 0.24, HEAVY_GIVES = 0.1, CAR_GIVES = 0.9;
/** Closing speed that is worth hearing once the car is already a wreck, m/s, and the seconds between two of them. */
const CRUNCH = 2.4, CRUNCH_EVERY = 0.16;
/** How hard a wave coming over the wall leans on the car, as a wind off the lake. */
const SHOVE = 26;
/** Slowest the player can go through a lane a driver has opened, and slowest past that driver, for it to count, m/s. */
const THREAD = 36, THREAD_CLOSING = 6;
/** Most two bodies part in one step, metres. Over a few frames it reads as a shove. */
const PART = 0.14;

export type SimEvent =
  | ScoreEvent
  | DuelEvent
  /** `far` when it was a sheet behind distant cloud. */
  | { readonly kind: 'thunder'; readonly far: boolean }
  /** The lake has come over the wall. The storm knows where. */
  | { readonly kind: 'wave' }
  | { readonly kind: 'pass'; readonly side: -1 | 1; readonly clearance: number; readonly closing: number; readonly heavy: boolean }
  /** A knock that cost something. `side` and `along` place the contact on the car: 0 ahead or behind, metres forward of its middle. */
  | { readonly kind: 'bump'; readonly against: 'car' | 'wall' | 'solid'; readonly force: number; readonly side: -1 | 0 | 1; readonly along: number }
  | { readonly kind: 'barrel'; readonly index: number }
  /** High beams flashed. `answered` when a driver ahead is going to make room. */
  | { readonly kind: 'flash'; readonly answered: boolean }
  /** Past the nose of the fork, on one road or the other. */
  | { readonly kind: 'route'; readonly branch: Branch }
  /** The run is over. `side` and `along` place the last blow on the car. */
  | { readonly kind: 'wreck'; readonly side: -1 | 0 | 1; readonly along: number }
  /** The wreck has run into something else on its way to a stop. */
  | { readonly kind: 'crunch'; readonly force: number; readonly side: -1 | 0 | 1; readonly along: number };

/** Overdrive charge and chassis repair each kind of score is worth, before the chain adds to it. */
const REWARD = {
  'near-miss': { charge: 0.1, repair: 0.03 }, needle: { charge: 0.24, repair: 0.09 }, slipstream: { charge: 0.1, repair: 0.02 },
  flyover: { charge: 0.5, repair: 0.12 }, overtake: { charge: 0.2, repair: 0.04 }, beaten: { charge: 0.6, repair: 0.2 },
  'clear-lane': { charge: 0.12, repair: 0.02 }, trap: { charge: 0.3, repair: 0.04 }, tier: { charge: 0, repair: 0 },
} as const satisfies Record<ScoreEvent['kind'], { readonly charge: number; readonly repair: number }>;

/** Player pose for one rendered frame, between two fixed steps. */
export interface Pose {
  s: number; d: number; psi: number; pitch: number; roll: number; heave: number; v: number; steer: number;
}

const enum PO { S, D, Psi, Pitch, Roll, Heave, V, Steer, Count }
class PoseData implements Pose {
  readonly f = new Float64Array(PO.Count);
  get s() { return this.f[PO.S]!; } set s(v: number) { this.f[PO.S] = v; }
  get d() { return this.f[PO.D]!; } set d(v: number) { this.f[PO.D] = v; }
  get psi() { return this.f[PO.Psi]!; } set psi(v: number) { this.f[PO.Psi] = v; }
  get pitch() { return this.f[PO.Pitch]!; } set pitch(v: number) { this.f[PO.Pitch] = v; }
  get roll() { return this.f[PO.Roll]!; } set roll(v: number) { this.f[PO.Roll] = v; }
  get heave() { return this.f[PO.Heave]!; } set heave(v: number) { this.f[PO.Heave] = v; }
  get v() { return this.f[PO.V]!; } set v(v: number) { this.f[PO.V] = v; }
  get steer() { return this.f[PO.Steer]!; } set steer(v: number) { this.f[PO.Steer] = v; }
}

/** Owns every moving thing and advances it in fixed 1/120 s steps, independent of the display rate. */
export class Sim {
  readonly lanes: LaneSchedule;
  readonly player: Player;
  readonly traffic: Traffic;
  readonly oncoming: Oncoming;
  readonly storm = new Storm();
  readonly windshield = new Windshield();
  readonly scoring = new Scoring();
  readonly duel = new Duel();
  readonly events: SimEvent[] = [];
  readonly pose: Pose = new PoseData();
  /** Fraction of a step between the last two states, for drawing. */
  alpha = 0;
  /** Steps into the run, to the same fraction. */
  raced = 0;
  time = 0;
  wrecked = false;
  /** Yaw rate after a wreck, and seconds since the wreck last hit something. */
  private spin = 0;
  private sinceCrunch = 0;
  private readonly before = new PoseData();
  private readonly hitBarrels = new Set<number>();
  private nextHazard = 0;
  private readonly section = makeSection();
  private readonly edges = { left: 0, right: 0 };

  constructor(readonly track: Track, seed = 90, readonly recording = new Recorder()) {
    this.lanes = new LaneSchedule(track);
    this.player = new Player(track);
    this.traffic = new Traffic(track, this.lanes, this.storm, seed);
    this.oncoming = new Oncoming(track, seed + 1);
  }

  reset(s: number, lane: number, v: number): void {
    this.player.reset(s, laneCentre(lane), v);
    this.windshield.reset(this.storm.intensity * (1 - tunnelAt(s, this.player.d)));
    this.scoring.reset();
    this.duel.reset();
    this.recording.start(this.player);
    this.events.length = 0;
    this.hitBarrels.clear();
    this.wrecked = false;
    this.spin = 0;
    this.alpha = 0;
    this.traffic.reset(this.player);
    this.oncoming.reset(s);
    this.nextHazard = Math.max(0, HAZARDS.findIndex((h) => h.s > s - 20));
    this.remember();
    this.blend();
  }

  /** Start scoring from zero without touching the car or the traffic, for the title-to-drive handover. */
  beginRun(): void {
    this.scoring.reset();
    this.duel.reset();
    this.recording.start(this.player);
    this.player.damage = this.player.grace = 0;
    this.player.boost = 1;
  }

  advance(elapsed: number, controls: Controls, finishMetres?: number): void {
    // Work in ticks. Snap roundoff at a tick boundary so 144 Hz cannot fall a step behind.
    const ticks = this.alpha + Math.min(elapsed, MAX_CATCH_UP) / STEP;
    const steps = Math.floor(ticks + 1e-10);
    this.alpha = Math.max(0, ticks - steps);
    for (let i = 0; i < steps; i++) {
      if (finishMetres !== undefined || i === steps - 1) this.remember();
      this.step(controls);
      this.recording.film(this);
      if (finishMetres !== undefined && this.scoring.distance >= finishMetres) break;
    }
    this.blend();
    this.raced = Math.max(0, this.recording.ticks - 1 + this.alpha);
  }

  /** Be the world as it was `seconds` into the recording. For a copy that is only ever looked at. */
  recall(seconds: number, full = true): void {
    this.recording.read(seconds, this, full);
    this.remember();
    this.blend();
  }

  private emit(e: SimEvent): void {
    this.events.push(e);
    this.recording.note(e);
  }

  flash(): void {
    const { traffic } = this, asked = traffic.flash(this.player);
    if (asked >= 0) traffic.opening[asked] = traffic.lane[asked]! + 1;
    this.emit({ kind: 'flash', answered: asked >= 0 });
  }

  private remember(): void {
    const b = this.before.f, { player } = this;
    b[PO.S] = player.s;
    b[PO.D] = player.d;
    b[PO.Psi] = player.psi;
    b[PO.Pitch] = player.pitch;
    b[PO.Roll] = player.roll;
    b[PO.Heave] = player.heave;
    b[PO.V] = player.v;
    b[PO.Steer] = player.steer;
  }

  private blend(): void {
    const p = (this.pose as PoseData).f, b = this.before.f, { player, alpha } = this;
    p[PO.S] = this.track.wrap(b[PO.S]! + this.track.delta(b[PO.S]!, player.s) * alpha);
    p[PO.D] = b[PO.D]! + (player.d - b[PO.D]!) * alpha;
    p[PO.Psi] = b[PO.Psi]! + (player.psi - b[PO.Psi]!) * alpha;
    p[PO.Pitch] = b[PO.Pitch]! + (player.pitch - b[PO.Pitch]!) * alpha;
    p[PO.Roll] = b[PO.Roll]! + (player.roll - b[PO.Roll]!) * alpha;
    p[PO.Heave] = b[PO.Heave]! + (player.heave - b[PO.Heave]!) * alpha;
    p[PO.V] = b[PO.V]! + (player.v - b[PO.V]!) * alpha;
    p[PO.Steer] = b[PO.Steer]! + (player.steer - b[PO.Steer]!) * alpha;
  }

  private step(controls: Controls): void {
    const { player, traffic, scoring } = this;
    this.time += STEP;
    const open = 1 - tunnelAt(player.s, player.d);
    if (this.storm.step(STEP, open, player.v * STEP)) this.emit({ kind: 'thunder', far: this.storm.far });
    if (this.storm.lake(STEP, player.s, player.v)) this.emit({ kind: 'wave' });
    // It lands on the lane beside the wall. In the next one over there is only the edge of it.
    const drench = this.storm.washes(player.s) ? this.storm.crest * Math.max(0, Math.min(1, player.d / LANE - sectionAt(player.s, this.section).lanes + 2)) : 0;
    if (this.wrecked) this.tumble();
    else {
      player.draft = scoring.draft;
      const previous = splitAt(player.s), from = player.s;
      player.step(STEP, controls, this.storm.intensity * open, this.storm.wind - SHOVE * drench);
      const split = splitAt(player.s);
      const branch = split && branchAt(split, player.d);
      scoring.routeFactor = branch ? ROUTES[branch].factor : 1;
      if (previous !== split) {
        if (branch) this.emit({ kind: 'route', branch });
        else if (previous && branchAt(previous, player.d) === 'flyover') scoring.flyover();
      }
      this.clock(from);
      const { hit, side } = player.contact;
      if (hit) this.bump('wall', Math.min(1, 0.2 + hit / 11), side, 1.5);
    }
    traffic.step(STEP, player);
    this.oncoming.step(STEP, player.s);
    this.wake = drench;
    const tucked = !this.wrecked && this.meetTraffic();
    this.windshield.step(STEP, this.storm.intensity * open, player.v, this.wake);
    if (this.wrecked) return;
    this.meetHazards();
    if (player.damage >= 1) this.wreck(0, player.tune.length / 2);
    if (this.wrecked) return;
    scoring.step(STEP, player.v, tucked);
    this.duel.step(STEP, this);
    for (const e of this.duel.events) this.emit(e);
    this.duel.events.length = 0;
    this.recording.step(player);
    // Every link in the chain makes the next one worth more.
    const chain = 1 + 0.12 * Math.min(8, Math.max(0, scoring.combo - 1));
    for (const e of scoring.events) {
      const { charge, repair } = REWARD[e.kind];
      player.boost = Math.min(1, player.boost + charge * chain);
      player.mend(repair * chain);
      this.emit(e);
    }
    scoring.events.length = 0;
  }

  /** Time the player through any speed trap crossed since `from`. */
  private clock(from: number): void {
    const { s, v } = this.player, mph = v * MPH;
    for (let i = 0; i < TRAPS.length; i++) {
      const trap = TRAPS[i]!;
      if (from < trap.s && s >= trap.s && mph >= trap.mph) this.scoring.trap(trap.district, mph);
    }
  }

  /** The player's weight against the fastback's. */
  private get heft(): number {
    return this.player.tune.mass / CARS[0].tune.mass;
  }

  /** How easily the body the player has met is moved: 0 for one that never will be. */
  private gives(heavy: boolean): number {
    return (heavy ? HEAVY_GIVES : CAR_GIVES) * this.heft;
  }

  /** How much of a knock the player's side takes next to the fastback in its place. A heavy car hands more of it on. */
  private toll(heavy: boolean): number {
    return (1 + (heavy ? HEAVY_GIVES : CAR_GIVES)) / (1 + this.gives(heavy));
  }

  /** Tell everyone about a knock the chassis has already taken, or that it was one too many. */
  private bump(against: 'car' | 'wall' | 'solid', force: number, side: -1 | 0 | 1, along: number): void {
    this.scoring.graze();
    if (this.player.damage >= 1) return this.wreck(side, along);
    this.emit({ kind: 'bump', against, force, side, along });
  }

  /** End the run. `turn` is the way the blow swings the car, when it is not plain from where it landed. */
  private wreck(side: -1 | 0 | 1, along: number, turn = side * -Math.sign(along)): void {
    if (this.wrecked) return;
    const p = this.player;
    this.wrecked = true;
    this.spin = (turn || Math.sign(p.psi + p.slip * 0.05) || 1) * (1.5 + Math.min(2.4, p.v * 0.027));
    this.sinceCrunch = 0;
    p.spill();
    p.jar(1, side);
    this.emit({ kind: 'wreck', side, along });
  }

  /** The wreck is a loose body on a wet road. Its tyres scrub off speed and spin together, and whatever it meets knocks it on. */
  private tumble(): void {
    const p = this.player, speed = Math.sqrt(p.v * p.v + p.slip * p.slip), kept = Math.max(0, 1 - (SCRUB * STEP) / Math.max(speed, 1e-6));
    const cos = Math.cos(p.psi), sin = Math.sin(p.psi), felt = speed > 0.2 ? SCRUB / speed : 0;
    p.ax = -felt * (p.v * cos + p.slip * sin);
    p.ay = -felt * (p.slip * cos - p.v * sin);
    p.v *= kept;
    p.slip *= kept;
    // Sliding fast, the tyres have little left to stop the car turning. Once it slows they hold it still.
    this.spin -= Math.sign(this.spin) * Math.min(Math.abs(this.spin), (1.35 + 4 * (1 - Math.min(1, speed / 17))) * STEP);
    this.sinceCrunch += STEP;
    p.s = this.track.wrap(p.s + p.v * STEP);
    p.d += p.slip * STEP;
    p.psi += this.spin * STEP;
    this.strikeTraffic(this.strikeWall());
    this.meetHazards();
    p.slide = Math.min(1, speed / 12);
    p.rpm += (0.14 - p.rpm) * STEP * 3;
    p.spring(STEP);
  }

  /** Keep every corner of the wreck on the road. Returns the wall it is against. */
  private strikeWall(): -1 | 0 | 1 {
    const p = this.player, { length, width } = p.tune, cos = Math.cos(p.psi), sin = Math.sin(p.psi);
    const across = (Math.abs(sin) * length + Math.abs(cos) * width) / 2;
    p.sprawl = across - width / 2;
    const { left, right } = pavement(p.s, p.d, sectionAt(p.s, this.section), this.edges), room = across + 0.08;
    const side = p.d < left + room ? -1 : p.d > right - room ? 1 : 0;
    if (!side) return 0;
    p.d = side < 0 ? left + room : right - room;
    // The corner that reaches furthest is the one that hits. Square on, the whole flank does.
    const nose = Math.max(-1, Math.min(1, side * sin * 5)), flank = Math.max(-1, Math.min(1, side * cos * 5));
    this.knock((nose * length * cos - flank * width * sin) / 2, side * across, 0, side, 0, 0);
    return side;
  }

  /** Push the wreck and the vehicles around it apart, whichever way it is pointing. `pinned` is a wall it cannot give way towards. */
  private strikeTraffic(pinned: -1 | 0 | 1): void {
    const { player: p, traffic, track } = this, split = splitAt(p.s);
    for (let i = 0; i < traffic.count; i++) {
      if (split && (traffic.d[i]! > split.divider) !== (p.d > split.divider)) continue;
      const along = track.delta(p.s, traffic.s[i]!), length = traffic.length[i]! / 2;
      if (Math.abs(along) > length + p.tune.length) continue;
      const across = traffic.d[i]! - p.d, gives = this.gives(FLEET[traffic.kind[i]!]!.heavy);
      const { depth, s, d } = this.part(along, across, length, traffic.width[i]! / 2);
      if (depth <= 0) continue;
      const share = pinned && pinned === -Math.sign(d) ? 1 : gives / (1 + gives);
      p.s = track.wrap(p.s - s * depth * (1 - share));
      p.d -= d * depth * (1 - share);
      traffic.s[i] = track.wrap(traffic.s[i]! + s * depth * share);
      traffic.d[i]! += d * depth * share;
      const blow = this.knock(this.touch.s, this.touch.d, s, d, traffic.v[i]!, gives);
      if (!blow) continue;
      traffic.v[i] = Math.max(0, traffic.v[i]! + blow * s * gives);
      traffic.shove(i, d < 0 ? -1 : 1, Math.min(2.6, blow * gives * (0.12 + 0.3 * Math.abs(d))));
      traffic.stop(i);
    }
  }

  /** What stands in the road stops a wreck too, except the barrels, which it takes with it. */
  private strikeHazard(h: Hazard, index: number, along: number): void {
    const { player: p } = this, { depth, s, d } = this.part(along, h.d - p.d, h.halfLength, h.halfWidth);
    if (depth <= 0) return;
    if (h.kind === 'barrel') {
      this.hitBarrels.add(index);
      p.v *= 1 - 0.06 / this.heft;
      this.emit({ kind: 'barrel', index });
      return;
    }
    p.s = this.track.wrap(p.s - s * depth);
    p.d -= d * depth;
    this.knock(this.touch.s, this.touch.d, s, d, 0, 0);
  }

  private readonly gap = { depth: 0, s: 0, d: 0 };
  /** Where the last two bodies met, in metres along and across the road from the middle of the wreck. */
  private readonly touch = { s: 0, d: 0 };

  /** How deep the wreck is in a body lined up with the road, and the shortest way out: a direction pointing at that body. */
  private part(along: number, across: number, length: number, width: number): Sim['gap'] {
    const { gap, touch } = this, { psi, tune } = this.player, cos = Math.cos(psi), sin = Math.sin(psi);
    const c = Math.abs(cos), n = Math.abs(sin), half = tune.length / 2, flank = tune.width / 2;
    const reachS = c * half + n * flank, reachD = n * half + c * flank, fwd = along * cos + across * sin, right = across * cos - along * sin;
    gap.depth = length + reachS - Math.abs(along);
    gap.s = Math.sign(along) || 1;
    gap.d = 0;
    const other = width + reachD - Math.abs(across);
    if (other < gap.depth) {
      gap.depth = other;
      gap.s = 0;
      gap.d = Math.sign(across) || 1;
    }
    const ahead = half + c * length + n * width - Math.abs(fwd), beside = flank + n * length + c * width - Math.abs(right), own = Math.min(ahead, beside) < gap.depth;
    if (own) {
      const nose = ahead < beside, way = Math.sign(nose ? fwd : right) || 1;
      gap.depth = Math.min(ahead, beside);
      gap.s = way * (nose ? cos : -sin);
      gap.d = way * (nose ? sin : cos);
    }
    // At an angle one corner meets the other body's face. Square on, the edge they share meets in its middle.
    const angled = Math.min(1, 8 * c * n), front = Math.sign(gap.s * cos + gap.d * sin) * half, outer = Math.sign(gap.d * cos - gap.s * sin) * flank;
    const square = Math.abs(gap.s) > Math.abs(gap.d);
    const flatS = square ? Math.sign(gap.s) * reachS : mid(along, reachS, length), flatD = square ? mid(across, reachD, width) : Math.sign(gap.d) * reachD;
    const cornerS = own ? along - Math.sign(gap.s) * length : front * cos - outer * sin, cornerD = own ? across - Math.sign(gap.d) * width : front * sin + outer * cos;
    touch.s = flatS + (cornerS - flatS) * angled;
    touch.d = flatD + (cornerD - flatD) * angled;
    return gap;
  }

  /**
   * One blow to the wreck at a point `s`, `d` from its middle, from a body in direction `ns`, `nd` doing `pace` along the road.
   * `gives` is how easily that body moves: 0 for a wall. Returns the size of the blow, 0 when the two are already parting.
   */
  private knock(s: number, d: number, ns: number, nd: number, pace: number, gives: number): number {
    const p = this.player, vs = p.v - this.spin * d - pace, vd = p.slip + this.spin * s, into = vs * ns + vd * nd;
    if (into <= 0) return 0;
    // A long car is harder to turn than a short one.
    const turns = (p.tune.length ** 2 + p.tune.width ** 2) / 12.5;
    const arm = s * nd - d * ns, blow = ((1 + BOUNCE) * into) / (1 + gives + (arm * arm) / turns);
    // Metal drags along metal too, a wall harder than a bumper.
    const drag = s * ns + d * nd, bite = (gives ? 0.03 : 0.3) * blow;
    const rub = Math.max(-bite, Math.min(bite, (vd * ns - vs * nd) / (1 + gives + (drag * drag) / turns)));
    p.v = Math.max(0, p.v - blow * ns + rub * nd);
    p.slip -= blow * nd + rub * ns;
    this.spin = Math.max(-4.4, Math.min(4.4, this.spin - (arm * blow + drag * rub) / turns));
    if (into > CRUNCH && this.sinceCrunch > CRUNCH_EVERY) {
      this.sinceCrunch = 0;
      const cos = Math.cos(p.psi), sin = Math.sin(p.psi), right = d * cos - s * sin, force = Math.min(1, into / 15), side = Math.abs(right) < 0.5 ? 0 : right < 0 ? -1 : 1;
      p.jar(force, side);
      this.emit({ kind: 'crunch', force, side, along: s * cos + d * sin });
    }
    return blow;
  }

  private wake = 0;

  /** Collisions, passes and drafting against every vehicle. Returns true while tucked into a slipstream. */
  private meetTraffic(): boolean {
    const { traffic, player, scoring } = this;
    const split = splitAt(player.s);
    const L = this.track.length, half = L * 0.5, ps = player.s, ts = traffic.s;
    let tucked = false;
    for (let i = 0; i < traffic.count; i++) {
      let rel = ts[i]! - ps;
      if (rel > half) rel -= L;
      else if (rel < -half) rel += L;
      const ahead = rel > 0 ? 1 : 0;
      const crossed = ahead !== traffic.ahead[i];
      traffic.ahead[i] = ahead;
      if (rel > 60 || rel < -30 || (split && (traffic.d[i]! > split.divider) !== (player.d > split.divider))) continue;
      const across = traffic.d[i]! - player.d;
      const side = across < 0 ? -1 : 1;
      const bodiesD = (traffic.width[i]! + player.tune.width) / 2, bodiesS = (traffic.length[i]! + player.tune.length) / 2;
      const clearance = Math.abs(across) - bodiesD;
      const closing = player.v - traffic.v[i]!;
      const heavy = FLEET[traffic.kind[i]!]!.heavy;
      if (crossed && clearance < 5) this.emit({ kind: 'pass', side, clearance, closing, heavy });
      if (crossed && !ahead) this.thread(i, closing);
      // Sound the pass at the cab, but only pay it once the rear quarter is clear.
      const closest = traffic.clearance[i]!;
      const alongside = Math.abs(rel) < bodiesS;
      if (alongside) {
        if (clearance < closest) traffic.clearance[i] = clearance;
      } else if (closest >= 0 && closest < NEEDLE_ROOM) {
        traffic.clearance[i] = NEEDLE_ROOM;
        if (!ahead) {
          const before = scoring.nearMisses;
          scoring.pass(closest, closing, side, heavy);
          if (scoring.nearMisses > before) {
            traffic.shove(i, side, 1 - closest * .42);
            traffic.startled[i] = Math.max(0, .55 - closest * .5);
          }
        }
      }
      const gapS = rel - bodiesS;
      if (heavy && clearance < 3 && gapS < 18 && rel > -2) {
        const plume = Math.min(1, traffic.v[i]! / 28) * (1 - Math.max(0, clearance) / 3);
        this.wake = Math.max(this.wake, plume * (1 - Math.max(0, gapS) / 18));
      }
      if (gapS > 2 && gapS < 26 && Math.abs(across) < 1.1 && player.v > 24) tucked = true;
      if (clearance < 0 && alongside) this.collide(i, side, rel, -clearance, bodiesS - Math.abs(rel), closing);
      if (this.wrecked) return false;
    }
    return tucked;
  }

  /** The player has just gone by vehicle i. Was it through the lane that driver opened for them? */
  private thread(i: number, closing: number): void {
    const { traffic, player, scoring } = this, lane = traffic.opening[i]! - 1;
    traffic.opening[i] = 0;
    // A driver who gave up is still in the lane.
    if (lane >= 0 && traffic.target[i] !== lane && player.v >= THREAD && closing >= THREAD_CLOSING && Math.abs(player.d - laneCentre(lane)) < LANE * .6) scoring.clearLane();
  }

  private collide(i: number, side: -1 | 1, rel: number, overlapD: number, overlapS: number, closing: number): void {
    const { traffic, player } = this, { length, width } = player.tune, bodies = (traffic.width[i]! + width) / 2;
    const { heavy } = FLEET[traffic.kind[i]!]!, toll = this.toll(heavy);
    if (bodies - overlapD < CORE) {
      if (rel > 0 && closing > SLAM / toll && !player.grace) return this.wreck(0, length / 2, side);
      // Outweigh the car ahead and it goes up the road with you.
      if (rel > 0 && closing > 0 && !heavy) traffic.v[i]! += closing * Math.max(0, (this.heft - 1) / (this.heft + 1));
      return this.shunt('car', rel > 0 ? 1 : -1, overlapS, closing, traffic.v[i]!, toll);
    }
    const half = traffic.length[i]! / 2, nose = length / 2;
    const along = (Math.max(-nose, rel - half) + Math.min(nose, rel + half)) / 2;
    const protectedHit = player.grace > 0;
    traffic.d[i]! += side * this.glance('car', side, along, overlapD, overlapD / bodies, closing, toll);
    if (!protectedHit) {
      traffic.v[i]! += closing * 0.06 * this.heft;
      traffic.shove(i, side, 1.6 * Math.sqrt(this.heft));
    }
  }

  /** Shoulder to shoulder: part the bodies over a few steps and throw the car clear. Returns the other body's share. */
  private glance(against: 'car' | 'solid', side: -1 | 1, along: number, overlapD: number, depth: number, closing: number, toll = 1): number {
    const { player } = this, into = Math.max(0, player.lateral * side);
    const part = Math.min(overlapD, PART * (0.15 + 0.85 * Math.min(1, Math.abs(closing) / 30)));
    player.d -= side * part * (against === 'car' ? 0.6 : 1);
    if (!player.hurt((0.045 + 0.12 * depth) * toll)) player.rebound(side, 0);
    else {
      player.psi *= 0.3;
      player.yawRate *= 0.3;
      player.rebound(side, (1.3 + Math.min(3, into * 0.4)) * toll);
      player.v = Math.max(0, player.v - Math.max(0, closing) * (0.05 + 0.3 * depth) * toll);
      this.bump(against, Math.min(1, 0.25 + into / 9 + depth), side, along);
    }
    return part * 0.4;
  }

  /** Nose to tail at a speed the bumpers can take: fall in with the other body's pace. */
  private shunt(against: 'car' | 'solid', way: -1 | 1, overlapS: number, closing: number, pace: number, toll = 1): void {
    const { player } = this;
    player.v = Math.max(0, pace - way * 2);
    player.s = this.track.wrap(player.s - way * overlapS);
    if (player.hurt((0.08 + Math.min(0.2, Math.abs(closing) * 0.007)) * toll)) this.bump(against, 0.6, 0, way * player.tune.length / 2);
  }

  private meetHazards(): void {
    const { player } = this, { length, width } = player.tune;
    const n = HAZARDS.length;
    for (let k = 0; k < n; k++) {
      const index = (this.nextHazard + k) % n;
      const h = HAZARDS[index]!;
      const rel = this.track.delta(player.s, h.s);
      if (rel < -12) {
        this.nextHazard = (index + 1) % n;
        continue;
      }
      if (rel > 12) return;
      if (this.hitBarrels.has(index)) continue;
      if (this.wrecked) {
        this.strikeHazard(h, index, rel);
        continue;
      }
      const across = h.d - player.d, bodies = h.halfWidth + width / 2;
      const overlapS = h.halfLength + length / 2 - Math.abs(rel), overlapD = bodies - Math.abs(across);
      if (overlapS <= 0 || overlapD <= 0) continue;
      if (h.kind === 'barrel') {
        this.hitBarrels.add(index);
        player.v *= 1 - 0.04 / this.heft;
        // A barrel chips the car but buys it no cover from whatever the line of them is guarding.
        if (!player.grace) {
          player.damage += 0.04;
          this.scoring.graze();
        }
        this.emit({ kind: 'barrel', index });
        continue;
      }
      const side = across < 0 ? -1 : 1;
      if (Math.abs(across) < CORE) {
        if (rel > 0 && player.v > SLAM && !player.grace) return this.wreck(0, length / 2, side);
        // Nothing gives, so work round to the open side of it.
        player.d -= side * 0.03;
        this.shunt('solid', rel > 0 ? 1 : -1, overlapS, player.v, 4);
      } else this.glance('solid', side, Math.max(-length / 2, Math.min(length / 2, rel)), overlapD, overlapD / bodies, player.v);
    }
  }
}

/** The middle of the stretch two bodies share, for one `reach` either side of 0 and one `size` either side of `at`. */
const mid = (at: number, reach: number, size: number) => (Math.max(-reach, at - size) + Math.min(reach, at + size)) / 2;

function gapSpeed(gap: number, decel: number): number {
  return Math.sqrt(2 * decel * Math.max(0, gap - 12));
}

const bend = makeFrame();

/** Lane-keeping driver for the title screen and soak runs: takes the clearest lane it can reach. */
export function autopilot(sim: Sim, speed: number, out: Controls): Controls {
  const { player, traffic, track, lanes } = sim;
  // Judge lanes from where the car is already drifting, so a change of mind never swings it into a neighbour.
  const here = laneAt(player.d + player.lateral * 0.4), reach = lanesInReach(player.s, player.d);
  // Reserve room to brake through a wet lane change before the taper.
  const decel = player.tune.brakes * (1 - player.tune.wetLoss * sim.storm.intensity) * .72;
  // Leave tyre force for a lane change. Look through the bend far enough
  // to shed speed before turn-in, including on a wet flyover.
  const lateral = player.tune.grip * (.78 - .55 * player.tune.wetLoss * sim.storm.intensity);
  let turn = 0;
  for (let ahead = 0; ahead <= 240; ahead += 48) {
    bend.s = track.wrap(player.s + ahead);
    bend.d = player.d;
    track.resolve(bend);
    // Compensate for the slip angle required to hold the current bend.
    if (!ahead) turn = (player.v * player.v * bend.kappa - 9.81 * Math.sin(bend.bank)) / (player.tune.bite * 8);
    const curve = Math.abs(bend.kappa), support = lateral + Math.sign(bend.kappa) * 9.81 * Math.sin(bend.bank);
    if (curve * speed * speed > support) {
      speed = Math.min(speed, Math.sqrt(support / curve + 2 * decel * Math.max(0, ahead - 50)));
    }
  }
  let best = here, bestRoom = -Infinity, bestPace = 0;
  for (let lane = 0; lane < MAX_LANES; lane++) {
    const open = lanes.openAhead(lane, player.s);
    if ((open === 0 && lane !== here) || !(reach & (1 << lane))) continue;
    // Pace is the speed that still allows slowing down for whatever ends this lane's clear stretch.
    let room = Math.min(280, open - 60), pace = Math.min(speed, gapSpeed(open - 35, decel));
    const step = Math.sign(lane - here);
    for (let i = 0; i < traffic.count; i++) {
      const rel = track.delta(player.s, traffic.s[i]!);
      if (rel < -40 || rel > 320) continue;
      const bodies = (traffic.length[i]! + player.tune.length) / 2;
      // Reserve both lanes for a changing vehicle, including the part
      // of its trajectory the nose has not yet crossed.
      const changing = traffic.move[i] === Move.Change;
      const inLane = Math.abs(traffic.d[i]! - laneCentre(lane)) < 2.7 || (changing && traffic.target[i] === lane);
      if (inLane && rel > 0) {
        room = Math.min(room, rel - bodies);
        pace = Math.min(pace, traffic.v[i]! + Math.min(gapSpeed(rel - bodies, decel), Math.max(-8, rel - bodies - 14) * .42));
      }
      const target = changing ? laneCentre(traffic.target[i]!) : traffic.d[i]!;
      const crossing = step !== 0 && Math.max((traffic.d[i]! - laneCentre(here)) * step, (target - laneCentre(here)) * step) > 1 &&
        Math.max((laneCentre(lane) - traffic.d[i]!) * step, (laneCentre(lane) - target) * step) > -2.7;
      // Room to change lanes includes the distance closed while changing.
      const closing = (player.v - traffic.v[i]!) * Math.sign(rel);
      if (crossing && Math.abs(rel) < bodies + 8 + Math.max(0, closing) * 2) room = -Infinity;
    }
    room -= Math.abs(lane - here) * 14;
    if (room > bestRoom) {
      bestRoom = room;
      best = lane;
      bestPace = pace;
    }
  }
  // Until the change is done, whatever is still in front of the bumper sets the pace too.
  for (let i = 0; i < traffic.count; i++) {
    const rel = track.delta(player.s, traffic.s[i]!);
    if (rel <= 0 || rel > 160) continue;
    if (Math.abs(traffic.d[i]! - player.d) > 2.65 && !(traffic.move[i] === Move.Change && traffic.target[i] === here)) continue;
    const gap = rel - (traffic.length[i]! + player.tune.length) / 2;
    bestPace = Math.min(bestPace, traffic.v[i]! + Math.min(gapSpeed(gap, decel), Math.max(-8, gap - 8) * .5));
  }
  const split = splitAt(player.s, 175);
  let centre = laneCentre(best);
  if (split && Math.abs(centre - split.divider) < 2) centre += Math.sign(centre - split.divider) * .68;
  // A wet high-speed lane change must leave time to unload the rear tyres.
  const rate = Math.min(4, player.tune.bite * (.62 - .06 * sim.storm.intensity));
  const drift = Math.max(-rate, Math.min(rate, (centre - player.d) * 1.3));
  // A slower tyre response needs less steering gain to settle after changing lanes.
  const gain = player.tune.bite < 7 ? .26 : .35;
  out.steer = Math.max(-1, Math.min(1, (drift - player.lateral) * gain + turn));
  const goal = Math.max(0, Math.min(speed, bestPace));
  out.throttle = player.v < goal ? Math.min(1, (goal - player.v) * 0.5) : 0;
  out.brake = player.v > goal + 1 ? Math.min(1, (player.v - goal) * 0.16) : 0;
  out.boost = out.stabilise = false;
  return out;
}
