import { type Branch, branchAt, lanesInReach, pavement, ROUTES, splitAt, tunnelAt } from '../world/fork';
import { HAZARDS } from '../world/hazards';
import { LaneSchedule, laneCentre, laneAt, MAX_LANES } from '../world/lanes';
import { makeFrame, makeSection, sectionAt, type Track } from '../world/track';
import { FLEET, PLAYER_LENGTH, PLAYER_WIDTH } from './fleet';
import { type Controls, Player } from './player';
import { Recorder } from './replay';
import { NEEDLE_ROOM, type ScoreEvent, Scoring } from './scoring';
import { Storm, Windshield } from './storm';
import { Move, Oncoming, Traffic } from './traffic';

export const STEP = 1 / 120;
const MAX_CATCH_UP = 0.1;
/** Centre lines nearer than this meet nose to tail. Any further apart and the bodies glance off each other. */
const CORE = 0.9;
/** Closing speed at which a nose-to-tail hit ends the run, m/s. */
const SLAM = 24;
/** Most two bodies part in one step, metres. Over a few frames it reads as a shove. */
const PART = 0.14;

export type SimEvent =
  | ScoreEvent
  | { readonly kind: 'thunder' }
  | { readonly kind: 'pass'; readonly side: -1 | 1; readonly clearance: number; readonly closing: number; readonly heavy: boolean }
  /** A knock that cost something. `side` and `along` place the contact on the car: 0 ahead or behind, metres forward of its middle. */
  | { readonly kind: 'bump'; readonly against: 'car' | 'wall' | 'solid'; readonly force: number; readonly side: -1 | 0 | 1; readonly along: number }
  | { readonly kind: 'barrel'; readonly index: number }
  /** High beams flashed. `answered` when a driver ahead is going to make room. */
  | { readonly kind: 'flash'; readonly answered: boolean }
  /** Past the nose of the fork, on one road or the other. */
  | { readonly kind: 'route'; readonly branch: Branch }
  | { readonly kind: 'wreck' };

/** Overdrive charge and chassis repair each kind of score is worth, before the chain adds to it. */
const REWARD = {
  'near-miss': { charge: 0.1, repair: 0.03 }, needle: { charge: 0.24, repair: 0.09 }, slipstream: { charge: 0.1, repair: 0.02 },
  flyover: { charge: 0.5, repair: 0.12 }, tier: { charge: 0, repair: 0 },
} as const satisfies Record<ScoreEvent['kind'], { readonly charge: number; readonly repair: number }>;

/** Player pose for one rendered frame, between two fixed steps. */
export interface Pose {
  s: number; d: number; psi: number; pitch: number; roll: number; heave: number; v: number; steer: number;
}

/** Owns every moving thing and advances it in fixed 1/120 s steps, independent of the display rate. */
export class Sim {
  readonly lanes: LaneSchedule;
  readonly player: Player;
  readonly traffic: Traffic;
  readonly oncoming: Oncoming;
  readonly recording = new Recorder();
  readonly storm = new Storm();
  readonly windshield = new Windshield();
  readonly scoring = new Scoring();
  readonly events: SimEvent[] = [];
  readonly pose: Pose = { s: 0, d: 0, psi: 0, pitch: 0, roll: 0, heave: 0, v: 0, steer: 0 };
  /** Fraction of a step between the last two states, for drawing. */
  alpha = 0;
  time = 0;
  wrecked = false;
  /** Yaw rate and sideways speed of the spin after a wreck. */
  private spin = 0;
  private readonly before: Pose = { ...this.pose };
  private readonly hitBarrels = new Set<number>();
  private nextHazard = 0;
  private readonly section = makeSection();
  private readonly edges = { left: 0, right: 0 };

  constructor(readonly track: Track, seed = 90) {
    this.lanes = new LaneSchedule(track);
    this.player = new Player(track);
    this.traffic = new Traffic(track, this.lanes, seed);
    this.oncoming = new Oncoming(track, seed + 1);
  }

  reset(s: number, lane: number, v: number): void {
    this.player.reset(s, laneCentre(lane), v);
    this.windshield.reset(this.storm.intensity * (1 - tunnelAt(s, this.player.d)));
    this.scoring.reset();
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
      this.remember();
      this.step(controls);
      if (finishMetres !== undefined && this.scoring.distance >= finishMetres) break;
    }
    this.blend();
  }

  flash(): void {
    this.events.push({ kind: 'flash', answered: this.traffic.flash(this.player) >= 0 });
  }

  private remember(): void {
    const { before, player } = this;
    before.s = player.s;
    before.d = player.d;
    before.psi = player.psi;
    before.pitch = player.pitch;
    before.roll = player.roll;
    before.heave = player.heave;
    before.v = player.v;
    before.steer = player.steer;
  }

  private blend(): void {
    const { pose, before, player, alpha } = this;
    pose.s = this.track.wrap(before.s + this.track.delta(before.s, player.s) * alpha);
    pose.d = before.d + (player.d - before.d) * alpha;
    pose.psi = before.psi + (player.psi - before.psi) * alpha;
    pose.pitch = before.pitch + (player.pitch - before.pitch) * alpha;
    pose.roll = before.roll + (player.roll - before.roll) * alpha;
    pose.heave = before.heave + (player.heave - before.heave) * alpha;
    pose.v = before.v + (player.v - before.v) * alpha;
    pose.steer = before.steer + (player.steer - before.steer) * alpha;
  }

  private step(controls: Controls): void {
    const { player, traffic, scoring } = this;
    this.time += STEP;
    const open = 1 - tunnelAt(player.s, player.d);
    if (this.storm.step(STEP, open, player.v * STEP)) this.events.push({ kind: 'thunder' });
    if (this.wrecked) this.tumble();
    else {
      player.draft = scoring.draft;
      const previous = splitAt(player.s);
      player.step(STEP, controls, this.storm.intensity * open, this.storm.wind);
      const split = splitAt(player.s);
      const branch = split && branchAt(split, player.d);
      scoring.routeFactor = branch ? ROUTES[branch].factor : 1;
      if (previous !== split) {
        if (branch) this.events.push({ kind: 'route', branch });
        else if (previous && branchAt(previous, player.d) === 'flyover') scoring.flyover();
      }
      const { hit, side } = player.contact;
      if (hit) this.bump('wall', Math.min(1, 0.2 + hit / 11), side, 1.5);
    }
    traffic.step(STEP, player);
    this.oncoming.step(STEP, player.s);
    this.wake = 0;
    const tucked = !this.wrecked && this.meetTraffic();
    this.windshield.step(STEP, this.storm.intensity * open, player.v, this.wake);
    if (this.wrecked) return;
    this.meetHazards();
    if (player.damage >= 1) this.wreck();
    if (this.wrecked) return;
    scoring.step(STEP, player.v, tucked);
    this.recording.step(player);
    // Every link in the chain makes the next one worth more.
    const chain = 1 + 0.12 * Math.min(8, Math.max(0, scoring.combo - 1));
    for (const e of scoring.events) {
      const { charge, repair } = REWARD[e.kind];
      player.boost = Math.min(1, player.boost + charge * chain);
      player.mend(repair * chain);
      this.events.push(e);
    }
    scoring.events.length = 0;
  }

  /** Tell everyone about a knock the chassis has already taken. */
  private bump(against: 'car' | 'wall' | 'solid', force: number, side: -1 | 0 | 1, along: number): void {
    this.scoring.graze();
    this.events.push({ kind: 'bump', against, force, side, along });
  }

  private wreck(): void {
    if (this.wrecked) return;
    this.wrecked = true;
    this.spin = (this.player.psi + this.player.slip * 0.05 >= 0 ? 1 : -1) * (1.6 + Math.min(3.4, this.player.v * 0.035));
    this.events.push({ kind: 'wreck' });
  }

  /** Spin down to a stop, bouncing between the walls. */
  private tumble(): void {
    const p = this.player;
    const drop = 11 * STEP;
    p.psi += this.spin * STEP;
    this.spin *= 1 - 0.75 * STEP;
    p.v = Math.max(0, p.v - drop);
    p.s = this.track.wrap(p.s + p.v * STEP);
    p.d += p.slip * STEP;
    p.slip *= 1 - 0.8 * STEP;
    this.pushClear();
    const { left: l, right: r } = pavement(p.s, p.d, sectionAt(p.s, this.section), this.edges), room = PLAYER_WIDTH / 2 + 0.12;
    const left = l + room, right = r - room;
    if (p.d < left || p.d > right) p.slip = -p.slip * 0.5;
    p.d = Math.max(left, Math.min(right, p.d));
    p.roll = Math.sin(this.time * 9) * 0.05 * Math.min(1, p.v / 30);
    p.throttle = 0;
    p.braking = 1;
    p.boosting = false;
    p.slide = Math.min(1, p.v / 12);
    p.rpm += (0.14 - p.rpm) * STEP * 3;
  }

  /** Keep the spinning car out of the vehicles around it, whichever way it is pointing. */
  private pushClear(): void {
    const { player: p, traffic, track } = this;
    const split = splitAt(p.s);
    const cos = Math.abs(Math.cos(p.psi)), sin = Math.abs(Math.sin(p.psi));
    const halfS = (cos * PLAYER_LENGTH + sin * PLAYER_WIDTH) / 2, halfD = (sin * PLAYER_LENGTH + cos * PLAYER_WIDTH) / 2;
    for (let i = 0; i < traffic.count; i++) {
      if (split && (traffic.d[i]! > split.divider) !== (p.d > split.divider)) continue;
      const rel = track.delta(p.s, traffic.s[i]!), across = traffic.d[i]! - p.d;
      const overS = halfS + traffic.length[i]! / 2 - Math.abs(rel), overD = halfD + traffic.width[i]! / 2 - Math.abs(across);
      if (overS <= 0 || overD <= 0) continue;
      if (overD < overS) {
        p.d -= Math.sign(across) * overD;
        p.slip = -Math.sign(across) * Math.abs(p.slip) * 0.5;
      } else {
        p.s = track.wrap(p.s - Math.sign(rel) * overS);
        p.v = rel > 0 ? Math.min(p.v, traffic.v[i]!) : Math.max(p.v, traffic.v[i]!);
      }
    }
  }

  private wake = 0;

  /** Collisions, passes and drafting against every vehicle. Returns true while tucked into a slipstream. */
  private meetTraffic(): boolean {
    const { traffic, player, scoring } = this;
    const split = splitAt(player.s);
    let tucked = false;
    for (let i = 0; i < traffic.count; i++) {
      const rel = this.track.delta(player.s, traffic.s[i]!);
      const ahead = rel > 0 ? 1 : 0;
      const crossed = ahead !== traffic.ahead[i];
      traffic.ahead[i] = ahead;
      if (rel > 60 || rel < -30 || (split && (traffic.d[i]! > split.divider) !== (player.d > split.divider))) continue;
      const across = traffic.d[i]! - player.d;
      const side = across < 0 ? -1 : 1;
      const bodiesD = (traffic.width[i]! + PLAYER_WIDTH) / 2, bodiesS = (traffic.length[i]! + PLAYER_LENGTH) / 2;
      const clearance = Math.abs(across) - bodiesD;
      const closing = player.v - traffic.v[i]!;
      const heavy = FLEET[traffic.kind[i]!]!.heavy;
      if (crossed && clearance < 5) this.events.push({ kind: 'pass', side, clearance, closing, heavy });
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
          if (scoring.nearMisses > before) traffic.shove(i, side, 1 - closest * .42);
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

  private collide(i: number, side: -1 | 1, rel: number, overlapD: number, overlapS: number, closing: number): void {
    const { traffic, player } = this, bodies = (traffic.width[i]! + PLAYER_WIDTH) / 2;
    if (bodies - overlapD < CORE) {
      if (rel > 0 && closing > SLAM && !player.grace) {
        traffic.v[i]! += closing * 0.35;
        return this.wreck();
      }
      return this.shunt('car', rel > 0 ? 1 : -1, overlapS, closing, traffic.v[i]!);
    }
    const half = traffic.length[i]! / 2, nose = PLAYER_LENGTH / 2;
    const along = (Math.max(-nose, rel - half) + Math.min(nose, rel + half)) / 2;
    const protectedHit = player.grace > 0;
    traffic.d[i]! += side * this.glance('car', side, along, overlapD, overlapD / bodies, closing);
    if (!protectedHit) {
      traffic.v[i]! += closing * 0.06;
      traffic.shove(i, side, 1.6);
    }
  }

  /** Shoulder to shoulder: part the bodies over a few steps and throw the car clear. Returns the other body's share. */
  private glance(against: 'car' | 'solid', side: -1 | 1, along: number, overlapD: number, depth: number, closing: number): number {
    const { player } = this, into = Math.max(0, player.lateral * side);
    const part = Math.min(overlapD, PART * (0.15 + 0.85 * Math.min(1, Math.abs(closing) / 30)));
    player.d -= side * part * (against === 'car' ? 0.6 : 1);
    if (!player.hurt(0.045 + 0.12 * depth)) player.rebound(side, 0);
    else {
      player.psi *= 0.3;
      player.yawRate *= 0.3;
      player.rebound(side, 1.3 + Math.min(3, into * 0.4));
      player.v = Math.max(0, player.v - Math.max(0, closing) * (0.05 + 0.3 * depth));
      this.bump(against, Math.min(1, 0.25 + into / 9 + depth), side, along);
    }
    return part * 0.4;
  }

  /** Nose to tail at a speed the bumpers can take: fall in with the other body's pace. */
  private shunt(against: 'car' | 'solid', way: -1 | 1, overlapS: number, closing: number, pace: number): void {
    const { player } = this;
    player.v = Math.max(0, pace - way * 2);
    player.s = this.track.wrap(player.s - way * overlapS);
    if (player.hurt(0.08 + Math.min(0.2, Math.abs(closing) * 0.007))) this.bump(against, 0.6, 0, way * PLAYER_LENGTH / 2);
  }

  private meetHazards(): void {
    const { player } = this;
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
      const across = h.d - player.d, bodies = h.halfWidth + PLAYER_WIDTH / 2;
      const overlapS = h.halfLength + PLAYER_LENGTH / 2 - Math.abs(rel), overlapD = bodies - Math.abs(across);
      if (overlapS <= 0 || overlapD <= 0 || this.hitBarrels.has(index)) continue;
      if (h.kind === 'barrel') {
        this.hitBarrels.add(index);
        player.v *= 0.96;
        // A barrel chips the car but buys it no cover from whatever the line of them is guarding.
        if (!player.grace) {
          player.damage += 0.04;
          this.scoring.graze();
        }
        this.events.push({ kind: 'barrel', index });
        continue;
      }
      const side = across < 0 ? -1 : 1;
      if (Math.abs(across) < CORE) {
        if (rel > 0 && player.v > SLAM && !player.grace) return this.wreck();
        // Nothing gives, so work round to the open side of it.
        player.d -= side * 0.03;
        this.shunt('solid', rel > 0 ? 1 : -1, overlapS, player.v, 4);
      } else this.glance('solid', side, Math.max(-PLAYER_LENGTH / 2, Math.min(PLAYER_LENGTH / 2, rel)), overlapD, overlapD / bodies, player.v);
    }
  }
}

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
      const bodies = (traffic.length[i]! + PLAYER_LENGTH) / 2;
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
    const gap = rel - (traffic.length[i]! + PLAYER_LENGTH) / 2;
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
