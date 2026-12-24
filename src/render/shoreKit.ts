import type { Model } from './assets';
import { Forge } from './forge';

/** Paired tied arches, suspended walkway, and a continuous strip of light under the handrail. */
function footbridge(): Model {
  const f = new Forge();
  for (const z of [-2.2, 2.2]) {
    const arch = (x: number) => 7.4 + 13 * (1 - (x / 36) ** 2);
    for (let x = -36; x < 36; x += 3) {
      const y = arch(x), h = arch(x + 3);
      f.use('hazard_white').beam([x, y, z], [x + 3, h, z], 0.7, 0.9);
      f.use('accent_cyan').beam([x, y - 0.46, z], [x + 3, h - 0.46, z], 0.16);
      if (x > -36) f.use('steel').beam([x, 7.1, z], [x, y, z], 0.10);
    }
    f.use('steel_dark').box(-37, 6.4, z - .25, 37, 7.2, z + .25);
    f.use('accent_warm').beam([-36, 8.4, z], [36, 8.4, z], .15);
  }
  for (const x of [-34, 34]) f.use('concrete').box(x - 1, -9, -2.4, x + 1, 6.5, 2.4);
  for (let x = -30; x <= 30; x += 6) f.lamp('cyan', x, 8, -2.3);
  return f.use('concrete').box(-37, 6.6, -2.2, 37, 7, 2.2).model('lake_arch');
}

/** A through truss. Segments bend between consecutive road frames. */
function truss(): Model {
  const f = new Forge();
  for (const x of [-25, 25]) {
    f.use('steel_green').beam([x, -2, 0], [x, -2, -32], 2, 3)
      .beam([x, 15, 0], [x, 15, -32], 1, 1.4).beam([x, -2, 0], [x, 15, 0], 1.1)
      .beam([x, 0, 0], [x, 15, -16], .82).beam([x, 15, -16], [x, 0, -32], .82);
    f.use('accent_warm').beam([x, .6, 0], [x, .6, -32], .12);
    f.lamp('warm', x, 12, 1);
  }
  f.use('steel_green').beam([-25, 15, 0], [25, 15, 0], 1.3)
    .beam([-25, 15, 0], [25, 15, -32], .65).beam([25, 15, 0], [-25, 15, -32], .65);
  for (const x of [-15, 15]) f.use('lamp_sodium').box(x - 2, 14, -.42, x + 2, 14.4, .42).lamp('sodium', x, 14, 0);
  return f.model('sky_truss', 32);
}

/** Twin pylons over a straight deck, with two fans of stays on each side. */
function pylon(): Model {
  const f = new Forge();
  for (const side of [-1, 1]) {
    const x = side * 26;
    f.use('concrete').beam([x, -64, 0], [x, 122, 0], 5.5, 7);
    f.use('steel_dark').beam([x, 22, 0], [0, 65, 0], 3);
    for (const face of [-1, 1]) {
      f.use('accent_cyan').beam([x, 4, face * 3.6], [x, 122, face * 3.6], .55);
      for (let i = 1; i <= 12; i++) {
        const z = face * i * 19;
        f.use(i % 3 ? 'hazard_white' : 'accent_warm').beam([x, 50 + i * 5.8, face * 3], [x, -1, z], .34);
        f.lamp('warm', x, 2, -z);
      }
    }
    f.use('lamp_red').box(x - 1, 122, -1, x + 1, 124, 1).lamp('red', x, 124, 0);
  }
  return f.use('concrete').beam([-26, 86, 0], [26, 86, 0], 5).model('sky_pylon');
}

function crane(): Model {
  const f = new Forge();
  for (const z of [-11, 11]) {
    f.use('steel_rust').beam([-13, 0, z], [-6, 48, z], 3).beam([13, 0, z], [6, 48, z], 3);
    f.beam([-11, 9, z], [9, 38, z], 1.5).beam([11, 9, z], [-9, 38, z], 1.5);
    f.beam([-64, 46, z], [33, 46, z], 2.4).beam([0, 46, z], [0, 78, z], 2.5);
    for (const x of [-63, -36, 31]) f.use('steel').beam([x, 47, z], [0, 77, z], .65);
    f.use('accent_warm').beam([-64, 45, z], [33, 45, z], .42);
    for (const x of [-63, -40, -17, 6, 30]) f.lamp('sodium', x, 45, -z);
    f.lamp('red', 0, 78, -z);
  }
  for (let x = -62; x < 32; x += 8) f.use('steel_dark').beam([x, 46, -11], [x, 46, 11], 1.4);
  for (const z of [-8, 8]) f.beam([-38, 46, z], [-38, 19, z], .34);
  return f.use('steel_rust').box(-40, 15, -9, -36, 19, 9).use('window_cabin').box(-17, 42, -3, -10, 45, 3).model('cargo_crane');
}

function refinery(): Model {
  const f = new Forge();
  for (const z of [-18, 18]) {
    f.use('steel_dark').box(-13, 0, z - 12, 14, 15, z + 12);
    for (let y = 15; y < 46; y += 6) {
      f.use('steel').box(-12, y, z - 11, 12, y + 1, z + 11);
      for (const x of [-10, 0, 10]) f.use('accent_warm').box(x, y, z - 11.2, x + 2.2, y + .75, z + 11.2).lamp('warm', x, y, -z);
    }
    for (const x of [-9, 0, 9]) f.use('steel_rust').beam([x, 15, z], [x, 56 + x, z], 5);
  }
  f.use('steel_dark').beam([0, 0, 0], [0, 92, 0], 3.5);
  for (let y = 50; y < 90; y += 10) f.use('hazard_white').box(-2, y, -2, 2, y + 4, 2);
  f.use('flare').beam([0, 92, 0], [2, 102, 0], 4).beam([2, 101, 0], [6, 108, 0], 2);
  return f.lamp('flare', 1, 98, 0).model('refinery');
}

export const shoreKit = (): ReadonlyMap<string, Model> => new Map(
  [footbridge(), truss(), pylon(), crane(), refinery()].map((model) => [model.name, model]),
);
