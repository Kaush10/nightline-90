import { type CarId, CARS } from '../sim/cars';

/** Everything the garage sells, with what each piece looks like. Cars are priced where they are tuned, in cars.ts. */
export interface Ware { readonly name: string; readonly price: number; readonly level: number }
type Rgb = readonly [r: number, g: number, b: number];

/** How paint takes the light. The order is the number the shader reads. */
export const FINISHES = ['gloss', 'flake', 'matte', 'mirror', 'shift', 'pearl', 'candy', 'steel'] as const;
export type Finish = (typeof FINISHES)[number];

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
} as const satisfies Record<string, Ware & { css: string; color: Rgb; finish: Finish }>;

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
