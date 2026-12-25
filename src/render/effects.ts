import { BufferAttribute, BufferGeometry, InstancedBufferAttribute, InstancedBufferGeometry, InterleavedBufferAttribute, type IUniform, type Mesh, Vector3, Vector4 } from 'three';
import { FLEET } from '../sim/fleet';
import { rng } from '../sim/rng';
import type { Sim } from '../sim/sim';
import { makeFrame, type Track } from '../world/track';
import type { CarBody, Hero } from './hero';
import { plainMesh, shader, shared } from './shaders';
import { InstanceStream } from './stream';

/** The way the wreck is going, which by now need not be the way it is pointing. */
const road = new Vector3(), aside = new Vector3();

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
  private readonly data: Float32Array;
  private readonly buffer: InstanceStream;
  private readonly geometry = strip(1);
  private next = 0;
  private until = 0;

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
    this.until = 0;
    this.buffer.upload(this.size);
  }

  throw(now: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, a: number, b: number, c: number, d: number): void {
    const { data } = this, o = this.next * STRIDE;
    this.next = (this.next + 1) % this.size;
    data[o] = x; data[o + 1] = y; data[o + 2] = z; data[o + 3] = now;
    data[o + 4] = vx; data[o + 5] = vy; data[o + 6] = vz; data[o + 7] = size;
    data[o + 8] = a; data[o + 9] = b; data[o + 10] = c; data[o + 11] = d;
    this.until = now + this.life;
  }

  flush(now: number, dirty: boolean): void {
    this.mesh.visible = now < this.until;
    if (dirty) this.buffer.upload(this.size);
  }
}

const RIBBONS = 150;
/** Seconds the lines of a near miss take to tear past. */
const GUST = 0.5;
/** Seconds a wreck goes on smoking under the hood. */
const SMOULDER = 14;
/** How close each grade of near miss was, 0 to 1. Everything it throws up follows from that. */
export const CLOSE = { near: .3, close: .62, razor: 1 } as const;

/** Everything thrown up by driving close: sparks, smoke, torn air, slipstream lines, high beams in the rain and light under the sills. */
export class Effects {
  readonly meshes: readonly Mesh[];
  /** How recently something went past close, 1 falling to 0. The neon in and under the car swells with it. */
  thrill = 0;
  private readonly sparks = new Pool(384, 1.4, 'spark', 'add', 80);
  private readonly smoke = new Pool(96, 3.4, 'puff', 'over', 72);
  private readonly shards: Pool;
  private readonly air: Mesh;
  private readonly beam: Mesh;
  private readonly aura: Mesh;
  /** Seconds since the last near miss on each side of the car, and how close it was. */
  private readonly gusts: Vector4;
  /** Tail of the car being drafted, and how firmly the slipstream holds. */
  private readonly lead = new Vector4();
  private readonly glow = new Vector4();
  private readonly right = new Vector3();
  private readonly fwd = new Vector3();
  private readonly car = new Vector3();
  private readonly frame = makeFrame();
  private readonly random = rng(5);
  private dirty = false;
  private scraped = 0;
  /** Seconds since the wreck, and what it owes in sparks, tyre smoke and hood smoke. */
  private burnt = 0;
  private embers = 0;
  private rubber = 0;
  private fumes = 0;
  private spectrum = false;

  constructor(private readonly track: Track, hero: Hero) {
    this.gusts = hero.glint.value;
    this.shards = new Pool(112, 5, 'shard', 'over', 71, { uTint: { value: hero.paint } });
    const ribbons = strip(8), seeds = new Float32Array(RIBBONS * 4), random = rng(23);
    // Two thirds tear past the doors on a near miss, half to a side. The rest run between the cars in a slipstream.
    for (let i = 0; i < RIBBONS; i++) seeds.set([random(), random(), random(), i % 3], i * 4);
    ribbons.setAttribute('iSeed', new InstancedBufferAttribute(seeds, 4));
    ribbons.instanceCount = RIBBONS;
    this.air = plainMesh(ribbons, shader({
      vert: 'air', blend: 'add', depthWrite: false, doubleSided: true, uniforms: {
        uCar: { value: this.car }, uCarFwd: { value: this.fwd }, uCarRight: { value: this.right }, uGusts: hero.glint, uLead: { value: this.lead },
      },
    }), 74);

    const sheet = new BufferGeometry();
    sheet.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    sheet.setIndex([0, 1, 2, 0, 2, 3]);
    this.beam = plainMesh(sheet, shader({ vert: 'beam', blend: 'add', depthWrite: false, doubleSided: true }), 73);
    this.aura = plainMesh(sheet, shader({ vert: 'aura', blend: 'add', depthWrite: false, doubleSided: true, uniforms: { uRoad: { value: hero.wheels }, uGlow: { value: this.glow } } }), 32);
    this.meshes = [this.sparks.mesh, this.smoke.mesh, this.shards.mesh, this.air, this.beam, this.aura];
  }

  /** The colour under the car. Black turns it off. */
  setGlow(color: readonly [number, number, number], spectrum: boolean): void {
    this.glow.set(color[0], color[1], color[2], 1);
    this.spectrum = spectrum;
  }

  /** Put out, blown away and swept up, after the car has been moved elsewhere. */
  clear(): void {
    this.sparks.clear();
    this.smoke.clear();
    this.shards.clear();
    this.gusts.set(9, 0, 9, 0);
    this.thrill = this.scraped = this.burnt = this.embers = this.rubber = this.fumes = 0;
  }

  /** Something went past close on one side. Lines of rain and light tear straight back through the gap, more and tighter the closer it was. */
  gust(sim: Sim, { position: p, right, fwd }: CarBody, side: -1 | 1, close: number): void {
    const { gusts } = this;
    if (side < 0) gusts.set(0, close, gusts.z, gusts.w);
    else gusts.set(gusts.x, gusts.y, 0, close);
    this.thrill = Math.max(this.thrill, close);
    const r = this.random, now = sim.time % 3600, v = sim.pose.v, floor = p.y + .02;
    // The wheels squeeze water out of the slot in flat sheets. At a hair's breadth the mirrors strike sparks as well.
    const drops = Math.round(10 + 26 * close), sparks = close < 1 ? 0 : 26;
    for (let k = 0; k < drops + sparks; k++) {
      const hot = k >= drops, along = hot ? 1.1 - .5 * r() : 2 - 3.6 * r(), out = side * (hot ? 1.02 : 1.05 + .25 * r());
      const back = v * (hot ? .12 + .3 * r() : .25 + .3 * r()), away = (hot ? -side * .5 : side) * r();
      this.sparks.throw(now, p.x + right.x * out + fwd.x * along, p.y + (hot ? .84 + .1 * r() : .1 + .5 * r()), p.z + right.z * out + fwd.z * along,
        fwd.x * back + right.x * away, hot ? .4 * r() : .3 + 1.1 * r(), fwd.z * back + right.z * away, hot ? .006 + .006 * r() : .005 + .006 * r(), floor, hot ? .22 + .3 * r() : .2 + .25 * r(), hot ? 0 : 1, 0);
    }
    this.dirty = true;
  }

  /** Metal on metal. `side` and `along` are where on the car it touched, `force` 0 to 1. */
  impact(sim: Sim, body: CarBody, side: -1 | 0 | 1, along: number, force: number): void {
    const n = Math.round(14 + 40 * force);
    this.shower(sim, body, side, along, n, 3 + 7 * force);
    const { position: p, right, up, fwd } = body, r = this.random, now = sim.time % 3600, v = sim.pose.v;
    const at = (axis: 'x' | 'y' | 'z') => p[axis] + right[axis] * side * 1.02 + fwd[axis] * along + up[axis] * .55;
    // A hot flash on the spot, then smoke dragged off behind it.
    this.smoke.throw(now, at('x'), at('y'), at('z'), fwd.x * v, 0, fwd.z * v, .55 + .5 * force, 9, 4.6, 1.7, -.11);
    for (let k = 0; k < 3 + 5 * force; k++) {
      this.smoke.throw(now, at('x') + fwd.x * (r() - .5), at('y') - .2 * r(), at('z') + fwd.z * (r() - .5),
        fwd.x * v * .55 - right.x * side * (1 + 2 * r()), .7 + r(), fwd.z * v * .55 - right.z * side * (1 + 2 * r()), .30 + .35 * r(), .15, .15, .16, .7 + .6 * r());
    }
  }

  /** The blow that ends the run: the nose lets go of its lamps, trim and glass, and all of it carries on up the road. */
  shatter(sim: Sim, body: CarBody, side: -1 | 0 | 1, along: number): void {
    this.impact(sim, body, side, along, 1.5);
    this.burnt = 0;
    this.break(sim, body, side, along, 64, 1);
  }

  /** Bits of the car, thrown clear. */
  break(sim: Sim, { position: p, right, fwd }: CarBody, side: number, along: number, n: number, force: number): void {
    const r = this.random, now = sim.time % 3600, { v, slip } = sim.player, floor = p.y + .02;
    // The wreck may be sideways by now. Its pieces go the way it is going.
    road.copy(fwd).multiplyScalar(Math.cos(sim.pose.psi)).addScaledVector(right, -Math.sin(sim.pose.psi));
    aside.copy(right).multiplyScalar(Math.cos(sim.pose.psi)).addScaledVector(fwd, Math.sin(sim.pose.psi));
    for (let k = 0; k < n; k++) {
      const what = r() < .42 ? 2 : r() < .5 ? 0 : 1, x = side ? side * (.95 + .1 * r()) : (r() - .5) * 1.7, z = along + (r() - .5) * .7;
      const onward = v * (.55 + .65 * r()), wide = slip + (r() - .5) * 11 * force - side * 3 * r();
      this.shards.throw(now, p.x + right.x * x + fwd.x * z, p.y + .35 + .6 * r(), p.z + right.z * x + fwd.z * z,
        road.x * onward + aside.x * wide, .8 + 5.2 * r() * force, road.z * onward + aside.z * wide,
        what === 2 ? .016 + .03 * r() : .03 + .1 * r() * r(), floor, 2.4 + 2.4 * r(), what, r());
    }
  }

  /** Sliding on bare metal, burning rubber and boiling over, until it stops and for a while after. */
  private smoulder(sim: Sim, { position: p, right, fwd }: CarBody, dt: number): void {
    const { player } = sim, r = this.random, now = sim.time % 3600, speed = Math.hypot(player.v, player.slip);
    this.burnt += dt;
    if (this.burnt > SMOULDER) return;
    road.copy(fwd).multiplyScalar(Math.cos(sim.pose.psi)).addScaledVector(right, -Math.sin(sim.pose.psi));
    const onward = (axis: 'x' | 'z', share: number) => (road[axis] * player.v) * share;
    for (this.embers += dt * Math.min(170, speed * 4.2); this.embers >= 1; this.embers--) {
      const x = (r() - .5) * 1.7, z = 2.1 - .5 * r(), share = .55 + .4 * r();
      this.sparks.throw(now, p.x + right.x * x + fwd.x * z, p.y + .07, p.z + right.z * x + fwd.z * z,
        onward('x', share) + (r() - .5) * 5, .5 + 3.4 * r() * r(), onward('z', share) + (r() - .5) * 5, .003 + .006 * r() * r(), p.y + .02, .35 + .9 * r(), 0, 0);
      this.dirty = true;
    }
    for (this.rubber += dt * Math.min(20, speed * .9); this.rubber >= 1; this.rubber--) {
      const x = r() < .5 ? -.86 : .86, z = r() < .5 ? 1.4 : -1.3;
      this.smoke.throw(now, p.x + right.x * x + fwd.x * z, p.y + .3, p.z + right.z * x + fwd.z * z,
        onward('x', .32), .5 + .7 * r(), onward('z', .32), .30 + .25 * r(), .19, .20, .22, 1 + 1.1 * r());
      this.dirty = true;
    }
    const heat = 1 - this.burnt / SMOULDER;
    for (this.fumes += dt * (3 + 13 * heat); this.fumes >= 1; this.fumes--) {
      const x = (r() - .5) * 1.1, z = 1.5 + .6 * r(), dark = .07 + .11 * r();
      this.smoke.throw(now, p.x + right.x * x + fwd.x * z, p.y + .86, p.z + right.z * x + fwd.z * z,
        onward('x', .7) + (r() - .5) * .8, 1.7 + 1.6 * r(), onward('z', .7) + (r() - .5) * .8, .22 + .26 * r(), dark, dark, dark * 1.08, 1.5 + 1.9 * r());
      // Something under there is still alight.
      if (r() < heat * .7) this.smoke.throw(now, p.x + right.x * x * .8 + fwd.x * 1.6, p.y + .70, p.z + right.z * x * .8 + fwd.z * 1.6,
        onward('x', 1), .5, onward('z', 1), .05 + .09 * r(), 4.6, 1.5, .28, -.05 - .08 * r());
      this.dirty = true;
    }
  }

  /** Orange-white metal thrown back and away from the contact. */
  private shower(sim: Sim, { position: p, right, fwd }: CarBody, side: number, along: number, n: number, spread: number): void {
    const r = this.random, now = sim.time % 3600, v = sim.pose.v, floor = p.y + .02;
    for (let k = 0; k < n; k++) {
      const back = v * (.35 + .5 * r()), out = side ? -side * (1 + spread * .5 * r()) : (r() - .5) * spread * 1.6;
      // Contact lasts a few hundredths of a second, so the first to leave are already behind the car.
      const early = .06 * r(), from = along + (r() - .5) * .5 - v * early;
      this.sparks.throw(now - early, p.x + right.x * side + fwd.x * from, p.y + .3 + .4 * r(), p.z + right.z * side + fwd.z * from,
        fwd.x * back + right.x * out, .6 + spread * .42 * r(), fwd.z * back + right.z * out, .007 + .012 * r(), floor, .45 + .8 * r(), 0, 0);
    }
    this.dirty = true;
  }

  update(sim: Sim, body: CarBody, dt: number, driving: boolean): void {
    const { pose, player, scoring } = sim, { gusts, lead, glow } = this, now = sim.time % 3600;
    this.car.copy(body.position);
    this.fwd.copy(body.fwd);
    this.right.copy(body.right);
    gusts.x += dt;
    gusts.z += dt;
    this.thrill *= Math.exp(-dt * 3.6);
    glow.w = 1 + 1.3 * this.thrill;
    if (sim.wrecked) this.smoulder(sim, body, dt);
    // Grinding along a wall sheds a steady stream.
    this.scraped = player.contact.side && pose.v > 8 && !sim.wrecked ? this.scraped + dt * 90 : 0;
    for (; this.scraped >= 1; this.scraped--) this.shower(sim, body, player.contact.side, 1.7 - 3 * this.random(), 1, 4);

    lead.w = driving && scoring.draft > .06 && !sim.wrecked ? scoring.draft : 0;
    if (lead.w) this.tail(sim);
    this.air.visible = lead.w > 0 || gusts.x < GUST || gusts.z < GUST;
    this.beam.visible = shared.uHeadPower.value > 1.6;
    if (this.spectrum) {
      const t = now * .55;
      glow.set(.5 + .5 * Math.cos(t), .5 + .5 * Math.cos(t - 2.09), .5 + .5 * Math.cos(t + 2.09), glow.w);
    }
    this.aura.visible = glow.x + glow.y + glow.z > 0;
    this.sparks.flush(now, this.dirty);
    this.smoke.flush(now, this.dirty);
    this.shards.flush(now, this.dirty);
    this.dirty = false;
  }

  /** Find the tail the lines run back from: the nearest vehicle dead ahead. */
  private tail({ traffic, pose, alpha, player: { tune } }: Sim): void {
    let nearest = 34, best = -1;
    for (let i = 0; i < traffic.count; i++) {
      const gap = this.track.delta(pose.s, traffic.s[i]!) - (traffic.length[i]! + tune.length) / 2;
      if (gap > 0 && gap < nearest && Math.abs(traffic.d[i]! - pose.d) < 1.6) {
        nearest = gap;
        best = i;
      }
    }
    if (best < 0) return;
    const prev = traffic.prevS[best]!, s = prev + this.track.delta(prev, traffic.s[best]!) * alpha - traffic.length[best]! / 2;
    const f = this.track.sampleAt(this.track.wrap(s), traffic.d[best]!, this.frame), d = traffic.d[best]!, h = Math.min(1.5, FLEET[traffic.kind[best]!]!.height * .62);
    this.lead.set(f.px + f.rx * d + f.ux * h, f.py + f.ry * d + f.uy * h, f.pz + f.rz * d + f.uz * h, this.lead.w);
  }
}
