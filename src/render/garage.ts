import { BufferAttribute, BufferGeometry, EdgesGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Finish, Livery } from '../career/shop';
import type { CarId } from '../sim/cars';
import { type RivalId, RIVALS } from '../sim/rivals';
import { mapValues, need, type CarData, type Model } from './assets';
import { materialIndex } from './materials';
import { stores } from './slot';

/** Wheel designs. Every car can wear every set. */
export const RIMS = ['split', 'sixer', 'turbine', 'mesh', 'disc', 'halo'] as const;
export type RimId = (typeof RIMS)[number];
/** Front left, front right, rear left, rear right, as the kit names them. */
export const WHEELS = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'] as const;
export type WheelId = (typeof WHEELS)[number];

type Rgb = readonly [r: number, g: number, b: number];
type Point = readonly [x: number, y: number, z: number];

/** How a player car leaves the factory. */
export interface Look {
  /** Short name on the instrument cluster. */
  readonly badge: string;
  readonly body: { readonly css: string; readonly color: Rgb; readonly finish: Finish };
  readonly rim: RimId;
  readonly livery: Livery;
  /** Where the red begins on the rev counter, 0 to 1. */
  readonly red: number;
  /** Where the exhausts end, metres to the right, up and forward from the road under the middle of the car. */
  readonly pipes: readonly Point[];
  /** Hide and thread. */
  readonly trim: Rgb;
  readonly stitch: Rgb;
}

const pair = (x: number, y: number, z: number): readonly Point[] => [[-x, y, z], [x, y, z]];

export const LOOKS: Record<CarId, Look> = {
  gt90: { badge: 'GT-90', body: { css: '#3a3f46', color: [0.034, 0.039, 0.048], finish: 'flake' }, rim: 'split', livery: [0, 0, 0, 0], red: .88, pipes: pair(.625, .30, -2.30), trim: [1.9, 1.05, .62], stitch: [.62, .46, .30] },
  halsted: { badge: 'Halsted', body: { css: '#e8b21c', color: [0.72, 0.36, 0.018], finish: 'gloss' }, rim: 'sixer', livery: [0.012, 0.013, 0.016, 1], red: .86, pipes: pair(.085, .315, -1.99), trim: [.82, .92, 1.08], stitch: [.66, .68, .70] },
  cybertruck: { badge: 'Cybertruck', body: { css: '#a9afb4', color: [0.33, 0.345, 0.36], finish: 'steel' }, rim: 'disc', livery: [0, 0, 0, 0], red: 1, pipes: [], trim: [1.5, 1.6, 1.74], stitch: [.42, .44, .46] },
  kspec: { badge: 'K-Spec', body: { css: '#d9dde0', color: [0.66, 0.68, 0.70], finish: 'pearl' }, rim: 'sixer', livery: [0.01, 0.30, 0.42, 1], red: .92, pipes: pair(.667, .306, -2.24), trim: [1.75, 1.90, 2.10], stitch: [.62, .05, .03] },
  calumet: { badge: 'Calumet 454', body: { css: '#1c4a33', color: [0.012, 0.062, 0.033], finish: 'gloss' }, rim: 'split', livery: [0.68, 0.66, 0.58, 2], red: .83, pipes: pair(.64, .275, -2.44), trim: [.62, .60, .58], stitch: [.70, .64, .50] },
  stateline: { badge: 'Stateline', body: { css: '#8e1712', color: [0.34, 0.014, 0.011], finish: 'candy' }, rim: 'split', livery: [0.012, 0.012, 0.014, 2], red: .78, pipes: pair(.63, .29, -2.45), trim: [1.75, .88, .48], stitch: [.55, .40, .24] },
  kinzie: { badge: 'Kinzie R9', body: { css: '#4b2a86', color: [0.105, 0.022, 0.30], finish: 'candy' }, rim: 'sixer', livery: [0, 0, 0, 0], red: .96, pipes: pair(.47, .292, -2.13), trim: [.80, .82, .92], stitch: [.62, .04, .03] },
  interceptor: { badge: 'Interceptor', body: { css: '#1d4d7a', color: [0.018, 0.075, 0.17], finish: 'flake' }, rim: 'turbine', livery: [0.62, 0.55, 0.42, 2], red: .82, pipes: [[.56, .305, -2.29]], trim: [.70, .78, 1.02], stitch: [.62, .34, .06] },
  cicero: { badge: 'Cicero', body: { css: '#d0161a', color: [0.60, 0.012, 0.014], finish: 'gloss' }, rim: 'turbine', livery: [0, 0, 0, 0], red: .90, pipes: pair(.292, .30, -2.08), trim: [3.6, 1.95, .86], stitch: [.74, .52, .30] },
  meridian: { badge: 'Meridian', body: { css: '#c9400f', color: [0.62, 0.085, 0.008], finish: 'candy' }, rim: 'mesh', livery: [0, 0, 0, 0], red: .9, pipes: pair(.132, .515, -2.27), trim: [3.2, 1.45, .55], stitch: [.80, .66, .46] },
  sheridan: { badge: 'Sheridan RS', body: { css: '#7ec41c', color: [0.21, 0.55, 0.012], finish: 'gloss' }, rim: 'mesh', livery: [0, 0, 0, 0], red: .92, pipes: pair(.105, .385, -2.26), trim: [.52, .54, .58], stitch: [.30, .60, .03] },
  zephyr: { badge: 'Zephyr LM', body: { css: '#e7ebee', color: [0.74, 0.76, 0.78], finish: 'gloss' }, rim: 'disc', livery: [0.012, 0.055, 0.32, 2], red: .94, pipes: pair(.15, .52, -2.25), trim: [.55, .64, .86], stitch: [.10, .26, .74] },
};

/** Smooth patches with a hard crease at every join. The first texture coordinate is how buried a point is, 0 to 1. */
class Panels {
  private readonly xyz: number[] = [];
  private readonly uv: number[] = [];
  private readonly indices: number[] = [];
  private readonly ids: number[] = [];

  patch(material: string, cols: number, rows: number, point: (u: number, v: number) => Point, buried: (u: number, v: number) => number = () => 0): void {
    const mat = materialIndex.get(material)!;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const k = this.ids.length, a = k - cols - 2;
      this.xyz.push(...point(i / cols, j / rows));
      this.uv.push(buried(i / cols, j / rows), 0);
      this.ids.push(mat);
      if (i && j) this.indices.push(a, a + 1, k, a, k, k - 1);
    }
  }

  mesh(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.xyz), 3));
    g.setIndex(this.indices);
    g.computeVertexNormals();
    const n = g.getAttribute('normal'), packed = new Int8Array(n.count * 4);
    for (let k = 0; k < n.count; k++) {
      packed[k * 4] = Math.round(n.getX(k) * 127);
      packed[k * 4 + 1] = Math.round(n.getY(k) * 127);
      packed[k * 4 + 2] = Math.round(n.getZ(k) * 127);
    }
    g.setAttribute('normal', new BufferAttribute(packed, 4, true));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('aMat', new BufferAttribute(new Uint8Array(this.ids), 1));
    return g;
  }
}

/** Each wheel's face. Angles are in radians and widths are half widths in metres, at the hub and at the lip. */
interface Face {
  readonly metal: string;
  readonly spokes: number;
  /** Two legs to a spoke, and how far they part at each end. */
  readonly fork?: readonly [hub: number, lip: number];
  readonly lean: number;
  readonly wide: readonly [hub: number, lip: number];
  /** How far the middle sits behind the lip. */
  readonly dish: number;
  readonly inlay?: string;
  readonly lip?: string;
}

const FACES: Record<RimId, Face> = {
  split: { metal: 'rim', spokes: 5, fork: [.20, .24], lean: 0, wide: [.0125, .0105], dish: .048 },
  sixer: { metal: 'rim_white', spokes: 6, lean: 0, wide: [.029, .024], dish: .030, inlay: 'piano' },
  turbine: { metal: 'rim_gold', spokes: 10, lean: .30, wide: [.0135, .0100], dish: .055 },
  mesh: { metal: 'chrome', spokes: 10, fork: [-.10, .315], lean: 0, wide: [.0065, .0060], dish: .052 },
  disc: { metal: 'steel_dark', spokes: 16, lean: .42, wide: [.0095, .0400], dish: .016, lip: 'rim' },
  halo: { metal: 'piano', spokes: 7, lean: .20, wide: [.021, .0150], dish: .040, inlay: 'ambient_strip', lip: 'ambient_strip' },
};

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Radius every wheel is drawn at. A car that stands taller than this wears the set scaled up to its own axles. */
export const WHEEL_RADIUS = .3525;

/** A wheel and the disc behind it, turned about the axle. The outside is at +x on the right of the car and at -x on the left. */
function wheel(id: RimId, side: number, half: number): BufferGeometry {
  const p = new Panels(), { metal, spokes, fork, lean, wide, dish, inlay, lip = metal } = FACES[id];
  const face = half * .90;
  type Profile = readonly (readonly [x: number, r: number, buried?: number])[];
  const turn = (material: string, profile: Profile, segments = 56, y = 0, z = 0) => p.patch(material, segments, profile.length - 1, (u, v) => {
    const [x, r] = profile[Math.round(v * (profile.length - 1))]!;
    return [side * x, y + r * Math.cos(u * 2 * Math.PI), z + r * Math.sin(u * 2 * Math.PI)];
  }, (_, v) => profile[Math.round(v * (profile.length - 1))]![2] ?? 0);

  // Tyre: a bulged sidewall with a rib to guard the rim, square shoulders and four grooves round the tread.
  const wall = [[.90, .257], [.985, .268], [.945, .275], [1, .300], [.985, .322], [.93, .341], [.86, .350]] as const;
  const grooves = [-.62, -.21, .21, .62].flatMap((x) => [[x - .045, .3525], [x - .035, .345, .8], [x + .035, .345, .8], [x + .045, .3525]] as const);
  turn('rubber', [...wall.map(([x, r]) => [-x * half, r] as const), ...grooves.map(([x, r, b]) => [x * half * .86, r, b] as const), ...wall.map(([x, r]) => [x * half, r] as const).reverse()], 64);
  // Rolled lip, then the barrel going back into the dark behind the spokes.
  turn(lip, [[face - .014, .2440, .25], [face - .003, .2475], [face + .002, .2530], [face + .002, .2600], [face - .004, .2645]], 64);
  turn(metal, [[face - .014, .2440, .3], [face - .035, .2360, .55], [-face * .3, .2320, .85], [-face, .2320, 1]], 48);
  // Vented disc on its bell, close behind the spokes.
  turn('rotor', [[-.046, .118, .7], [-.046, .2120, .45], [-.044, .2135, .4]], 48);
  turn('steel_dark', [[-.044, .2125, .6], [-.036, .2050, .95], [-.026, .2050, .95], [-.018, .2125, .6]], 48);
  turn('rotor', [[-.018, .2135, .3], [-.016, .2120, .2], [-.016, .1180, .35]], 48);
  turn('steel_dark', [[-.016, .1180, .4], [.002, .1100, .4], [.006, .0400, .6]], 32);
  turn('trim', [[-.050, .2320, 1], [-.050, .1000, 1]], 24);

  // Centre: bolt circle, nuts and cap.
  const hub = face - dish;
  turn(metal, [[hub - .030, .0600, .5], [hub - .003, .0600, .15], [hub, .0565], [hub, .0330], [hub - .004, .0310, .2]], 36);
  turn('piano', [[hub - .004, .0300], [hub + .003, .0285], [hub + .006, .0220], [hub + .0065, .0001]], 28);
  for (let k = 0; k < 5; k++) {
    const a = (k + .5) * .4 * Math.PI, y = .0445 * Math.cos(a), z = .0445 * Math.sin(a);
    turn('trim', [[hub + .0004, .0098, .8], [hub + .0004, .0001, .8]], 10, y, z);
    turn('chrome', [[hub, .0072], [hub + .007, .0072], [hub + .009, .0050], [hub + .009, .0001]], 6, y, z);
  }

  // Spokes: a flat face between two chamfers, on sides that taper to the lip.
  for (let k = 0; k < spokes; k++) for (const way of fork ? [-1, 1] : [0]) {
    const at = (t: number, across: number, depth: number): Point => {
      const r = mix(.045, .2475, t), angle = k * 2 * Math.PI / spokes + lean * t ** 1.4 + way * (fork ? mix(fork[0], fork[1], t) : 0);
      const x = face - dish * (1 - t) ** 1.8 - .003 - depth;
      return [side * x, r * Math.cos(angle) - across * Math.sin(angle), r * Math.sin(angle) + across * Math.cos(angle)];
    };
    const w = (t: number) => mix(wide[0], wide[1], t) * (1 - .22 * Math.sin(Math.PI * t)), cut = Math.min(.004, wide[1] * .4);
    const deep = (t: number) => mix(.036, .020, t), near = (t: number) => .35 * (1 - t) ** 3;
    p.patch(metal, 9, 2, (t, v) => at(t, (w(t) - cut) * (2 * v - 1), .0012 * (1 - (2 * v - 1) ** 2)), near);
    for (const e of [-1, 1]) {
      p.patch(metal, 9, 1, (t, v) => at(t, e * (w(t) - cut * (1 - v)), cut * v), near);
      p.patch(metal, 9, 1, (t, v) => at(t, e * (w(t) - .0015 * v), mix(cut, deep(t), v)), (t, v) => near(t) + .65 * v);
    }
    if (inlay) p.patch(inlay, 8, 1, (t, v) => at(mix(.22, .93, t), w(mix(.22, .93, t)) * .46 * (2 * v - 1), -.0006));
  }
  return p.mesh();
}

/** Drawn corners of the glass, as line pairs with vertices of their own. */
function outline(panes: BufferGeometry): BufferGeometry {
  const position = new EdgesGeometry(panes, 32).getAttribute('position'), { count } = position;
  const g = new BufferGeometry().setIndex(Array.from({ length: count }, (_, i) => i));
  return g.setAttribute('position', position)
    .setAttribute('normal', new BufferAttribute(new Int8Array(count * 4), 4, true))
    .setAttribute('uv', new BufferAttribute(new Float32Array(count * 2), 2))
    .setAttribute('aMat', new BufferAttribute(new Uint8Array(count), 1));
}

/** Split by triangle, so the glass can be drawn after everything behind it. */
function glazing(body: BufferGeometry): { shell: BufferGeometry; panes: BufferGeometry } {
  const mat = body.getAttribute('aMat'), glass = materialIndex.get('glass');
  const take = (panes: boolean) => {
    const g = new BufferGeometry(), index = body.index!.array.filter((_, i, all) => (mat.getX(all[i - i % 3]!) === glass) === panes);
    // Keep only the vertices this part uses.
    const used = [...new Set(index)].sort((a, b) => a - b), moved = new Map(used.map((from, to) => [from, to]));
    for (const [name, { array, itemSize, normalized }] of Object.entries(body.attributes)) {
      const out = new (array.constructor as Float32ArrayConstructor)(used.length * itemSize);
      used.forEach((from, to) => { for (let c = 0; c < itemSize; c++) out[to * itemSize + c] = array[from * itemSize + c]!; });
      g.setAttribute(name, new BufferAttribute(out, itemSize, normalized));
    }
    return g.setIndex(Array.from(index, (i) => moved.get(i)!));
  };
  return { shell: take(false), panes: take(true) };
}

/** A car standing on its wheels. The wheels stay about their own axles, and a second texture coordinate of -1 to -4 says which is which. */
function whole(body: BufferGeometry, rim: RimId): BufferGeometry {
  const wheels = [-1, 1, -1, 1].map((side, i) => {
    const g = wheel(rim, side, i < 2 ? .1275 : .1425), uv = g.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) uv.setY(k, -1 - i);
    return g;
  });
  return mergeGeometries([body, ...wheels]);
}

/** Every car and wheel set, ready for the slots they are shown from. */
export function garage(kit: ReadonlyMap<string, Model>): CarData {
  const ids = mapValues(LOOKS, (_, id) => id);
  const cabins = mapValues(ids, (id) => need(kit, `${id}_cabin`));
  return {
    bodies: stores(mapValues(ids, (id) => {
      const { shell, panes } = glazing(need(kit, id).lod0);
      return { shell, panes, outline: outline(panes) };
    })),
    cabins: stores(mapValues(cabins, ({ lod0, parts }) => {
      const moving = (name: string) => parts.get(name)!.geometry!;
      return { cabin: lod0, steering: moving('steering'), wiper_l: moving('wiper_l'), wiper_r: moving('wiper_r') };
    })),
    rims: stores(mapValues(FACES, (_, id) => ({
      wheel_fl: wheel(id, -1, .1275), wheel_fr: wheel(id, 1, .1275), wheel_rl: wheel(id, -1, .1425), wheel_rr: wheel(id, 1, .1425),
    }))),
    rivals: stores(Object.fromEntries(RIVALS.map(({ id, car }) => [id, { car: whole(need(kit, car).lod0, LOOKS[car].rim) }])) as Record<RivalId, { car: BufferGeometry }>),
    fittings: mapValues(cabins, ({ parts }, id) => {
      const body = need(kit, id), at = (name: string) => Float64Array.from((parts.get(name) ?? body.parts.get(name))!.matrix.elements);
      const point = (name: string) => at(name).slice(12, 15);
      const wiper = (name: string) => {
        const { geometry, extras } = parts.get(name)!;
        geometry!.computeBoundingBox();
        return { matrix: at(name), reach: geometry!.boundingBox!.max.x, sweep: extras.sweep as number };
      };
      return {
        hubs: WHEELS.map(point), lamps: body.emitters, steering: at('steering'), wipers: [wiper('wiper_l'), wiper('wiper_r')],
        eye: point('eye'), bonnet: point('bonnet'), dials: point('dials'), glass: [point('glass_bl'), point('glass_br'), point('glass_tl')],
      };
    }),
  };
}
