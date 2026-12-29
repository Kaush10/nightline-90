import { rng } from '../sim/rng';
import { makeFrame, type Track } from '../world/track';
import type { BufferGeometry } from 'three';
import { TUNNEL_SHAPE } from '../world/corridor';
import { GORE_D, GORE_HALF, RAMP_MID } from '../world/fork';
import type { Model } from './assets';
import { Forge, type Outline, rect, round, type Vec } from './forge';

/*
 * Districts 4 to 6 as geometry. Buildings stand with the middle of their street front at the origin and run back
 * along +x, so on the right of the road they need no turning. Their windows are shader work (facade_deep,
 * facade_curtain, shopfront in solid.frag), so the shapes here only carry what makes a silhouette.
 */

const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;

/** Twin-spired stack of nine tubes that drop away as it climbs. */
function towerMonolith(): Model {
  const f = new Forge(), tube = 22.86;
  // Nine 75-foot tubes. Opposite corners terminate at floors 50 and 66,
  // then three tubes stop at 90, leaving the west and centre roof decks.
  const heights = [[204, 442, 270], [365, 442, 365], [270, 365, 204]];
  heights.forEach((line, i) => line.forEach((h, j) => {
    const x = i * tube, z = (j - 1.5) * tube;
    f.use('curtain_black').prism(rect(x, z, x + tube, z + tube), 0, h);
    for (const y of [120, 202, 264, 358, 430]) if (y < h) {
      f.use('steel_dark').box(x - .18, y, z - .18, x + tube + .18, Math.min(h, y + 7), z + tube + .18, 'tb');
    }
    f.use('steel').box(x - .24, h - 1.3, z - .24, x + tube + .24, h, z + tube + .24, 'tb');
    f.use('accent_warm').box(x - .26, h - .75, z - .26, x + tube + .26, h - .35, z + tube + .26, 'tb');
  }));
  for (const x of [tube * .5, tube * 1.5]) {
    const tip = x < tube ? 527 : 521;
    f.use('steel_dark').prism(rect(x - 5, -5, x + 5, 5), 442, 449);
    f.use('steel').loft(round(3.4, 8, x), 449, round(1.45, 8, x), 485);
    f.use('hazard_white').beam([x, 485, 0], [x, tip, 0], 1.6);
    for (const y of [462, 485, 504, tip]) {
      f.use('lamp_red').box(x - 1.4, y, -1.4, x + 1.4, y + 1.6, 1.4);
      f.lamp('red', x, y + 1, 0);
    }
  }
  return f.model('tower_monolith');
}

/** Tapered shaft with crossed braces standing proud of every face. */
function towerBraced(): Model {
  const f = new Forge(), H = 344, tiers = 5;
  /** Half width and half depth at height y. */
  const at = (y: number) => ({ w: 38 - 15 * (y / H), d: 25 - 10 * (y / H) });
  const ring = (y: number, out = 0): Outline => {
    const { w, d } = at(y);
    return rect(25 - d - out, -w - out, 25 + d + out, w + out);
  };
  f.use('curtain_black').loft(ring(0), 0, ring(H), H).use('roof').lid(ring(H), H);
  const post = (i: number, y: number): Vec => {
    const { w, d } = at(y), [a, b] = CORNERS[i % 4]!;
    return [25 + a * (d + 0.4), y, b * (w + 0.4)];
  };
  f.use('steel_dark');
  for (let i = 0; i < 4; i++) {
    f.beam(post(i, 0), post(i, H), 2.2);
    for (let t = 0; t < tiers; t++) {
      const y0 = H * (1 - Math.pow(1 - t / tiers, 0.9)), y1 = H * (1 - Math.pow(1 - (t + 1) / tiers, 0.9));
      f.use('steel_dark').beam(post(i, y0), post(i + 1, y1), 2.35).beam(post(i + 1, y0), post(i, y1), 2.35)
        .beam(post(i, y1), post(i + 1, y1), 2.1);
      const a = post(i, y0), b = post(i + 1, y1);
      const x = (a[0] + b[0]) / 2, z = (a[2] + b[2]) / 2, y = (y0 + y1) / 2;
      f.box(x - 1.48, y - 2, z - 1.48, x + 1.48, y + 2, z + 1.48);
    }
  }
  for (const y of [H - 14, H - 9, H - 2]) f.use('lamp_white').loft(ring(y, .7), y, ring(y + .85, .7), y + .85);
  for (const z of [-11, 11]) {
    f.use('hazard_white').beam([25, H, z], [25, H + 34, z], 2.6).beam([25, H + 34, z], [25, H + 96, z], 1.1);
    f.use('lamp_red').box(24, H + 95, z - 1, 26, H + 97, z + 1);
    f.lamp('red', 25, H + 98, -z).lamp('red', 25, H + 40, -z);
  }
  return f.model('tower_braced');
}

/** Riverfront glass cut into long leaning facets: each storey block is the one below, turned an eighth. */
function towerFacet(): Model {
  const f = new Forge();
  const cut = (r: number, turned: boolean): Outline => Array.from({ length: 8 }, (_, i) => {
    const corner = i % 2 === (turned ? 1 : 0), a = (i / 8) * Math.PI * 2, reach = corner ? r * 1.24 : r * 0.9;
    return [26 + Math.cos(a) * reach, -Math.sin(a) * reach] as const;
  });
  const levels = [[0, 21], [62, 22.5], [128, 20], [190, 17.5], [236, 12]] as const;
  f.use('curtain_blue');
  for (let k = 0; k + 1 < levels.length; k++) f.loft(cut(levels[k]![1], k % 2 > 0), levels[k]![0], cut(levels[k + 1]![1], k % 2 < 1), levels[k + 1]![0]);
  f.use('accent_cyan').loft(cut(12.1, false), 235, cut(12.1, false), 235.6).use('roof').lid(cut(12, false), 236);
  f.use('steel').beam([26, 236, 0], [26, 262, 0], 0.9).lamp('red', 26, 263, 0);
  f.use('shopfront').prism(rect(1, -24, 50, 24), 0, 6.5);
  return f.model('tower_facet');
}

/** Limestone set back five times to a lit lantern. */
function towerDeco(): Model {
  const f = new Forge(), steps = [[22, 0, 58], [17.5, 58, 104], [13, 104, 142], [8.5, 142, 168], [4.5, 168, 186]] as const;
  for (const [half, y0, y1] of steps) {
    f.use('stone').prism(rect(22 - half, -half, 22 + half, half), y0, y1);
    f.use('concrete');
    for (let k = -2; k <= 2; k++) {
      const at = (k / 2) * (half - 0.7);
      for (const [x0, z0, x1, z1] of [[22 - half - 0.7, at - 0.6, 22 - half, at + 0.6], [22 + at - 0.6, -half - 0.7, 22 + at + 0.6, -half], [22 + at - 0.6, half, 22 + at + 0.6, half + 0.7]] as const) f.box(x0, y0 + (y0 ? 0 : 7), z0, x1, y1 + 2.2, z1, 'b');
    }
    f.use('accent_warm').box(22 - half - 0.12, y1 + 0.1, -half - 0.12, 22 + half + 0.12, y1 + 0.5, half + 0.12, 'tb');
  }
  f.use('accent_warm').prism(round(3, 8, 22), 186, 195, 'steel_green').use('steel_green').loft(round(3.6, 8, 22), 195, round(0.3, 8, 22), 212);
  f.lamp('warm', 22, 191, 0).lamp('red', 22, 213, 0).use('shopfront').box(-0.05, 0.3, -20, 0.6, 6.4, 20, 'tbk');
  return f.model('tower_deco');
}

/** Round tower with scalloped balconies over an open spiral of parked cars. */
function towerCorn(): Model {
  const f = new Forge(), x = 20;
  // A recessed glass drum behind sixteen petal-shaped balcony bays.
  const rim = round(a => 16 + 2.55 * Math.abs(Math.cos(a * 8)), 64, x);
  const core = round(12.8, 32, x);
  const doors = round(a => 15.62 + 1.25 * Math.abs(Math.cos(a * 8)), 64, x);
  f.use('shopfront').loft(core, 0, core, 5).use('concrete_dark').loft(core, 5, core, 54).use('concrete_dark').prism(round(14, 32, x), 54, 60)
    .use('curtain_black').loft(doors, 60, doors, 173);
  for (let i = 0; i < 16; i++) {
    const a = (i + .5) * Math.PI / 8, cx = x + Math.cos(a) * 14, cz = Math.sin(a) * 14;
    f.use('concrete').beam([cx, 0, cz], [cx, 54, cz], .72);
  }
  // One continuous parking helix winds up to the transfer floor.
  const ramp = (i: number, h: number, radius = 16.8): Vec => {
    const a = i * Math.PI / 12;
    return [x + Math.cos(a) * radius, i / 8 + h, Math.sin(a) * radius];
  };
  f.use('concrete');
  for (let i = 0; i < 18 * 24; i++) {
    f.quad(ramp(i, 0), ramp(i + 1, 0), ramp(i + 1, .68), ramp(i, .68));
    f.quad(ramp(i, 0, 12.6), ramp(i + 1, 0, 12.6), ramp(i + 1, 0), ramp(i, 0));
  }
  const light = rng(1964);
  for (let y = 60; y < 173; y += 2.9) {
    f.use('concrete').loft(rim, y, rim, y + .54);
    // Seen from street level, the slab runs back to the sliding doors.
    f.loft(doors, y, rim, y);
    f.use('accent_warm');
    for (let k = 0; k < 16; k++) {
      if (light() > .22) continue;
      const a = k * Math.PI / 8, cx = x + Math.cos(a) * 17.6, cz = Math.sin(a) * 17.6;
      f.box(cx - .22, y - .07, cz - .22, cx + .22, y, cz + .22, 't');
    }
  }
  f.lid(rim, 173).prism(round(5, 16, x), 173, 179, 'roof').lamp('red', x, 180, 0);
  f.use('lamp_white').loft(round(5.1, 16, x), 177, round(5.1, 16, x), 177.5);
  return f.model('tower_corn');
}

/** Office slab in a dark curtain wall, with plant floors and a lit crown. */
function slabCurtain(): Model {
  const f = new Forge(), H = 128;
  f.use('shopfront').prism(rect(1.5, -20, 28, 20), 0, 6.5).use('curtain_blue').prism(rect(0, -20, 30, 12), 6.5, H).prism(rect(4, 12, 30, 20), 6.5, H - 22);
  f.use('steel_dark');
  for (const y of [6.5, 62, H - 5]) f.box(-0.25, y, -20.25, 30.25, y + (y < 10 ? 1 : 4), 12.25, 'tb');
  f.use('concrete').box(6, H, -12, 22, H + 6, 6, 'b').use('accent_warm').box(-0.3, H - 0.6, -20.3, 30.3, H - 0.15, 12.3, 'tb');
  // Recessed sky lobby below a louvred plant room and a lit antenna.
  f.use('curtain_blue').prism(rect(7, -11, 22, 5), H + 6, H + 16);
  for (let y = H + 16; y < H + 21; y += 1.4) f.use('steel').box(8, y, -9, 21, y + .72, 4, 'tb');
  f.use('steel_dark').box(10, H + 16, -8, 20, H + 22, 3, 'b')
    .beam([14, H + 22, 0], [14, H + 37, 0], .58);
  f.use('lamp_red').box(13.55, H + 37, -.45, 14.45, H + 38, .45).lamp('red', 14, H + 37.5, 0);
  return f.lamp('red', 14, H + 8, 3).model('slab_curtain');
}

/** Ribbed masonry slab from the twenties. */
function slabStone(): Model {
  const f = new Forge(), H = 84;
  f.use('shopfront').box(0.6, 0, -17, 24, 6, 17, 'tbk').use('stone_brown').prism(rect(0, -18, 26, 18), 6, H).prism(rect(4, -12, 22, 12), H, H + 14);
  f.use('concrete').box(-0.9, 5.4, -18.6, 26, 6.8, 18.6, 'k');
  for (let k = 0; k <= 6; k++) f.box(-0.65, 6.8, k * 6 - 18.5, 0, H + 1.8, k * 6 - 17.5, 'kb');
  f.box(-1.1, H - 0.4, -18.9, 26.4, H + 1.1, 18.9);
  // Escapes and downpipes read as fine dark lines at night.
  f.use('steel_dark').box(8, 6, -18.4, 8.3, H, -18, 'tb').box(17, 6, -18.4, 17.3, H, -18, 'tb');
  // Zig-zag fire escapes on the side facing approaching traffic.
  for (let y = 10; y < H - 7; y += 7.8) {
    f.box(3, y, 18, 11, y + .22, 19.8, 'f');
    f.beam([3, y + 1.25, 19.8], [11, y + 1.25, 19.8], .1);
    f.beam([3, y, 19.8], [3, y + 1.25, 19.8], .11);
    f.beam([11, y, 19.8], [11, y + 1.25, 19.8], .11);
    if (y > 10) f.beam([3, y - 7.8, 19], [11, y, 19], 1.1, .28);
  }
  f.use('stone').prism(rect(6, -9, 20, 9), H + 14, H + 22);
  f.use('accent_warm').box(5.8, H + 21, -9.2, 20.2, H + 21.6, 9.2, 'tb');
  for (const z of [-6, 6]) {
    f.use('steel').beam([9, H + 22, z], [9, H + 31, z], .4);
    f.use('lamp_red').box(8.6, H + 31, z - .4, 9.4, H + 32, z + .4).lamp('red', 9, H + 31, -z);
  }
  return f.model('slab_stone');
}

/** Raw concrete podium: deep splayed coffers over a glass lobby set back behind the piers. */
function podiumBrutal(): Model {
  const f = new Forge(), bay = 8, half = 24, floor = 5.4;
  f.use('shopfront').box(4.2, 0, -half, 5, 6, half, 'tbk');
  f.use('concrete').box(0, 6, -half, 34, 7.6, half, 'k');
  for (let i = 0; i <= 6; i++) f.box(0.2, 0, i * bay - half - 0.8, 2.6, 6, i * bay - half + 0.8, 'tb');
  for (let row = 0; row < 3; row++) {
    const y0 = 7.6 + row * floor, y1 = y0 + floor;
    for (let i = 0; i < 6; i++) {
      const z1 = (i + 1) * bay - half, z0 = z1 - bay, a: Vec = [0, y0, z0], b: Vec = [0, y0, z1], c: Vec = [0, y1, z1], d: Vec = [0, y1, z0];
      const ia: Vec = [2.2, y0 + 1.5, z0 + 1.7], ib: Vec = [2.2, y0 + 1.5, z1 - 1.7], ic: Vec = [2.2, y1 - 0.6, z1 - 1.7], id: Vec = [2.2, y1 - 0.6, z0 + 1.7];
      f.use('concrete').quad(a, b, ib, ia).quad(c, d, id, ic).use('concrete_dark').quad(b, c, ic, ib).quad(d, a, ia, id);
      f.use('stone').quad(ia, ib, ic, id, i * bay, row * 3.9 + 0.8);
    }
  }
  const top = 7.6 + 3 * floor;
  f.use('concrete').box(0, 7.6, half, 34, top, half, 'tbflr').quad([34, 0, -half], [0, 0, -half], [0, top, -half], [34, top, -half]).quad([0, 0, half], [34, 0, half], [34, top, half], [0, top, half]);
  f.box(-1.2, top, -half - 0.6, 34, top + 2.8, half + 0.6).box(12, top + 2.8, -9, 28, top + 9, 9, 'b');
  f.use('accent_warm').box(2.6, 5.7, -half, 2.9, 5.85, half, 'tk');
  return f.model('podium_brutal');
}

/** Three storeys of shops and offices under a lit canopy. */
function podiumShop(): Model {
  const f = new Forge();
  f.use('shopfront').box(0, 0, -20, 28, 5.4, 20, 'tbk').use('stone').prism(rect(0, -20, 28, 20), 5.4, 21);
  f.use('trim').box(-2.4, 5.2, -19, 0, 5.7, 19, 'r').use('lamp_led').box(-2.2, 5.14, -18.8, -1.95, 5.2, 18.8, 't');
  f.use('concrete').box(-0.7, 20.6, -20.4, 28, 22, 20.4, 'k').use('steel_dark').box(8, 22, -6, 14, 25, 4, 'b');
  return f.lamp('warm', -2, 5, 12).lamp('warm', -2, 5, 0).lamp('warm', -2, 5, -12).model('podium_shop');
}

/** Two-storey enclosed bridge across the street, authored 60 m long. */
function skybridge(): Model {
  const f = new Forge(), half = 30, deep = 3.2, tall = 7.2;
  f.use('facade_hall').quad([-half, 0.6, deep], [half, 0.6, deep], [half, tall, deep], [-half, tall, deep]).quad([half, 0.6, -deep], [-half, 0.6, -deep], [-half, tall, -deep], [half, tall, -deep]);
  f.use('steel_dark').box(-half, 0, -deep - 0.2, half, 0.6, deep + 0.2, 'lr').box(-half, tall, -deep - 0.2, half, tall + 0.7, deep + 0.2, 'lr');
  // The floor between the storeys, the mullions that stand proud of the glass, and a light down the middle of the soffit.
  f.box(-half, 3.75, -deep - 0.5, half, 4.1, deep + 0.5, 'lr');
  for (let x = -24; x <= 24; x += 6) f.box(x - 0.12, 0.6, deep, x + 0.12, tall, deep + 0.5, 'tb').box(x - 0.12, 0.6, -deep - 0.5, x + 0.12, tall, -deep, 'tb');
  for (let k = 0; k < 8; k++) {
    const x0 = -half + k * 7.5, up = k % 2 > 0;
    for (const z of [-deep - 0.1, deep + 0.1]) f.beam([x0, up ? 0.6 : tall, z], [x0 + 7.5, up ? tall : 0.6, z], 0.36);
  }
  f.use('lamp_led').box(-half + 1, -0.06, -0.15, half - 1, -0.01, 0.15, 't');
  f.use('accent_warm').box(-half, -0.05, -deep - 0.24, half, 0.12, -deep - 0.18, 'lrk').box(-half, -0.05, deep + 0.18, half, 0.12, deep + 0.24, 'lrf');
  return f.model('skybridge');
}

/** Upright neon sign standing out from a wall over the pavement. Lit on both sides. */
function bladeSign(): Model {
  const f = new Forge(), x0 = -3.1, x1 = -0.5, y0 = 0, y1 = 13;
  f.use('trim').box(x0 - 0.12, y0 - 0.12, -0.3, x1 + 0.12, y1 + 0.12, 0.3, 'fk');
  f.use('neon').quad([x0, y0, 0.31], [x1, y0, 0.31], [x1, y1, 0.31], [x0, y1, 0.31], 0, 0, 1, 1).quad([x1, y0, -0.31], [x0, y0, -0.31], [x0, y1, -0.31], [x1, y1, -0.31], 0, 0, 1, 1);
  f.use('steel_dark').box(-0.5, 2, -0.1, 0.2, 2.3, 0.1).box(-0.5, 10.6, -0.1, 0.2, 10.9, 0.1);
  return f.lamp('blade', (x0 + x1) / 2, 6.5, 0.4, -1).model('blade_sign');
}

/** Elevated ramp: box girder with parapets, for the flyovers that wind through the interchange. */
function skywayDeck(lit: boolean): Model {
  const f = new Forge();
  f.use('concrete_dark').sweep([[4.5, 0], [-4.5, 0]], 12);
  f.use('concrete').sweep([[-4.5, 0], [-4.5, 0.95], [-4.9, 0.95], [-4.9, -0.6], [-2.4, -2.1], [2.4, -2.1], [4.9, -0.6], [4.9, 0.95], [4.5, 0.95], [4.5, 0]], 12);
  f.use('accent_warm').sweep([[-4.92, 0.62], [-4.94, 0.52]], 12).sweep([[4.94, 0.52], [4.92, 0.62]], 12);
  for (const side of [-1, 1]) {
    const x = 2.1 * side;
    f.use('steel_dark').sweep([[x - .14, -2.09], [x - .14, -2.42], [x + .14, -2.42], [x + .14, -2.09]], 12);
    f.use('steel').sweep([[x - .28, -2.42], [x + .28, -2.42]], 12);
    if (lit) {
      const outer = side * 4.72;
      f.use('steel_dark').beam([outer, .9, 0], [outer, 5.9, 0], .15)
        .beam([outer, 5.9, 0], [side * 3.2, 6.6, 0], .14);
      f.use('lamp_sodium').beam([side * 3.2, 6.6, 0], [side * 2.3, 6.6, 0], .22);
      f.lamp('sodium', side * 2.75, 6.45, 0);
    }
  }
  return f.model(lit ? 'skyway_lit' : 'skyway_deck', 12);
}

/** Hammerhead pier, hung from the deck above so it reaches the ground wherever that is. */
function skywayPier(): Model {
  const f = new Forge().use('concrete');
  f.loft(rect(-1.1, -0.8, 1.1, 0.8), -4.4, rect(-3.4, -1, 3.4, 1), -2.1).box(-1.1, -52, -0.8, 1.1, -4.4, 0.8, 'tb');
  for (const sign of [-1, 1]) {
    f.use('steel_dark').beam([sign * .85, -8, 0], [sign * 3.2, -2.25, 0], .8, .55);
    f.use('accent_warm').beam([sign * .8, -5, .82], [sign * .8, -2.6, 1.02], .1);
  }
  return f.model('skyway_pier');
}

/** The hull under the fork's flyover, between its two edges. */
function rampGirder(): Model {
  const left = GORE_D + GORE_HALF - 0.2 - RAMP_MID, right = 25.6 - RAMP_MID, mid = (left + right) / 2, f = new Forge().use('concrete');
  f.sweep([[left, 0.02], [left, -0.7], [mid - 3.2, -2.4], [mid + 3.2, -2.4], [right, -0.7], [right, 0.02]], 12);
  return f.model('ramp_girder', 12);
}

/** Lattice of halogen floods on a tall pole, for the pit of the interchange. */
function halogenMast(): Model {
  const f = new Forge(), H = 47;
  f.use('steel').loft(round(0.62, 8), 0, round(0.3, 8), H);
  for (const [turn, y] of [[0, H - 1], [1, H - 4.6]] as const) {
    const wide = turn ? 3 : 4.4;
    f.use('steel_dark').box(-wide, y - 0.2, -0.5, wide, y + 0.1, 0.5);
    for (const way of [-1, 1] as const) {
      for (let k = -2; k <= 2; k++) {
        const x = (k / 2) * (wide - 0.6), z = way * 0.6;
        f.use('trim').box(x - 0.5, y - 0.1, Math.min(z, z + way * 0.3), x + 0.5, y + 1, Math.max(z, z + way * 0.3));
        f.use('halogen').quad([x - way * 0.42, y - 0.1, z + way * 0.34], [x + way * 0.42, y - 0.1, z + way * 0.34], [x + way * 0.42, y + 0.8, z + way * 0.32], [x - way * 0.42, y + 0.8, z + way * 0.32]);
      }
    }
  }
  return f.lamp('halogen', 0, H - 1.6, 0, 0, 6).lamp('red', 0, H + 0.8, 0).model('halogen_mast');
}

/** Sign bridge on a shallow arch, authored 30 m between its legs. */
function gantryArc(): Model {
  const f = new Forge(), half = 15, n = 12;
  const low = (x: number) => 7.4 + 2.2 * (1 - (x / half) ** 2), high = (x: number) => 8.9 + 3.6 * (1 - (x / half) ** 2);
  f.use('steel');
  for (const z of [-0.8, 0.8]) {
    for (let k = 0; k < n; k++) {
      const a = -half + (k / n) * half * 2, b = -half + ((k + 1) / n) * half * 2;
      f.beam([a, low(a), z], [b, low(b), z], 0.32).beam([a, high(a), z], [b, high(b), z], 0.36);
      f.beam(k % 2 ? [a, low(a), z] : [a, high(a), z], k % 2 ? [b, high(b), z] : [b, low(b), z], 0.2);
    }
    for (const x of [-half, half]) f.beam([x * 1.05, -1, z * 2], [x, high(half), z], 0.7, 0.55);
  }
  for (let k = 0; k <= n; k++) {
    const x = -half + (k / n) * half * 2;
    f.beam([x, high(x), -0.8], [x, high(x), 0.8], 0.16);
  }
  // Rail the panels hang from, with a walkway light along it.
  f.use('steel_dark').box(-half + 1, 7.3, 0.85, half - 1, 7.55, 1.1).use('lamp_led').box(-half + 1.5, 7.24, 0.9, half - 1.5, 7.3, 1.04, 't');
  return f.model('gantry_arc');
}

/** Steel frames every four metres, light tubes between them, and a double row of columns down the median. */
function tunnelBay(open: boolean): Forge {
  const { right, left, ceiling, beam, tubes, columns } = TUNNEL_SHAPE, f = new Forge(), L = 12, low = ceiling - beam;
  const hole = { x0: 3.4, x1: 13.4, z0: -9.4, z1: -2.6, top: 19 };
  f.use('tunnel_wall').quad([right, -0.3, 0], [right, -0.3, -L], [right, ceiling, -L], [right, ceiling, 0]).quad([left, -0.3, -L], [left, -0.3, 0], [left, ceiling, 0], [left, ceiling, -L]);
  if (open) {
    const { x0, x1, z0, z1, top } = hole;
    for (const [a0, b0, a1, b1] of [[left, -L, x0, 0], [x1, -L, right, 0], [x0, -L, x1, z0], [x0, z1, x1, 0]] as const) f.quad([a0, ceiling, b0], [a1, ceiling, b0], [a1, ceiling, b1], [a0, ceiling, b1]);
    f.quad([x0, ceiling, z1], [x0, ceiling, z0], [x0, top, z0], [x0, top, z1]).quad([x1, ceiling, z0], [x1, ceiling, z1], [x1, top, z1], [x1, top, z0]);
    f.quad([x0, ceiling, z0], [x1, ceiling, z0], [x1, top, z0], [x0, top, z0]).quad([x1, ceiling, z1], [x0, ceiling, z1], [x0, top, z1], [x1, top, z1]);
    f.use('tube').box(x0 + 0.2, 9, z0 + 0.1, x1 - 0.2, 9.3, z0 + 0.3).box(x0 + 0.2, 13, z0 + 0.1, x1 - 0.2, 13.3, z0 + 0.3).box(x0 + 0.2, 17, z0 + 0.1, x1 - 0.2, 17.3, z0 + 0.3);
    f.use('steel_dark');
    for (let k = 1; k < 5; k++) f.box(x0 + k * 2 - 0.1, top - 0.6, z0, x0 + k * 2 + 0.1, top, z1);
    f.lamp('emerald', (x0 + x1) / 2, 12, 6).lamp('emerald', (x0 + x1) / 2, 6.4, 6);
  } else f.quad([left, ceiling, -L], [right, ceiling, -L], [right, ceiling, 0], [left, ceiling, 0]);

  const post = (x: number, z: number, wide = 0.42) => {
    f.box(x - wide / 2, -0.2, z - 0.2, x + wide / 2, low, z - 0.15, 'tb').box(x - wide / 2, -0.2, z + 0.15, x + wide / 2, low, z + 0.2, 'tb').box(x - 0.04, -0.2, z - 0.15, x + 0.04, low, z + 0.15, 'tbfk');
  };
  f.use('tunnel_steel');
  for (let k = 0; k < 3; k++) {
    const z = -(k + 0.5) * 4;
    const spans = open && z < hole.z1 && z > hole.z0 ? [[left, hole.x0], [hole.x1, right]] as const : [[left, right]] as const;
    for (const [a, b] of spans) f.box(a, low, z - 0.24, b, low + 0.06, z + 0.24, 'lrt').box(a, low + 0.06, z - 0.05, b, ceiling, z + 0.05, 'lrtb');
    // Knee braces and the bearing plates at the loaded ends of the cross beams.
    for (const x of columns) {
      post(x, z);
      f.box(x - .4, low - .5, z - .32, x + .4, low - .32, z + .32);
      f.beam([x, low - 1.65, z], [x + Math.sign(x + 3.5) * 1.8, low, z], .26, .32);
    }
    f.beam([right - .25, 3.55, z], [right - 2, low, z], .26, .34);
    f.box(right - 0.32, -0.2, z - 0.2, right, low, z + 0.2, 'tbr').box(left, -0.2, z - 0.2, left + 0.32, low, z + 0.2, 'tbl');
  }
  // Girders over the columns, then pipes and cable trays along the walls.
  for (const x of columns) f.sweep([[x - 0.2, low + 0.1], [x - 0.2, low - 0.34], [x + 0.2, low - 0.34], [x + 0.2, low + 0.1]], L);
  // Sectioned steam and conduit runs, supported on saddle brackets at the piers.
  for (const side of [-1, 1]) {
    const wall = side > 0 ? right : left;
    for (const [y, radius] of [[3.16, .115], [3.55, .18], [4.18, .09]] as const) {
      const x = wall - side * .48;
      f.use(y < 4 ? 'steel_rust' : 'steel').sweep(round(radius, 10, x, y), L, true);
      f.use('steel_dark').skin(round(radius + .042, 10, x, y), -6.12, round(radius + .042, 10, x, y), -5.94);
    }
    for (const z of [-2, -10]) f.use('steel').beam([wall, 2.96, z], [wall - side * .76, 2.96, z], .08, .12)
      .beam([wall - side * .74, 2.96, z], [wall - side * .74, 4.38, z], .08);
    f.use('trim').box(wall - .045, 1.7, -8.7, wall + .045, 2.48, -5.1, 'tb');
    for (let i = 0; i < 7; i++) f.use('steel_dark').beam([wall - side * .06, 1.74 + i * .115, -8.66], [wall - side * .06, 1.74 + i * .115, -5.14], .06);
  }
  f.use('hazard_white').sweep([[right - 0.02, 1.35], [right - 0.02, 1.5]], L).sweep([[left + 0.02, 1.5], [left + 0.02, 1.35]], L);
  for (const x of tubes) {
    // One gasketed fixture per bay and row. The lens only emits downwards.
    f.use('steel_dark').box(x - .27, low - .16, -7.65, x + .27, low, -4.35);
    for (const z of [-7.48, -4.62]) f.use('steel').box(x - .28, low - .21, z, x + .28, low, z + .1);
    f.use('tube').box(x - .148, low - .19, -7.36, x + .148, low - .16, -4.64, 't').lamp('tube', x, low - .2, 6);
  }
  return f;
}

function serviceDoor(): Model {
  const f = new Forge();
  f.use('steel_dark').box(-.15, .1, -1.44, .12, 3.55, 1.44);
  f.use('steel_green').box(-.19, .2, -.92, -.15, 2.62, .92);
  f.use('hazard_white').box(-.24, 1.17, -.87, -.18, 1.24, .87);
  for (const z of [-1.18, 1.18]) {
    for (let i = 0; i < 8; i++) f.use('hazard_yellow').beam([-.18, .55 + i * .32, z - .18], [-.18, .79 + i * .32, z + .18], .06, .14);
  }
  f.use('lamp_green').box(-.32, 3.12, -.94, -.15, 3.24, .94);
  f.use('lamp_red').box(-.48, 2.76, 1.22, -.14, 3.0, 1.47);
  return f.lamp('red', -.52, 2.87, -1.34).lamp('green', -.36, 3.12, 0).model('service_door');
}

/** The mouth of the tunnel: a concrete headwall with the street running over it. */
function tunnelPortal(): Model {
  const { right, left, ceiling, beam } = TUNNEL_SHAPE, f = new Forge(), low = ceiling - beam, top = 13;
  f.use('concrete').quad([left - 16, low, 0.4], [right + 16, low, 0.4], [right + 16, top, 0.4], [left - 16, top, 0.4]);
  f.quad([left - 16, -1, 0.4], [left, -1, 0.4], [left, low, 0.4], [left - 16, low, 0.4]).quad([right, -1, 0.4], [right + 16, -1, 0.4], [right + 16, low, 0.4], [right, low, 0.4]);
  f.box(left - 16, top, -3, right + 16, top + 1.1, 1.2).box(left - 16, top, -14, right + 16, top + 0.2, -3);
  for (const x of [left - 1.6, right + 0.2]) f.box(x, -1, 0.4, x + 1.4, top, 1.5, 'kb').box(x, -1, 1.5, x + 1.4, top, 1.6, 'f');
  // Striped lintel, so the clearance reads from far off.
  for (let k = 0; k < 24; k++) {
    const x = left + ((right - left) * k) / 24;
    f.use(k % 2 ? 'hazard_yellow' : 'trim').box(x, low, 0.4, x + (right - left) / 24, low + 0.55, 0.62, 'f');
  }
  f.use('steel_dark').box(left - 16, top + 1.1, 0.6, right + 16, top + 2.2, 0.7, 'b').use('lamp_sodium');
  for (const x of [left + 4, -3.4, right - 4]) f.box(x - 0.6, low + 0.9, 0.5, x + 0.6, low + 1.15, 0.9);
  return f.lamp('sodium', right - 4, low + 1, -0.8, 0).lamp('sodium', left + 4, low + 1, -0.8, 0).model('tunnel_portal');
}

/** Crash cushion on the nose of the divider, six metres long. */
function crashCushion(): Model {
  const f = new Forge();
  for (let k = 0; k < 6; k++) f.use(k % 2 ? 'trim' : 'hazard_yellow').box(-0.62, 0.12, 2.4 - k * 0.95, 0.62, 1.02, 3.3 - k * 0.95);
  f.use('hazard_yellow').drum(-0.62, 0.62, 0.57, 3.3, 0.45, 10).use('trim').box(-0.7, 0, -3, 0.7, 0.14, 3.6);
  f.use('steel').box(-0.08, 0, -2.9, 0.08, 2.9, -2.75).use('arrow_board').quad([-0.9, 1.9, -2.74], [0, 1.9, -2.74], [0, 2.9, -2.74], [-0.9, 2.9, -2.74], 0, 0, 1, 1);
  f.quad([0.9, 1.9, -2.74], [0, 1.9, -2.74], [0, 2.9, -2.74], [0.9, 2.9, -2.74], 0, 0, 1, 1);
  return f.lamp('arrow', 0, 2.4, 2.7, -1).model('crash_cushion');
}

export const cityKit = (): ReadonlyMap<string, Model> => new Map([
  towerMonolith(), towerBraced(), towerFacet(), towerDeco(), towerCorn(), slabCurtain(), slabStone(), podiumBrutal(), podiumShop(), skybridge(), bladeSign(),
  skywayDeck(false), skywayDeck(true), skywayPier(), serviceDoor(), rampGirder(), halogenMast(), gantryArc(), tunnelBay(false).model('tunnel_bay', 12), tunnelBay(true).model('tunnel_shaft', 12), tunnelPortal(), crashCushion(),
].map((model) => [model.name, model]));

/** Barrier beyond the point where its joints and drain holes can be seen: the profile and its two reflectors. */
export function farBarrier(): BufferGeometry {
  const f = new Forge();
  f.use('concrete').sweep([[0.31, 0], [0.31, 0.1], [0.17, 0.36], [0.1, 1.05], [-0.1, 1.05], [-0.17, 0.36], [-0.31, 0.1], [-0.31, 0]], 10).use('hazard_yellow');
  for (const z of [-2.52, -7.52]) f.quad([-0.04, 1.1, z], [0.04, 1.1, z], [0.04, 1.21, z], [-0.04, 1.21, z]);
  return f.geometry();
}

/** Long runs of identical roadside hardware. Preserve their profiles and
 * lamp positions when fasteners and bracket edges fall below a pixel. */
export function farHardware(asset: string): BufferGeometry | undefined {
  const f = new Forge();
  switch (asset) {
    case 'guardrail':
      f.use('steel').sweep([[.05, .48], [0, .56], [.07, .64], [0, .72], [.05, .79]], 10);
      for (let z = -1; z > -10; z -= 2) f.beam([.34, 0, z], [.34, .86, z], .15);
      f.use('hazard_white').quad([0, .58, -5], [.06, .58, -5], [.06, .69, -5], [0, .69, -5]);
      break;
    case 'barrier_glare':
      f.use('concrete').sweep([[.31, 0], [.13, 1.4], [-.13, 1.4], [-.31, 0]], 10);
      f.use('steel_green');
      for (let z = -.3125; z > -10; z -= .625) f.quad([-.09, 1.4, z + .04], [.09, 1.4, z - .04], [.09, 2.08, z - .04], [-.09, 2.08, z + .04]);
      break;
    case 'lamp_trench':
      f.use('steel').beam([-.34, 5.15, 0], [-.34, 8.5, 0], .14)
        .beam([-.34, 8.5, 0], [-.88, 8.8, 0], .1).beam([-.88, 8.8, 0], [-2, 8.88, 0], .08);
      f.use('lamp_sodium').box(-2.54, 8.79, -.16, -1.78, 8.92, .16);
      break;
    case 'rail_viaduct':
      f.use('concrete').sweep([[4.3, 8.34], [4.3, 7.2], [2.3, 6.88], [1.55, 5.88], [-1.55, 5.88], [-2.3, 6.88], [-4.3, 7.2], [-4.3, 8.34]], 24);
      f.box(-.95, 0, -12.8, .95, 3.1, -11.2, 'bt').loft(rect(-.95, -12.8, .95, -11.2), 3.1, rect(-2.15, -12.85, 2.15, -11.15), 5.2)
        .box(-2.15, 5.2, -12.85, 2.15, 5.88, -11.15, 'bt');
      for (const x of [-4.31, 4.31]) f.use('accent_cyan').sweep([[x, 7.23], [x, 7.31]], 24);
      break;
    default: return undefined;
  }
  return f.geometry();
}

/** Beyond 200 m the individual 35 mm flutes and tie fasteners fall
 * below a pixel. Keep the coping, panel joints, rails and fence silhouette. */
export function farTrench(wall: boolean): BufferGeometry {
  const f = new Forge();
  if (wall) {
    f.use('concrete').sweep([[0, 0], [0, 7.2], [-.14, 7.2], [-.14, 7.5], [.45, 7.5]], 12);
    for (let z = 0; z > -12; z -= 3) f.use('concrete_dark').quad([-.01, 0, z], [-.01, 0, z - .045], [-.01, 7.2, z - .045], [-.01, 7.2, z]);
    f.use('steel_dark').beam([-.07, 0, -6], [-.07, 7.2, -6], .11);
  }
  for (const side of wall ? [1] : [-1, 1]) {
    const c = side * 3.7, x = wall ? .22 : side * 5.4;
    const foot = wall ? 7.5 : .46, top = wall ? 9.7 : 2.18;
    if (!wall) {
      f.use('concrete_dark').sweep([[c - 1.75, 0], [c - 1.42, .3], [c + 1.42, .3], [c + 1.75, 0]], 12);
      f.use('concrete').sweep([[x - .1, 0], [x - .1, foot], [x + .1, foot], [x + .1, 0]], 12);
      for (const rail of [c - .72, c + .72, c + side * 1.3]) {
        f.use('steel').sweep([[rail - .05, .3], [rail - .05, .52], [rail + .05, .52], [rail + .05, .3]], 12);
      }
    }
    f.use('steel');
    for (let z = -1.5; z > -12; z -= 3) f.beam([x, foot, z], [x, top, z], .068);
    for (const y of [foot + .1, top - .04]) f.beam([x, y, 0], [x, y, -12], .048);
  }
  return f.geometry();
}

/** Infill beyond the street-level lots. Three bands behind the Loop, all on
 * one city grid. Reserve the approaches, including the Lower Wacker exit. */
export function downtownBlocks(f: Forge, track: Track): void {
  const random = rng(312606), frame = makeFrame();
  const occupied: [number, number][] = [];
  for (const depth of [245, 490, 900]) {
    for (const side of [-1, 1]) for (let s = 16520; s < 19700; s += 94 + 65 * random()) {
      track.sample(s, frame);
      const d = side * (depth + 114 * random());
      const x = Math.round((frame.px + frame.rx * d) / 80) * 80;
      const z = Math.round((frame.pz + frame.rz * d) / 80) * 80;
      if (occupied.some(([a, b]) => Math.hypot(a - x, b - z) < 100)) continue;
      let clear = true;
      for (let station = 13800; station < 23900; station += 60) {
        track.sample(station, frame);
        if (Math.hypot(frame.px - x, frame.pz - z) < 210) { clear = false; break; }
      }
      if (!clear) continue;
      occupied.push([x, z]);
      const width = 16 + 14 * random(), length = 15 + 15 * random();
      const height = 62 + 242 * random() ** 1.7, tiers = 1 + Math.floor(3 * random());
      const face = random() > .6 ? 'stone_brown' : random() > .5 ? 'curtain_blue' : 'curtain_black';
      // A low street wall ties the blocks together below the haze line.
      const block = 14 + 22 * random();
      f.use('stone_brown').box(x - 49, -72, z - 43, x + 49, block, z + 43, 'b');
      let foot = block;
      for (let j = 0; j < tiers; j++) {
        const w = width * (1 - .22 * j), l = length * (1 - .18 * j);
        const top = height * (1 - .17 * (tiers - j - 1));
        f.use(face).box(x - w, foot, z - l, x + w, top, z + l, 'tb');
        f.use('roof').box(x - w, top - .1, z - l, x + w, top + 1, z + l, 'b');
        if (j === 0 && height > 145) {
          const plant = top * .62;
          f.use('steel_dark').box(x - w - .25, plant, z - l - .25, x + w + .25, plant + 4, z + l + .25, 'tb');
        }
        foot = top;
      }
      const crown = height + 4 + 13 * random();
      f.use('concrete_dark').box(x - 7, height, z - 8, x + 7, crown, z + 8, 'b');
      if (random() < .34) {
        const tip = crown + 8 + 27 * random();
        f.use('steel').beam([x, crown, z], [x, tip, z], .92);
        f.use('lamp_red').box(x - .63, tip, z - .63, x + .63, tip + 1.55, z + .63);
      }
    }
  }
}
