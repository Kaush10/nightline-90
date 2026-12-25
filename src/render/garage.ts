import { BufferAttribute, BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Finish } from '../career/shop';
import type { CarId } from '../sim/cars';
import { mapValues, need, type Model } from './assets';
import { Forge, type Outline } from './forge';
import { materialIndex } from './materials';

/** Wheel designs. Every car can wear every set. */
export const RIMS = ['split', 'sixer', 'turbine', 'mesh', 'disc', 'halo'] as const;
export type RimId = (typeof RIMS)[number];

/** How a player car leaves the factory. */
export interface Look {
  /** Short name on the instrument cluster. */
  readonly badge: string;
  readonly body: { readonly css: string; readonly color: readonly [r: number, g: number, b: number]; readonly finish: Finish };
  readonly rim: RimId;
  /** Second colour of the paintwork, then the pattern: 0 none, 1 roof and slashes, 2 twin stripes. */
  readonly livery: readonly [r: number, g: number, b: number, pattern: number];
  /** Rev counter: height of the first bar, how the rest climb, bar width, and where the red begins. */
  readonly tach: { readonly foot: number; readonly bend: number; readonly wide: number; readonly red: number };
  /** Where the tail lamps streak on the road, metres across. */
  readonly tails: readonly number[];
  /** How much further out the wheels sit than on the GT, metres. */
  readonly track: number;
}

export const LOOKS: Record<CarId, Look> = {
  gt90: { badge: 'GT-90', body: { css: '#3a3f46', color: [0.034, 0.039, 0.048], finish: 'flake' }, rim: 'split', livery: [0, 0, 0, 0], tach: { foot: 26, bend: 1, wide: 12, red: 0.88 }, tails: [-0.66, 0, 0.66], track: 0 },
  halsted: { badge: 'Halsted', body: { css: '#e8b21c', color: [0.72, 0.36, 0.018], finish: 'gloss' }, rim: 'sixer', livery: [0.012, 0.013, 0.016, 1], tach: { foot: 40, bend: 1, wide: 14, red: 0.93 }, tails: [-0.7, 0.7], track: 0.02 },
  kspec: { badge: 'K-Spec', body: { css: '#d9dde0', color: [0.66, 0.68, 0.70], finish: 'pearl' }, rim: 'sixer', livery: [0.01, 0.30, 0.42, 1], tach: { foot: 48, bend: 1, wide: 17, red: 0.92 }, tails: [-0.6, 0.6], track: 0.025 },
  stateline: { badge: 'Stateline', body: { css: '#8e1712', color: [0.34, 0.014, 0.011], finish: 'candy' }, rim: 'split', livery: [0.012, 0.012, 0.014, 2], tach: { foot: 20, bend: 2, wide: 15, red: 0.78 }, tails: [-0.7, -0.4, 0.4, 0.7], track: 0.04 },
  interceptor: { badge: 'Interceptor', body: { css: '#1d4d7a', color: [0.018, 0.075, 0.17], finish: 'flake' }, rim: 'turbine', livery: [0.62, 0.55, 0.42, 2], tach: { foot: 16, bend: 2, wide: 9, red: 0.82 }, tails: [-0.56, 0.56], track: 0.045 },
  meridian: { badge: 'Meridian', body: { css: '#c9400f', color: [0.62, 0.085, 0.008], finish: 'candy' }, rim: 'mesh', livery: [0, 0, 0, 0], tach: { foot: 12, bend: 1, wide: 10, red: 0.9 }, tails: [-0.7, 0, 0.7], track: 0.05 },
  zephyr: { badge: 'Zephyr LM', body: { css: '#e7ebee', color: [0.74, 0.76, 0.78], finish: 'gloss' }, rim: 'disc', livery: [0.012, 0.055, 0.32, 2], tach: { foot: 8, bend: 1, wide: 8, red: 0.94 }, tails: [-0.84, 0.84], track: 0.055 },
};

/** Body and its separate glazing pass. */
export type Shell = readonly [body: BufferGeometry, panes: BufferGeometry];
export interface Garage { readonly shells: Record<CarId, Shell>; readonly rims: Record<RimId, readonly BufferGeometry[]> }

type Knots = readonly (readonly [at: number, value: number])[];
type Point = [x: number, y: number, z: number];

/** A smooth curve through its knots, flat beyond both ends. */
function curve(knots: Knots): (x: number) => number {
  const slope = (i: number) => {
    const a = knots[i - 1], b = knots[i + 1];
    return a && b ? (b[1] - a[1]) / (b[0] - a[0]) : 0;
  };
  return (x) => {
    const j = knots.findIndex(([at]) => at > x);
    if (j < 1) return knots[j < 0 ? knots.length - 1 : 0]![1];
    const [x0, y0] = knots[j - 1]!, [x1, y1] = knots[j]!, w = x1 - x0, t = (x - x0) / w, u = 1 - t;
    return u * u * (1 + 2 * t) * y0 + t * t * (3 - 2 * t) * y1 + w * t * u * (u * slope(j - 1) - t * slope(j));
  };
}
const bell = (x: number, centre: number, width: number) => Math.exp(-(((x - centre) / width) ** 2));
/** The glasshouse has a second skin inside the doors, a parcel shelf, seats
 * and gaps around the head restraints. */
function cabin(id: CarId, roof = 1.3): BufferGeometry {
  const f = new Forge(), sport = id !== 'gt90' && id !== 'interceptor';
  const cushion = (x: number, z: number, w: number, depth: number): Outline => [
    [x - w * .78, z + depth], [x + w * .78, z + depth], [x + w, z + depth * .5], [x + w, z - depth * .5],
    [x + w * .78, z - depth], [x - w * .78, z - depth], [x - w, z - depth * .5], [x - w, z + depth * .5],
  ];
  f.use('cabin').box(-.78, .29, -.69, .78, .41, 1.48).box(-.74, .68, .92, .74, .83, 1.54);
  f.use('dash_soft').box(-.76, .51, -.86, .76, .78, -.46);
  f.use('piano').box(-.574, .72, -.69, -.17, .832, -.44)
    .box(-.54, .825, -.64, -.205, .844, -.414);
  f.use('steel_dark').beam([-.38, .736, -.56], [-.38, .758, -.302], .072);
  f.use('dash_soft').box(-.125, .58, -.50, .125, .81, -.425);
  f.use('ambient_strip').beam([-.72, .746, -.45], [.72, .746, -.45], .006);
  f.use('piano').box(-.14, .38, -.55, .14, .58, .65);
  for (const side of [-1, 1]) {
    const x = side * .366;
    f.use('cabin').box(side * .764 - .025, .39, -.58, side * .764 + .025, .84, 1.03);
    f.use('dash_soft').box(side * .736 - .012, .55, -.49, side * .736 + .012, .806, .83);
    f.use('rim').beam([side * .719, .713, -.14], [side * .719, .666, .08], .018);
    f.use('ambient_strip').beam([side * .719, .78, -.45], [side * .719, .78, .71], .004);
    f.use('bolster').prism(cushion(x, .12, .257, .255), .41, .51, 'leather')
      .loft(cushion(x, .30, .237, .095), .48, cushion(x, .46, .215, .074), .955)
      .lid(cushion(x, .46, .215, .074), .955);
    for (const k of [-1, 1]) {
      const edge = x + k * .19;
      f.use('leather').beam([edge, .48, .18], [edge, .915, .345], .078, .12);
      f.use('chrome').beam([x + k * .071, .93, .466], [x + k * .071, 1.038, .48], .014);
      f.use('trim').beam([edge, .52, .40], [edge, .90, .535], .012);
    }
    for (let i = 0; i < 5; i++) {
      const y = .575 + i * .068, z = .226 + i * .026;
      f.use('leather').beam([x - .138, y, z], [x + .138, y, z], .018, .008);
    }
    const pad = cushion(x, .48, sport ? .144 : .121, .075);
    const crown = cushion(x, .49, .104, .061);
    f.use(sport ? 'piano' : 'bolster').loft(cushion(x, .47, .117, .064), sport ? .936 : .992, pad, 1.023)
      .loft(pad, 1.023, pad, 1.102).loft(pad, 1.102, crown, 1.132).lid(crown, 1.132);
    if (id === 'gt90') f.use('trim').beam([side * .759, .829, -.682], [side * .512, 1.123, .032], .035);
    // Follow the inward sweep of the glass below the roof rail.
    const width = .029;
    if (id === 'gt90') f.use('trim').quad([side * .753, .83, .33 - width], [side * .753, .83, .33 + width],
      [side * .493, 1.142, .427 + width], [side * .493, 1.142, .427 - width]);
    f.use('steel_dark').beam([side * .55, .18, 1.32], [side * .773, .35, 1.32], .055);
    for (const z of [-1.46, 1.32]) {
      f.use('steel').beam([side * .65, .34, z], [side * .704, .69, z + .05], .052);
      f.use('trim').beam([side * .67, .36, z], [side * .69, .52, z + .025], .092);
    }
  }
  // Steering rim and spokes visible through the side glass.
  const rim = (angle: number): Point => [-.38 + .17 * Math.cos(angle), .758 + .17 * Math.sin(angle), -.302 - .062 * Math.sin(angle)];
  for (let i = 0; i < 28; i++) f.use('leather').beam(rim(i * Math.PI / 14), rim((i + 1) * Math.PI / 14), .032);
  f.use('trim').beam(rim(0), rim(Math.PI), .043).beam([-.38, .76, -.302], rim(1.5 * Math.PI), .038);
  const g = f.model('inside').lod0, y = g.getAttribute('position');
  // Under a low roof everything above the floor sits lower.
  const squat = Math.min(1, (roof - .39) / .85);
  for (let i = 0; i < y.count; i++) y.setY(i, .29 + (y.getY(i) - .29) * squat);
  return g;
}

/** Split by triangle. Mirror inserts stay opaque. Only index buffers differ. */
function glazing(body: BufferGeometry): [BufferGeometry, BufferGeometry] {
  const p = body.getAttribute('position'), mat = body.getAttribute('aMat'), indices = body.index!.array;
  const glass = materialIndex.get('glass'), paint = materialIndex.get('paint');
  const shell: number[] = [], panes: number[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]!, b = indices[i + 1]!, c = indices[i + 2]!;
    const pane = mat.getX(a) === glass && Math.abs(p.getX(a)) < .97;
    (pane ? panes : shell).push(a, b, c);
  }
  for (let i = 0; i < mat.count; i++) {
    if (mat.getX(i) === paint && Math.abs(p.getX(i)) < .89 &&
        Math.hypot(p.getY(i) - .352, p.getZ(i) + (p.getZ(i) < 0 ? 1.46 : -1.32)) < .224) {
      mat.setX(i, materialIndex.get('caliper')!);
    }
  }
  const windows = new BufferGeometry();
  for (const [key, attribute] of Object.entries(body.attributes)) windows.setAttribute(key, attribute);
  windows.setIndex(panes);
  body.setIndex(shell);
  return [body, windows];
}

/** Tag the cockpit inserts while the kit still has named materials and pivots. */
function prepareCockpit(cabin: Model): void {
  const g = cabin.lod0, p = g.getAttribute('position'), uv = g.getAttribute('uv'), mat = g.getAttribute('aMat');
  const parts = new Float32Array(p.count);
  const glass = materialIndex.get('glass'), liner = materialIndex.get('cabin');
  const screen = materialIndex.get('screen_cluster'), bezel = materialIndex.get('piano');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), id = mat.getX(i);
    if (id === glass) {
      parts[i] = 1;
      if (Math.abs(x) < .2) uv.setXY(i, (x - .005) / .225, (y - 1.112) / .05);
      else uv.setXY(i, (x - Math.sign(x) * 1.046) / .176, (y - .908) / .084);
    }
    if (id === liner) parts[i] = 2;
    // Raise the instrument binnacle and frame as one, leaving the cowl in place.
    if (id === screen || (id === bezel && x > -.53 && x < -.19 && z > -.49 && z < -.39 && y > .65)) p.setY(i, y + .033);
  }
  g.setAttribute('aCabin', new BufferAttribute(parts, 1));
  for (const [name, { geometry, matrix }] of cabin.parts) {
    if (!geometry) continue;
    if (name === 'steering') matrix.elements[13]! -= .021;
    geometry.setAttribute('aCabin', new BufferAttribute(new Float32Array(geometry.getAttribute('position').count).fill(name === 'steering' ? 3 : 0), 1));
  }
}

const sides = [-1, 1] as const;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Each patch shares vertices internally, with a hard crease at the next panel. */
class Panels {
  private readonly xyz: number[] = [];
  private readonly indices: number[] = [];
  private readonly ids: number[] = [];

  patch(material: string, cols: number, rows: number, point: (u: number, v: number) => Point, reverse = false): void {
    const mat = materialIndex.get(material)!;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const k = this.ids.length, a = k - cols - 2;
      this.xyz.push(...point(reverse ? 1 - i / cols : i / cols, j / rows));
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
    g.setAttribute('uv', new BufferAttribute(new Float32Array(n.count * 2), 2));
    g.setAttribute('aMat', new BufferAttribute(new Uint8Array(this.ids), 1));
    return g;
  }
}

/** Each wheel's face: how many spokes, how they lean and widen, and what they are cast in. */
const FACES: Record<RimId, { readonly metal: string; readonly spokes: number; readonly fork?: number; readonly lean: number; readonly wide: number; readonly inlay?: string }> = {
  split: { metal: 'rim', spokes: 5, fork: .198, lean: 0, wide: .013 },
  sixer: { metal: 'rim_white', spokes: 6, lean: 0, wide: .033, inlay: 'piano' },
  turbine: { metal: 'rim_gold', spokes: 10, lean: .26, wide: .013 },
  mesh: { metal: 'chrome', spokes: 12, fork: .27, lean: 0, wide: .006 },
  disc: { metal: 'steel_dark', spokes: 18, lean: .5, wide: .029, inlay: 'rim' },
  halo: { metal: 'piano', spokes: 7, lean: .16, wide: .02, inlay: 'ambient_strip' },
};

/** Turn a barrel around the axle, then forge the face separately from the fixed brake. */
function wheel(id: RimId, side: number, half: number): BufferGeometry {
  const rings = new Panels(), f = new Forge();
  const { metal: rim, spokes, fork, lean, wide, inlay } = FACES[id], face = half * .88;
  const turn = (material: string, profile: Outline) => {
    rings.patch(material, 44, profile.length - 1, (u, v) => {
      const [x, r] = profile[Math.round(v * (profile.length - 1))]!;
      return [side * x, r * Math.cos(u * 2 * Math.PI), r * Math.sin(u * 2 * Math.PI)];
    }, side < 0);
  };
  turn('rubber', [[-face, .25], [-half, .306], [-face, .346], [-.078, .352], [.078, .352], [face, .346], [half, .32],
    [half, .298], [face + .01, .273], [face, .256]]);
  turn('trim', [[-face, .254], [face - .03, .244], [face - .012, .246]]);
  turn(id === 'halo' ? 'ambient_strip' : rim, [[face - .012, .246], [face, .249], [face + .005, .261], [face, .269]]);
  turn('rotor', [[-.049, .097], [-.042, .204], [-.018, .204], [-.014, .097]]);
  const drum = (mat: string, x: number, r: number, y = 0, z = 0, n = 20) =>
    f.use(mat).drum(Math.min(side * x, 0), Math.max(side * x, 0), y, z, r, n);
  drum('steel_dark', .026, .108);
  drum(rim, face - .048, .074);
  drum('piano', face - .042, .036);
  for (let k = 0; k < 5; k++) {
    const a = k * Math.PI * .4;
    drum('chrome', face - .04, .008, .054 * Math.cos(a), .054 * Math.sin(a), 6);
  }
  for (let k = 0; k < spokes; k++) {
    const a = k * 2 * Math.PI / spokes;
    for (const way of fork ? sides : [1]) {
      const facet = (t: number, edge: number, inset: number): Point => {
        const r = .063 + .191 * t, angle = a + (fork ? way * (.094 + t * fork) : t * lean);
        const w = edge * wide * (1 - .27 * t);
        return [side * (face - .049 + .046 * t - inset), r * Math.cos(angle) - w * Math.sin(angle), r * Math.sin(angle) + w * Math.cos(angle)];
      };
      f.use(rim).quad(facet(0, -1, 0), facet(1, -1, 0), facet(1, 1, 0), facet(0, 1, 0));
      for (const e of sides) f.use('steel_dark').quad(facet(0, e, 0), facet(1, e, 0), facet(1, e, .029), facet(0, e, .029));
      if (inlay) f.use(inlay).quad(facet(.25, -.17, -.001), facet(.88, -.17, -.001), facet(.88, .17, -.001), facet(.25, .17, -.001));
    }
  }
  return mergeGeometries([rings.mesh(), f.model('spokes').lod0]);
}

/** Deep lamps. The barrel, retaining ring, reflector and lens have separate depths. */
function projector(f: Forge, x: number, y: number, z: number, radius: number, tail = false): void {
  const ring = (r: number) => Array.from({ length: 22 }, (_, i) => {
    const a = i * Math.PI / 11;
    return [x + radius * r * Math.cos(a), y + radius * r * Math.sin(a)] as const;
  });
  const step = tail ? 1 : -1;
  const band = (mat: string, r0: number, depth0: number, r1: number, depth1: number) =>
    f.use(mat).skin(ring(r0), z + step * depth0, ring(r1), z + step * depth1);
  band('trim', 1.12, -.02, 1.06, .007);
  band('chrome', 1.06, .007, .94, .009);
  band('piano', .94, .009, .85, -.008);
  band(tail ? 'lamp_tail' : 'lamp_head', .85, -.008, .64, -.004);
  band('steel_dark', .64, -.004, .53, -.006);
  f.use(tail ? 'lamp_brake' : 'lamp_head').cap(ring(.53), z - step * .005, tail ? -1 : 1);
}

/** Bumper openings with sloped returns and recessed radiator fins. */
function intake(body: Panels, f: Forge, x: number, y: number, z: number, half: number, height: number, taper: number): void {
  const mouth = (k: number): Outline => [
    [x - half * k, y], [x + half * k, y], [x + (half - taper) * k, y + height], [x - (half - taper) * k, y + height],
  ];
  f.use('steel_dark').skin(mouth(1), z - .05, mouth(.91), z);
  // Keep the radiator behind the fins as the bumper curves around the nose.
  body.patch('trim', 16, 2, (u, v) => [x + (2 * u - 1) * (half - v * taper) * .91, y + v * height, z - .003], true);
  for (let i = .16; i < 1; i += .21) {
    const w = (half - i * taper) * .91;
    f.use('piano').box(x - w, y + i * height, z - .033, x + w, y + i * height + .011, z, 'k');
  }
}

function undertray(f: Forge, id: CarId, rear: number): void {
  const aero = id === 'kspec' || id === 'halsted' || id === 'zephyr', gt = id === 'gt90';
  f.use('trim').box(-.65, .138, -1.96, .65, .19, rear - .16);
  f.use('piano').box(-.52, .18, rear - .38, .52, .348, rear + .005);
  for (const k of sides) {
    for (const x of aero ? [.08, .19, .30, .41] : [.16, .38]) {
      f.use('steel_dark').box(k * x - .009, .128, rear - .4, k * x + .009, .331, rear + .043);
    }
    for (const x of aero ? [.65] : gt ? [.56, .69] : [.58, .73]) {
      const pipe = (r: number) => Array.from({ length: 18 }, (_, i) => [x * k + Math.cos(i * Math.PI / 9) * r, .27 + Math.sin(i * Math.PI / 9) * r * (aero ? .64 : 1)] as const);
      const r = aero ? .10 : .055;
      // A rolled lip, then a bore deep enough to go dark.
      f.use('steel_dark').skin(pipe(r), rear - .34, pipe(r), rear + .016);
      f.use('chrome').skin(pipe(r), rear + .016, pipe(r - .005), rear + .027);
      f.use('steel_dark').skin(pipe(r - .005), rear + .027, pipe(r - .013), rear + .021).skin(pipe(r - .013), rear + .021, pipe(r - .016), rear - .10);
      f.use('trim').cap(pipe(r - .016), rear - .10, -1);
    }
  }
}

/** Body sections are in metres, from the front valance to the rear bumper.
 * The axle stations match the suspension and the wheel centres in the player kit. */
interface Body {
  readonly width: (z: number) => number;
  readonly belt: (z: number) => number;
  readonly nose: number; readonly tail: number; readonly sill: number;
  readonly windshield: number; readonly rearWindow: number; readonly roofStart: number; readonly roofEnd: number; readonly height: number;
  readonly rail: number; readonly pillar: number; readonly quarter: number;
  /** How deep the doors are scooped, where they part, and where their handles sit. */
  readonly scoop: number; readonly seams: readonly number[]; readonly handles: readonly number[];
  readonly skirt: 'paint' | 'steel';
  /** How the hood rises and falls from side to side. */
  readonly hood: (x: number) => number;
  readonly face: (body: Panels, f: Forge, nose: number) => void;
  readonly rump: (body: Panels, f: Forge, tail: number) => void;
}

const creased = (x: number) => .03 * bell(Math.abs(x), .57, .097);

/** Lamps that wrap a row of small projectors in a light pipe. */
function rowOfLamps(body: Panels, f: Forge, nose: number, y: number, at: readonly number[], radius: number): void {
  const [from, to] = [at[0]! - .10, at.at(-1)! + .09];
  for (const k of sides) {
    body.patch('piano', 12, 2, (u, v) => [k * (from - .016 + u * (to - from + .025)), y - .074 + v * (.15 + .024 * u), nose - .018], k > 0);
    f.use('lamp_head').beam([k * from, y + .063, nose - .054], [k * to, y + .088, nose - .054], .014)
      .beam([k * to, y + .088, nose - .054], [k * (to - .007), y - .048, nose - .054], .014);
    for (const x of at) projector(f, k * x, y, nose - .053, radius);
  }
}

/** A wing on two uprights, with raked end plates no bigger than they need to be. */
function wing(f: Forge, y: number, z: number, half: number, chord: number, foot: number, posts: number): void {
  f.use('piano').box(-half, y, z - chord / 2, half, y + .028, z + chord / 2 - .03).beam([-half, y + .042, z + chord / 2 - .012], [half, y + .042, z + chord / 2 - .012], .058, .03);
  for (const k of sides) {
    f.use('steel_dark').beam([k * posts, foot, z - .10], [k * posts, y, z], .03, .13);
    const from = z - chord / 2 - .02, to = z + chord / 2 + .03;
    for (const x of [k * half - .008, k * half + .008]) {
      const edge: [Point, Point, Point, Point] = [[x, y - .025, from + .05], [x, y - .075, to - .03], [x, y + .075, to], [x, y + .035, from]];
      if (x > k * half) f.use('piano').quad(edge[3], edge[2], edge[1], edge[0]);
      else f.use('piano').quad(...edge);
    }
    f.use('paint').beam([k * half, y + .036, from], [k * half, y + .077, to], .02, .012);
  }
}

/** Lamps in a box of bars. `rows` and `columns` of them on each side. */
function gridOfTails(f: Forge, tail: number, y: number, from: number, columns: number, step: number): void {
  for (const k of sides) for (let j = 0; j < columns; j++) {
    const x = k * (from + j * step), half = step * .37;
    f.use('lamp_brake').box(x - half, y, tail + .033, x + half, y + .094, tail + .04, 'f');
    f.use('lamp_tail').beam([x - half - .004, y + .116, tail + .048], [x + half + .004, y + .116, tail + .048], .024)
      .beam([x - half - .004, y - .025, tail + .048], [x + half + .004, y - .025, tail + .048], .019)
      .beam([x + k * (half + .001), y - .025, tail + .048], [x + k * (half + .001), y + .116, tail + .048], .017);
  }
}

const SHAPES: Record<Exclude<CarId, 'gt90'>, Body> = {
  halsted: {
    width: curve([[-2.2, .83], [-2.1, .915], [-1.9, .95], [-1.46, .985], [-.85, .945], [0, .94], [.7, .955], [1.32, 1.004], [1.85, .97], [2.08, .90]]),
    belt: curve([[-2.2, .76], [-2, .83], [-1.46, .89], [-1.02, .92], [.3, .955], [1.32, 1.0], [1.8, 1.02], [2.08, 1.0]]),
    nose: -2.2, tail: 2.08, sill: .17, windshield: -1.02, rearWindow: 1.9, roofStart: -.3, roofEnd: 1.44, height: 1.49, rail: .70, pillar: .32, quarter: .3,
    scoop: .04, seams: [-.95, .36], handles: [.12], skirt: 'paint', hood: creased,
    face(body, f, nose) {
      intake(body, f, 0, .2, nose - .006, .62, .26, .1);
      f.use('hazard_red').beam([-.52, .505, nose - .034], [.52, .505, nose - .034], .016);
      rowOfLamps(body, f, nose, .62, [.55, .69], .058);
      for (const k of sides) f.use('lamp_marker').box(k * .76 - .06, .3, nose - .05, k * .76 + .06, .33, nose - .035);
    },
    rump(body, f, tail) {
      for (const k of sides) {
        // Upright lamps either side of the hatch.
        body.patch('piano', 6, 8, (u, v) => [k * (.70 + u * .15), .60 + v * .34, tail + .022], k < 0);
        f.use('lamp_tail').beam([k * .72, .62, tail + .045], [k * .72, .92, tail + .045], .02).beam([k * .72, .92, tail + .045], [k * .835, .92, tail + .045], .02)
          .beam([k * .835, .92, tail + .045], [k * .835, .62, tail + .045], .02);
        f.use('lamp_brake').box(k * .778 - .03, .68, tail + .03, k * .778 + .03, .86, tail + .04, 'f');
      }
      // Roof spoiler over the glass.
      f.use('paint').box(-.66, 1.395, 1.38, .66, 1.425, 1.74).use('lamp_brake').beam([-.2, 1.39, 1.742], [.2, 1.39, 1.742], .016);
    },
  },
  kspec: {
    width: curve([[-2.28, .824], [-2.19, .919], [-1.94, .954], [-1.46, .997], [-.85, .956], [0, .948], [.67, .961], [1.32, 1], [1.98, .949], [2.22, .911], [2.30, .819]]),
    belt: curve([[-2.28, .73], [-2.07, .795], [-1.46, .865], [-.965, .89], [.28, .918], [1.32, .965], [1.72, .983], [2.3, .968]]),
    nose: -2.28, tail: 2.30, sill: .152, windshield: -.965, rearWindow: 1.69, roofStart: -.31, roofEnd: 1.055, height: 1.445, rail: .697, pillar: .255, quarter: .24,
    scoop: .033, seams: [-.924, .255, 1.11], handles: [.05, .89], skirt: 'paint', hood: creased,
    face(body, f, nose) {
      intake(body, f, 0, .19, nose - .006, .476, .359, .132);
      for (let i = -6; i <= 6; i++) f.use('trim').box(i * .054 - .005, .2, nose - .038, i * .054 + .005, .539, nose - .031);
      f.use('piano').box(-.38, .563, nose - .019, .38, .614, nose);
      rowOfLamps(body, f, nose, .578, [.493, .602, .711], .043);
      for (const k of sides) {
        intake(body, f, .655 * k, .211, nose - .006, .146, .233, -.012);
        f.use('piano').beam([k * .796, .265, nose - .041], [k * .99, .283, nose + .22], .062, .022);
      }
    },
    rump(body, f, tail) {
      for (const k of sides) body.patch('piano', 16, 2, (u, v) => [k * (.272 + u * .562), .703 + v * .207, tail + .026], k < 0);
      gridOfTails(f, tail, .764, .361, 4, .128);
      wing(f, 1.235, tail - .19, .891, .30, .969, .482);
      f.use('lamp_brake').beam([-.21, 1.28, tail - .03], [.21, 1.28, tail - .03], .016);
    },
  },
  stateline: {
    width: curve([[-2.42, .90], [-2.3, .945], [-1.46, .99], [-.6, .955], [.1, .95], [.8, .985], [1.32, 1.022], [2.1, .975], [2.4, .92]]),
    belt: curve([[-2.42, .80], [-2.25, .865], [-1.46, .90], [-.6, .92], [.3, .915], [.9, .975], [1.32, 1.0], [1.9, .985], [2.4, .955]]),
    nose: -2.42, tail: 2.40, sill: .175, windshield: -.60, rearWindow: 1.60, roofStart: .06, roofEnd: .86, height: 1.335, rail: .63, pillar: .60, quarter: .46,
    scoop: .05, seams: [-.62, .80], handles: [.58], skirt: 'steel',
    hood: (x) => .062 * bell(x, 0, .3) + .02 * bell(Math.abs(x), .3, .05),
    face(body, f, nose) {
      // One wide mouth with the lamps set back inside it.
      body.patch('piano', 28, 2, (u, v) => [(2 * u - 1) * .84, .49 + v * .235, nose - .022], true);
      for (let j = 0; j < 4; j++) f.use('steel_dark').box(-.46, .515 + j * .052, nose - .04, .46, .53 + j * .052, nose - .026);
      f.use('chrome').beam([-.85, .735, nose - .03], [.85, .735, nose - .03], .018).beam([-.85, .48, nose - .03], [.85, .48, nose - .03], .018);
      for (const k of sides) for (const x of [.56, .74]) projector(f, k * x, .607, nose - .045, .082);
      intake(body, f, 0, .22, nose - .006, .56, .15, .05);
      // Shaker scoop through the hood.
      f.use('piano').box(-.17, .93, -1.5, .17, 1.012, -.98).use('trim').box(-.14, .955, -1.512, .14, .995, -1.5);
    },
    rump(body, f, tail) {
      body.patch('piano', 28, 2, (u, v) => [(2 * u - 1) * .86, .66 + v * .2, tail + .02]);
      for (const k of sides) for (const x of [.36, .55, .74]) {
        f.use('lamp_brake').box(k * x - .072, .70, tail + .028, k * x + .072, .82, tail + .036, 'f');
        f.use('lamp_tail').beam([k * x - .08, .835, tail + .04], [k * x + .08, .835, tail + .04], .015).beam([k * x - .08, .685, tail + .04], [k * x + .08, .685, tail + .04], .015);
      }
      f.use('paint').beam([-.86, 1.0, tail - .06], [.86, 1.0, tail - .06], .17, .05);
    },
  },
  interceptor: {
    width: curve([[-2.395, .837], [-2.315, .908], [-2, .96], [-1.46, 1.006], [-.85, .94], [0, .918], [.78, .982], [1.32, 1.023], [1.96, 1], [2.21, .963], [2.32, .891]]),
    belt: curve([[-2.395, .672], [-2.18, .714], [-1.46, .821], [-.65, .832], [.33, .853], [1.25, .981], [1.85, .99], [2.13, .985], [2.32, 1.04]]),
    nose: -2.395, tail: 2.32, sill: .165, windshield: -.712, rearWindow: 1.81, roofStart: .077, roofEnd: .892, height: 1.266, rail: .628, pillar: .626, quarter: .47,
    scoop: .068, seams: [-.74, .726], handles: [.49], skirt: 'steel', hood: (x) => .075 * bell(x, 0, .322),
    face(body, f, nose) {
      for (const side of sides) intake(body, f, side * .372, .24, nose - .018, .372, .157, .01);
      body.patch('piano', 28, 2, (u, v) => [(2 * u - 1) * .796, .445 + v * .2, nose - .026], true);
      f.use('steel_dark').box(-.363, .467, nose - .038, .363, .622, nose - .025);
      for (let i = -7; i <= 7; i++) f.use('trim').box(i * .048 - .012, .47, nose - .047, i * .048 + .012, .62, nose - .035);
      for (const k of sides) {
        for (const x of [.493, .697]) projector(f, k * x, .546, nose - .05, .087);
        f.use('accent_warm').beam([k * .551, .201, nose - .031], [k * .734, .201, nose - .031], .021);
      }
    },
    rump(body, f, tail) {
      for (const k of sides) {
        body.patch('piano', 12, 2, (u, v) => [k * .865 * u, .666 + .253 * v, tail + .016], k < 0);
        for (const x of [.433, .691]) projector(f, k * x, .795, tail + .047, .106, true);
        f.use('piano').beam([k * .878, 1.043, tail], [0, 1.065, tail], .029, .046);
      }
    },
  },
  meridian: {
    width: curve([[-2.36, .86], [-2.2, .935], [-1.46, .992], [-.7, .955], [.1, .955], [.8, 1.0], [1.32, 1.032], [2, .99], [2.24, .95]]),
    belt: curve([[-2.36, .50], [-2.12, .63], [-1.86, .755], [-1.46, .835], [-1.1, .81], [.2, .81], [.9, .925], [1.32, .985], [1.8, .975], [2.24, .945]]),
    nose: -2.36, tail: 2.24, sill: .15, windshield: -1.26, rearWindow: 1.66, roofStart: -.26, roofEnd: .42, height: 1.14, rail: .55, pillar: .40, quarter: 1.02,
    scoop: .085, seams: [-.86, .46], handles: [], skirt: 'steel', hood: (x) => -.05 * bell(x, 0, .42),
    face(body, f, nose) {
      f.use('piano').box(-.78, .355, nose - .022, .78, .405, nose);
      for (const k of sides) {
        // Blade lamps along the leading edge.
        f.use('lamp_head').beam([k * .40, .425, nose - .035], [k * .80, .44, nose - .035], .02).beam([k * .52, .462, nose + .03], [k * .80, .474, nose + .03], .013);
        intake(body, f, k * .52, .185, nose - .006, .27, .13, .05);
      }
    },
    rump(body, f, tail) {
      body.patch('piano', 28, 2, (u, v) => [(2 * u - 1) * .88, .69 + v * .16, tail + .02]);
      f.use('lamp_tail').beam([-.85, .77, tail + .04], [.85, .77, tail + .04], .026);
      for (const k of sides) {
        f.use('lamp_brake').box(k * .66 - .16, .79, tail + .028, k * .66 + .16, .825, tail + .036, 'f');
        // Slats down the engine cover.
        for (let j = 0; j < 5; j++) f.use('trim').beam([k * .02, 1.10 - j * .036, .62 + j * .2], [k * (.46 + j * .03), 1.075 - j * .036, .62 + j * .2], .11, .014);
      }
      wing(f, 1.15, tail - .16, .93, .34, .96, .56);
    },
  },
  zephyr: {
    width: curve([[-2.44, .90], [-2.3, .965], [-1.46, 1.02], [-.7, .93], [.1, .93], [.8, .985], [1.32, 1.04], [2, 1.02], [2.42, .98]]),
    belt: curve([[-2.44, .46], [-2.25, .60], [-1.9, .785], [-1.46, .865], [-1.02, .80], [-.55, .735], [.2, .74], [.86, .86], [1.32, .94], [1.8, .93], [2.42, .90]]),
    nose: -2.44, tail: 2.42, sill: .12, windshield: -1.0, rearWindow: 1.5, roofStart: -.12, roofEnd: .5, height: 1.085, rail: .43, pillar: .34, quarter: .95,
    scoop: .10, seams: [-.72, .42], handles: [], skirt: 'steel', hood: (x) => -.17 * bell(x, 0, .40),
    face(body, f, nose) {
      f.use('trim').box(-.96, .10, nose - .20, .96, .125, nose + .3);
      intake(body, f, 0, .19, nose - .006, .42, .15, .03);
      for (const k of sides) {
        body.patch('piano', 6, 3, (u, v) => [k * (.55 + u * .27), .19 + v * .235, nose - .014], k > 0);
        // Two stacked pairs behind each fender's leading edge.
        for (const [x, y] of [[.61, .25], [.755, .25], [.61, .365], [.755, .365]] as const) projector(f, k * x, y, nose - .045, .052);
        f.use('piano').beam([k * .93, .2, nose + .10], [k * 1.0, .2, nose + .34], .03, .14);
      }
    },
    rump(body, f, tail) {
      body.patch('trim', 28, 3, (u, v) => [(2 * u - 1) * .78, .42 + v * .4, tail + .016]);
      for (const k of sides) {
        f.use('lamp_tail').beam([k * .87, .52, tail + .04], [k * .87, .86, tail + .04], .034);
        f.use('lamp_brake').box(k * .80 - .02, .54, tail + .03, k * .80 + .02, .84, tail + .038, 'f');
      }
      // Air box, fin and the big wing.
      f.use('piano').box(-.12, 1.03, .20, .12, 1.125, .74).use('trim').box(-.10, 1.045, .19, .10, 1.11, .202);
      f.use('paint').quad([.008, 1.03, .74], [.008, .90, 2.0], [.008, 1.10, 2.12], [.008, 1.12, .74]).quad([-.008, .90, 2.0], [-.008, 1.03, .74], [-.008, 1.12, .74], [-.008, 1.10, 2.12]);
      wing(f, 1.22, tail - .14, 1.0, .36, .92, .44);
      f.use('lamp_brake').beam([-.24, 1.262, tail + .056], [.24, 1.262, tail + .056], .016);
    },
  },
};

/** Both flanks have real arch openings. A rolled lip turns into an unpainted tub. */
function flanks(body: Panels, f: Forge, shape: Body, track: number): void {
  const { width, belt, nose, tail, sill } = shape;
  const axles = [-1.46, 1.32], radius = .397;
  const stations = [nose];
  for (const z of axles) {
    const start = stations.at(-1)!;
    for (let i = 1; i < 16; i++) stations.push(mix(start, z - radius, i / 16));
    for (let i = 0; i <= 30; i++) stations.push(z - radius * Math.cos(i * Math.PI / 30));
  }
  const end = stations.at(-1)!;
  for (let i = 1; i <= 16; i++) stations.push(mix(end, tail, i / 16));

  for (const k of sides) {
    const flank = (z: number, y: number): Point => {
      const h = belt(z) - y;
      const sculpt = shape.scoop * bell(z, .15, .88) * bell(h, .41, .14);
      const crease = .017 * bell(h, .137, .029) - .017 * bell(h, .25, .115);
      return [k * (width(z) + crease - sculpt - .02 * bell(y, sill, .058)), y, z];
    };
    // Wrap each half of the valance up to the same rolled edge as the fender.
    for (const end of sides) {
      const z = end < 0 ? nose : tail, h = belt(z);
      const edge = flank(z, h - .052);
      body.patch('paint', 16, 20, (u, v) => {
        const y = mix(sill, h - .052, v);
        return [u * flank(z, y)[0], y, z];
      }, k !== end);
      body.patch('paint', 16, 6, (u, v) => {
        const a = v * Math.PI / 2;
        return [u * mix(edge[0], k * .802, 1 - Math.cos(a)), h - .052 * (1 - Math.sin(a)) + v * .018 * (1 - u * u), z];
      }, k !== end);
    }
    body.patch('lamp_marker', 9, 2, (u, v) => {
      const p = flank(nose + .054 + .114 * u, Math.min(.582, belt(nose + .1) - .13) + .018 * v);
      p[0] += k * .005;
      return p;
    }, k > 0);
    const cut = (z: number) => {
      const d = Math.abs(z - (z < 0 ? -1.46 : 1.32));
      return d > radius + .0001 ? sill : .352 + Math.sqrt(Math.max(0, radius * radius - d * d));
    };
    body.patch('paint', stations.length - 1, 20, (u, v) => {
      const z = stations[Math.round(u * (stations.length - 1))]!;
      return flank(z, mix(cut(z), belt(z) - .052, v));
    }, k > 0);
    // Rolled shoulder meets the window ledge.
    body.patch('paint', stations.length - 1, 6, (u, v) => {
      const z = stations[Math.round(u * (stations.length - 1))]!, t = v * Math.PI / 2;
      const outer = flank(z, belt(z) - .052);
      return [mix(outer[0], k * .802, 1 - Math.cos(t)), belt(z) - .052 * (1 - Math.sin(t)), z];
    }, k > 0);
    for (const z of axles) {
      const arch = (u: number, depth: number, r: number): Point => {
        const a = Math.PI * u, at = z - Math.cos(a) * r;
        const p = flank(at, .352 + Math.sin(a) * r);
        return [p[0] + k * depth, p[1], at];
      };
      body.patch('paint', 30, 3, (u, v) => arch(u, .011 - .013 * v, radius + .026 * v), k > 0);
      body.patch('trim', 30, 1, (u, v) => arch(u, mix(.011, -.34, v), radius), k > 0);
      f.use('trim').drum(k * .615 - .01, k * .615 + .01, .39, z, .359, 24);
      const x = k * ((z < 0 ? .838 : .832) + track), offset = z < 0 ? .147 : -.147;
      f.use('caliper').beam([x, .324, z + offset * 1.18], [x, .477, z + offset * .87], .064, .078);
      f.use('piano').beam([x + k * .034, .36, z + offset * 1.26], [x + k * .034, .429, z + offset * 1.12], .008);
    }
    for (const seam of shape.seams) {
      const low = seam > .91 ? .717 : .215;
      const edge = (t: number): Point => {
        const z = seam - .032 * Math.sin(t * Math.PI);
        const p = flank(z, mix(low, belt(z) - .054, t));
        p[0] += k * .003;
        return p;
      };
      for (let j = 0; j < 15; j++) f.use('trim').beam(edge(j / 15), edge((j + 1) / 15), .005);
    }
    for (const z of shape.handles) {
      const y = belt(z) - .14;
      f.use('piano').beam(flank(z - .086, y), flank(z + .086, y), .028, .033);
      f.use('chrome').beam([k * (width(z) + .031), y, z - .072], [k * (width(z) + .031), y, z + .072], .013);
    }
    f.use('trim').beam([k * .942, .174, -1.058], [k * .963, .174, .919], .109, .078);
    f.use(shape.skirt).beam([k * .996, .19, -1.052], [k * 1.018, .19, .914], .018, .017);
  }
}

/** A pillar-to-pillar curved screen, separate side lights and swept quarter panels. */
function canopy(body: Panels, panes: Panels, f: Forge, shape: Body): void {
  const { windshield, rearWindow, roofStart, roofEnd, height, rail, pillar, belt, quarter } = shape;
  const crown = (x: number, z: number) => height - .039 * (x / rail) ** 2 - .025 * ((2 * z - roofStart - roofEnd) / (roofEnd - roofStart)) ** 2;
  body.patch('paint', 24, 10, (u, v) => {
    const x = rail * (2 * u - 1), z = mix(roofStart, roofEnd, v);
    return [x, crown(x, z), z];
  }, true);
  const sidePoint = (k: number, base: number, top: number, t: number): Point => [
    k * (mix(.802, rail, t) + .021 * Math.sin(t * Math.PI)), mix(belt(base), crown(rail, top), t), mix(base, top, t),
  ];
  for (const end of sides) {
    const front = end === -1, base = front ? windshield : rearWindow, top = front ? roofStart : roofEnd;
    const windscreen = (u: number, t: number): Point => {
      const x = 2 * u - 1, edge = sidePoint(1, base, top, t);
      return [x * edge[0], edge[1] + (1 - x * x) * mix(.018, .039, t), edge[2] + end * .037 * Math.sin(Math.PI * t) * (1 - x * x)];
    };
    panes.patch('glass', 22, 9, windscreen, front);
    for (const t of [0, 1]) for (let i = 0; i < 18; i++) {
      f.use('trim').beam(windscreen(i / 18, t), windscreen((i + 1) / 18, t), .019);
    }
  }
  for (const k of sides) {
    const panel = (material: string, a: number, b: number, c: number, d: number) => {
      (material === 'glass' ? panes : body).patch(material, 10, 8, (u, t) => sidePoint(k, mix(a, b, u), mix(c, d, u), t), k > 0);
    };
    panel('paint', windshield, windshield + .09, roofStart, roofStart + .071);
    panel('glass', windshield + .09, pillar - .045, roofStart + .071, pillar - .05);
    panel('piano', pillar - .045, pillar + .045, pillar - .05, pillar + .05);
    panel('glass', pillar + .045, rearWindow - quarter, pillar + .05, roofEnd - .117);
    panel('paint', rearWindow - quarter, rearWindow, roofEnd - .117, roofEnd);
    f.use('trim').beam([k * .801, belt(windshield), windshield], [k * rail, crown(rail, roofStart), roofStart], .038);
    f.use('piano').beam([k * .819, belt(windshield), windshield + .06], [k * 1.034, belt(windshield) + .037, windshield + .18], .044);
    const z = windshield + .19, y = belt(windshield) + .067;
    const pod = (r: number): Outline => Array.from({ length: 20 }, (_, j) => {
      const a = j * Math.PI / 10;
      return [k * 1.04 + .109 * Math.cos(a) * r, y + .048 * Math.sin(a) * r];
    });
    f.use('paint').cap(pod(.31), z - .087, 1).skin(pod(.31), z - .087, pod(.85), z - .049)
      .skin(pod(.85), z - .049, pod(1), z + .018).use('piano').skin(pod(1), z + .018, pod(.965), z + .045)
      .skin(pod(.965), z + .045, pod(.864), z + .046).use('glass').cap(pod(.864), z + .043, -1);
    f.use('steel_dark').beam([k * rail, crown(rail, roofStart), roofStart], [k * rail, crown(rail, roofEnd), roofEnd], .019);
    for (let i = 0; i < 20; i++) {
      const at = (j: number): Point => {
        const z = mix(windshield, rearWindow, j / 20);
        return [k * .806, belt(z) + .005, z];
      };
      f.use('piano').beam(at(i), at(i + 1), .022);
    }
  }
}

/** Hood and deck meet the shoulder at the same stations as the flanks. */
function deck(body: Panels, f: Forge, shape: Body): void {
  const { nose, tail, windshield, rearWindow, belt } = shape;
  for (const k of sides) {
    const front = k < 0;
    const surface = (u: number, v: number): Point => {
      const x = (2 * u - 1) * .802, z = front ? mix(nose, windshield, v) : mix(rearWindow, tail, v);
      const bulge = front ? shape.hood(x) : creased(x);
      return [x, belt(z) + .018 * (1 - (x / .802) ** 2) + bulge * Math.sin(Math.PI * v), z];
    };
    body.patch('paint', 32, 24, surface, true);
    for (const side of sides) for (let i = 0; i < 22; i++) {
      const u = .5 + side * .409;
      f.use('trim').beam(surface(u, i / 22), surface(u, (i + 1) / 22), .0045);
    }
  }
}

function fascias(body: Panels, f: Forge, shape: Body): void {
  const { nose, tail } = shape, lip = nose - .1;
  for (const k of sides) {
    f.use('piano').beam([k * .37, .601, tail + .017], [k * .76, .609, tail + .017], .022, .009);
    f.use('trim').beam([k * .43, .423, tail + .017], [k * .838, .466, tail + .017], .028, .011);
    f.use('trim').box(k * .66 - .143, .184, tail, k * .66 + .143, .361, tail + .009);
    f.use('lamp_tail').beam([k * .56, .40, tail + .015], [k * .753, .40, tail + .015], .018);
  }
  f.use('trim').prism([[-.944, nose + .38], [.944, nose + .38], [.946, nose + .031], [.763, lip], [.43, lip - .005], [-.43, lip - .005], [-.763, lip], [-.946, nose + .031]], .111, .169, 'steel_dark');
  shape.face(body, f, nose);
  shape.rump(body, f, tail);
  f.use('piano').box(-.21, .439, tail, .21, .639, tail + .02, 'f');
  f.use('plate_own').quad([-.151, .469, tail + .024], [.151, .469, tail + .024], [.151, .618, tail + .024], [-.151, .618, tail + .024], 0, 0, 1, 1);
}

/** Wrap each end around the corners, including the lamp buckets and lower trim. */
function roundEnds(g: BufferGeometry, shape: Body): void {
  const p = g.getAttribute('position'), n = g.getAttribute('normal');
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i), y = p.getY(i);
    if (Math.abs(z) < 1.91 || y > 1.1) continue;
    const x = p.getX(i), end = z < 0 ? -shape.nose : shape.tail;
    const weight = Math.min(1, (Math.abs(z) - 1.91) / (end - 1.91));
    const radius = z < 0 ? .245 : .17;
    const curve = Math.max(0, Math.abs(x) - .28);
    const inset = radius * curve * curve + .065 * Math.max(0, 1 - y / .4);
    p.setZ(i, z - Math.sign(z) * weight * inset);
    const nx = n.getX(i) + 2 * radius * curve * Math.sign(x * z) * weight * n.getZ(i);
    const ny = n.getY(i), nz = n.getZ(i), length = Math.hypot(nx, ny, nz);
    n.setXYZ(i, nx / length, ny / length, nz / length);
  }
}

export function garage(kit: ReadonlyMap<string, Model>): Garage {
  prepareCockpit(need(kit, 'cockpit'));
  const gt = need(kit, 'gt90');
  const pivots = [...gt.parts].filter(([, part]) => part.geometry);
  const set = (id: RimId) => pivots.map(([name, { matrix }]) => wheel(id, Math.sign(matrix.elements[12]!), name.startsWith('wheel_f') ? .1275 : .1425));
  const built = mapValues(SHAPES, (shape, car): Shell => {
    const body = new Panels(), panes = new Panels(), f = new Forge();
    flanks(body, f, shape, LOOKS[car].track);
    canopy(body, panes, f, shape);
    deck(body, f, shape);
    fascias(body, f, shape);
    undertray(f, car, shape.tail);
    const panels = body.mesh(), trim = f.model(car).lod0;
    roundEnds(panels, shape);
    roundEnds(trim, shape);
    return [mergeGeometries([panels, trim, cabin(car, shape.height)]), panes.mesh()];
  });

  const f = new Forge();
  undertray(f, 'gt90', 2.258);
  for (const k of sides) {
    f.use('steel_dark').beam([k * .02, .147, -2.382], [k * .59, .147, -2.286], .064, .024)
      .beam([k * .59, .147, -2.286], [k * .89, .147, -1.992], .064, .024);
    for (let i = 0; i < 4; i++) {
      const h = .266 + .043 * i;
      f.use('steel_dark').beam([k * .656, h, -2.145], [k * .779, h, -2.038], .038, .013);
    }
  }
  const shell = glazing(mergeGeometries([gt.lod0, cabin('gt90'), f.model('valance').lod0]));
  return {
    shells: { gt90: shell, ...built },
    rims: mapValues(FACES, (_, id) => set(id)),
  };
}
