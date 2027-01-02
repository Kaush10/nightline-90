import { BufferAttribute, BufferGeometry, InstancedBufferAttribute, InstancedBufferGeometry, InterleavedBufferAttribute, type IUniform, type Mesh } from 'three';
import { FLEET } from '../sim/fleet';
import { rng } from '../sim/rng';
import { Sc } from '../sim/scoring';
import { Po, type Sim } from '../sim/sim';
import { CREST } from '../sim/storm';
import { LANE } from '../world/corridor';
import { Fr, makeFrame, makeSection, sectionAt, type Track } from '../world/track';

const FLEET_H = Float32Array.from(FLEET, (f) => f.height);
import type { CarBody, Hero } from './hero';
import type { RivalCar } from './rivalCar';
import type { Rush } from './rush';
import { plainMesh, shader, shared } from './shaders';
import { InstanceStream } from './stream';

/** A strip `rows` quads long: x runs -1 to 1 across it and y 0 to 1 along it. */
function strip(rows: number): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry(), points = [], index = [];
  for (let j = 0; j <= rows; j++) points.push(-1, j / rows, 0, 1, j / rows, 0);
  for (let j = 0; j < rows; j++) index.push(j * 2, j * 2 + 1, j * 2 + 3, j * 2, j * 2 + 3, j * 2 + 2);
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
  geometry.setIndex(index);
  return geometry;
}

const STRIDE = 12;

/**
 * Particles whose whole flight the vertex shader works out from where, when and how fast they left.
 * The buffer is touched only when some are thrown. The oldest make way for the newest.
 */
class Pool {
  readonly mesh: Mesh;
  readonly data: Float32Array;
  private readonly buffer: InstanceStream;
  private readonly geometry = strip(1);
  private next = 0;
  private readonly until = new Float64Array(1);

  constructor(private readonly size: number, private readonly life: number, vert: string, blend: 'add' | 'over', order: number, uniforms: Record<string, IUniform> = {}) {
    this.data = new Float32Array(size * STRIDE).fill(-1e4);
    this.buffer = new InstanceStream(this.data, STRIDE);
    ['iPos', 'iVel', 'iKind'].forEach((name, k) => this.geometry.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, k * 4)));
    this.geometry.instanceCount = size;
    this.mesh = plainMesh(this.geometry, shader({ vert, blend, depthWrite: false, doubleSided: true, uniforms }), order);
  }

  /** Take everything out of the air at once, for a car that has just been moved elsewhere. */
  clear(): void {
    this.data.fill(-1e4);
    this.until[0] = 0;
    this.buffer.upload(this.size);
  }

  slot(): number {
    const o = this.next * STRIDE;
    this.next = (this.next + 1) % this.size;
    return o;
  }

  keep(now: number): void {
    this.until[0] = now + this.life;
  }

  flush(now: number, dirty: boolean): void {
    const show = now < this.until[0]!;
    if (this.mesh.visible !== show) this.mesh.visible = show;
    if (dirty) this.buffer.upload(this.size);
  }
}

/** Lines in the air: the first lot tear past on a near miss, half to a side, the next run back from the car ahead, then those of a boost, then the fire in the pipes. */
const TORN = 100, DRAWN = 50, BLOWN = 72, FIRE = 24, RIBBONS = TORN + DRAWN + BLOWN + FIRE;
/** Seconds the lines of a near miss take to tear past. */
const GUST = 0.5;
/** Seconds a wreck goes on smoking under the hood. */
const SMOULDER = 14;
/** How close each grade of near miss was, 0 to 1. Everything it throws up follows from that. */
export const CLOSE = { near: .3, close: .62, razor: 1 } as const;

const enum E { Scraped, Burnt, Embers, Rubber, Fumes, Count }

/** Everything thrown up by driving close: sparks, smoke, torn air, slipstream lines, high beams in the rain and light under the sills. */
export class Effects {
  readonly meshes: readonly Mesh[];
  /** Unboxed scalar accumulators: scraped, burnt, embers, rubber, fumes. */
  private readonly f = new Float64Array(E.Count);
  private readonly sparks = new Pool(384, 1.4, 'spark', 'add', 80);
  private readonly smoke = new Pool(96, 3.4, 'puff', 'over', 72);
  private readonly shards: Pool;
  private readonly air: Mesh;
  private readonly beam: Mesh;
  private readonly aura: Mesh;
  private readonly gusts: Float32Array;
  private readonly lead = new Float64Array(4);
  /** Light under the player's car and then a rival's, how far the boost has swelled and where its pipes are, and the road each lies on. */
  private readonly glow = new Float32Array(12);
  private readonly roads = new Float32Array(32);
  private readonly airData = new Float32Array(28);
  private readonly frame = makeFrame();
  private readonly section = makeSection();
  private readonly seed = new Uint32Array([5]);
  private dirty = false;
  private spectrum = false;

  /** Fill `count` uniform [0, 1) samples into `this.rnd` without boxing per-call float returns. */
  private readonly rnd = new Float64Array(10);
  private draw(count: number): void {
    let s = this.seed[0]!;
    const out = this.rnd;
    for (let i = 0; i < count; i++) {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), s | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      out[i] = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    this.seed[0] = s;
  }

  constructor(private readonly track: Track, private readonly hero: Hero, private readonly rival: RivalCar, private readonly rush: Rush) {
    this.gusts = hero.heroData;
    this.shards = new Pool(112, 5, 'shard', 'over', 71, { uTint: { value: hero.paint } });
    const ribbons = strip(8), seeds = new Float32Array(RIBBONS * 4), random = rng(23);
    for (let i = 0; i < RIBBONS; i++) {
      const job = i < TORN ? i % 2 : i < TORN + DRAWN ? 2 : i < TORN + DRAWN + BLOWN ? 3 : 4;
      seeds.set([random(), random(), random(), job], i * 4);
    }
    ribbons.setAttribute('iSeed', new InstancedBufferAttribute(seeds, 4));
    ribbons.instanceCount = RIBBONS;
    this.air = plainMesh(ribbons, shader({
      vert: 'air', blend: 'add', depthWrite: false, doubleSided: true, uniforms: { uAir: { value: this.airData }, uRoad: { value: hero.wheels } },
    }), 74);

    const sheet = new BufferGeometry();
    sheet.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    sheet.setIndex([0, 1, 2, 0, 2, 3]);
    this.beam = plainMesh(sheet, shader({ vert: 'beam', blend: 'add', depthWrite: false, doubleSided: true }), 73);
    const pair = new InstancedBufferGeometry().copy(sheet as InstancedBufferGeometry);
    pair.instanceCount = 2;
    this.aura = plainMesh(pair, shader({ vert: 'aura', blend: 'add', depthWrite: false, uniforms: { uRoad: { value: this.roads }, uGlow: { value: this.glow } } }), 32);
    this.meshes = [this.sparks.mesh, this.smoke.mesh, this.shards.mesh, this.air, this.beam, this.aura];
  }

  /** The colour under the car. Black turns it off. */
  setGlow(color: readonly [number, number, number], spectrum: boolean): void {
    this.glow[0] = color[0]; this.glow[1] = color[1]; this.glow[2] = color[2]; this.glow[3] = 1;
    this.spectrum = spectrum;
  }

  /** Put out, blown away and swept up, after the car has been moved elsewhere. */
  clear(): void {
    this.sparks.clear();
    this.smoke.clear();
    this.shards.clear();
    this.gusts[4] = 9; this.gusts[5] = 0; this.gusts[6] = 9; this.gusts[7] = 0;
    this.rush.clear();
    // The same crash throws the same pieces every time it is watched.
    this.seed[0] = 5;
    this.f.fill(0);
  }

  /** Something went past close on one side. Lines of rain and light tear straight back through the gap, more and tighter the closer it was. */
  gust(sim: Sim, { position: p, right, fwd }: CarBody, side: -1 | 1, close: number): void {
    const { gusts } = this;
    if (side < 0) { gusts[4] = 0; gusts[5] = close; }
    else { gusts[6] = 0; gusts[7] = close; }
    this.rush.startle(close);
    const now = sim.time % 3600, v = sim.pose.v, floor = p.y + .02;
    const data = this.sparks.data;
    // The wheels squeeze water out of the slot in flat sheets. At a hair's breadth the mirrors strike sparks as well.
    const drops = Math.round(10 + 26 * close), sparks = close < 1 ? 0 : 26, r = this.rnd;
    for (let k = 0; k < drops + sparks; k++) {
      this.draw(8);
      const hot = k >= drops, along = hot ? 1.1 - .5 * r[0]! : 2 - 3.6 * r[0]!, out = side * (hot ? 1.02 : 1.05 + .25 * r[1]!);
      const back = v * (hot ? .12 + .3 * r[2]! : .25 + .3 * r[2]!), away = (hot ? -side * .5 : side) * r[3]!;
      const o = this.sparks.slot();
      data[o] = p.x + right.x * out + fwd.x * along; data[o + 1] = p.y + (hot ? .84 + .1 * r[4]! : .1 + .5 * r[4]!); data[o + 2] = p.z + right.z * out + fwd.z * along; data[o + 3] = now;
      data[o + 4] = fwd.x * back + right.x * away; data[o + 5] = hot ? .4 * r[5]! : .3 + 1.1 * r[5]!; data[o + 6] = fwd.z * back + right.z * away; data[o + 7] = hot ? .006 + .006 * r[6]! : .005 + .006 * r[6]!;
      data[o + 8] = floor; data[o + 9] = hot ? .22 + .3 * r[7]! : .2 + .25 * r[7]!; data[o + 10] = hot ? 0 : 1; data[o + 11] = 0;
    }
    this.sparks.keep(now);
    this.dirty = true;
  }

  /** The lake comes over the wall: water flung up and in across the lane beside it, and a curtain of mist that hangs there. */
  wave({ time, storm }: Sim): void {
    const now = time % 3600, r = this.rnd, at = storm.wave, { lanes, shoulderR } = sectionAt(at, this.section), wall = lanes * LANE + shoulderR + .4;
    for (let k = 0; k < 220; k++) {
      this.draw(8);
      // Thickest in the middle.
      const along = (r[0]! + r[1]! - 1) * CREST * .9, f = this.track.sampleAt(this.track.wrap(at + along), wall, this.frame), mist = k < 46;
      const x = f.px + f.rx * wall, y = f.py + f.ry * wall, z = f.pz + f.rz * wall, pool = mist ? this.smoke : this.sparks, { data } = pool, o = pool.slot();
      const up = mist ? 1 + 15 * r[2]! * r[2]! : 3 + 7.5 * r[2]!, over = mist ? 7 + 27 * r[3]! : 1 + 10 * r[3]!, on = (r[4]! - .5) * 5;
      data[o] = x; data[o + 1] = y + .9 + 1.4 * r[5]!; data[o + 2] = z; data[o + 3] = now + .12 * r[6]!;
      data[o + 4] = f.fx * on - f.rx * over; data[o + 5] = up; data[o + 6] = f.fz * on - f.rz * over;
      if (mist) {
        data[o + 7] = .45 + .6 * r[7]!;
        data[o + 8] = .30; data[o + 9] = .36; data[o + 10] = .43; data[o + 11] = 1.1 + 1.5 * r[6]!;
      } else {
        data[o + 7] = .008 + .018 * r[7]! * r[7]!;
        data[o + 8] = f.py + .02; data[o + 9] = .9 + .5 * r[6]!; data[o + 10] = 1; data[o + 11] = 0;
      }
    }
    this.sparks.keep(now);
    this.smoke.keep(now);
    this.dirty = true;
  }

  /** Metal on metal. `side` and `along` are where on the car it touched, `force` 0 to 1. */
  impact(sim: Sim, body: CarBody, side: -1 | 0 | 1, along: number, force: number): void {
    const n = Math.round(14 + 40 * force);
    this.shower(sim, body, side, along, n, 3 + 7 * force);
    const { position: p, right, up, fwd } = body, now = sim.time % 3600, v = sim.pose.v;
    const ax = p.x + right.x * side * 1.02 + fwd.x * along + up.x * .55;
    const ay = p.y + right.y * side * 1.02 + fwd.y * along + up.y * .55;
    const az = p.z + right.z * side * 1.02 + fwd.z * along + up.z * .55;
    const data = this.smoke.data, r = this.rnd;
    // A hot flash on the spot, then smoke dragged off behind it.
    let o = this.smoke.slot();
    data[o] = ax; data[o + 1] = ay; data[o + 2] = az; data[o + 3] = now;
    data[o + 4] = fwd.x * v; data[o + 5] = 0; data[o + 6] = fwd.z * v; data[o + 7] = .55 + .5 * force;
    data[o + 8] = 9; data[o + 9] = 4.6; data[o + 10] = 1.7; data[o + 11] = -.11;
    for (let k = 0; k < 3 + 5 * force; k++) {
      this.draw(8);
      o = this.smoke.slot();
      data[o] = ax + fwd.x * (r[0]! - .5); data[o + 1] = ay - .2 * r[1]!; data[o + 2] = az + fwd.z * (r[2]! - .5); data[o + 3] = now;
      data[o + 4] = fwd.x * v * .55 - right.x * side * (1 + 2 * r[3]!); data[o + 5] = .7 + r[4]!; data[o + 6] = fwd.z * v * .55 - right.z * side * (1 + 2 * r[5]!); data[o + 7] = .30 + .35 * r[6]!;
      data[o + 8] = .15; data[o + 9] = .15; data[o + 10] = .16; data[o + 11] = .7 + .6 * r[7]!;
    }
    this.smoke.keep(now);
  }

  /** The blow that ends the run: the nose lets go of its lamps, trim and glass, and all of it carries on up the road. */
  shatter(sim: Sim, body: CarBody, side: -1 | 0 | 1, along: number): void {
    this.impact(sim, body, side, along, 1.5);
    this.f[E.Burnt] = 0;
    this.break(sim, body, side, along, 64, 1);
  }

  /** Bits of the car, thrown clear. */
  break(sim: Sim, { position: p, right, fwd }: CarBody, side: number, along: number, n: number, force: number): void {
    const now = sim.time % 3600, { v, slip } = sim.player, floor = p.y + .02, data = this.shards.data, r = this.rnd;
    const cp = Math.cos(sim.pose.psi), sp = Math.sin(sim.pose.psi);
    const roadX = fwd.x * cp - right.x * sp, roadZ = fwd.z * cp - right.z * sp;
    const asideX = right.x * cp + fwd.x * sp, asideZ = right.z * cp + fwd.z * sp;
    for (let k = 0; k < n; k++) {
      this.draw(10);
      const what = r[0]! < .42 ? 2 : r[1]! < .5 ? 0 : 1, x = side ? side * (.95 + .1 * r[2]!) : (r[2]! - .5) * 1.7, z = along + (r[3]! - .5) * .7;
      const onward = v * (.55 + .65 * r[4]!), wide = slip + (r[5]! - .5) * 11 * force - side * 3 * r[6]!;
      const o = this.shards.slot();
      data[o] = p.x + right.x * x + fwd.x * z; data[o + 1] = p.y + .35 + .6 * r[7]!; data[o + 2] = p.z + right.z * x + fwd.z * z; data[o + 3] = now;
      data[o + 4] = roadX * onward + asideX * wide; data[o + 5] = .8 + 5.2 * r[8]! * force; data[o + 6] = roadZ * onward + asideZ * wide;
      this.draw(4);
      data[o + 7] = what === 2 ? .016 + .03 * r[0]! : .03 + .1 * r[0]! * r[1]!;
      data[o + 8] = floor; data[o + 9] = 2.4 + 2.4 * r[2]!; data[o + 10] = what; data[o + 11] = r[3]!;
    }
    this.shards.keep(now);
  }

  /** Sliding on bare metal, burning rubber and boiling over, until it stops and for a while after. */
  private smoulder(sim: Sim, { position: p, right, fwd }: CarBody, dt: number): void {
    const { player } = sim, now = sim.time % 3600, speed = Math.sqrt(player.v * player.v + player.slip * player.slip), f = this.f;
    const burnt = f[E.Burnt] = f[E.Burnt]! + dt;
    if (burnt > SMOULDER) return;
    const cp = Math.cos(sim.pose.psi), sp = Math.sin(sim.pose.psi);
    const rvx = (fwd.x * cp - right.x * sp) * player.v, rvz = (fwd.z * cp - right.z * sp) * player.v;
    const spData = this.sparks.data, smData = this.smoke.data, r = this.rnd;
    let embers = f[E.Embers]! + dt * Math.min(170, speed * 4.2);
    for (; embers >= 1; embers--) {
      this.draw(10);
      const x = (r[0]! - .5) * 1.7, z = 2.1 - .5 * r[1]!, share = .55 + .4 * r[2]!;
      const o = this.sparks.slot();
      spData[o] = p.x + right.x * x + fwd.x * z; spData[o + 1] = p.y + .07; spData[o + 2] = p.z + right.z * x + fwd.z * z; spData[o + 3] = now;
      spData[o + 4] = rvx * share + (r[3]! - .5) * 5; spData[o + 5] = .5 + 3.4 * r[4]! * r[5]!; spData[o + 6] = rvz * share + (r[6]! - .5) * 5; spData[o + 7] = .003 + .006 * r[7]! * r[8]!;
      spData[o + 8] = p.y + .02; spData[o + 9] = .35 + .9 * r[9]!; spData[o + 10] = 0; spData[o + 11] = 0;
      this.sparks.keep(now);
      this.dirty = true;
    }
    f[E.Embers] = embers;
    let rubber = f[E.Rubber]! + dt * Math.min(20, speed * .9);
    for (; rubber >= 1; rubber--) {
      this.draw(5);
      const x = r[0]! < .5 ? -.86 : .86, z = r[1]! < .5 ? 1.4 : -1.3;
      const o = this.smoke.slot();
      smData[o] = p.x + right.x * x + fwd.x * z; smData[o + 1] = p.y + .3; smData[o + 2] = p.z + right.z * x + fwd.z * z; smData[o + 3] = now;
      smData[o + 4] = rvx * .32; smData[o + 5] = .5 + .7 * r[2]!; smData[o + 6] = rvz * .32; smData[o + 7] = .30 + .25 * r[3]!;
      smData[o + 8] = .19; smData[o + 9] = .20; smData[o + 10] = .22; smData[o + 11] = 1 + 1.1 * r[4]!;
      this.smoke.keep(now);
      this.dirty = true;
    }
    f[E.Rubber] = rubber;
    const heat = 1 - burnt / SMOULDER;
    let fumes = f[E.Fumes]! + dt * (3 + 13 * heat);
    for (; fumes >= 1; fumes--) {
      this.draw(9);
      const x = (r[0]! - .5) * 1.1, z = 1.5 + .6 * r[1]!, dark = .07 + .11 * r[2]!;
      let o = this.smoke.slot();
      smData[o] = p.x + right.x * x + fwd.x * z; smData[o + 1] = p.y + .86; smData[o + 2] = p.z + right.z * x + fwd.z * z; smData[o + 3] = now;
      smData[o + 4] = rvx * .7 + (r[3]! - .5) * .8; smData[o + 5] = 1.7 + 1.6 * r[4]!; smData[o + 6] = rvz * .7 + (r[5]! - .5) * .8; smData[o + 7] = .22 + .26 * r[6]!;
      smData[o + 8] = dark; smData[o + 9] = dark; smData[o + 10] = dark * 1.08; smData[o + 11] = 1.5 + 1.9 * r[7]!;
      // Something under there is still alight.
      if (r[8]! < heat * .7) {
        this.draw(2);
        o = this.smoke.slot();
        smData[o] = p.x + right.x * x * .8 + fwd.x * 1.6; smData[o + 1] = p.y + .70; smData[o + 2] = p.z + right.z * x * .8 + fwd.z * 1.6; smData[o + 3] = now;
        smData[o + 4] = rvx; smData[o + 5] = .5; smData[o + 6] = rvz; smData[o + 7] = .05 + .09 * r[0]!;
        smData[o + 8] = 4.6; smData[o + 9] = 1.5; smData[o + 10] = .28; smData[o + 11] = -.05 - .08 * r[1]!;
      }
      this.smoke.keep(now);
      this.dirty = true;
    }
    f[E.Fumes] = fumes;
  }

  /** Orange-white metal thrown back and away from the contact. */
  private shower(sim: Sim, { position: p, right, fwd }: CarBody, side: number, along: number, n: number, spread: number): void {
    const now = sim.time % 3600, v = sim.pose.v, floor = p.y + .02, data = this.sparks.data, r = this.rnd;
    for (let k = 0; k < n; k++) {
      this.draw(8);
      const back = v * (.35 + .5 * r[0]!), out = side ? -side * (1 + spread * .5 * r[1]!) : (r[1]! - .5) * spread * 1.6;
      // Contact lasts a few hundredths of a second, so the first to leave are already behind the car.
      const early = .06 * r[2]!, from = along + (r[3]! - .5) * .5 - v * early;
      const o = this.sparks.slot();
      data[o] = p.x + right.x * side + fwd.x * from; data[o + 1] = p.y + .3 + .4 * r[4]!; data[o + 2] = p.z + right.z * side + fwd.z * from; data[o + 3] = now - early;
      data[o + 4] = fwd.x * back + right.x * out; data[o + 5] = .6 + spread * .42 * r[5]!; data[o + 6] = fwd.z * back + right.z * out; data[o + 7] = .007 + .012 * r[6]!;
      data[o + 8] = floor; data[o + 9] = .45 + .8 * r[7]!; data[o + 10] = 0; data[o + 11] = 0;
    }
    this.sparks.keep(now);
    this.dirty = true;
  }

  update(sim: Sim, body: CarBody, dt: number, driving: boolean, flush = true): void {
    const { player, scoring } = sim, pf = sim.pose.f, { gusts, lead, glow, f, rush } = this, now = sim.f[2]! % 3600;
    const poseV = pf[Po.V]!;
    const gx = gusts[4] = gusts[4]! + dt;
    const gz = gusts[6] = gusts[6]! + dt;
    glow[3] = 1 + 1.3 * rush.thrill;
    const { pipes } = this.hero, left = pipes[0], right = pipes[pipes.length - 1];
    glow[8] = left ? rush.surge : 0;
    if (left && right) { glow[9] = left[0]; glow[10] = right[0]; glow[11] = -left[2]; }
    if (sim.wrecked) this.smoulder(sim, body, dt);
    let scraped = player.contact.side && poseV > 8 && !sim.wrecked ? f[E.Scraped]! + dt * 90 : 0;
    for (; scraped >= 1; scraped--) {
      this.draw(1);
      this.shower(sim, body, player.contact.side, 1.7 - 3 * this.rnd[0]!, 1, 4);
    }
    f[E.Scraped] = scraped;

    const draft = scoring.f[Sc.Draft]!, rawLead = draft - .06;
    lead[3] = driving && !sim.wrecked && rawLead > 0 ? rawLead : 0;
    if (lead[3]!) this.tail(sim);
    const showAir = lead[3]! > 0 || rush.surge > .004 || gx < GUST || gz < GUST;
    this.air.visible = showAir;
    if (showAir && flush) {
      const a = this.airData;
      const { position: p, fwd, right } = body;
      a[0] = p.x; a[1] = p.y; a[2] = p.z; a[3] = poseV;
      a[4] = fwd.x; a[5] = fwd.y; a[6] = fwd.z;
      a[8] = right.x; a[9] = right.y; a[10] = right.z;
      a[12] = driving ? gx : GUST; a[13] = gusts[5]!; a[14] = driving ? gz : GUST; a[15] = gusts[7]!;
      a[16] = lead[0]!; a[17] = lead[1]!; a[18] = lead[2]!; a[19] = lead[3]!;
      const lift = pf[Po.Heave]!;
      a[23] = driving ? rush.wind : 0;
      a[27] = pipes.length ? rush.burn : 0;
      for (let i = 0; i < 2 && pipes.length; i++) {
        const pipe = pipes[i % pipes.length]!, o = 20 + i * 4;
        a[o] = pipe[0]; a[o + 1] = pipe[1] + lift; a[o + 2] = pipe[2];
      }
    }
    if (!flush) return;
    this.beam.visible = shared.uFrame.value[27]! > 1.6;
    if (this.spectrum) {
      const t = now * .55;
      glow[0] = .5 + .5 * Math.cos(t); glow[1] = .5 + .5 * Math.cos(t - 2.09); glow[2] = .5 + .5 * Math.cos(t + 2.09);
    }
    glow.set(this.rival.glow, 4);
    this.aura.visible = glow[0]! + glow[1]! + glow[2]! + glow[7]! > 0 || glow[8]! > .004;
    if (this.aura.visible) {
      this.roads.set(this.hero.wheels.elements, 0);
      this.roads.set(this.rival.road, 16);
    }
    if (this.dirty || this.sparks.mesh.visible) this.sparks.flush(now, this.dirty);
    if (this.dirty || this.smoke.mesh.visible) this.smoke.flush(now, this.dirty);
    if (this.dirty || this.shards.mesh.visible) this.shards.flush(now, this.dirty);
    this.dirty = false;
  }

  /** Find the tail the lines run back from: the nearest vehicle dead ahead. */
  private tail(sim: Sim): void {
    const { traffic, pose, player: { tune }, f: sf } = sim, pf = pose.f;
    const ps = pf[Po.S]!, pd = pf[Po.D]!, pLen = tune.length;
    const L = this.track.length, half = L * .5;
    const ts = traffic.s, td = traffic.d, tLen = traffic.length, count = traffic.count;
    let nearest = 34, best = -1;
    for (let i = 0; i < count; i++) {
      let gap = ts[i]! - ps;
      if (gap > half) gap -= L;
      else if (gap < -half) gap += L;
      gap -= (tLen[i]! + pLen) * .5;
      if (gap > 0 && gap < nearest) {
        const dd = td[i]! - pd;
        if (dd > -1.6 && dd < 1.6) {
          nearest = gap;
          best = i;
        }
      }
    }
    if (best < 0) {
      this.lead[3] = 0;
      return;
    }
    const prev = traffic.prevS[best]!;
    let ds = ts[best]! - prev;
    if (ds > half) ds -= L;
    else if (ds < -half) ds += L;
    let s = prev + ds * sf[0]! - tLen[best]! * .5;
    if (s < 0 || s >= L) {
      s %= L;
      if (s < 0) s += L;
    }
    const d = td[best]!, fd = this.frame.f;
    fd[Fr.S] = s;
    fd[Fr.D] = d;
    this.track.resolve(this.frame);
    const ch = FLEET_H[traffic.kind[best]!]! * .62, h = ch < 1.5 ? ch : 1.5;
    this.lead[0] = fd[Fr.Px]! + fd[Fr.Rx]! * d + fd[Fr.Ux]! * h;
    this.lead[1] = fd[Fr.Py]! + fd[Fr.Ry]! * d + fd[Fr.Uy]! * h;
    this.lead[2] = fd[Fr.Pz]! + fd[Fr.Rz]! * d + fd[Fr.Uz]! * h;
  }
}
