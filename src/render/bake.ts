import { Vector3 } from 'three';
import { need, type Emitter, type Model } from './assets';
import { INSTANCE_STRIDE, writeRigid } from './instance';
import { LampField, streetLights } from './lamps';
import { FLASHER, LIGHT_LOOKS, LIGHT_STRIDE, writeLight } from './lightRecord';
import { materialIndex } from './materials';
import type { SceneryData } from './sceneData';
import { TUNNEL } from '../world/corridor';
import { DECK } from '../world/fork';
import { LaneSchedule } from '../world/lanes';
import { buildLayout, onRoad, type AssetName, type Placement } from '../world/layout';
import { SIGN_ART } from '../world/signs';
import { type Frame, makeFrame, type Track } from '../world/track';
import { ProbeGeometry } from './reflectors';

const headingOf = (f: Frame) => Math.atan2(f.fx, -f.fz);

interface BakedLight { s: number; values: Float32Array; plume?: 'flare' | 'steam'; bulb?: number }

function ribbon(records: { s: number; values: Float32Array }[], stride: number) {
  records.sort((a, b) => a.s - b.s);
  const keys = Float64Array.from(records, r => r.s);
  const data = new Float32Array(keys.length * stride);
  records.forEach((r, i) => data.set(r.values, i * stride));
  return { keys, data };
}

export function scenery(track: Track, kits: ReadonlyMap<string, Model>) {
  const layout = buildLayout(track, new LaneSchedule(track));
  const street = streetLights(layout), field = new LampField(track, street);
  const reflectors = new ProbeGeometry();
  const layers: SceneryData['layers'] = [];
  let barrels: number[] = [];
  const groups = new Map<AssetName, Placement[]>();
  for (const p of layout.placements) {
    const group = groups.get(p.asset);
    if (group) group.push(p);
    else groups.set(p.asset, [p]);
  }
  const lights: BakedLight[] = [], tunnel: BakedLight[] = [];
  const start = makeFrame(), end = makeFrame();

  for (const [asset, placements] of groups) {
    const kit = need(kits, asset);
    const emitters = asset === 'tunnel_bay' || asset === 'tunnel_shaft' || asset === 'service_door' ? tunnel : lights;
    const records = placements.map((p) => ({ s: p.s, hazard: p.hazard, values: bake(p, kit, track, field, emitters, start, end) }));
    reflectors.add(kit, records);
    const scale = placements.reduce((max, p) => Math.max(max, p.tall, p.stretch), 1);
    layers.push({ asset, scale, ...ribbon(records, INSTANCE_STRIDE) });
    if (asset === 'barrel') barrels = records.map(r => r.hazard!);
  }

  const f = makeFrame();
  for (const g of layout.glints) {
    track.sample(g.s, f);
    const banked = g.banked ? g.d : onRoad(g.s, g.d), beside = g.d - banked;
    const flat = Math.hypot(f.fx, f.fz);
    const x = f.px + f.rx * banked + (g.banked ? f.ux * g.h : -f.fz / flat * beside);
    const y = f.py + f.ry * banked + (g.banked ? f.uy * g.h : g.h);
    const z = f.pz + f.rz * banked + (g.banked ? f.uz * g.h : f.fx / flat * beside);
    const values = new Float32Array(LIGHT_STRIDE);
    writeLight(values, 0, x, y, z, x, y - 4, z, 0, ...g.color, g.halo, null);
    lights.push({ s: g.s, values });
  }
  const origins = new Float32Array(lights.filter(l => l.plume).flatMap(({ plume, values }) => [values[0]!, values[1]!, values[2]!, plume === 'flare' ? 1 : 0]));
  const probe = reflectors.build(track, lights);
  const scene: SceneryData = { layers, barrels, origins, street, probe, lights: ribbon(lights, LIGHT_STRIDE), tunnel: ribbon(tunnel, LIGHT_STRIDE) };
  return { scene, field };
}

function bake(p: Placement, model: Model, track: Track, field: LampField, lights: BakedLight[], a: Frame, b: Frame): Float32Array {
  const out = new Float32Array(INSTANCE_STRIDE);
  const lower = !p.upper && p.s >= DECK.from - 20 && p.s <= DECK.to;
  track.sampleAt(p.s, lower ? 0 : p.d, a);
  // Negative variants distinguish approach strobes from the arrow trucks' left and right signals.
  const variant = (p.asset === 'approach_lights' ? -1 - p.variant : p.variant) + p.seed;
  const bent = model.length > 1;
  if (p.span) {
    p.span.forEach(({ s, d, h, x, y, z, rx, ry, rz }, k) => {
      out.set([x, y, z, k ? variant : p.tall], k * 4);
      out.set([rx, ry, rz, field.at(track.wrap(s), d, h, p.upper)], k * 4 + 8);
    });
  } else if (bent) {
    const end = p.s + model.length * p.stretch;
    track.sampleAt(end, lower ? 0 : p.dEnd ?? p.d, b);
    const sign = p.flip ? -1 : 1;
    for (let k = 0; k < 2; k++) {
      const first = k === (p.flip ? 1 : 0);
      const o = k * 4, f = first ? a : b, d = first ? p.d : p.dEnd ?? p.d;
      out[o] = f.px + f.rx * d + f.ux * p.h;
      out[o + 1] = f.py + f.ry * d + f.uy * p.h;
      out[o + 2] = f.pz + f.rz * d + f.uz * p.h;
      out[o + 3] = k ? variant : p.tall;
      out[o + 8] = f.rx * sign;
      out[o + 9] = f.ry * sign;
      out[o + 10] = f.rz * sign;
      out[o + 11] = field.at(f.s, d - sign * 1.5, 1, p.upper);
    }
  } else {
    // Anything standing on open ground is level.
    const flat = Math.hypot(a.fx, a.fz), banked = onRoad(p.s, p.d), beside = p.d - banked;
    const x = a.px + a.rx * banked - (a.fz / flat) * beside, z = a.pz + a.rz * banked + (a.fx / flat) * beside;
    const y = a.py + a.ry * banked + p.h;
    writeRigid(out, 0, x, y, z, headingOf(a) + p.yaw, 0, p.stretch, p.tall, variant, field.at(p.s, p.d, Math.max(0, p.h) + 2, p.upper));
  }
  for (const e of model.emitters) bakeLight(p, e, out, model.length, lights);
  return out;
}

const foot = new Vector3(), right = new Vector3(), forward = new Vector3(), bulbAt = new Vector3();

/** Turn a model's lamp marker into a light record at its world position, with its foot on the road below. */
function bakeLight(p: Placement, e: Emitter, o: Float32Array, length: number, lights: BakedLight[]): void {
  // Match the bent mesh in solid.vert, including the bank at the lamp and at the foot of its reflection.
  const t = e.fwd / length;
  foot.fromArray(o);
  forward.fromArray(o, 4).sub(foot);
  right.fromArray(o, 8).lerp(bulbAt.fromArray(o, 12), Math.min(1, Math.max(0, t)));
  foot.addScaledVector(forward, t).addScaledVector(right, e.right);
  const { x, y, z } = bulbAt.crossVectors(right, forward).normalize().multiplyScalar(e.up * p.tall).add(foot);
  if (length <= 1) foot.y = o[1]! - p.h;
  const heading = Math.atan2(forward.x, -forward.z);
  const kind = e.kind === 'sodium' && p.variant === 1 && p.asset !== 'sky_truss' ? 'led' : e.kind === 'tube' && p.s >= TUNNEL.emerald ? 'tube_emerald' : e.kind;
  let look = LIGHT_LOOKS[kind];
  if (e.kind === 'signal') {
    const colors = [[0.06, 7.6, 1.9], [10, 0.09, 0.18], [5.4, 2.2, 0.1]] as const;
    look = { color: colors[p.variant as 0 | 1 | 2], halo: 3.2, width: 0.52 };
  } else if (e.kind === 'sign') look = { color: [0.10, 0.95, 0.42], halo: 0, width: 2.6 };
  else if (e.kind === 'blade') {
    const art = SIGN_ART[p.variant]!;
    look = { ...LIGHT_LOOKS['palette' in art ? art.palette : 'warm']!, halo: 0, width: 1.5 };
  } else if (e.kind === 'arrow') look = { color: [6, 2.5, 0.12], halo: 2.2, width: 0.9 };
  const flasher = p.asset === 'approach_lights' && e.kind === 'strobe';
  if (flasher) look = { color: [30, 32, 37], halo: 9, width: .5 };
  // The floods under a sign point up at it, so all we see of them is the light that spills round the hood.
  const flood = e.kind === 'led' && p.asset === 'sign_large';
  if (flood) look = { color: [2.2, 2.3, 2.4], halo: 1.2, width: .3 };
  if (!look) throw new Error(`Asset ${p.asset} has an unknown light "${e.kind}"`);
  // Anything hung over a road glows all round.
  const facing = flasher ? FLASHER - p.variant / 19 : e.facing && !look.cone && !flood ? heading + Math.atan2(e.facing.right, e.facing.fwd) : null;
  const halo = look.halo * (look.cone ? -1 : 1) * (e.count > 3 ? 1.9 : 1);
  // One tube in fourteen is dead and one in eleven is failing.
  const worn = e.kind !== 'tube' ? 1 : p.seed > .93 ? 0 : p.seed > .84 ? .3 : 1;
  if (!worn) return;
  const boost = Math.min(2.6, Math.sqrt(e.count)) * worn;
  const values = new Float32Array(LIGHT_STRIDE);
  writeLight(values, 0, x, y, z, foot.x, foot.y - .02, foot.z, look.width * (e.count > 3 ? 1.7 : 1), look.color[0] * boost, look.color[1] * boost, look.color[2] * boost, halo, facing);
  const bulb = kind === 'led' || kind === 'sodium' ? materialIndex.get(`lamp_${kind}`) : undefined;
  lights.push({ s: p.s, values, plume: e.kind === 'flare' || e.kind === 'steam' ? e.kind : undefined, bulb });
}
