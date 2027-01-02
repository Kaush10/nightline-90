import type { Emitter } from './assets';

/** Floats per light: position + half width, colour + halo (negative adds a rain cone), road foot + facing. */
export const LIGHT_STRIDE = 12;
export const OMNI = -9;
/** From here down, one of a run of flashers: how far below is its place in the run, 0 to 1. */
export const FLASHER = -10;

export type Rgb = readonly [number, number, number];

/** How each kind of lamp shows up as a glow and in the wet road. */
export interface LightLook { readonly color: Rgb; readonly halo: number; readonly cone?: boolean; readonly width: number }
export const LIGHT_LOOKS: Readonly<Record<string, LightLook>> = {
  flare: { color: [26, 4.8, .55], halo: 23, width: 0 },
  /** One laid on the road by a work crew. */
  fusee: { color: [24, 3.2, .8], halo: 5.2, width: .3 },
  /** The red beacon on a chimney that steams. */
  steam: { color: [5.2, .28, .16], halo: 2.6, width: 0 },
  /** On a mast high over the road, to be seen from a long way off. */
  beacon: { color: [9, .3, .2], halo: 8, width: 0 },
  sodium: { color: [13, 6.2, 1.55], halo: 6.4, cone: true, width: 0.75 },
  led: { color: [7.7, 8.0, 8.1], halo: 4.6, cone: true, width: 0.6 },
  halogen: { color: [7.6, 6.9, 5.7], halo: 5.1, cone: true, width: 1 },
  emerald: { color: [1.2, 9, 3.6], halo: 5, cone: true, width: 0.9 },
  /** The strip fixtures of Lower Wacker, and the ones past the bend. */
  tube: { color: [9, 4.6, 1.4], halo: .9, width: .34 },
  tube_emerald: { color: [1.3, 7.6, 4.2], halo: .9, width: .34 },
  head: { color: [6.2, 7.3, 9.2], halo: 1.8, width: 0.16 },
  tail: { color: [6.5, 0.14, 0.09], halo: 1.12, width: 0.26 },
  /** Hot gas in the end of a pipe. Seen only from close by, where a glow is a sixth as bright, and narrow so the road hardly shows it. */
  exhaust: { color: [78, 17, 2.6], halo: .5, width: .009 },
  turn_l: { color: [6.4, 2.5, 0.16], halo: 0.95, width: 0.14 },
  turn_r: { color: [6.4, 2.5, 0.16], halo: 0.95, width: 0.14 },
  marker: { color: [3.4, 1.35, 0.12], halo: 0.42, width: 0.07 },
  white: { color: [7, 8, 9.5], halo: 2.6, width: 0.3 },
  red: { color: [6, 0.18, 0.12], halo: 2.2, width: 0.3 },
  blue: { color: [0.25, 0.9, 7], halo: 1.8, width: 0.3 },
  green: { color: [0.2, 5, 1.4], halo: 1.8, width: 0.3 },
  strobe: { color: [16, 17, 20], halo: 5, width: 0.5 },
  cyan: { color: [0.2, 2.6, 3.4], halo: 1.4, width: 0.5 },
  magenta: { color: [3.4, 0.2, 1.7], halo: 1.4, width: 0.5 },
  warm: { color: [2.6, 1.6, 0.8], halo: 1.8, width: 0.6 },
};

export interface Lamps { readonly data: Float32Array; readonly n: number }
export const enum L { Right, Up, Fwd, Kind, Width, Stride }
export const LAMP_KINDS = ['head', 'tail', 'turn_l', 'turn_r', 'marker', 'red', 'blue'] as const;

export function flatten(emitters: readonly Emitter[]): Lamps {
  const lamps = emitters.filter((e) => (LAMP_KINDS as readonly string[]).includes(e.kind));
  const data = new Float32Array(lamps.length * L.Stride);
  lamps.forEach((e, i) => data.set([e.right, e.up, e.fwd, LAMP_KINDS.indexOf(e.kind as (typeof LAMP_KINDS)[number]), 1 + (e.count - 1) * 0.35], i * L.Stride));
  return { data, n: lamps.length };
}

/** Write one light record. Shared by baked scenery and moving vehicles so both look alike. */
export function writeLight(
  out: Float32Array, i: number, x: number, y: number, z: number, footX: number, footY: number, footZ: number,
  width: number, r: number, g: number, b: number, halo: number, facing: number | null,
): void {
  const o = i * LIGHT_STRIDE;
  out[o] = x; out[o + 1] = y; out[o + 2] = z; out[o + 3] = width;
  out[o + 4] = r; out[o + 5] = g; out[o + 6] = b; out[o + 7] = halo;
  out[o + 8] = footX; out[o + 9] = footY; out[o + 10] = footZ; out[o + 11] = facing ?? OMNI;
}
