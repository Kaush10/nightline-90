import type { Model } from './assets';
import { Forge, type Outline } from './forge';

/*
 * The traffic that is built in code: coach, delivery truck and driverless hauler. Origin on the road under the
 * middle of the vehicle, nose along -z. Sizes match FLEET.
 */

/** Upright cross-section with cut corners at the top. */
const shell = (half: number, y0: number, y1: number, cut: number): Outline => [[-half, y0], [half, y0], [half, y1 - cut], [half - cut * 1.3, y1], [-half + cut * 1.3, y1], [-half, y1 - cut]];

/** The same panel on both flanks. */
const flanks = (f: Forge, x: number, y0: number, y1: number, z0: number, z1: number, topX = x) => {
  for (const k of [-1, 1]) f.quad([x * k, y0, z1], [x * k, y0, z0], [topX * k, y1, z0], [topX * k, y1, z1]);
};

const axles = (f: Forge, half: number, radius: number, at: readonly number[]) => {
  for (const z of at) {
    for (const k of [-1, 1]) {
      const [x0, x1] = k > 0 ? [half - 0.34, half] : [-half, -half + 0.34];
      f.use('rubber').drum(x0, x1, radius, z, radius, 14).use('rim').drum(k > 0 ? x1 : x0 - 0.02, k > 0 ? x1 + 0.02 : x0, radius, z, radius * 0.56, 10);
    }
  }
};

/** A number plate in a dark frame. */
const plate = (f: Forge, y: number, z: number) => {
  f.use('trim').box(-0.2, y - 0.11, z - 0.05, 0.2, y + 0.11, z + 0.012, 'f').use('plate').box(-0.17, y - 0.08, z, 0.17, y + 0.08, z + 0.02, 'f').use('trim');
  // Each letter is a left stroke, a right one and a crossbar, or two of the three.
  ['lrm', 'lr', 'lm', 'lrm', 'rm', 'lr'].forEach((strokes, i) => {
    const x = -0.13 + i * 0.044 + (i > 2 ? 0.02 : 0), at = z + 0.024;
    const bar = (x0: number, y0: number, x1: number, y1: number) => f.quad([x + x0, y + y0, at], [x + x1, y + y0, at], [x + x1, y + y1, at], [x + x0, y + y1, at]);
    if (strokes.includes('l')) bar(0, -0.045, 0.008, 0.045);
    if (strokes.includes('r')) bar(0.022, -0.045, 0.03, 0.045);
    if (strokes.includes('m')) bar(0, -0.004, 0.03, 0.004);
  });
};

/** Red and white tape across the back, `n` pieces of a quarter metre. */
const tape = (f: Forge, y: number, z: number, n = 8) => {
  for (let i = 0; i < n; i++) {
    const x = (i - n / 2) * 0.25;
    f.use(i % 2 ? 'hazard_white' : 'hazard_red').quad([x, y, z], [x + 0.25, y, z], [x + 0.25, y + 0.08, z], [x, y + 0.08, z]);
  }
};

/** Head, tail and signal lamps in mirrored pairs, as panels in dark housings and as lights. */
const lamps = (f: Forge, front: readonly [x: number, y: number, z: number], back: readonly [x: number, y: number, z: number], wide = 0.36) => {
  for (const k of [-1, 1]) {
    const [hx, hy, hz] = front, [tx, ty, tz] = back, turn = k < 0 ? 'turn_l' : 'turn_r';
    f.use('trim').box(k * hx - wide / 2 - 0.05, hy - 0.25, hz - 0.015, k * hx + wide / 2 + 0.05, hy + 0.14, hz + 0.05, 'k');
    f.box(k * tx - 0.15, ty - 0.35, tz - 0.05, k * tx + 0.15, ty + 0.37, tz + 0.015, 'f');
    f.use('lamp_head').box(k * hx - wide / 2, hy - 0.09, hz - 0.03, k * hx + wide / 2, hy + 0.09, hz, 'k').lamp('head', k * hx, hy, -hz + 0.05, 1);
    f.use('lamp_tail').box(k * tx - 0.11, ty - 0.3, tz, k * tx + 0.11, ty, tz + 0.03, 'f').lamp('tail', k * tx, ty - 0.15, -tz - 0.05, -1);
    f.use('lamp_brake').box(k * tx - 0.11, ty + 0.02, tz, k * tx + 0.11, ty + 0.16, tz + 0.03, 'f');
    f.use(`lamp_${turn}`).box(k * tx - 0.11, ty + 0.18, tz, k * tx + 0.11, ty + 0.32, tz + 0.03, 'f').lamp(turn, k * tx, ty + 0.25, -tz - 0.05, -1);
    f.box(k * hx - wide / 2, hy - 0.2, hz - 0.03, k * hx + wide / 2, hy - 0.11, hz, 'k');
  }
};

/** Lamps along the roof line, amber in front and red behind. */
const markers = (f: Forge, half: number, y: number, z0: number, rear: number) => {
  const z1 = rear + 0.02;
  for (const x of [-half + 0.12, -0.3, 0, 0.3, half - 0.12]) {
    f.use('lamp_marker').box(x - 0.05, y, z0, x + 0.05, y + 0.06, z0 + 0.08).use('lamp_tail').box(x - 0.05, y, z1 - 0.08, x + 0.05, y + 0.06, z1);
  }
  for (const x of [-half + 0.12, half - 0.12]) f.lamp('marker', x, y + 0.03, -z0).lamp('tail', x, y + 0.03, -z1, -1);
};

/** Night coach: a long lit saloon under a rounded roof. */
function coach(): Model {
  const f = new Forge(), half = 1.275, z0 = -6.3, z1 = 6.3;
  flanks(f.use('paint'), half, 0.34, 1.34, z0 + 0.35, z1);
  flanks(f.use('window_cabin'), half, 1.38, 2.52, z0 + 1.15, z1 - 0.5, half - 0.05);
  flanks(f.use('glass'), half, 1.38, 2.52, z0 + 0.45, z0 + 1.1, half - 0.05);
  flanks(f.use('paint'), half, 1.34, 1.38, z0 + 0.35, z1);
  flanks(f, half, 1.38, 2.52, z1 - 0.5, z1, half - 0.05);
  flanks(f, half - 0.05, 2.52, 2.92, z0 + 0.35, z1);
  flanks(f.use('accent_cyan'), half + 0.012, 1.12, 1.17, z0 + 0.5, z1 - 0.3);
  flanks(f.use('paint'), half - 0.05, 2.92, 3.2, z0 + 0.45, z1, half - 0.42);
  f.quad([-0.86, 3.2, z1], [0.86, 3.2, z1], [0.86, 3.2, z0 + 0.45], [-0.86, 3.2, z0 + 0.45]).use('trim').box(-0.75, 3.2, -1.6, 0.75, 3.3, 2.4, 'b').box(-half, 0.3, z0 + 0.4, half, 0.36, z1, 't');
  // Tall wraparound screen, destination board above it, bumper and lamps below.
  f.use('glass').quad([half - 0.06, 1.06, z0], [-half + 0.06, 1.06, z0], [-half + 0.12, 2.5, z0 + 0.3], [half - 0.12, 2.5, z0 + 0.3]);
  for (const k of [-1, 1]) f.quad([k * (half - 0.06), 1.06, z0], [k * half, 1.06, z0 + 0.45], [k * (half - 0.05), 2.52, z0 + 0.45], [k * (half - 0.12), 2.5, z0 + 0.3]);
  f.use('trim').quad([half - 0.12, 2.5, z0 + 0.3], [-half + 0.12, 2.5, z0 + 0.3], [-0.9, 3.18, z0 + 0.45], [0.9, 3.18, z0 + 0.45]);
  f.use('accent_warm').quad([0.72, 2.62, z0 + 0.3], [-0.72, 2.62, z0 + 0.3], [-0.72, 2.84, z0 + 0.34], [0.72, 2.84, z0 + 0.34]);
  f.use('paint').box(-half, 0.34, z0, half, 1.06, z0 + 0.45, 'kb').use('trim').box(-0.8, 0.42, z0 - 0.02, 0.8, 0.62, z0, 'k');
  // Tail: engine grille, small screen.
  f.use('paint').quad([-half, 0.34, z1], [half, 0.34, z1], [half - 0.05, 2.92, z1], [-half + 0.05, 2.92, z1]).quad([-half + 0.05, 2.92, z1], [half - 0.05, 2.92, z1], [0.86, 3.2, z1], [-0.86, 3.2, z1]);
  f.use('trim').box(-0.8, 0.6, z1, 0.8, 1.3, z1 + 0.02, 'f').box(-half + 0.04, 0.36, z1, half - 0.04, 0.54, z1 + 0.07, 'f').box(-1.0, 1.65, z1, 1.0, 2.55, z1 + 0.012, 'f');
  f.use('glass').box(-0.95, 1.7, z1, 0.95, 2.5, z1 + 0.02, 'f').use('steel_dark');
  for (let y = 0.68; y < 1.26; y += 0.1) f.box(-0.76, y, z1, 0.76, y + 0.035, z1 + 0.045, 'f');
  plate(f, 1.47, z1);
  axles(f, half - 0.02, 0.5, [-3.75, 3.1, 4.4]);
  lamps(f, [0.92, 0.82, z0], [1.05, 1.2, z1]);
  markers(f, 0.92, 3.18, z0 + 0.45, z1);
  return f.model('coach');
}

/** Short-nosed cab in front of a tall square box with a lit fascia. */
function box(): Model {
  const f = new Forge(), half = 1.2, z0 = -4.1, z1 = 4.1, front = -2.05;
  f.use('trailer').box(-half, 0.95, front, half, 3.46, z1, 'b');
  f.use('steel_dark').box(-half - 0.02, 0.86, front - 0.02, half + 0.02, 0.97, z1 + 0.02, 't').box(-0.42, 0.45, z0 + 0.6, 0.42, 0.86, z1 - 0.2, 't');
  for (const y of [1.55, 2.15, 2.75]) f.use('trim').box(-half + 0.14, y, z1, half - 0.14, y + 0.03, z1 + 0.012, 'f');
  f.use('steel').box(-0.22, 1.02, z1, 0.22, 1.1, z1 + 0.05, 'f').use('steel_dark').box(-half + 0.1, 0.5, z1 - 0.1, half - 0.1, 0.62, z1 + 0.06);
  flanks(f.use('accent_magenta'), half + 0.014, 3.2, 3.28, front + 0.2, z1 - 0.2);
  flanks(f.use('paint_dark'), half + 0.01, 1.35, 1.95, front + 0.4, z1 - 0.8);
  // Cab: bonnet, raked screen, roof running up to a wind deflector.
  const w = 1.02;
  f.use('paint').box(-w, 0.42, z0, w, 1.22, z0 + 0.85, 'kb').box(-w, 0.42, z0 + 0.85, w, 1.42, front, 'kbf');
  f.quad([w, 1.22, z0 + 0.85], [-w, 1.22, z0 + 0.85], [-w, 1.42, z0 + 0.95], [w, 1.42, z0 + 0.95]);
  f.use('glass').quad([w - 0.06, 1.42, z0 + 0.95], [-w + 0.06, 1.42, z0 + 0.95], [-w + 0.14, 2.2, z0 + 1.35], [w - 0.14, 2.2, z0 + 1.35]);
  flanks(f, w, 1.44, 2.16, z0 + 1.15, front - 0.15, w - 0.1);
  flanks(f.use('paint'), w, 1.42, 1.46, z0 + 0.95, front);
  f.quad([w - 0.1, 2.2, z0 + 1.35], [-w + 0.1, 2.2, z0 + 1.35], [-w + 0.05, 2.95, front], [w - 0.05, 2.95, front]);
  flanks(f, w - 0.1, 2.16, 2.9, front - 0.1, front, w - 0.1);
  f.use('trim').box(-0.62, 0.62, z0 - 0.02, 0.62, 1.06, z0, 'k').box(-w - 0.03, 0.4, z0 - 0.06, w + 0.03, 0.56, z0 + 0.1);
  for (const k of [-1, 1]) f.box(k * 1.3 - 0.06, 1.5, z0 + 0.98, k * 1.3 + 0.06, 1.86, z0 + 1.1);
  axles(f, half - 0.08, 0.44, [-2.95, 2.35]);
  lamps(f, [0.8, 0.88, z0], [1.04, 0.8, z1 + 0.06], 0.3);
  tape(f, 0.885, z1 + 0.03);
  plate(f, 0.72, z1 + 0.06);
  markers(f, half, 3.42, front, z1);
  return f.model('box');
}

/** Driverless hauler: no cab, a wedge of sensors for a nose and one smooth body lit along its skirts. */
function hauler(): Model {
  const f = new Forge(), half = 1.3, z0 = -8.7, z1 = 8.7;
  const nose = shell(1.02, 0.42, 1.28, 0.12), brow = shell(1.24, 0.3, 2.75, 0.3), shoulder = shell(half, 0.3, 3.8, 0.34);
  f.use('paint').cap(nose, z0, 1).skin(nose, z0, brow, z0 + 1.5).skin(brow, z0 + 1.5, shoulder, z0 + 3.1);
  f.use('trailer').skin(shoulder, z0 + 3.25, shoulder, z1).cap(shoulder, z1, -1).use('trim').skin(shell(half - 0.06, 0.34, 3.74, 0.34), z0 + 3.1, shell(half - 0.06, 0.34, 3.74, 0.34), z0 + 3.25);
  // Sensor visor across the nose, light bar under it, lidar on the roof.
  f.use('glass').quad([1.06, 1.34, z0 + 0.03], [-1.06, 1.34, z0 + 0.03], [-1.14, 2.0, z0 + 0.72], [1.14, 2.0, z0 + 0.72]);
  f.use('accent_cyan').box(-0.98, 1.14, z0 - 0.03, 0.98, 1.2, z0, 'k').box(-0.16, 3.96, -5.7, 0.16, 4.02, -5.4).use('trim').box(-0.3, 3.78, -5.85, 0.3, 3.96, -5.25, 'b');
  flanks(f.use('accent_cyan'), half + 0.012, 0.52, 0.58, z0 + 3.3, z1 - 0.1);
  flanks(f.use('paint_dark'), half + 0.008, 0.3, 0.5, z0 + 3.3, z1 - 0.1);
  for (let k = 0; k < 5; k++) flanks(f, half + 0.01, 0.7, 3.4, z0 + 5.1 + k * 2.35, z0 + 5.16 + k * 2.35);
  // Twin doors with a rubber gasket, recessed catches and a conspicuity strip.
  f.use('trim').box(-1.1, .75, z1, 1.1, 3.35, z1 + .015, 'f');
  f.use('lamp_tail').box(-.9, 3.42, z1, .9, 3.48, z1 + .03, 'f');
  for (const k of [-1, 1]) {
    const x = k * .53, lock = k * .21;
    f.use('steel_dark').box(x - .516, .8, z1 + .015, x + .516, 3.3, z1 + .032, 'f');
    f.use('steel').beam([lock, .81, z1 + .06], [lock, 3.3, z1 + .06], .04)
      .box(k * .36 - .17, 1.22, z1 + .07, k * .36 + .17, 1.28, z1 + .11, 'f');
    for (const y of [1.45, 2.28, 3.15]) f.box(k * 1.02 - .11, y, z1 + .03, k * 1.02 + .11, y + .075, z1 + .07, 'f');
  }
  tape(f, .62, z1 + .03);
  plate(f, .47, z1);
  axles(f, half - 0.04, 0.5, [-6.6, -5.45, 5.2, 6.4]);
  lamps(f, [0.72, 0.86, z0], [1.13, 0.98, z1], 0.44);
  markers(f, half - 0.5, 3.78, z0 + 3.3, z1);
  return f.model('hauler');
}

export const fleetKit = (): ReadonlyMap<string, Model> => new Map([coach(), box(), hauler()].map((model) => [model.name, model]));

/** Distances to front and rearmost axles, then half-track at the tread centre. */
export const CONTACTS = {
  sedan: [1.50, 1.35, .79], ev: [1.46, 1.44, .81], coupe: [1.30, 1.32, .80],
  suv: [1.42, 1.42, .84], pickup: [1.95, 1.72, .87], van: [2.72, 1.75, 1.03],
  semi: [9.62, 8.80, 1.115], coach: [3.75, 4.40, 1.085], box: [2.95, 2.35, .95], hauler: [6.6, 6.4, 1.09], patrol: [1.42, 1.42, .84], rival: [1.40, 1.36, .84],
} as const;

/** What turns the SUV into a patrol car: a bar of red and blue across the roof, and two more lamps in the back window. */
export function lightBar(): Model {
  const f = new Forge();
  f.use('trim').box(-.6, 1.68, .12, .6, 1.75, .42).box(-.03, 1.75, .14, .03, 1.87, .4, 'b');
  for (const k of [-1, 1]) {
    f.use(k < 0 ? 'beacon_red' : 'beacon_blue');
    for (const x of [.05, .34]) f.box(Math.min(k * x, k * (x + .27)), 1.75, .14, Math.max(k * x, k * (x + .27)), 1.87, .4, 'b').lamp(k < 0 ? 'red' : 'blue', k * (x + .13), 1.82, -.27);
    f.box(k * .42 - .13, 1.5, 2.02, k * .42 + .13, 1.56, 2.06);
  }
  return f.model('light bar');
}

/** The lamp on top of a barrel. */
export const barrelLamp = (): Model => new Forge().use('trim').box(-.06, .98, -.03, .06, 1.03, .03).use('lamp_marker').box(-.09, 1.03, -.035, .09, 1.17, .035, 'b').model('barrel lamp');

/** Close-range fittings sit in the same batch as the sleeper and trailer. */
export function trailerTrim(): Model {
  const f = new Forge();
  for (const k of [-1, 1]) {
    const x = k * 1.318;
    // Rub rails, post shoes, recessed load locks, reflectors and service steps.
    for (const h of [1.32, 3.938]) {
      f.use('steel').beam([x, h, -5.35], [x, h, 10.68], .035, .047);
      f.use('steel_dark').beam([x, h - .034, -5.35], [x, h - .034, 10.68], .032, .021);
    }
    for (let j = 1; j < 36; j++) {
      const z = 10.68 - 16.04 * j / 36;
      f.use('steel_dark').beam([x, 1.34, z], [x, 1.41, z], .014, .048);
      if (j % 6 === 0) f.use('lamp_marker').beam([x, 1.19, z - .058], [x, 1.19, z + .058], .029, .037);
    }
    for (const z of [-5.32, 10.64]) f.use('steel').beam([x, 1.175, z], [x, 4.014, z], .048, .09);
    for (const z of [-8.65, -7.19]) {
      const band = (s: number) => Array.from({ length: 20 }, (_, i) => [k * .9 + s * Math.cos(i * Math.PI / 10), .66 + s * Math.sin(i * Math.PI / 10)] as const);
      f.use('steel_dark').skin(band(.312), z - .044, band(.312), z + .044);
    }
    f.use('steel_dark').beam([k * 1.22, .88, -8.48], [k * 1.22, 1.96, -8.48], .039);
    for (const y of [.5, .8]) for (let j = 0; j < 8; j++) {
      const z = -8.51 + j * .085;
      f.use('steel').beam([k * 1.19, y + .043, z], [k * 1.254, y + .043, z], .033, .008);
    }
    for (const z of [-9.62, -5.16, -3.84, 7.55, 8.8]) {
      const x = k * (z < -9 ? 1.206 : 1.257);
      f.use('steel_dark').drum(x - .022, x + .022, .51, z, .15);
      f.use('chrome').drum(x - .05, x + .05, .51, z, .096);
      for (let j = 0; j < 10; j++) {
        const a = j * Math.PI / 5;
        f.use('trim').drum(x - .012, x + .012, .51 + .215 * Math.cos(a), z + .215 * Math.sin(a), .035, 6);
      }
    }
    f.use('trim').box(k * .93 - .318, .135, 9.55, k * .93 + .318, 1.07, 9.579);
    f.use('steel').beam([k * .63, .908, 9.58], [k * 1.23, .908, 9.58], .042);
    for (const y of [1.51, 2.11, 2.71, 3.31, 3.76]) {
      f.use('steel_dark').beam([k * 1.173, y, 10.743], [k * 1.173, y + .115, 10.743], .044);
      f.use('steel').beam([k * .998, y + .03, 10.74], [k * 1.17, y + .03, 10.74], .047);
    }
  }
  f.use('trim').box(-.017, 1.314, 10.697, .017, 3.9, 10.731);
  return f.model('trailer fittings');
}
