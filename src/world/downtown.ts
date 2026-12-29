import { rng } from '../sim/rng';
import { DISTRICTS, FORK, LAKE_START, TUNNEL, TUNNEL_SHAPE } from './corridor';
import { DECK, GORE_D, nearFork, RAMP_MID } from './fork';
import { type AssetName, BLOCKS, LIT, type Yard } from './layout';
import { laneCentre } from './lanes';
import { signVariant, type SignId } from './signs';
import { type Post, SKYWAYS, traceSkyway } from './skyways';

const HALF_TURN = Math.PI;
const LOOP = DISTRICTS.find((x) => x.id === 'loop')!.start, WACKER = DISTRICTS.find((x) => x.id === 'wacker')!.start;
/** Pavement between the kerb and the buildings of the Loop. */
const SIDEWALK = 7.5;
/** Where the street walls begin and end. */
export const CANYON = { from: LOOP - 40, to: TUNNEL.from - 8 } as const;

/** Everything beside and over the road in Districts 4 to 6. */
export function layDowntown(yard: Yard): void {
  const random = rng(606);
  byrne(yard, random);
  loop(yard, random);
  wacker(yard);
}

function byrne({ track, at, edgeR, farL, put, run, lamp, building, arc, signals, cover, board }: Yard, random: () => number): void {
  arc(13500, [['byrne', 1.5]]);
  arc(14080, [['stay-1', 0.8], ['flyover-1', 3.6]]);
  signals(14280);
  arc(14620, [['stay', 1], ['flyover-1', 4.5]]);
  signals(14930);
  arc(15130, [['stay', 1], ['flyover', 4.5]]);
  signals(16610);
  for (const s of [14440, 14760, 15000]) put('sign_post', s, edgeR(at(s)) + 2.2, { variant: signVariant('cars-only') });

  /* The fork: a barrier each side of the gap, and the hull and piers that hold the flyover up. */
  run('barrier_jersey', FORK.from + 4, FORK.to - 4, () => GORE_D - 0.32);
  run('barrier_jersey', FORK.from + 4, FORK.to - 4, () => GORE_D + 0.32);
  run('ramp_girder', FORK.from + 16, FORK.to - 16, () => RAMP_MID, { variant: LIT.flyover });
  for (let s = FORK.from + 130; s < FORK.to - 130; s += 40) put('skyway_pier', s, RAMP_MID, { h: -0.3, variant: LIT.flyover });

  /* Skyways, with a lamp on the parapet every few posts and a pier wherever one can stand. */
  const ways = SKYWAYS.map((way) => traceSkyway(track, way)), all = ways.flat();
  const near = (p: Post, s: number, d: number, r: number) => Math.abs(p.s - s) < r && Math.abs(p.d - d) < r;
  const onRoad = (s: number, d: number, room: number) => {
    const c = at(s), forked = s > FORK.from && s < FORK.to;
    return d > farL(c) - room && d < edgeR(c) + room + (forked ? FORK.spread + 4 : 0);
  };
  for (const posts of ways) {
    let pier = 20, light = 0;
    for (let i = 0; i + 1 < posts.length; i++) {
      const a = posts[i]!, b = posts[i + 1]!, length = b.run - a.run;
      put(light <= length ? 'skyway_lit' : 'skyway_deck', a.s, a.d, { span: [a, b], stretch: length / 12, variant: LIT.flyover });
      if (a.h > 5 && Math.abs(a.d) < 120) cover(Math.min(a.s, b.s) - 10, Math.max(a.s, b.s) + 10, [a, b]);
      light -= length;
      if (light <= 0) light = 38;
      pier -= length;
      if (pier < 0 && a.h > -9 && !onRoad(a.s, a.d, 5) && !all.some((p) => p.h < a.h - 4 && near(p, a.s, a.d, 9))) {
        pier = 40;
        put('skyway_pier', a.s, a.d, { h: a.h - 0.1, variant: LIT.flyover });
      }
    }
  }

  /* Floodlights over the pit, taller than any of it. */
  const mast = (s: number, d: number) => {
    for (let shift = 0; shift < 60; shift += 12) {
      if (all.some((p) => near(p, s + shift, d, 13))) continue;
      put('halogen_mast', s + shift, d, { h: -16, yaw: random() * 0.5 - 0.25 });
      lamp(s + shift, d, 31, 2.7);
      return;
    }
  };
  for (let s = 13960; s < 16500; s += 210) {
    const c = at(s), forked = s > FORK.from - 40 && s < FORK.to + 40;
    mast(s, forked ? edgeR(c) + FORK.spread + 26 : edgeR(c) + 30);
    mast(s + 105, farL(c) - 28);
  }
  mast(15880, 48);

  /* The west side closing in behind. */
  const blocks: readonly AssetName[] = ['midrise_deco', 'slab_stone', 'campus_twin', 'slab_curtain', 'loft_corner', 'tower_deco', 'midrise_deco', 'tower_facet'];
  for (let i = 0; i < 24; i++) {
    const s = 13480 + i * 132 + random() * 40, side = i % 2 ? 1 : -1, reach = nearFork(s) ? 330 : 90;
    if (s < 15900 || s > 16420) building(blocks[i % blocks.length]!, s, reach + random() * 50, side, (random() - 0.5) * 0.5, 0.9 + random() * 0.5);
    building(blocks[(i * 3 + 2) % blocks.length]!, s + 60, reach + 60 + random() * 60, side > 0 ? -1 : 1, (random() - 0.5) * 0.5, 1 + random() * 0.6);
  }
  board(13900, 58, 0.25, 'signal', -7);
  board(16480, -74, -0.22, 'noodle', -12);
}

/** Lots along one side of the street: building, and the frontage it takes up. */
type Lot = readonly [AssetName, number];
const RIGHT: readonly Lot[] = [
  ['podium_brutal', 52], ['slab_stone', 38], ['tower_deco', 48], ['podium_shop', 42], ['slab_curtain', 44], ['podium_brutal', 52], ['midrise_deco', 48], ['slab_stone', 38], ['podium_shop', 42], ['tower_facet', 54],
];
const LEFT: readonly Lot[] = [
  ['slab_curtain', 44], ['podium_shop', 42], ['tower_facet', 54], ['podium_brutal', 52], ['slab_stone', 38], ['tower_deco', 48], ['slab_curtain', 44], ['podium_brutal', 52], ['slab_stone', 38], ['loft_corner', 48],
];
const BACK_ROW: readonly AssetName[] = ['slab_curtain', 'tower_facet', 'tower_deco', 'slab_stone', 'slab_curtain', 'tower_deco'];
const BLADES: readonly SignId[] = ['jazz', 'hotel', 'meridian', 'pizza', 'lounge'];

function loop({ at, edgeR, farL, put, lamp, building, guide, arc, signals, cover, board }: Yard, random: () => number): void {
  arc(16720, [['stay', 1], ['wacker-1', 4]]);
  guide(17330, [['wacker-1', 1.2], ['congress', 4]]);
  signals(17560);
  signals(17940);
  arc(18560, [['lower', .55], ['upper', 3.15]]);
  signals(19060);
  arc(19380, [['lower', .35], ['upper', 3]]);

  for (const [lots, side] of [[RIGHT, 1], [LEFT, -1]] as const) {
    let s: number = CANYON.from + (side > 0 ? 0 : 18);
    for (let i = 0; s < CANYON.to - 30; i++) {
      // Leave the riverfront open for both Marina City drums.
      if (side === 1 && s < 18236 && s + 54 > 18108) {
        building('tower_corn', 18141, 16, side, 0, 1);
        building('tower_corn', 18200, 16, side, 0, 1);
        s = 18236;
      }
      const [asset, front] = lots[(i + 3 * Math.floor(i / lots.length)) % lots.length]!, middle = s + front / 2;
      const block = BLOCKS[asset], gap = (block?.front ?? 0) + SIDEWALK + (asset.startsWith('tower') ? 2 : random() * 1.5);
      building(asset, middle, gap, side, 0, 0.92 + random() * 0.2);
      if (i % 2 === 0) {
        // The centred blocks have recessed walls and their corners stop short of the lot line.
        const mount = block ? middle : s + 4, c = at(mount), setback = block ? gap - block.wall : SIDEWALK + .6;
        put('blade_sign', mount, side > 0 ? edgeR(c) + setback : farL(c) - setback, { h: 7 + random() * 3, yaw: side > 0 ? 0 : HALF_TURN, variant: signVariant(BLADES[(i / 2 + (side > 0 ? 0 : 2)) % BLADES.length]!) });
      }
      building(BACK_ROW[(i * 5 + (side > 0 ? 0 : 3)) % BACK_ROW.length]!, middle + 12, 62 + random() * 22, side, random() < 0.5 ? 0 : HALF_TURN / 2, 1.25 + random() * 0.75);
      // A side street every third lot lets the storm light in.
      s += front + (i % 3 === 2 ? 17 : 1.5);
    }
  }
  /* The two landmarks stand on the outside of the bends, where the straights before them point. */
  building('tower_monolith', 17570, 74, -1, 0, 1);
  building('tower_braced', 18800, 66, -1, 0, 1);

  for (const s of [17090, 17960, 18400, 19040]) {
    const c = at(s), wide = edgeR(c) - farL(c) + 2 * SIDEWALK + 4;
    put('skybridge', s, (edgeR(c) + farL(c)) / 2, { h: s === 17960 ? 12.5 : 16.5, tall: s === 18400 ? 1.4 : 1, stretch: wide / 60 });
    cover(s - 3, s + 3);
  }
  board(16990, 34, 0.1, 'theatre', 22);
  board(17760, -46, -0.1, 'noodle', 24);
  board(18250, 34, 0.1, 'pie', 24);
  board(18960, 34, 0.1, 'signal', 22);

  for (let s = LOOP; s < TUNNEL.from - 220; s += 44) {
    const c = at(s);
    put('lamp_arm', s, edgeR(c) + 1.7, { variant: 1 });
    lamp(s, edgeR(c) - 2.2, 13, 1.1);
    const left = farL(at(s + 22));
    put('lamp_arm', s + 22, left - 1.7, { yaw: HALF_TURN, variant: 1 });
    lamp(s + 22, left + 2.2, 13, 1);
  }
}

function wacker({ at, edgeR, farL, put, lamp, building, run, cover }: Yard): void {
  for (const [from, to] of [[WACKER, TUNNEL.from], [TUNNEL.to, LAKE_START + 480]] as const) {
    // Retaining walls that grow with the cutting.
    for (let s: number = from; s + 12 <= to; s += 12) {
      const a = at(s), b = at(s + 12), tall = Math.max(a.trench, b.trench);
      if (tall < 0.03) continue;
      put('wall_trench', s, edgeR(a) + 0.75, { dEnd: edgeR(b) + 0.75, tall });
      put('wall_trench', s, farL(a) - 0.75, { dEnd: farL(b) - 0.75, flip: true, tall });
    }
  }
  for (let s = TUNNEL.from - 200; s < TUNNEL.from - 10; s += 36) {
    const c = at(s);
    put('lamp_trench', s, edgeR(c) + 0.7);
    lamp(s, edgeR(c) - 1.8, 9, 0.72);
    put('lamp_trench', s + 18, farL(c) - 0.7, { yaw: HALF_TURN });
    lamp(s + 18, farL(c) + 1.8, 9, 0.6);
  }
  // Lower lanes keep the original portal. A parallel street climbs over
  // the lintel, with its own parapets, lights and blocks above the roof.
  run('barrier_jersey', DECK.from, DECK.to, () => DECK.divider - .18);
  run('barrier_jersey', DECK.from, DECK.to, () => DECK.divider + .18, { upper: true });
  run('barrier_jersey', DECK.from, DECK.to, c => edgeR(c) + .25, { upper: true });
  run('ramp_girder', DECK.from + 12, DECK.to - 12, () => DECK.divider + RAMP_MID - GORE_D, { upper: true, h: -.08 });
  for (let s = DECK.from + 40; s < DECK.to - 28; s += 43) {
    put('lamp_arm', s, edgeR(at(s)) + 1.5, { upper: true, variant: 1 });
    lamp(s, edgeR(at(s)) - 2.4, 13, 1, 'upper');
  }
  // Frontages face the upper street, so the left row turns round and its floors stay off the tunnel roof.
  for (let s = TUNNEL.from + 144, i = 0; s < TUNNEL.to - 60; s += 56, i++) {
    const side = i % 2 ? -1 : 1;
    put(BACK_ROW[i % BACK_ROW.length]!, s, side > 0 ? 33 : -25, { h: 6, yaw: side > 0 ? 0 : HALF_TURN, tall: .8 + (i % 5) * .16 });
  }
  put('tunnel_portal', TUNNEL.from, 0);
  put('tunnel_portal', TUNNEL.to, -2.9, { yaw: HALF_TURN });
  put('sign_large', TUNNEL.from - 1.7, laneCentre(1.5), { h: 7.2, variant: signVariant('clearance') });
  building('podium_brutal', TUNNEL.from + 6, 28, 1, -HALF_TURN / 2, 1);
  put('slab_stone', TUNNEL.from + 46, -34, { h: 7, tall: 1.2, yaw: -HALF_TURN / 2 });
  put('tower_deco', TUNNEL.from + 50, 46, { h: 7, tall: 1, yaw: -HALF_TURN / 2 });

  const { bay } = TUNNEL;
  for (let s: number = TUNNEL.from; s < TUNNEL.to; s += bay) {
    const shaft = s >= TUNNEL.emerald && ((s - TUNNEL.emerald) / bay) % 6 === 3;
    // The wall reflection can land in another bay, so carry the fixture index through to the shader.
    const variant = (s - TUNNEL.from) / bay, seed = (variant * TUNNEL.wearStep) % 1;
    put(shaft ? 'tunnel_shaft' : 'tunnel_bay', s, 0, { dEnd: 0, variant, seed });
    for (const d of TUNNEL_SHAPE.tubes) lamp(s + 6, d, 4.91, seed > .93 ? 0 : seed > .84 ? .14 : .46, 'under');
    if (shaft) lamp(s + 6, 8.4, 6.4, .9, 'under');
  }
  // Emergency exits sit between the ribs, with a second door at each cross passage.
  for (let s = TUNNEL.from + 48, i = 0; s < TUNNEL.to - 16; s += i++ % 3 ? 96 : 132) {
    put('service_door', s, TUNNEL_SHAPE.right - .06);
    if (i % 3 === 0) put('service_door', s + 8, TUNNEL_SHAPE.right - .06);
  }
  cover(TUNNEL.from, TUNNEL.to);
}
