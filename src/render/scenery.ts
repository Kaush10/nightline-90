import {
  BoxGeometry, BufferGeometry, InstancedBufferAttribute, InstancedBufferGeometry, InterleavedBufferAttribute, type IUniform, type Mesh,
} from 'three';
import type { AssetName, Layout, Placement } from '../world/layout';
import { DECK } from '../world/fork';
import { SIGN_ART } from '../world/signs';
import { makeFrame, type Frame, type Track } from '../world/track';
import { need, type Emitter, type Model } from './assets';
import { farBarrier, farHardware, farTrench } from './cityKit';
import type { LampField } from './lamps';
import { LIGHT_LOOKS, LIGHT_STRIDE, writeLight } from './lightField';
import { ProbeGeometry, type DistrictProbe } from './probe';
import { materialDefines, materialIndex, materialUniforms, plainMesh, shader } from './shaders';
import { InstanceStream, Ribbon, View } from './stream';

/** Floats per scenery instance: two road frames with height scale, variant and baked light packed in. */
export const INSTANCE_STRIDE = 16;
export const BACK = 110;
/** Where a model hands over to its simpler self, metres ahead. */
const NEAR = 205, NEAR_BARRIER = 135;
const RANGE: Partial<Record<AssetName, number>> = {
  tunnel_bay: 360, tunnel_shaft: 360, revetment: 410,
  wall_trench: 870, rail_track: 740, slab_stone: 1050, podium_brutal: 820, podium_shop: 820,
  tower_monolith: 7600, tower_braced: 7600,
  barrier_jersey: 760, barrier_glare: 760, guardrail: 700, barrel: 620, sign_post: 500, sign_diamond: 600, tree_bare_a: 620, tree_bare_b: 620,
};
const DEFAULT_RANGE = 1350;
export const MAX_RANGE = 1600;

/** Geometry with an instance buffer in the scenery format, shared by fixed scenery and movers. */
export function instanced(base: BufferGeometry, capacity: number, length = 1, fade = 0): { geometry: InstancedBufferGeometry; buffer: InstanceStream } {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(base.index);
  for (const [name, attribute] of Object.entries(base.attributes)) geometry.setAttribute(name, attribute);
  // One constant attribute for the whole draw. No material changes
  // between spans of different lengths or distant landmarks.
  geometry.setAttribute('iSpan', new InstancedBufferAttribute(new Float32Array([length, fade]), 2, false, capacity));
  const buffer = new InstanceStream(new Float32Array(capacity * INSTANCE_STRIDE), INSTANCE_STRIDE);
  ['iFrom', 'iTo', 'iRightFrom', 'iRightTo'].forEach((name, k) => geometry.setAttribute(name, new InterleavedBufferAttribute(buffer, 4, k * 4)));
  geometry.instanceCount = 0;
  return { geometry, buffer };
}

/** Rigid pose in the scenery format: origin, heading (from north, clockwise) and pitch, upright otherwise. */
export function writeRigid(
  out: Float32Array, i: number, x: number, y: number, z: number, heading: number, pitch: number,
  stretch: number, tall: number, variant: number, light: number,
): void {
  const o = i * INSTANCE_STRIDE;
  const sin = Math.sin(heading), cos = Math.cos(heading), level = Math.cos(pitch);
  out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = tall;
  out[o + 4] = x + sin * level; out[o + 5] = y + Math.sin(pitch); out[o + 6] = z - cos * level; out[o + 7] = variant;
  out[o + 8] = cos * stretch; out[o + 9] = 0; out[o + 10] = sin * stretch; out[o + 11] = light;
  out[o + 12] = cos * stretch; out[o + 13] = 0; out[o + 14] = sin * stretch; out[o + 15] = light;
}

const headingOf = (f: Frame) => Math.atan2(f.fx, -f.fz);

interface Layer {
  readonly radius: number;
  readonly ribbon: Ribbon;
  readonly buffer: InstanceStream;
  readonly mesh: Mesh;
  readonly geometry: InstancedBufferGeometry;
  readonly from: number;
  readonly to: number;
}

interface BakedLight { s: number; values: Float32Array; plume?: 'flare' | 'steam'; bulb?: number }

/** All fixed scenery: one draw per model and level of detail, refilled as the window slides forward. */
export class Scenery {
  readonly meshes: ReturnType<typeof plainMesh>[] = [];
  readonly material: ReturnType<typeof shader>;
  readonly lights: Ribbon;
  readonly probe: DistrictProbe;
  private readonly layers: Layer[] = [];
  private readonly smoke: ReturnType<typeof plainMesh>;
  private readonly stacks: Float32Array;
  private readonly barrels: number[] = [];
  private barrelLayer: Layer | null = null;
  private readonly barrelData: Float32Array | null = null;

  constructor(
    private readonly track: Track, layout: Layout, kits: ReadonlyMap<string, Model>, private readonly field: LampField, uniforms: Record<string, IUniform>,
  ) {
    const reflectors = new ProbeGeometry();
    this.material = shader({
      vert: 'solid', uniforms: { ...materialUniforms, ...uniforms }, defines: { ...materialDefines, STATIC: 1 }, doubleSided: true,
    });
    const groups = new Map<AssetName, Placement[]>();
    for (const p of layout.placements) {
      const group = groups.get(p.asset);
      if (group) group.push(p);
      else groups.set(p.asset, [p]);
    }
    const lights: BakedLight[] = [];

    for (const [asset, placements] of groups) {
      const kit = need(kits, asset);
      const range = RANGE[asset] ?? DEFAULT_RANGE;
      const landmark = asset === 'tower_monolith' || asset === 'tower_braced';
      const records = placements.map((p) => ({ s: p.s, hazard: p.hazard, values: this.bake(p, kit, lights) }));
      reflectors.add(kit, records);
      const ribbon = new Ribbon(track, INSTANCE_STRIDE, records);
      const add = (lod: BufferGeometry, from: number, to: number) => {
        const { geometry, buffer } = instanced(lod, ribbon.capacity(to - from) + 1, kit.length, landmark ? .42 : 0);
        const mesh = plainMesh(geometry, this.material, 10);
        this.meshes.push(mesh);
        // All transforms are baked. Bound the entire instance about its
        // origin including stretched gantries and curved viaduct panels.
        lod.computeBoundingSphere();
        const sphere = lod.boundingSphere!;
        const scale = placements.reduce((max, p) => Math.max(max, p.tall, p.stretch), 1);
        const radius = (sphere.radius + sphere.center.length()) * scale + (asset === 'sky_truss' ? 7 : 0);
        const layer = { radius, ribbon, buffer, mesh, geometry, from, to };
        this.layers.push(layer);
        return layer;
      };
      const hardware = asset === 'barrier_jersey' ? farBarrier() : farHardware(asset);
      const near = hardware ? NEAR_BARRIER : NEAR;
      const far = hardware ?? (asset === 'wall_trench' || asset === 'rail_track' ? farTrench(asset === 'wall_trench') : kit.lod1);
      if (far && range > near) {
        add(kit.lod0, -BACK, near);
        add(far, near, range);
      } else {
        const layer = add(kit.lod0, landmark ? -2900 : -BACK, range);
        if (asset === 'barrel') {
          this.barrelLayer = layer;
          this.barrelData = ribbon.data.slice();
          this.barrels.push(...[...records].sort((a, b) => a.s - b.s).map((r) => r.hazard!));
        }
      }
    }

    const f = makeFrame();
    for (const g of layout.glints) {
      track.sample(g.s, f);
      const flat = Math.hypot(f.fx, f.fz);
      const x = f.px - (f.fz / flat) * g.d, z = f.pz + (f.fx / flat) * g.d, y = f.py + g.h;
      const values = new Float32Array(LIGHT_STRIDE);
      writeLight(values, 0, x, y, z, x, y - 4, z, 0, ...g.color, g.halo, null);
      lights.push({ s: g.s, values });
    }
    this.probe = reflectors.build(track, uniforms, lights);
    this.lights = new Ribbon(track, LIGHT_STRIDE, lights);
    const stacks = new InstancedBufferGeometry();
    // One bounded volume per flare or steaming chimney. Only the entry faces are rasterized.
    const box = new BoxGeometry();
    stacks.setAttribute('position', box.getAttribute('position'));
    stacks.setIndex(box.index);
    const origins = new Float32Array(lights.flatMap(({ plume, values }) => plume ? [values[0]!, values[1]!, values[2]!, plume === 'flare' ? 1 : 0] : []));
    stacks.setAttribute('iStack', new InstancedBufferAttribute(origins, 4));
    stacks.instanceCount = origins.length / 4;
    this.stacks = origins;
    this.smoke = plainMesh(stacks, shader({ vert: 'smoke', blend: 'over' }), 64);
    this.meshes.push(this.smoke);
  }

  /** Refill every layer for a window starting at s. */
  private readonly view = new View();

  setWindow(s: number, view: View): void {
    this.view.eye.copy(view.eye);
    this.view.right.copy(view.right);
    this.view.forward.copy(view.forward);
    for (const layer of this.layers) this.fill(layer, s);
    this.smoke.visible = false;
    for (let i = 0; i < this.stacks.length; i += 4) {
      const dx = this.stacks[i]! - view.eye.x, dz = this.stacks[i + 2]! - view.eye.z;
      if (dx * dx + dz * dz < 1310 ** 2) {
        this.smoke.visible = true;
        break;
      }
    }
  }

  moved(view: View): boolean {
    return this.view.eye.distanceToSquared(view.eye) > 100 ||
      this.view.right.distanceToSquared(view.right) > .0009 || this.view.forward.distanceToSquared(view.forward) > .0009;
  }

  private fill({ ribbon, buffer, mesh, geometry, from, to, radius }: Layer, s: number): void {
    const data = buffer.array as Float32Array, total = ribbon.copy(s + from, s + to, data);
    let n = 0;
    for (let i = 0; i < total; i++) {
      const j = i * INSTANCE_STRIDE, x = data[j]!, y = data[j + 1]!, z = data[j + 2]!;
      const { eye } = this.view;
      const travel = Math.abs(x - eye.x) + Math.abs(y - eye.y) + Math.abs(z - eye.z);
      // Refill after 10 m or a .03 change of either scaled axis.
      if (this.view.outside(x, y, z, radius + 10 + .06 * travel)) continue;
      if (i !== n) data.copyWithin(n * INSTANCE_STRIDE, j, j + INSTANCE_STRIDE);
      n++;
    }
    geometry.instanceCount = n;
    mesh.visible = n > 0;
    buffer.upload(n);
  }

  /** Remove a barrel the player hit, or put them all back with null. Takes effect immediately. */
  knock(hazard: number | null, windowS: number): void {
    const layer = this.barrelLayer;
    if (!layer || !this.barrelData) return;
    if (hazard === null) layer.ribbon.data.set(this.barrelData);
    else {
      const i = this.barrels.indexOf(hazard);
      layer.ribbon.data.fill(0, i * INSTANCE_STRIDE, (i + 1) * INSTANCE_STRIDE);
    }
    this.fill(layer, windowS);
  }

  private bake(p: Placement, model: Model, lights: BakedLight[]): Float32Array {
    const out = new Float32Array(INSTANCE_STRIDE);
    const lower = !p.upper && p.s >= DECK.from - 20 && p.s <= DECK.to;
    const a = lower ? this.track.sample(p.s, makeFrame()) : this.track.sampleAt(p.s, p.d, makeFrame());
    const variant = p.variant + p.seed;
    const bent = model.length > 1;
    if (p.span) {
      p.span.forEach(({ s, d, h, x, y, z, rx, ry, rz }, k) => {
        out.set([x, y, z, k ? variant : p.tall], k * 4);
        out.set([rx, ry, rz, this.field.at(this.track.wrap(s), d, h)], k * 4 + 8);
      });
    } else if (bent) {
      const end = p.s + model.length * p.stretch;
      const b = lower ? this.track.sample(end, makeFrame()) : this.track.sampleAt(end, p.dEnd ?? p.d, makeFrame());
      const ends: [Frame, number][] = [[a, p.d], [b, p.dEnd ?? p.d]];
      if (p.flip) ends.reverse();
      const sign = p.flip ? -1 : 1;
      ends.forEach(([f, d], k) => {
        const o = k * 4, s = k === (p.flip ? 1 : 0) ? p.s : this.track.wrap(p.s + model.length * p.stretch);
        out.set([f.px + f.rx * d + f.ux * p.h, f.py + f.ry * d + f.uy * p.h, f.pz + f.rz * d + f.uz * p.h, k ? variant : p.tall], o);
        out.set([f.rx * sign, f.ry * sign, f.rz * sign, this.field.at(s, d + sign * -1.5, 1)], o + 8);
      });
    } else {
      // Anything standing on open ground is level; the offset beyond the road edge runs level too.
      const flat = Math.hypot(a.fx, a.fz), beside = Math.sign(p.d) * Math.max(0, Math.abs(p.d) - 24), onRoad = p.d - beside;
      const x = a.px + a.rx * onRoad - (a.fz / flat) * beside, z = a.pz + a.rz * onRoad + (a.fx / flat) * beside;
      const y = a.py + a.ry * onRoad + p.h;
      writeRigid(out, 0, x, y, z, headingOf(a) + p.yaw, 0, p.stretch, p.tall, variant, this.field.at(p.s, p.d, Math.max(0, p.h) + 2));
    }
    for (const e of model.emitters) this.bakeLight(p, e, out, model.length, a, lights);
    return out;
  }

  /** Turn a model's lamp marker into a light record at its world position, with its foot on the road below. */
  private bakeLight(p: Placement, e: Emitter, o: Float32Array, length: number, road: Frame, lights: BakedLight[]): void {
    const t = e.fwd / length, v = (k: number) => o[k]!;
    const x = v(0) + (v(4) - v(0)) * t + v(8) * e.right, z = v(2) + (v(6) - v(2)) * t + v(10) * e.right;
    const y = v(1) + (v(5) - v(1)) * t + v(9) * e.right + e.up * p.tall;
    const footY = road.py + road.ry * p.d - 0.02;
    const heading = Math.atan2(v(4) - v(0), v(2) - v(6));
    // Street lamps share one casting. Variant 1 has been refitted with LED.
    const kind = e.kind === 'sodium' && p.variant === 1 ? 'led' : e.kind;
    let look = LIGHT_LOOKS[kind], halo: number | undefined;
    if (e.kind === 'signal') {
      const colors = [[0.06, 7.6, 1.9], [10, 0.09, 0.18], [5.4, 2.2, 0.1]] as const;
      look = { color: colors[p.variant as 0 | 1 | 2], halo: 2.1, width: 0.52 };
    } else if (e.kind === 'sign') look = { color: [0.10, 0.95, 0.42], halo: 0, width: 2.6 };
    else if (e.kind === 'blade') {
      const art = SIGN_ART[p.variant]!;
      look = { ...LIGHT_LOOKS['palette' in art ? art.palette : 'warm']!, halo: 0, width: 1.5 };
    } else if (e.kind === 'arrow') look = { color: [6, 2.5, 0.12], halo: 2.2, width: 0.9 };
    if (!look) throw new Error(`Asset ${p.asset} has an unknown light "${e.kind}"`);
    // Anything hung over a road glows all round.
    const facing = e.facing && !look.cone ? heading + Math.atan2(e.facing.right, e.facing.fwd) : null;
    halo = look.halo * (look.cone ? -1 : 1) * (e.count > 3 ? 1.9 : 1);
    const boost = Math.min(2.6, Math.sqrt(e.count));
    const values = new Float32Array(LIGHT_STRIDE);
    writeLight(values, 0, x, y, z, x, footY, z, look.width * (e.count > 3 ? 1.7 : 1), look.color[0] * boost, look.color[1] * boost, look.color[2] * boost, halo, facing);
    const bulb = kind === 'led' || kind === 'sodium' ? materialIndex.get(`lamp_${kind}`) : undefined;
    lights.push({ s: p.s, values, plume: e.kind === 'flare' || e.kind === 'steam' ? e.kind : undefined, bulb });
  }
}
