import { type CarId, CARS } from '../sim/cars';
import type { RivalId } from '../sim/rivals';

/** Everything the garage sells, with what each piece looks like. Cars are priced where they are tuned, in cars.ts. */
export interface Ware {
  readonly name: string;
  readonly price: number;
  readonly level: number;
  /** Never for sale: it comes off this rival. */
  readonly prize?: RivalId;
}
type Rgb = readonly [r: number, g: number, b: number];

/** How paint takes the light. The order is the number the shader reads. */
export const FINISHES = ['gloss', 'flake', 'matte', 'mirror', 'shift', 'pearl', 'candy', 'steel'] as const;
export type Finish = (typeof FINISHES)[number];
/** Second colour of the paintwork, then the pattern: 0 none, 1 roof and slashes, 2 twin stripes, 3 a wedge rising along the flank. */
export type Livery = readonly [r: number, g: number, b: number, pattern: number];
interface Coat extends Ware { readonly css: string; readonly color: Rgb; readonly finish: Finish; readonly livery?: Livery }
const prize = <R extends RivalId>(rival: R) => ({ price: 0, level: 1, prize: rival });

/** `factory` is whatever colour and livery the car left the line in. */
export const PAINTS = {
  factory: { name: 'Factory', price: 0, level: 1, css: '', color: [0, 0, 0], finish: 'gloss' },
  graphite: { name: 'Graphite', price: 0, level: 1, css: '#4a5058', color: [.034, .039, .048], finish: 'gloss' },
  lake: { name: 'Lake blue', price: 400, level: 1, css: '#1d5a96', color: [.018, .085, .22], finish: 'gloss' },
  ember: { name: 'Ember red', price: 400, level: 1, css: '#b3231e', color: [.40, .020, .016], finish: 'candy' },
  pearl: { name: 'Pearl', price: 700, level: 2, css: '#e4e6e4', color: [.68, .69, .68], finish: 'pearl' },
  sodium: { name: 'Sodium gold', price: 1200, level: 3, css: '#e59a2a', color: [.60, .25, .02], finish: 'flake' },
  violet: { name: 'Ultraviolet', price: 1500, level: 4, css: '#6a35d8', color: [.12, .025, .46], finish: 'flake' },
  blackout: { name: 'Blackout', price: 1800, level: 5, css: '#17181b', color: [.016, .017, .019], finish: 'matte' },
  wacker: { name: 'Wacker green', price: 2200, level: 6, css: '#1d9a5b', color: [.012, .24, .085], finish: 'flake' },
  mercury: { name: 'Mercury', price: 4500, level: 9, css: '#aeb9c4', color: [.62, .66, .72], finish: 'mirror' },
  slick: { name: 'Oil slick', price: 7500, level: 12, css: '#7d3fb0', color: [.16, .05, .26], finish: 'shift' },
  // What the rivals drive around in, named after them.
  exactchange: { ...prize('exactchange'), name: 'Exact Change', css: 'linear-gradient(90deg,#9a5a24 38%,#dfe3e6 38% 62%,#9a5a24 62%)', color: [.30, .105, .022], finish: 'flake', livery: [.66, .68, .70, 2] },
  redeye: { ...prize('redeye'), name: 'Red-Eye', css: 'linear-gradient(160deg,#16233f 56%,#e0141e 56%)', color: [.010, .020, .062], finish: 'candy', livery: [.66, .008, .014, 3] },
  rushhour: { ...prize('rushhour'), name: 'Rush Hour', css: 'linear-gradient(90deg,#6d675c 38%,#e8761c 38% 62%,#6d675c 62%)', color: [.135, .122, .098], finish: 'matte', livery: [.72, .18, .008, 2] },
  corkscrew: { ...prize('corkscrew'), name: 'Corkscrew', css: 'linear-gradient(115deg,#38d39a 60%,#0d1110 60%)', color: [.030, .50, .27], finish: 'candy', livery: [.010, .012, .012, 1] },
  thirdrail: { ...prize('thirdrail'), name: 'Third Rail', css: 'linear-gradient(160deg,#4a2bb8 56%,#ffd21c 56%)', color: [.060, .022, .30], finish: 'shift', livery: [.86, .52, .006, 3] },
  nosignal: { ...prize('nosignal'), name: 'No Signal', css: 'linear-gradient(115deg,#1a1d21 60%,#16b6d6 60%)', color: [.017, .019, .023], finish: 'matte', livery: [.008, .40, .56, 1] },
  whitecap: { ...prize('whitecap'), name: 'Whitecap', css: 'linear-gradient(160deg,#eef3f5 56%,#0c6f86 56%)', color: [.68, .71, .73], finish: 'pearl', livery: [.004, .13, .19, 3] },
  lastexit: { ...prize('lastexit'), name: 'Last Exit', css: 'linear-gradient(90deg,#b9c0c9 38%,#ff2f8e 38% 62%,#b9c0c9 62%)', color: [.56, .59, .64], finish: 'mirror', livery: [.78, .012, .24, 2] },
} as const satisfies Record<string, Coat>;
export const coatOf = (paint: Paint): Coat => PAINTS[paint];

/** Wheel sets. The designs are drawn in garage.ts. */
export const WHEELS = {
  factory: { name: 'Factory', price: 0, level: 1 },
  split: { name: 'Split five', price: 300, level: 1 },
  sixer: { name: 'White six', price: 300, level: 1 },
  turbine: { name: 'Gold turbine', price: 900, level: 3 },
  mesh: { name: 'Chrome mesh', price: 1600, level: 5 },
  disc: { name: 'Aero disc', price: 2400, level: 7 },
  halo: { name: 'Halo', price: 5000, level: 10 },
} as const satisfies Record<string, Ware>;

/** Light thrown on the road from under the sills. */
export const GLOWS = {
  none: { name: 'None', price: 0, level: 1, css: '', color: [0, 0, 0] },
  magenta: { name: 'Magenta', price: 500, level: 2, css: '#ff3d9a', color: [1, .05, .46] },
  cyan: { name: 'Cyan', price: 500, level: 2, css: '#3de0ff', color: [.05, .72, 1] },
  amber: { name: 'Amber', price: 500, level: 2, css: '#ffb03d', color: [1, .42, .05] },
  violet: { name: 'Violet', price: 900, level: 4, css: '#8f5bff', color: [.36, .12, 1] },
  emerald: { name: 'Emerald', price: 900, level: 4, css: '#39e08a', color: [.06, 1, .38] },
  /** Runs round the colours. The stage works out the shade. */
  spectrum: { name: 'Spectrum', price: 5000, level: 10, css: 'conic-gradient(#ff3d9a,#ffb03d,#39e08a,#3de0ff,#8f5bff,#ff3d9a)', color: [1, 1, 1] },
  exactchange: { ...prize('exactchange'), name: 'Exact Change', css: '#ffa63a', color: [1, .36, .03] },
  redeye: { ...prize('redeye'), name: 'Red-Eye', css: '#ff2b33', color: [1, .02, .035] },
  rushhour: { ...prize('rushhour'), name: 'Rush Hour', css: '#ff6a1a', color: [1, .15, .008] },
  corkscrew: { ...prize('corkscrew'), name: 'Corkscrew', css: '#5dffc0', color: [.10, 1, .52] },
  thirdrail: { ...prize('thirdrail'), name: 'Third Rail', css: '#ffd640', color: [1, .62, .05] },
  nosignal: { ...prize('nosignal'), name: 'No Signal', css: '#22b8dc', color: [.015, .46, .78] },
  whitecap: { ...prize('whitecap'), name: 'Whitecap', css: '#c9ecff', color: [.55, .82, 1] },
  lastexit: { ...prize('lastexit'), name: 'Last Exit', css: '#ff52b0', color: [1, .08, .42] },
} as const satisfies Record<string, Ware & { css: string; color: Rgb }>;

/** The neon strip round the cabin. It colours the instruments and the menus too. */
export const ACCENTS = {
  magenta: { name: 'Magenta', price: 0, level: 1, css: '#ff3d9a', glow: [5.4, .34, 2.5] },
  cyan: { name: 'Cyan', price: 300, level: 1, css: '#3de0ff', glow: [.28, 3.9, 5.0] },
  amber: { name: 'Amber', price: 300, level: 1, css: '#ffb03d', glow: [5.2, 2.2, .24] },
  ice: { name: 'Ice', price: 600, level: 3, css: '#dbe9ff', glow: [2.9, 3.3, 4.2] },
  emerald: { name: 'Emerald', price: 900, level: 5, css: '#4df0a0', glow: [.3, 4.8, 1.9] },
  crimson: { name: 'Crimson', price: 900, level: 5, css: '#ff4b4b', glow: [5.6, .42, .34] },
} as const satisfies Record<string, Ware & { css: string; glow: Rgb }>;

export type Paint = keyof typeof PAINTS;
export type Wheels = keyof typeof WHEELS;
export type Glow = keyof typeof GLOWS;
export type Accent = keyof typeof ACCENTS;

/** What the car on the road is wearing. */
export interface Style { car: CarId; paint: Paint; wheels: Wheels; glow: Glow; accent: Accent }

export const SHELVES = {
  car: Object.fromEntries(CARS.map((c) => [c.id, c])) as Record<CarId, (typeof CARS)[number]>,
  paint: PAINTS, wheels: WHEELS, glow: GLOWS, accent: ACCENTS,
};
export type Shelf = keyof typeof SHELVES;
export const isShelfItem = <S extends Shelf>(shelf: S, id: unknown): id is Style[S] => typeof id === 'string' && Object.hasOwn(SHELVES[shelf], id);
export const wareOf = <S extends Shelf>(shelf: S, id: Style[S]): Ware => (SHELVES[shelf] as Record<Style[S], Ware>)[id];
