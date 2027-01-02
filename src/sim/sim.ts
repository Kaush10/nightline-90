import { LANE } from '../world/corridor';
import { type Branch, branchAt, lanesInReach, pavementInto, ROUTES, splitAt, tunnelAt } from '../world/fork';
import { type Hazard, HAZARDS } from '../world/hazards';
import { LaneSchedule, laneCentre, MAX_LANES } from '../world/lanes';
import { TRAPS } from '../world/traps';
import { Fr, makeFrame, makeSection, Sec, sectionAt, type Track } from '../world/track';
import { CARS } from './cars';
import { FLEET } from './fleet';
import { type Controls, MPH, Pl, Player } from './player';
import { Recorder } from './replay';
import { Duel, type DuelEvent } from './rivals';
import { NEEDLE_ROOM, Sc, type ScoreEvent, Scoring } from './scoring';
import { St, Storm, Windshield } from './storm';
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

const FLEET_HVY = Uint8Array.from(FLEET, (f) => (f.heavy ? 1 : 0));

const REFUGE = 500, DETOUR = 40;

/** Player pose for one rendered frame, between two fixed steps. */
export interface Pose {
  s: number; d: number; psi: number; pitch: number; roll: number; heave: number; v: number; steer: number;
}

export const enum Po { S, D, Psi, Pitch, Roll, Heave, V, Steer, Count }
export class PoseData implements Pose {
  readonly f = new Float64Array(Po.Count);
  get s() { return this.f[Po.S]!; } set s(v: number) { this.f[Po.S] = v; }
  get d() { return this.f[Po.D]!; } set d(v: number) { this.f[Po.D] = v; }
  get psi() { return this.f[Po.Psi]!; } set psi(v: number) { this.f[Po.Psi] = v; }
  get pitch() { return this.f[Po.Pitch]!; } set pitch(v: number) { this.f[Po.Pitch] = v; }
  get roll() { return this.f[Po.Roll]!; } set roll(v: number) { this.f[Po.Roll] = v; }
  get heave() { return this.f[Po.Heave]!; } set heave(v: number) { this.f[Po.Heave] = v; }
  get v() { return this.f[Po.V]!; } set v(v: number) { this.f[Po.V] = v; }
  get steer() { return this.f[Po.Steer]!; } set steer(v: number) { this.f[Po.Steer] = v; }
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
  readonly pose: PoseData = new PoseData();
  /** Unboxed per-step scalars: 0=alpha, 1=raced, 2=time, 3=spin, 4=sinceCrunch, 5=wake. */
  readonly f = new Float64Array(6);
  /** Fraction of a step between the last two states, for drawing. */
  get alpha(): number { return this.f[0]!; }
  set alpha(v: number) { this.f[0] = v; }
  /** Steps into the run, to the same fraction. */
  get raced(): number { return this.f[1]!; }
  set raced(v: number) { this.f[1] = v; }
  get time(): number { return this.f[2]!; }
  set time(v: number) { this.f[2] = v; }
  wrecked = false;
  private readonly before = new PoseData();
  private readonly hitBarrels = new Set<number>();
  private nextHazard = 0;
  private readonly section = makeSection();
  private readonly edges = new Float64Array(2);

  constructor(readonly track: Track, seed = 90, readonly recording = new Recorder()) {
    this.lanes = new LaneSchedule(track);
    this.player = new Player(track);
    this.traffic = new Traffic(track, this.lanes, this.storm, seed);
    this.oncoming = new Oncoming(track, seed + 1);
  }

  reset(s: number, lane: number, v: number, rain: number | null = null): void {
    this.player.reset(s, laneCentre(lane), v);
    this.storm.reset(rain);
    this.windshield.reset(this.storm.intensity * (1 - tunnelAt(s, this.player.d)));
    this.beginRun();
    this.clear();
  }

  revive(v: number): void {
    const { s, d } = this.player, reach = lanesInReach(s, d), here = d / LANE - .5;
    const worth = (lane: number) => Math.min(REFUGE, this.lanes.openAhead(lane, s)) - DETOUR * Math.abs(lane - here);
    const lanes = [...Array(MAX_LANES).keys()].filter((lane) => reach & 1 << lane);
    this.player.reset(s, laneCentre(lanes.reduce((best, lane) => worth(lane) > worth(best) ? lane : best)), v);
    this.recording.rewind();
    this.clear();
  }

  private clear(): void {
    const { s } = this.player;
    this.events.length = 0;
    this.hitBarrels.clear();
    this.wrecked = false;
    this.f[3] = 0;
    this.f[0] = 0;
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
    this.raced = 0;
    this.player.damage = this.player.grace = 0;
    this.player.boost = 1;
  }

  advance(elapsed: number, controls: Controls, finishMetres?: number): void {
    // Work in ticks. Snap roundoff at a tick boundary so 144 Hz cannot fall a step behind.
    const sf = this.f;
    const ticks = sf[0]! + Math.min(elapsed, MAX_CATCH_UP) / STEP;
    const steps = Math.floor(ticks + 1e-10);
    const alpha = sf[0] = Math.max(0, ticks - steps);
    for (let i = 0; i < steps; i++) {
      if (finishMetres !== undefined || i === steps - 1) this.remember();
      this.step(controls);
      this.recording.film(this);
      if (finishMetres !== undefined && this.scoring.f[Sc.Distance]! >= finishMetres) break;
    }
    this.blend();
    sf[1] = this.wrecked ? this.recording.ticks : Math.max(0, this.recording.ticks - 1 + alpha);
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
    const b = this.before.f, pf = this.player.f;
    b[Po.S] = pf[Pl.S]!;
    b[Po.D] = pf[Pl.D]!;
    b[Po.Psi] = pf[Pl.Psi]!;
    b[Po.Pitch] = pf[Pl.Pitch]!;
    b[Po.Roll] = pf[Pl.Roll]!;
    b[Po.Heave] = pf[Pl.Heave]!;
    b[Po.V] = pf[Pl.V]!;
    b[Po.Steer] = pf[Pl.Steer]!;
  }

  private blend(): void {
    const p = this.pose.f, b = this.before.f, pf = this.player.f, alpha = this.f[0]!;
    const L = this.track.length, half = L * 0.5;
    let ds = pf[Pl.S]! - b[Po.S]!;
    if (ds > half) ds -= L;
    else if (ds < -half) ds += L;
    let ns = b[Po.S]! + ds * alpha;
    if (ns < 0) ns += L;
    else if (ns >= L) ns -= L;
    p[Po.S] = ns;
    p[Po.D] = b[Po.D]! + (pf[Pl.D]! - b[Po.D]!) * alpha;
    p[Po.Psi] = b[Po.Psi]! + (pf[Pl.Psi]! - b[Po.Psi]!) * alpha;
    p[Po.Pitch] = b[Po.Pitch]! + (pf[Pl.Pitch]! - b[Po.Pitch]!) * alpha;
    p[Po.Roll] = b[Po.Roll]! + (pf[Pl.Roll]! - b[Po.Roll]!) * alpha;
    p[Po.Heave] = b[Po.Heave]! + (pf[Pl.Heave]! - b[Po.Heave]!) * alpha;
    p[Po.V] = b[Po.V]! + (pf[Pl.V]! - b[Po.V]!) * alpha;
    p[Po.Steer] = b[Po.Steer]! + (pf[Pl.Steer]! - b[Po.Steer]!) * alpha;
  }

  private step(controls: Controls): void {
    const { player, traffic, scoring, storm } = this, pf = player.f, stf = storm.f, scf = scoring.f;
    this.f[2] = this.f[2]! + STEP;
    const ps0 = pf[Pl.S]!, pd0 = pf[Pl.D]!, pv0 = pf[Pl.V]!;
    const open = 1 - tunnelAt(ps0, pd0);
    if (storm.step(STEP, open, pv0 * STEP)) this.emit({ kind: 'thunder', far: stf[St.Power]! < 1 });
    if (storm.lake(STEP, ps0, pv0)) this.emit({ kind: 'wave' });
    const drench = storm.waveActive && storm.washes(ps0) ? storm.crest * Math.max(0, Math.min(1, pd0 / LANE - sectionAt(ps0, this.section).f[Sec.Lanes]! + 2)) : 0;
    if (this.wrecked) this.tumble();
    else {
      pf[Pl.Draft] = scf[Sc.Draft]!;
      const previous = splitAt(ps0), from = ps0;
      player.step(STEP, controls, stf[St.Intensity]! * open, stf[St.Wind]! - SHOVE * drench);
      const ps1 = pf[Pl.S]!, pd1 = pf[Pl.D]!;
      const split = splitAt(ps1);
      const branch = split && branchAt(split, pd1);
      scf[Sc.RouteFactor] = branch ? ROUTES[branch].factor : 1;
      if (previous !== split) {
        if (branch) this.emit({ kind: 'route', branch });
        else if (previous && branchAt(previous, pd1) === 'flyover') scoring.flyover();
      }
      this.clock(from);
      const { hit, side } = player.contact;
      if (hit) this.bump('wall', Math.min(1, 0.2 + hit / 11), side, 1.5);
    }
    traffic.step(STEP, player);
    this.oncoming.step(STEP, pf[Pl.S]!);
    this.f[5] = drench;
    const tucked = !this.wrecked && this.meetTraffic();
    this.windshield.step(STEP, stf[St.Intensity]! * open, pf[Pl.V]!, this.f[5]!);
    if (this.wrecked) return;
    this.meetHazards();
    if (pf[Pl.Damage]! >= 1) this.wreck(0, player.tune.length / 2);
    if (this.wrecked) return;
    scoring.step(STEP, pf[Pl.V]!, tucked);
    this.duel.step(STEP, this);
    for (let i = 0; i < this.duel.events.length; i++) this.emit(this.duel.events[i]!);
    this.duel.events.length = 0;
    this.recording.step(player);
    // Every link in the chain makes the next one worth more.
    if (scoring.events.length) {
      const chain = 1 + 0.12 * Math.min(8, Math.max(0, scoring.combo - 1));
      for (let i = 0; i < scoring.events.length; i++) {
        const e = scoring.events[i]!;
        const { charge, repair } = REWARD[e.kind];
        pf[Pl.Boost] = Math.min(1, pf[Pl.Boost]! + charge * chain);
        player.mend(repair * chain);
        this.emit(e);
      }
      scoring.events.length = 0;
    }
  }

  /** Time the player through any speed trap crossed since `from`. */
  private clock(from: number): void {
    const pf = this.player.f, s = pf[Pl.S]!, mph = pf[Pl.V]! * MPH;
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
    this.f[3] = (turn || Math.sign(p.psi + p.slip * 0.05) || 1) * (1.5 + Math.min(2.4, p.v * 0.027));
    this.f[4] = 0;
    p.spill();
    p.jar(1, side);
    // Points earned on this step stand, but a wreck cannot collect the repairs.
    const { events } = this.scoring;
    for (let i = 0; i < events.length; i++) this.emit(events[i]!);
    events.length = 0;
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
    const spin = this.f[3] = this.f[3]! - Math.sign(this.f[3]!) * Math.min(Math.abs(this.f[3]!), (1.35 + 4 * (1 - Math.min(1, speed / 17))) * STEP);
    this.f[4] = this.f[4]! + STEP;
    p.s = this.track.wrap(p.s + p.v * STEP);
    p.d += p.slip * STEP;
    p.psi += spin * STEP;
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
    pavementInto(p.s, p.d, sectionAt(p.s, this.section), this.edges);
    const left = this.edges[0]!, right = this.edges[1]!, room = across + 0.08;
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
    const p = this.player, spin = this.f[3]!, vs = p.v - spin * d - pace, vd = p.slip + spin * s, into = vs * ns + vd * nd;
    if (into <= 0) return 0;
    // A long car is harder to turn than a short one.
    const turns = (p.tune.length ** 2 + p.tune.width ** 2) / 12.5;
    const arm = s * nd - d * ns, blow = ((1 + BOUNCE) * into) / (1 + gives + (arm * arm) / turns);
    // Metal drags along metal too, a wall harder than a bumper.
    const drag = s * ns + d * nd, bite = (gives ? 0.03 : 0.3) * blow;
    const rub = Math.max(-bite, Math.min(bite, (vd * ns - vs * nd) / (1 + gives + (drag * drag) / turns)));
    p.v = Math.max(0, p.v - blow * ns + rub * nd);
    p.slip -= blow * nd + rub * ns;
    this.f[3] = Math.max(-4.4, Math.min(4.4, spin - (arm * blow + drag * rub) / turns));
    if (into > CRUNCH && this.f[4]! > CRUNCH_EVERY) {
      this.f[4] = 0;
      const cos = Math.cos(p.psi), sin = Math.sin(p.psi), right = d * cos - s * sin, force = Math.min(1, into / 15), side = Math.abs(right) < 0.5 ? 0 : right < 0 ? -1 : 1;
      p.jar(force, side);
      this.emit({ kind: 'crunch', force, side, along: s * cos + d * sin });
    }
    return blow;
  }

  /** Collisions, passes and drafting against every vehicle. Returns true while tucked into a slipstream. */
  private meetTraffic(): boolean {
    const { traffic, player, scoring } = this, pf = player.f;
    const ps = pf[Pl.S]!, pd = pf[Pl.D]!, pv = pf[Pl.V]!;
    const split = splitAt(ps);
    const L = this.track.length, half = L * 0.5, ts = traffic.s, td = traffic.d, tv = traffic.v, tw = traffic.width, tl = traffic.length, tk = traffic.kind, ta = traffic.ahead, tc = traffic.clearance;
    const pWid = player.tune.width, pLen = player.tune.length;
    let tucked = false;
    for (let i = 0, n = traffic.count; i < n; i++) {
      let rel = ts[i]! - ps;
      if (rel > half) rel -= L;
      else if (rel < -half) rel += L;
      const ahead = rel > 0 ? 1 : 0;
      const crossed = ahead !== ta[i];
      ta[i] = ahead;
      if (rel > 60 || rel < -30 || (split && (td[i]! > split.divider) !== (pd > split.divider))) continue;
      const across = td[i]! - pd;
      const side = across < 0 ? -1 : 1;
      const bodiesD = (tw[i]! + pWid) * 0.5, bodiesS = (tl[i]! + pLen) * 0.5;
      const clearance = Math.abs(across) - bodiesD;
      const vi = tv[i]!, closing = pv - vi;
      const heavy = FLEET_HVY[tk[i]!] === 1;
      if (crossed && clearance < 5) this.emit({ kind: 'pass', side, clearance, closing, heavy });
      if (crossed && !ahead) this.thread(i, closing);
      const closest = tc[i]!;
      const alongside = Math.abs(rel) < bodiesS;
      if (alongside) {
        if (clearance < closest) tc[i] = clearance;
      } else if (closest >= 0 && closest < NEEDLE_ROOM) {
        tc[i] = NEEDLE_ROOM;
        if (!ahead) {
          const before = scoring.nearMisses;
          scoring.pass(closest, closing, side, heavy);
          if (scoring.nearMisses > before) {
            traffic.shove(i, side, 1 - closest * .42);
            const st = .55 - closest * .5;
            traffic.startled[i] = st > 0 ? st : 0;
          }
        }
      }
      const gapS = rel - bodiesS;
      if (heavy && clearance < 3 && gapS < 18 && rel > -2) {
        const v28 = vi / 28, cPos = clearance > 0 ? clearance : 0, gPos = gapS > 0 ? gapS : 0;
        const plume = (v28 < 1 ? v28 : 1) * (1 - cPos / 3) * (1 - gPos / 18);
        if (plume > this.f[5]!) this.f[5] = plume;
      }
      if (gapS > 2 && gapS < 26 && Math.abs(across) < 1.1 && pv > 24) tucked = true;
      if (clearance < 0 && alongside) this.collide(i, side, rel, -clearance, bodiesS - Math.abs(rel), closing);
      if (this.wrecked) return false;
    }
    return tucked;
  }

  /** The player has just gone by vehicle i. Was it through the lane that driver opened for them? */
  private thread(i: number, closing: number): void {
    const { traffic, player, scoring } = this, lane = traffic.opening[i]! - 1;
    traffic.opening[i] = 0;
    if (lane < 0 || player.v < THREAD || closing < THREAD_CLOSING) return;
    const centre = laneCentre(lane);
    if (Math.abs(traffic.d[i]! - centre) > LANE / 2 && Math.abs(player.d - centre) < LANE * .6) scoring.clearLane();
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
    const { player } = this, pf = player.f, ps = pf[Pl.S]!, pd = pf[Pl.D]!;
    const L = this.track.length, half = L * 0.5, { length, width } = player.tune;
    const n = HAZARDS.length;
    for (let k = 0; k < n; k++) {
      const index = (this.nextHazard + k) % n;
      const h = HAZARDS[index]!;
      let rel = h.s - ps;
      if (rel > half) rel -= L;
      else if (rel < -half) rel += L;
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
      const across = h.d - pd, bodies = h.halfWidth + width * 0.5;
      const overlapS = h.halfLength + length * 0.5 - Math.abs(rel), overlapD = bodies - Math.abs(across);
      if (overlapS <= 0 || overlapD <= 0) continue;
      if (h.kind === 'barrel') {
        this.hitBarrels.add(index);
        pf[Pl.V] = pf[Pl.V]! * (1 - 0.04 / this.heft);
        if (!pf[Pl.Grace]!) {
          pf[Pl.Damage] = pf[Pl.Damage]! + 0.04;
          this.scoring.graze();
        }
        this.emit({ kind: 'barrel', index });
        continue;
      }
      const side = across < 0 ? -1 : 1, pv = pf[Pl.V]!;
      if (Math.abs(across) < CORE) {
        if (rel > 0 && pv > SLAM && !pf[Pl.Grace]!) return this.wreck(0, length / 2, side);
        pf[Pl.D] = pd - side * 0.03;
        this.shunt('solid', rel > 0 ? 1 : -1, overlapS, pv, 4);
      } else this.glance('solid', side, Math.max(-length / 2, Math.min(length / 2, rel)), overlapD, overlapD / bodies, pv);
    }
  }
}

/** The middle of the stretch two bodies share, for one `reach` either side of 0 and one `size` either side of `at`. */
const mid = (at: number, reach: number, size: number) => (Math.max(-reach, at - size) + Math.min(reach, at + size)) / 2;

const bend = makeFrame();

/** Lane-keeping driver for the title screen and soak runs: takes the clearest lane it can reach. */
export function autopilot(sim: Sim, speed: number, out: Controls): Controls {
  const { player, traffic, track, lanes } = sim, pf = player.f, stormInt = sim.storm.f[St.Intensity]!;
  const ps = pf[Pl.S]!, pd = pf[Pl.D]!, pv = pf[Pl.V]!, pPsi = pf[Pl.Psi]!, pSlip = pf[Pl.Slip]!;
  const lateralVel = pv * Math.sin(pPsi) + pSlip * Math.cos(pPsi);
  const { tune } = player, pLen = tune.length;
  // Judge lanes from where the car is already drifting, so a change of mind never swings it into a neighbour.
  const rawLane = Math.floor((pd + lateralVel * 0.4) / LANE);
  const here = rawLane < 0 ? 0 : rawLane > MAX_LANES - 1 ? MAX_LANES - 1 : rawLane;
  const reach = lanesInReach(ps, pd);
  // Reserve room to brake through a wet lane change before the taper.
  const decel = tune.brakes * (1 - tune.wetLoss * stormInt) * .72;
  // Leave tyre force for a lane change. Look through the bend far enough
  // to shed speed before turn-in, including on a wet flyover.
  const lateral = tune.grip * (.78 - .55 * tune.wetLoss * stormInt);
  let turn = 0;
  const bf = bend.f, L = track.length, half = L * 0.5;
  for (let ahead = 0; ahead <= 240; ahead += 48) {
    let bs = ps + ahead;
    if (bs >= L) bs -= L;
    bf[Fr.S] = bs;
    bf[Fr.D] = pd;
    track.resolve(bend);
    const kappa = bf[Fr.Kappa]!, bank = bf[Fr.Bank]!;
    // Compensate for the slip angle required to hold the current bend.
    if (!ahead) turn = (pv * pv * kappa - 9.81 * Math.sin(bank)) / (tune.bite * 8);
    const curve = Math.abs(kappa), support = lateral + Math.sign(kappa) * 9.81 * Math.sin(bank);
    if (curve * speed * speed > support) {
      const lim = Math.sqrt(support / curve + 2 * decel * (ahead > 50 ? ahead - 50 : 0));
      if (lim < speed) speed = lim;
    }
  }
  const tCount = traffic.count, ts = traffic.s, td = traffic.d, tv = traffic.v, tLen = traffic.length, tMove = traffic.move, tTarget = traffic.target;
  const hereMid = (here + 0.5) * LANE;
  let best = here, bestRoom = -Infinity, bestPace = 0;
  for (let lane = 0; lane < MAX_LANES; lane++) {
    const open = lanes.openAhead(lane, ps);
    if ((open === 0 && lane !== here) || !(reach & (1 << lane))) continue;
    // Pace is the speed that still allows slowing down for whatever ends this lane's clear stretch.
    let room = open - 60 < 280 ? open - 60 : 280;
    const openGap = open - 47;
    const openPace = Math.sqrt(2 * decel * (openGap > 0 ? openGap : 0));
    let pace = openPace < speed ? openPace : speed;
    const diffLane = lane - here, step = diffLane > 0 ? 1 : diffLane < 0 ? -1 : 0, laneMid = (lane + 0.5) * LANE;
    for (let i = 0; i < tCount; i++) {
      let rel = ts[i]! - ps;
      if (rel > half) rel -= L;
      else if (rel < -half) rel += L;
      if (rel < -40 || rel > 320) continue;
      const bodies = (tLen[i]! + pLen) * 0.5;
      const di = td[i]!;
      // Reserve both lanes for a changing vehicle, including the part
      // of its trajectory the nose has not yet crossed.
      const changing = tMove[i] === Move.Change;
      const dMid = di - laneMid;
      const inLane = (dMid > -2.7 && dMid < 2.7) || (changing && tTarget[i] === lane);
      if (inLane && rel > 0) {
        const g = rel - bodies;
        if (g < room) room = g;
        const g12 = g - 12;
        const gs = Math.sqrt(2 * decel * (g12 > 0 ? g12 : 0));
        const g14 = g - 14;
        const cap = (g14 > -8 ? g14 : -8) * .42;
        const cand = tv[i]! + (gs < cap ? gs : cap);
        if (cand < pace) pace = cand;
      }
      if (step !== 0) {
        const target = changing ? (tTarget[i]! + 0.5) * LANE : di;
        const a1 = (di - hereMid) * step, a2 = (target - hereMid) * step;
        const b1 = (laneMid - di) * step, b2 = (laneMid - target) * step;
        if ((a1 > a2 ? a1 : a2) > 1 && (b1 > b2 ? b1 : b2) > -2.7) {
          // Room to change lanes includes the distance closed while changing.
          const relSign = rel > 0 ? 1 : rel < 0 ? -1 : 0;
          const closing = (pv - tv[i]!) * relSign;
          const absRel = rel < 0 ? -rel : rel;
          if (absRel < bodies + 8 + (closing > 0 ? closing : 0) * 2) room = -Infinity;
        }
      }
    }
    room -= (diffLane < 0 ? -diffLane : diffLane) * 14;
    if (room > bestRoom) {
      bestRoom = room;
      best = lane;
      bestPace = pace;
    }
  }
  // Until the change is done, whatever is still in front of the bumper sets the pace too.
  for (let i = 0; i < tCount; i++) {
    let rel = ts[i]! - ps;
    if (rel > half) rel -= L;
    else if (rel < -half) rel += L;
    if (rel <= 0 || rel > 160) continue;
    const dPd = td[i]! - pd;
    if ((dPd < -2.65 || dPd > 2.65) && !(tMove[i] === Move.Change && tTarget[i] === here)) continue;
    const gap = rel - (tLen[i]! + pLen) * 0.5;
    const g12 = gap - 12;
    const gs = Math.sqrt(2 * decel * (g12 > 0 ? g12 : 0));
    const g8 = gap - 8;
    const cap = (g8 > -8 ? g8 : -8) * .5;
    const cand = tv[i]! + (gs < cap ? gs : cap);
    if (cand < bestPace) bestPace = cand;
  }
  const split = ps > 11305 && ps < 22612 ? splitAt(ps, 175) : undefined;
  let centre = (best + 0.5) * LANE;
  if (split) {
    const dSplit = centre - split.divider;
    if (dSplit > -2 && dSplit < 2) centre += (dSplit > 0 ? 1 : dSplit < 0 ? -1 : 0) * .68;
  }
  // A wet high-speed lane change must leave time to unload the rear tyres.
  const rawRate = tune.bite * (.62 - .06 * stormInt), rate = rawRate < 4 ? rawRate : 4;
  const rawDrift = (centre - pd) * 1.3, drift = rawDrift < -rate ? -rate : rawDrift > rate ? rate : rawDrift;
  // A slower tyre response needs less steering gain to settle after changing lanes.
  const gain = tune.bite < 7 ? .26 : .35;
  const rawSteer = (drift - lateralVel) * gain + turn;
  out.steer = rawSteer < -1 ? -1 : rawSteer > 1 ? 1 : rawSteer;
  const minSp = speed < bestPace ? speed : bestPace, goal = minSp > 0 ? minSp : 0;
  const rawThr = pv < goal ? (goal - pv) * 0.5 : 0;
  out.throttle = rawThr < 1 ? rawThr : 1;
  const rawBrk = pv > goal + 1 ? (pv - goal) * 0.16 : 0;
  out.brake = rawBrk < 1 ? rawBrk : 1;
  out.boost = out.stabilise = false;
  return out;
}
