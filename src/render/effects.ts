import { BufferAttribute, BufferGeometry, InstancedBufferAttribute, InstancedBufferGeometry, InterleavedBufferAttribute, type Matrix4, type Mesh, Vector3, Vector4 } from 'three';
import { FLEET, PLAYER_LENGTH } from '../sim/fleet';
import { rng } from '../sim/rng';
import type { Sim } from '../sim/sim';
import { makeFrame, type Track } from '../world/track';
import type { CarBody } from './hero';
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
  private readonly data: Float32Array;
  private readonly buffer: InstanceStream;
  private readonly geometry = strip(1);
  private next = 0;
  private until = 0;

  constructor(private readonly size: number, private readonly life: number, vert: string, blend: 'add' | 'over', order: number) {
    this.data = new Float32Array(size * STRIDE).fill(-1e4);
    this.buffer = new InstanceStream(this.data, STRIDE);
    ['iPos', 'iVel', 'iKind'].forEach((name, k) => this.geometry.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, k * 4)));
    this.geometry.instanceCount = size;
    this.mesh = plainMesh(this.geometry, shader({ vert, blend, depthWrite: false, doubleSided: true }), order);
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

const RIBBONS = 72;
/** Seconds a gust from a near miss takes to blow past. */
const GUST = 0.62;

/** Everything thrown up by driving close: sparks, smoke, torn air, slipstream ribbons, high beams in the rain and light under the sills. */
export class Effects {
  readonly meshes: readonly Mesh[];
  /** How recently something went past close, 1 falling to 0. The neon in and under the car swells with it. */
  thrill = 0;
  private readonly sparks = new Pool(256, 1.4, 'spark', 'add', 80);
  private readonly smoke = new Pool(56, 1.5, 'puff', 'over', 72);
  private readonly air: Mesh;
  private readonly beam: Mesh;
  private readonly aura: Mesh;
  /** Age and strength of the gust on each side of the car. */
  private readonly gusts = new Vector4(9, 0, 9, 0);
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
  private spectrum = false;

  constructor(private readonly track: Track, accent: { value: Vector3 }, road: Matrix4) {
    const ribbons = strip(8), seeds = new Float32Array(RIBBONS * 4), random = rng(23);
    // Two thirds tear past the doors on a near miss. The rest run between the cars in a slipstream.
    for (let i = 0; i < RIBBONS; i++) seeds.set([random(), random(), random(), i % 3], i * 4);
    ribbons.setAttribute('iSeed', new InstancedBufferAttribute(seeds, 4));
    ribbons.instanceCount = RIBBONS;
    this.air = plainMesh(ribbons, shader({
      vert: 'air', blend: 'add', depthWrite: false, doubleSided: true, uniforms: {
        uCar: { value: this.car }, uCarFwd: { value: this.fwd }, uCarRight: { value: this.right }, uGusts: { value: this.gusts }, uLead: { value: this.lead }, uStrip: accent,
      },
    }), 74);

    const sheet = new BufferGeometry();
    sheet.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    sheet.setIndex([0, 1, 2, 0, 2, 3]);
    this.beam = plainMesh(sheet, shader({ vert: 'beam', blend: 'add', depthWrite: false, doubleSided: true }), 73);
    this.aura = plainMesh(sheet, shader({ vert: 'aura', blend: 'add', depthWrite: false, doubleSided: true, uniforms: { uRoad: { value: road }, uGlow: { value: this.glow } } }), 32);
    this.meshes = [this.sparks.mesh, this.smoke.mesh, this.air, this.beam, this.aura];
  }

  /** The colour under the car. Black turns it off. */
  setGlow(color: readonly [number, number, number], spectrum: boolean): void {
    this.glow.set(color[0], color[1], color[2], 1);
    this.spectrum = spectrum;
  }

  /** Something went past close on one side: the air tears, and the water between the two cars comes with it. */
  gust(sim: Sim, { position: p, right, fwd }: CarBody, side: -1 | 1, strength: number): void {
    if (side < 0) this.gusts.set(0, strength, this.gusts.z, this.gusts.w);
    else this.gusts.set(this.gusts.x, this.gusts.y, 0, strength);
    this.thrill = Math.max(this.thrill, strength);
    const r = this.random, now = sim.time % 3600, v = sim.pose.v;
    for (let k = 0; k < 1 + 3 * strength; k++) {
      const along = 1.9 - 3.4 * r(), out = side * (1.12 + .35 * r()), drift = side * (.6 + 1.4 * r());
      this.smoke.throw(now, p.x + right.x * out + fwd.x * along, p.y + .25 + .3 * r(), p.z + right.z * out + fwd.z * along,
        fwd.x * v * .72 + right.x * drift, .5 + 1.1 * r(), fwd.z * v * .72 + right.z * drift, .09 + .10 * r(), .17, .20, .24, .30 + .25 * r());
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

  update(sim: Sim, body: CarBody, dt: number): void {
    const { pose, player, scoring } = sim, { gusts, lead, glow } = this, now = sim.time % 3600;
    this.car.copy(body.position);
    this.fwd.copy(body.fwd);
    this.right.copy(body.right);
    gusts.x += dt;
    gusts.z += dt;
    this.thrill *= Math.exp(-dt * 3.6);
    glow.w = 1 + 1.3 * this.thrill;
    // Grinding along a wall sheds a steady stream.
    this.scraped = player.contact.side && pose.v > 8 && !sim.wrecked ? this.scraped + dt * 90 : 0;
    for (; this.scraped >= 1; this.scraped--) this.shower(sim, body, player.contact.side, 1.7 - 3 * this.random(), 1, 4);

    lead.w = scoring.draft > .06 && !sim.wrecked ? scoring.draft : 0;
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
    this.dirty = false;
  }

  /** Find the bumper the ribbons stream from: the nearest vehicle dead ahead. */
  private tail({ traffic, pose, alpha }: Sim): void {
    let nearest = 34, best = -1;
    for (let i = 0; i < traffic.count; i++) {
      const gap = this.track.delta(pose.s, traffic.s[i]!) - (traffic.length[i]! + PLAYER_LENGTH) / 2;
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
