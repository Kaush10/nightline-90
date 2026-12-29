import type { Model } from './assets';
import { Forge, round } from './forge';

/** Paired tied arches, suspended walkway, and a continuous strip of light under the handrail. */
function footbridge(bow: boolean): Model {
  const f = new Forge();
  for (const z of [-2.2, 2.2]) {
    const arch = (x: number) => 7.4 + (bow ? 9 + x * .16 : 13) * (1 - (x / 36) ** 2);
    for (let x = -36; x < 36; x += 3) {
      const y = arch(x), h = arch(x + 3);
      f.use('hazard_white').beam([x, y, z], [x + 3, h, z], 0.7, 0.9);
      f.use(bow ? 'accent_warm' : 'accent_cyan').beam([x, y - 0.46, z], [x + 3, h - 0.46, z], 0.16);
      if (x > -36) {
        const foot = bow ? x + (x % 6 ? 3 : -3) : x;
        f.use('steel').beam([foot, 7.1, z], [x, y, z], .12);
        f.beam([x, 7.1, z], [x, 8.4, z], .09);
        if (x % 6 === 0 && z > 0) f.beam([x, y, z], [x, y, -z], .36);
      }
    }
    f.use('steel_dark').box(-37, 6.4, z - .25, 37, 7.2, z + .25);
    f.use('accent_warm').beam([-36, 8.4, z], [36, 8.4, z], .15);
  }
  for (const x of [-34, 34]) f.use('concrete').box(x - 1, -9, -2.4, x + 1, 6.5, 2.4);
  for (let x = -30; x <= 30; x += 6) f.lamp(bow ? 'warm' : 'cyan', x, 8, -2.3);
  return f.use('concrete').box(-37, 6.6, -2.2, 37, 7, 2.2).model(bow ? 'lake_bow' : 'lake_arch');
}

/** Double amber reflector set on the outside of Oak Street's reversing bends. */
function marker(direction: number): Model {
  const f = new Forge().use('steel').box(-.07, 0, -.07, .07, 2, .07);
  f.use('trim').box(-.74, 1.28, -.08, .74, 2.8, .08);
  for (const x of [-.52, .06]) {
    const point = (x + .42) * direction;
    f.use('accent_warm').beam([x * direction, 1.48, .12], [point, 2.04, .12], .1, .19)
      .beam([point, 2.04, .12], [x * direction, 2.6, .12], .1, .19);
  }
  return f.model(direction > 0 ? 'curve_right' : 'curve_left');
}

/** A through truss. Segments bend between consecutive road frames. */
function truss(): Model {
  const f = new Forge();
  for (const x of [-25, 25]) {
    f.use('truss_steel').beam([x, -2, 0], [x, -2, -32], 2, 3)
      .beam([x, 15, 0], [x, 15, -32], 1, 1.4).beam([x, -2, 0], [x, 15, 0], 1.1)
      .beam([x, 0, 0], [x, 15, -16], .82).beam([x, 15, -16], [x, 0, -32], .82);
    // Gussets, lower chord and the triangular knee of each portal.
    const knee = x * .76;
    f.beam([x, 8.5, 0], [knee, 15, 0], .72);
    f.beam([x, 9.2, 0], [x, 15, -6], .46);
    f.box(x - .75, 12.8, -.84, x + .75, 15.8, .84);
    f.beam([x, 7.5, 0], [x, 7.5, -32], .38);
    // Rolled flanges, splice plates and fasteners on the inside face.
    const inside = x - Math.sign(x) * .62;
    for (const z of [-.56, .56]) f.use('truss_steel').beam([x, 0, z], [x, 15, z], 1.4, .105);
    for (const y of [14.3, 15.72]) f.beam([x, y, 0], [x, y, -32], 1.48, .12);
    for (const z of [0, -16]) {
      const y = z ? 15 : 1.62;
      f.use('truss_steel').quad([inside, y - 1.65, z - 1.5], [inside, y - 1.65, z + 1.5],
        [inside, y + 1.02, z + .6], [inside, y + 1.02, z - .6]);
      for (let i = -2; i <= 2; i++) f.use('steel').box(inside - .063, y - 1.36, z + i * .44, inside + .063, y - 1.24, z + i * .44 + .12);
    }
    // Flanges, stiffeners and a suspended maintenance walk inside the chord.
    for (const y of [7.3, 7.7]) f.use('truss_steel').beam([x, y, 0], [x, y, -32], .82, .085);
    // Marker lamps along the walk, far enough apart to pass one by one.
    for (let z = -4; z > -32; z -= 8) f.use('accent_warm').box(inside - .05, 1.36, z - .5, inside + .05, 1.5, z + .5);
    for (let z = 0; z > -32; z -= 4) {
      f.use('truss_steel').beam([inside, -.6, z], [inside, 1.45, z], .11);
      f.box(x - 1.09, -3.45, z - .07, x + 1.09, -.54, z + .07, 'tb');
    }
    f.use('steel_rust').beam([x, .6, 0], [x, .6, -32], .12);
    // Edge lighting catches the gussets along the maintenance walk.
    f.lamp('warm', x, 12, 1);
  }
  f.use('truss_steel').beam([-25, 15, 0], [25, 15, 0], .93)
    .beam([-25, 15, 0], [25, 15, -32], .44).beam([25, 15, 0], [-25, 15, -32], .44);
  f.beam([-22, 12.8, 0], [22, 12.8, 0], .54);
  for (let x = -20; x < 20; x += 4) {
    const y = x % 8 ? 15 : 12.8;
    f.beam([x, y, 0], [x + 4, 27.8 - y, 0], .24);
  }
  for (const y of [12.53, 13.06]) f.use('steel').beam([-22, y, 0], [22, y, 0], .9, .10);
  for (const x of [-15, 15]) {
    f.use('trim').box(x - 1.86, 12.13, -.57, x + 1.86, 12.62, .57);
    for (const k of [-1, 0, 1]) f.use('lamp_sodium').box(x + k - .42, 12.05, -.42, x + k + .42, 12.13, .42, 't');
    f.lamp('sodium', x, 12, 0);
  }
  return f.model('sky_truss', 32);
}

/** Twin pylons over a straight deck, with two fans of stays on each side. */
function pylon(): Model {
  const f = new Forge();
  for (const side of [-1, 1]) {
    const x = side * 26;
    f.use('pylon_concrete').beam([x, -64, 0], [x, 122, 0], 5.5, 7).beam([x, 22, 0], [0, 65, 0], 3);
    for (const face of [-1, 1]) {
      f.use('accent_cyan').beam([x, 4, face * 3.6], [x, 122, face * 3.6], .55);
      for (let i = 1; i <= 12; i++) {
        const z = face * i * 19;
        f.use(i % 3 ? 'hazard_white' : 'accent_warm').beam([x, 50 + i * 5.8, face * 3], [x, -1, z], .34);
        f.lamp('warm', x, 2, -z);
      }
    }
    f.use('lamp_red').box(x - 1, 122, -1, x + 1, 124, 1).lamp('beacon', x, 124, 0);
  }
  return f.use('pylon_concrete').beam([-26, 86, 0], [26, 86, 0], 5).model('sky_pylon');
}

function crane(): Model {
  const f = new Forge();
  for (const z of [-11, 11]) {
    f.use('crane_steel').beam([-13, 0, z], [-6, 48, z], 3).beam([13, 0, z], [6, 48, z], 3);
    f.beam([-11, 9, z], [9, 38, z], 1.5).beam([11, 9, z], [-9, 38, z], 1.5);
    f.beam([-64, 46, z], [33, 46, z], 2.4).beam([0, 46, z], [0, 78, z], 2.5);
    for (const x of [-63, -36, 31]) f.use('steel').beam([x, 47, z], [0, 77, z], .65);
    // Lattice boom with a machinery house and a suspended spreader.
    f.use('crane_steel').beam([-64, 50, z], [33, 50, z], .65);
    for (let x = -64; x < 32; x += 6) {
      const y = (x + 64) % 12 === 0 ? 46 : 50;
      f.beam([x, y, z], [x + 6, 96 - y, z], .55);
    }
    f.use('lamp_red').box(-64, 50, z - .4, -63, 51, z + .4);
    f.use('accent_warm').beam([-64, 44.5, z], [33, 44.5, z], .3);
    for (const x of [-63, -40, -17, 6, 30]) f.lamp('sodium', x, 45, -z);
    f.lamp('beacon', 0, 78, -z);
  }
  f.use('steel_dark').box(14, 50, -9, 31, 57, 9);
  f.use('window_cabin').box(13.8, 52, -9.1, 22, 53.5, 9.1);
  f.use('steel_dark');
  for (let x = -62; x < 32; x += 8) f.use('steel_dark').beam([x, 46, -11], [x, 46, 11], 1.4);
  for (const z of [-8, 8]) f.beam([-38, 46, z], [-38, 19, z], .34);
  return f.use('crane_steel').box(-40, 15, -9, -36, 19, 9).use('window_cabin').box(-17, 42, -3, -10, 45, 3).model('cargo_crane');
}

function refinery(): Model {
  const f = new Forge();
  for (const z of [-18, 18]) {
    f.use('steel_dark').box(-13, 0, z - 12, 14, 15, z + 12);
    for (let y = 15; y < 46; y += 6) {
      f.use('steel').box(-12, y, z - 11, 12, y + 1, z + 11);
      for (const x of [-10, 0, 10]) {
        for (const end of [-11.3, 10.8]) f.use('accent_warm').box(x + .6, y + .1, z + end, x + 1.5, y + .6, z + end + .5);
        f.lamp('warm', x, y, -z);
      }
    }
    for (const x of [-9, 0, 9]) {
      const top = 59 + x + z * .35;
      const radius = 1.9 + (x + 9) * .064;
      f.use('stack_steel').prism(round(radius, 12, x, z), 15, top);
      for (let y = 23; y < top - 3; y += 9) f.use('steel_dark').prism(round(radius + .65, 12, x, z), y, y + .55);
      f.use('steel').beam([x + radius, 14, z], [x + radius, top, z], .36);
      f.use('steel').beam([x, top, z], [x, top, z * .55], .85)
        .beam([x, top, z * .55], [x, 15, z * .55], .85);
      f.use('accent_warm').prism(round(3, 9, x, z), top - 2, top - 1.6);
    }
    f.lamp('steam', 0, 60 + z * .35, -z);
  }
  f.use('stack_steel').loft(round(2.15, 12), 0, round(1.53, 12), 92);
  for (const x of [-3, 3]) {
    f.use('stack_steel').beam([x, 12, -2], [x * .64, 89, -2], .53);
    for (let y = 34; y < 86; y += 9) f.beam([x, y, -2], [-x, y + 9, -2], .25);
  }
  for (let y = 50; y < 90; y += 10) f.use('hazard_white').prism(round(2.1, 12), y, y + 4);
  for (const y of [39, 66, 85]) {
    f.use('steel_dark').prism(round(4.4, 16), y, y + .32);
    f.use('steel').loft(round(4.35, 16), y + 1.2, round(4.35, 16), y + 1.35);
    for (const x of [-4.3, 4.3]) {
      f.use('steel').beam([x, y, 0], [x, y + 1.35, 0], .13);
      f.use('lamp_sodium').box(x - .4, y + 1.35, -.4, x + .4, y + 1.8, .4).lamp('warm', x, y + 1.6, 0);
    }
  }
  // Tongues swell off the tip, then thin out as they lean into the wind.
  for (const [z, reach, lean] of [[-.6, 13, 5], [.1, 18, 8], [.7, 10, 3]] as const) {
    const ring = (t: number) => round(.12 + 6.1 * t ** .55 * (1 - t) ** 1.25, 10, lean * t * t, z + z * 2.4 * t);
    for (let i = 0; i < 6; i++) f.use('flare').loft(ring(i / 6), 91.5 + reach * i / 6, ring((i + 1) / 6), 91.5 + reach * (i + 1) / 6);
  }
  return f.lamp('flare', 1, 98, 0).model('refinery');
}

/** Stepped limestone armour and a cut-stone cap below the lakeside rail. */
function revetment(): Model {
  const f = new Forge();
  f.use('concrete_dark').sweep([[.44, -.08], [1.44, -.08], [5.8, -5.6], [6., -9]], 24);
  for (let row = 0; row < 4; row++) {
    const x = .52 + row * .97, y = -.09 - row * .98;
    for (let i = 0; i < 8; i++) {
      const z = -3 * i, shift = .16 * Math.sin(i * 85 + row * 23);
      f.box(x, y - 1.32, z - 2.96, x + 1.36 + shift, y + shift, z, 'lb');
    }
  }
  return f.model('revetment', 24);
}

export const shoreKit = (): ReadonlyMap<string, Model> => new Map(
  [revetment(), footbridge(false), footbridge(true), marker(1), marker(-1), truss(), pylon(), crane(), refinery()].map((model) => [model.name, model]),
);
