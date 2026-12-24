import { BufferAttribute, BufferGeometry } from 'three';
import type { CarId } from '../sim/cars';
import { need, type Model } from './assets';
import { Forge, type Outline } from './forge';
import { materialIndex } from './shaders';
import type { Accent, Paint } from './stage';

/** How a player car is dressed. Paint and accent are its own colours, until the driver picks others. */
export interface Look {
  /** Short name on the instrument cluster. */
  readonly badge: string;
  readonly paint: Paint;
  readonly accent: Accent;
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
  gt90: { badge: 'GT-90', paint: 'graphite', accent: 'magenta', livery: [0, 0, 0, 0], tach: { foot: 26, bend: 1, wide: 12, red: 0.88 }, tails: [-0.66, 0, 0.66], track: 0 },
  kspec: { badge: 'K-SPEC', paint: 'pearl', accent: 'cyan', livery: [0.01, 0.30, 0.42, 1], tach: { foot: 48, bend: 1, wide: 17, red: 0.92 }, tails: [-0.6, 0.6], track: 0.025 },
  interceptor: { badge: 'INTERCEPTOR', paint: 'lake', accent: 'amber', livery: [0.62, 0.55, 0.42, 2], tach: { foot: 16, bend: 2, wide: 9, red: 0.82 }, tails: [-0.56, 0.56], track: 0.045 },
};

/** Body, four wheels, then the separate glazing pass. */
export type Shell = readonly BufferGeometry[];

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
const ramp = (x: number, from: number, to: number) => {
  const t = Math.max(0, Math.min(1, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** The line under the side windows. Panel work above it changes the roof, below it the flanks. */
const BELT = 0.86;

/** Saloon: a tall cabin that ends early, a flat boot and squared-off arches. */
const saloon = (() => {
  const height = curve([[-1.1, 1], [-0.6, 1.17], [0.3, 1.16], [0.9, 1.18], [1.2, 1.12], [1.5, 0.92], [1.84, 0.94], [2.05, 1.3], [2.35, 1.6]]);
  const along = curve([[0.3, 0], [0.8, -0.03], [1.3, -0.2], [1.84, -0.33], [2.1, -0.16], [2.35, 0]]);
  return ([x, y, z]: Point): Point => {
    const arch = (bell(z, -1.46, 0.42) + bell(z, 1.32, 0.42)) * ramp(y, 0.2, 0.5) * (1 - ramp(y, 0.74, 0.92));
    return [x * (1 + 0.035 * arch), y > BELT ? BELT + (y - BELT) * height(z) : y, z + along(z) * ramp(y, 0.8, 0.94)];
  };
})();

/** Coupe: chopped roof, long nose, wide hips and a flicked-up tail. */
const coupe = (() => {
  const height = curve([[-1.1, 1], [-0.6, 0.92], [0.2, 0.85], [1.1, 0.85], [1.7, 0.92], [1.9, 1.15], [2.15, 1.85], [2.35, 2.3]]);
  return ([x, y, z]: Point): Point => {
    const hip = (0.02 * bell(z, -1.46, 0.45) + 0.055 * bell(z, 1.36, 0.6)) * ramp(y, 0.2, 0.5) * (1 - ramp(y, 0.8, 1));
    return [x * (1 + hip), y > BELT ? BELT + (y - BELT) * height(z) : y, z - 0.13 * ramp(-z, 1.7, 2.3)];
  };
})();

/** Bend a mesh. Normals follow through the bend's derivative, so soft and hard edges both survive. */
function bend(from: BufferGeometry, warp: (p: Point) => Point): BufferGeometry {
  const p = from.getAttribute('position'), n = from.getAttribute('normal'), E = 1e-3;
  const position = new Float32Array(p.count * 3), normal = new Int8Array(p.count * 4);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), o = warp([x, y, z]);
    position.set(o, i * 3);
    const [a, b, c] = ([[E, 0, 0], [0, E, 0], [0, 0, E]] as const).map(([dx, dy, dz]) => {
      const q = warp([x + dx, y + dy, z + dz]);
      return [q[0] - o[0], q[1] - o[1], q[2] - o[2]] as const;
    }) as [Point, Point, Point];
    const nx = n.getX(i), ny = n.getY(i), nz = n.getZ(i);
    const out = [0, 1, 2].map((k) => {
      const u = (k + 1) % 3, v = (k + 2) % 3;
      return nx * (b[u]! * c[v]! - b[v]! * c[u]!) + ny * (c[u]! * a[v]! - c[v]! * a[u]!) + nz * (a[u]! * b[v]! - a[v]! * b[u]!);
    }) as Point;
    const scale = 127 / Math.hypot(...out);
    normal.set(out.map((v) => Math.round(v * scale)), i * 4);
  }
  return clad(from, new BufferAttribute(position, 3), new BufferAttribute(normal, 4, true), from.getAttribute('aMat').array as Uint8Array);
}

function clad(from: BufferGeometry, position: BufferAttribute, normal: BufferAttribute, mat: Uint8Array): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', position);
  g.setAttribute('normal', normal);
  g.setAttribute('uv', from.getAttribute('uv'));
  g.setAttribute('aMat', new BufferAttribute(mat, 1));
  g.setIndex(from.index);
  return g;
}

/** The same mesh with some materials exchanged. */
function recoat(from: BufferGeometry, swap: Readonly<Record<string, string>>, where: (y: number) => boolean = () => true): BufferGeometry {
  const p = from.getAttribute('position'), ids = new Map(Object.entries(swap).map(([a, b]) => [materialIndex.get(a)!, materialIndex.get(b)!]));
  const mat = (from.getAttribute('aMat').array as Uint8Array).map((id, i) => (where(p.getY(i)) ? ids.get(id) : undefined) ?? id);
  return clad(from, p as BufferAttribute, from.getAttribute('normal') as BufferAttribute, mat);
}

function join(a: BufferGeometry, b: BufferGeometry): BufferGeometry {
  const g = new BufferGeometry(), base = a.getAttribute('position').count;
  for (const name of ['position', 'normal', 'uv', 'aMat']) {
    const p = a.getAttribute(name), q = b.getAttribute(name), Kind = p.array.constructor as new (n: number) => Float32Array;
    const both = new Kind(p.array.length + q.array.length);
    both.set(p.array);
    both.set(q.array, p.array.length);
    g.setAttribute(name, new BufferAttribute(both, p.itemSize, p.normalized));
  }
  const i = a.index!.array, j = b.index!.array, index = new Uint32Array(i.length + j.length);
  index.set(i);
  j.forEach((v, k) => { index[i.length + k] = v + base; });
  g.setIndex(new BufferAttribute(index, 1));
  return g;
}

/** Spacing of the depth samples across the car, metres. */
const STEP = 0.02;

/** New lamps and panels, laid over the bodywork at one end of the car, between two heights. */
class Skin {
  /** How far out the bodywork reaches at each step from the middle. Both sides are alike. */
  private readonly depth: number[];

  /** `way` is 1 for the tail, -1 for the nose. */
  constructor(private readonly f: Forge, body: BufferGeometry, private readonly way: 1 | -1, y0: number, y1: number) {
    const p = body.getAttribute('position'), index = body.index!.array, depth = this.depth = Array.from({ length: 48 }, () => 0);
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i]!, b = index[i + 1]!, c = index[i + 2]!, az = p.getZ(a) * way, bz = p.getZ(b) * way, cz = p.getZ(c) * way;
      const ay = p.getY(a), by = p.getY(b), cy = p.getY(c);
      if (az < 1.6 || Math.max(ay, by, cy) < y0 || Math.min(ay, by, cy) > y1) continue;
      const ax = p.getX(a), bx = p.getX(b), cx = p.getX(c), area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-9) continue;
      const last = Math.min(depth.length - 1, Math.floor(Math.max(ax, bx, cx) / STEP));
      for (let k = Math.max(0, Math.ceil(Math.min(ax, bx, cx) / STEP)); k <= last; k++) for (let y = y0; y <= y1; y += 0.02) {
        const x = k * STEP, v = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area, w = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
        if (v >= 0 && w >= 0 && v + w <= 1) depth[k] = Math.max(depth[k]!, az + (bz - az) * v + (cz - az) * w);
      }
    }
  }

  private at(x: number, y: number, lift: number): Point {
    const u = Math.abs(x) / STEP, k = Math.floor(u), z = this.depth[k]! + (this.depth[k + 1]! - this.depth[k]!) * (u - k);
    return [x, y, (z + lift) * this.way];
  }

  /** A panel on both sides of the car, following its curve. */
  panel(x0: number, x1: number, y0: number, y1: number, lift: number): this {
    const n = Math.ceil((x1 - x0) / 0.04), x = (i: number) => x0 + ((x1 - x0) * i) / n;
    for (const side of [-1, 1]) for (let i = 0; i < n; i++) {
      this.f.quad(this.at(side * x(i), y0, lift), this.at(side * x(i + 1), y0, lift), this.at(side * x(i + 1), y1, lift), this.at(side * x(i), y1, lift));
    }
    return this;
  }

  /** A round lamp on both sides, or a ring when it has an inner radius. */
  round(x: number, y: number, inner: number, outer: number, lift: number): this {
    const n = 20;
    for (const side of [-1, 1]) for (let i = 0; i < n; i++) {
      const spot = (k: number, r: number) => this.at(side * x + Math.cos((k / n) * Math.PI * 2) * r, y + Math.sin((k / n) * Math.PI * 2) * r, lift);
      this.f.quad(spot(i, outer), spot(i + 1, outer), spot(i + 1, inner), spot(i, inner));
    }
    return this;
  }
}

/** Splitter, skirts and a tall wing, with block lamps. */
function dressSaloon(body: BufferGeometry): BufferGeometry {
  const f = new Forge(), tail = new Skin(f, body, 1, 0.69, 0.87);
  f.use('piano');
  tail.panel(0, 0.8, 0.69, 0.87, 0.006);
  f.use('lamp_tail');
  tail.panel(0.3, 0.78, 0.835, 0.858, 0.012).panel(0.3, 0.78, 0.7, 0.718, 0.012);
  f.use('lamp_brake');
  for (const x of [0.31, 0.43, 0.55, 0.67]) tail.panel(x, x + 0.1, 0.732, 0.82, 0.012);
  const lip = [[0.32, -2.45], [0.7, -2.3], [0.94, -1.98], [0.94, -1.7]] as const;
  f.use('trim').prism([...lip.map(([x, z]) => [-x, z] as const), ...[...lip].reverse()], 0.115, 0.14, 'trim').box(-0.5, 0.13, 2.1, 0.5, 0.17, 2.42);
  for (const k of [-1, 1]) {
    f.use('trim').box(Math.min(k * 0.9, k * 1.0), 0.13, -1.0, Math.max(k * 0.9, k * 1.0), 0.2, 0.9);
    f.quad([k * 0.86, 0.36, -2.1], [k * 1.0, 0.38, -1.96], [k * 1.0, 0.34, -1.82], [k * 0.9, 0.3, -1.84]);
    // Swan necks hold the wing from above.
    f.use('steel_dark').beam([k * 0.44, 0.95, 1.86], [k * 0.44, 1.245, 1.98], 0.025, 0.11).beam([k * 0.44, 1.245, 1.98], [k * 0.44, 1.24, 2.14], 0.025, 0.05);
    f.use('paint').box(k * 0.86 - 0.008, 1.07, 1.98, k * 0.86 + 0.008, 1.31, 2.4);
  }
  // The wing itself, cambered, with a thin lamp along its trailing edge.
  const wing = [[1.2, 2.02], [1.216, 2.12], [1.246, 2.25], [1.285, 2.37]] as const;
  f.use('piano');
  for (let i = 0; i + 1 < wing.length; i++) {
    const [y0, z0] = wing[i]!, [y1, z1] = wing[i + 1]!, thick = 0.022;
    f.quad([-0.86, y1, z1], [0.86, y1, z1], [0.86, y0, z0], [-0.86, y0, z0]).quad([-0.86, y0 - thick, z0], [0.86, y0 - thick, z0], [0.86, y1 - thick, z1], [-0.86, y1 - thick, z1]);
  }
  f.quad([-0.86, 1.178, 2.02], [0.86, 1.178, 2.02], [0.86, 1.2, 2.02], [-0.86, 1.2, 2.02]).quad([-0.86, 1.255, 2.37], [0.86, 1.255, 2.37], [0.86, 1.285, 2.37], [-0.86, 1.285, 2.37]);
  f.use('lamp_brake').box(-0.2, 1.262, 2.37, 0.2, 1.276, 2.376, 'f');
  return f.model('saloon').lod0;
}

/** Four round lamps in a black panel, twin pipes and fog lamps. */
function dressCoupe(body: BufferGeometry): BufferGeometry {
  const f = new Forge(), tail = new Skin(f, body, 1, 0.69, 0.87), nose = new Skin(f, body, -1, 0.3, 0.42);
  f.use('piano');
  tail.panel(0, 0.8, 0.69, 0.87, 0.006);
  for (const [x, r] of [[0.67, 0.078], [0.43, 0.078]] as const) {
    f.use('chrome');
    tail.round(x, 0.78, r, r + 0.008, 0.016);
    f.use('lamp_tail');
    tail.round(x, 0.78, r * 0.58, r * 0.94, 0.014);
    f.use('lamp_brake');
    tail.round(x, 0.78, 0, r * 0.5, 0.014);
  }
  for (const k of [-1, 1]) {
    for (const x of [0.52, 0.66]) {
      const pipe = Array.from({ length: 14 }, (_, i) => [k * x + Math.cos((i / 14) * Math.PI * 2) * 0.045, 0.3 + Math.sin((i / 14) * Math.PI * 2) * 0.045] as const);
      f.use('chrome').skin(pipe, 2.0, pipe, 2.3).use('trim').cap(pipe, 2.28, -1);
    }
  }
  f.use('accent_warm');
  nose.round(0.56, 0.36, 0, 0.05, 0.012);
  f.use('chrome');
  nose.round(0.56, 0.36, 0.05, 0.058, 0.014);
  return f.model('coupe').lod0;
}

/** The glasshouse has a second skin inside the doors, a parcel shelf, seats
 * and real gaps around the head restraints. Warp them with the shell. */
function cabin(id: CarId): BufferGeometry {
  const f = new Forge(), sport = id === 'kspec';
  const cushion = (x: number, z: number, w: number, depth: number): Outline => [
    [x - w * .78, z + depth], [x + w * .78, z + depth], [x + w, z + depth * .5], [x + w, z - depth * .5],
    [x + w * .78, z - depth], [x - w * .78, z - depth], [x - w, z - depth * .5], [x - w, z + depth * .5],
  ];
  f.use('cabin').box(-.78, .29, -.69, .78, .41, 1.48).box(-.74, .68, .92, .74, .83, 1.54);
  f.use('dash_soft').box(-.76, .51, -.86, .76, .78, -.46);
  f.use('ambient_strip').beam([-.72, .746, -.45], [.72, .746, -.45], .006);
  f.use('piano').box(-.14, .38, -.55, .14, .58, .65);
  for (const side of [-1, 1]) {
    const x = side * .366;
    f.use('cabin').box(side * .764 - .025, .39, -.58, side * .764 + .025, .84, 1.03);
    f.use('bolster').prism(cushion(x, .12, .257, .255), .41, .51, 'leather')
      .loft(cushion(x, .30, .237, .095), .48, cushion(x, .46, .215, .074), .955)
      .lid(cushion(x, .46, .215, .074), .955);
    for (const k of [-1, 1]) {
      const edge = x + k * .19;
      f.use('leather').beam([edge, .48, .18], [edge, .915, .345], .078, .12);
      f.use('chrome').beam([x + k * .071, .93, .466], [x + k * .071, 1.038, .48], .014);
      f.use('trim').beam([edge, .52, .40], [edge, .90, .535], .012);
    }
    const pad = cushion(x, .48, sport ? .144 : .121, .075);
    const crown = cushion(x, .49, .104, .061);
    f.use(sport ? 'piano' : 'bolster').loft(cushion(x, .47, .117, .064), sport ? .936 : .992, pad, 1.023)
      .loft(pad, 1.023, pad, 1.102).loft(pad, 1.102, crown, 1.132).lid(crown, 1.132);
    // Follow the inward sweep of the glass below the roof rail.
    const width = sport ? .046 : .029;
    f.use('trim').quad([side * .753, .83, .33 - width], [side * .753, .83, .33 + width],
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
  return f.model('inside').lod0;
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

/** Projector bezels and individual light guides follow the bumper curvature. */
function optics(body: BufferGeometry, id: CarId): BufferGeometry {
  const f = new Forge(), nose = new Skin(f, body, -1, .46, .57);
  const centers = id === 'kspec' ? [.545, .645, .745] : id === 'gt90' ? [.586, .713] : [.574, .732];
  for (const x of centers) {
    const r = id === 'interceptor' ? .047 : .036;
    f.use('trim');
    nose.round(x, .517, 0, r + .009, .004);
    f.use('chrome');
    nose.round(x, .517, r * .78, r, .009);
    f.use('lamp_head');
    nose.round(x, .517, 0, r * .68, .012);
  }
  if (id === 'gt90') {
    const tail = new Skin(f, body, 1, .75, .80);
    f.use('lamp_tail');
    for (let k = 0; k < 9; k++) tail.panel(.30 + k * .052, .323 + k * .052, .757, .79, .011);
  }
  return f.model('optics').lod0;
}

export function garage(kit: ReadonlyMap<string, Model>): Record<CarId, Shell> {
  const car = need(kit, 'gt90'), parts = [...car.parts.values()].flatMap((part) => part.geometry ?? []);
  const build = (id: CarId, rim: string, warp?: (p: Point) => Point, dress?: (body: BufferGeometry) => BufferGeometry): Shell => {
    const trimmed = join(car.lod0, cabin(id));
    const shaped = warp ? bend(trimmed, warp) : trimmed;
    const body = dress ? recoat(shaped, { lamp_tail: 'piano', lamp_brake: 'piano' }, y => y < 1) : shaped;
    const [opaque, glass] = glazing(join(dress ? join(body, dress(body)) : body, optics(body, id)));
    return [opaque, ...parts.map(g => recoat(g, { rim, steel: 'rotor' })), glass];
  };
  return {
    gt90: build('gt90', 'rim'),
    kspec: build('kspec', 'rim_white', saloon, dressSaloon),
    interceptor: build('interceptor', 'rim_gold', coupe, dressCoupe),
  };
}
