import { rng } from '../sim/rng';
import { DISTRICTS, LAKE_START, lampsAt, LANE, LED_LIT, RETURN_LIGHTS, type Section, TUNNEL } from './corridor';
import { layDowntown } from './downtown';
import { KENNEDY_SPLIT } from './fork';
import { HAZARDS } from './hazards';
import { laneCentre, type LaneSchedule, SHUT } from './lanes';
import { signVariant, type SignId } from './signs';
import { LAKE_BRIDGES, layShore } from './shore';
import type { Post } from './skyways';
import { makeSection, sectionAt, type Track } from './track';
import { TRAPS } from './traps';

/** Scenery models by kit file. Names match the asset table in assets/blender/README.md. */
export const HIGHWAY_ASSETS = [
  'gantry_truss', 'gantry_smart', 'gantry_cantilever', 'sign_large', 'sign_post', 'sign_diamond', 'signal_head',
  'lamp_highmast', 'lamp_twin', 'lamp_arm', 'lamp_trench', 'barrier_jersey', 'barrier_glare', 'guardrail', 'wall_trench',
  'wall_sound', 'overpass_steel', 'overpass_concrete', 'bridge_ped', 'toll_arch', 'rail_viaduct', 'rail_track',
  'rail_station', 'train_car', 'barrel', 'arrow_truck', 'tree_bare_a', 'tree_bare_b', 'pylon', 'billboard_led',
] as const;
export const ARCHITECTURE_ASSETS = [
  'campus_slab', 'campus_twin', 'campus_curve', 'campus_atrium', 'parking_deck', 'logistics_dock', 'logistics_tanks',
  'water_tower', 'oasis', 'ohare_tower', 'terminal_hall', 'hangar', 'jetliner', 'approach_lights', 'loft_block',
  'loft_corner', 'midrise_deco', 'church', 'skyline',
] as const;
/** Built in code by src/render/cityKit.ts. A kit file with a model of the same name replaces it. */
export const CITY_ASSETS = [
  'revetment', 'lake_arch', 'lake_bow', 'curve_right', 'curve_left', 'cargo_crane', 'refinery', 'sky_truss', 'sky_pylon',
  'tower_monolith', 'tower_braced', 'tower_facet', 'tower_deco', 'tower_corn', 'slab_curtain', 'slab_stone', 'podium_brutal', 'podium_shop', 'skybridge', 'blade_sign',
  'skyway_deck', 'skyway_lit', 'skyway_pier', 'service_door', 'ramp_girder', 'halogen_mast', 'gantry_arc', 'tunnel_bay', 'tunnel_shaft', 'tunnel_portal', 'crash_cushion',
] as const;
export type AssetName = (typeof HIGHWAY_ASSETS)[number] | (typeof ARCHITECTURE_ASSETS)[number] | (typeof CITY_ASSETS)[number];

export interface Placement {
  readonly asset: AssetName;
  readonly s: number;
  readonly d: number;
  /** Offset at the far end of a bend segment, when the road edge moves. */
  readonly dEnd?: number;
  readonly upper?: boolean;
  readonly h: number;
  /** Turn relative to the road, radians, positive to the right. */
  readonly yaw: number;
  readonly stretch: number;
  readonly tall: number;
  readonly variant: number;
  readonly seed: number;
  /** Bend segments that run against the direction of travel, so their face points the other way. */
  readonly flip: boolean;
  /** Bend segments that follow a skyway instead of the road. */
  readonly span?: readonly [Post, Post];
  /** Index into HAZARDS for objects the player can knock away. */
  readonly hazard?: number;
}

export interface Cover {
  readonly from: number;
  readonly to: number;
  /** Angled deck, with the same endpoints as the rendered box girder. */
  readonly span?: readonly [Post, Post];
}

/** A street lamp head, for baking light onto the road and lighting cars. */
export interface Lamp {
  readonly s: number; readonly d: number; readonly h: number; readonly power: number;
  /** Hangs below the roof of the tunnel, so the roof does not shade it. */
  readonly mount: 'road' | 'under' | 'upper';
}

/** A light on its own, without a model: runway lamps, distant houses. */
export interface Glint {
  readonly banked?: boolean;
  readonly s: number; readonly d: number; readonly h: number; readonly size: number;
  readonly color: readonly [number, number, number]; readonly halo: number;
}

export interface Layout {
  readonly placements: readonly Placement[];
  readonly lamps: readonly Lamp[];
  readonly glints: readonly Glint[];
  /** Stretches of road under a bridge, sorted. */
  readonly covers: readonly Cover[];
}

/** Rail in the median: how far the track runs, and where trains appear and leave, under the bridges at either end. */
export interface RailLine {
  readonly asset: 'rail_track' | 'rail_viaduct';
  readonly track: readonly [number, number];
  readonly from: number;
  readonly to: number;
  /** Narrowest median the track fits in. */
  readonly median: number;
  /** Height of the rails, and each track's distance from the middle. */
  readonly rail: number;
  readonly gauge: number;
}
export const RAIL_LINES: readonly RailLine[] = [
  { asset: 'rail_track', track: [9720, 13320], from: 10020, to: 13180, median: 12.5, rail: 0.52, gauge: 3.7 },
  { asset: 'rail_viaduct', track: [4584, 6504], from: 4600, to: 6490, median: 8.8, rail: 7.8, gauge: 2.05 },
  { asset: 'rail_viaduct', track: [16968, 19224], from: 16980, to: 19212, median: 8.8, rail: 7.8, gauge: 2.05 },
];
/** The level ground of the airport, where jets cross the road on final approach, and where another passes beside it, coming the other way. */
export const AIRFIELD = { from: 5350, to: 8390, crossing: 7420, alongside: 5250 } as const;

/** Models that carry their own lamps, worked out in solid.frag from their shape. The code rides in the variant, above every sign and tunnel bay.
 * A barrel without a lamp has one too, to be told from other things in reflective paint.
 * A wall adds how far it starts before the next lamp beside it: in half panels in the Kennedy trench, every two metres along a sound wall. */
export const LIT = { terminal: 301, tower: 302, hangar: 303, jet: 304, overpass: 305, train: 306, flyover: 307, deco: 308, corn: 309, toll: 310, oasis: 311, water: 312, footbridge: 313, flare: 314, taper: 315, barrel: 316, wall: 320, trench: 350 } as const;
const LIT_MODELS: Partial<Record<AssetName, number>> = {
  terminal_hall: LIT.terminal, ohare_tower: LIT.tower, hangar: LIT.hangar, tower_deco: LIT.deco, tower_corn: LIT.corn, water_tower: LIT.water,
  overpass_steel: LIT.overpass, overpass_concrete: LIT.overpass, bridge_ped: LIT.footbridge, oasis: LIT.oasis, toll_arch: LIT.toll,
};
/** How far the two rows of lamps in the keel of the Oasis are from its middle. */
export const OASIS_SLOT = 2.6;
/** Lamps on the right-hand wall of the Kennedy trench. The ones across the road stand halfway between. */
const TRENCH_LAMPS = { from: 9912, gap: 36 } as const;
/** Street lamps in the open. */
const STREET_LAMPS = { from: 20, gap: 52 } as const;
/** Bridges over the open road, each with its depth. */
const BRIDGES = [
  ['overpass_concrete', 2230, 14], ['bridge_ped', 3010, 4], ['overpass_steel', 3720, 14], ['oasis', 4390, 24], ['overpass_concrete', 6590, 14],
  ['overpass_steel', 8420, 14], ['overpass_concrete', 9320, 14], ['overpass_steel', 22780, 14], ['overpass_concrete', 37640, 14],
] as const;
/** Move a post and its pool together, just before the structure in their way. */
const clearPost = (s: number): number => {
  // Three sign trusses, an Oak Street chevron and a roadside sign share a post's station.
  if (s === 5100 || s === 22900 || s === 35900 || s === 25058 || s === 35640) return s - 5;
  const lake = LAKE_BRIDGES.find(bridge => Math.abs(s - bridge) < 3);
  if (lake) return lake - 5;
  const under = BRIDGES.find(([, bridge, depth]) => Math.abs(s - bridge) < depth / 2 + 1);
  return under ? under[1] - under[2] / 2 - 3 : s;
};

const HALF_TURN = Math.PI;
/** Lengths of the bend segments, as authored in the kit. */
export const BEND: Partial<Record<AssetName, number>> = {
  barrier_jersey: 10, barrier_glare: 10, guardrail: 10, wall_trench: 12, wall_sound: 12, rail_viaduct: 24, rail_track: 12, rail_station: 48,
  sky_truss: 32, revetment: 24, skyway_deck: 12, skyway_lit: 12, ramp_girder: 12, tunnel_bay: 12, tunnel_shaft: 12,
};

/** Ground height beside the road relative to the pavement: up on the trench rim, down below structures. */
export const groundBeside = (c: Section): number => c.trench * 7.5 - c.raised * 8;
export const MEDIAN_HEIGHT = -.12;

const edgeR = (c: Section) => c.lanes * LANE + c.shoulderR;
const farL = (c: Section) => -(2 * c.shoulderL + c.median + c.oncoming * LANE + c.shoulderR);
/** Metres from the centre of a block to its outer trim, end and main facade. */
export const BLOCKS: Partial<Record<AssetName, { front: number; end: number; wall: number }>> = {
  loft_block: { front: 14, end: 31, wall: 11.45 },
  loft_corner: { front: 15.8, end: 21, wall: 14 },
  midrise_deco: { front: 18.3, end: 17.9, wall: 14.75 },
};
/** The level airfield starts at each carriageway's actual edge, including where the median widens. */
export function onRoad(s: number, d: number): number {
  if (s < AIRFIELD.from || s > AIRFIELD.to) return Math.max(-24, Math.min(24, d));
  const c = sectionAt(s, makeSection());
  return Math.max(farL(c), Math.min(edgeR(c), d));
}

type Across = (c: Section) => number;
/** Tools for placing things beside the road, shared by the parts of the layout. */
export interface Yard {
  readonly track: Track;
  readonly at: (s: number) => Section;
  readonly edgeR: Across;
  readonly farL: Across;
  readonly put: (asset: AssetName, s: number, d: number, more?: Partial<Placement>) => void;
  readonly run: (asset: AssetName, from: number, to: number, d: Across, more?: Partial<Placement>, when?: (c: Section) => boolean) => void;
  readonly lamp: (s: number, d: number, h: number, power: number, mount?: Lamp['mount']) => void;
  readonly building: (asset: AssetName, s: number, gap: number, side: 1 | -1, turn?: number, tall?: number) => void;
  /** Sign bridges: a straight truss, or an arch for the interchange. */
  readonly guide: (s: number, ids: readonly (readonly [SignId, number])[]) => void;
  readonly arc: (s: number, ids: readonly (readonly [SignId, number])[]) => void;
  readonly signals: (s: number) => void;
  readonly toll: (s: number, d: number, stretch: number) => void;
  readonly board: (s: number, d: number, yaw: number, id: SignId, h?: number) => void;
  readonly glint: (glint: Glint) => void;
  readonly cover: (from: number, to: number, span?: Cover['span']) => void;
}

export function buildLayout(track: Track, lanes: LaneSchedule): Layout {
  const random = rng(1990);
  const placements: Placement[] = [];
  const lamps: Lamp[] = [];
  const glints: Glint[] = [];
  const covers: Cover[] = [];
  const OHARE = DISTRICTS.find((x) => x.id === 'ohare')!.start, LOOP = DISTRICTS.find((x) => x.id === 'loop')!.start, END = track.length;

  const at = (s: number): Section => sectionAt(track.wrap(s), makeSection());
  const edgeL = (c: Section) => -c.shoulderL;
  const put = (asset: AssetName, s: number, d: number, more: Partial<Placement> = {}) => {
    placements.push({ asset, s: track.wrap(s), d, h: 0, yaw: 0, stretch: 1, tall: 1, variant: 0, seed: random() * 0.98, flip: false, ...more });
  };
  /** Repeat a bend segment over [from, to) with the offset evaluated at both ends. */
  const run = (asset: AssetName, from: number, to: number, d: (c: Section) => number, more: Partial<Placement> | ((s: number) => Partial<Placement>) = {}, when?: (c: Section) => boolean) => {
    const n = Math.max(1, Math.round((to - from) / BEND[asset]!)), len = (to - from) / n;
    for (let i = 0; i < n; i++) {
      const s = from + i * len, a = at(s), b = at(s + len);
      if (when && !when(a)) continue;
      put(asset, s, d(a), { dEnd: d(b), stretch: len / BEND[asset]!, ...(typeof more === 'function' ? more(s) : more) });
    }
  };
  const lamp = (s: number, d: number, h: number, power: number, mount: Lamp['mount'] = 'road') => void lamps.push({ s: track.wrap(s), d, h, power, mount });

  /* Edges of the road. */
  run('barrier_glare', 0, END, (c) => edgeL(c) - 0.42, {}, (c) => c.median < 6);
  run('barrier_jersey', 0, END, (c) => edgeL(c) - 0.42, {}, (c) => c.median >= 6);
  run('barrier_jersey', 0, END, (c) => edgeL(c) - c.median + 0.42, {}, (c) => c.median >= 6);
  run('guardrail', 0, END, (c) => edgeR(c) + 0.25, {}, (c) => c.trench < 0.5 && c.raised < 0.5);
  // Along the lake the wall comes down, so there is water to see over it.
  const shore = (s: number) => Math.max(0, Math.min(1, (s - 22960) / 60, (30440 - s) / 60));
  run('barrier_jersey', 0, END, (c) => edgeR(c) + 0.35, (s) => ({ tall: 1 - .34 * shore(s) }), (c) => c.trench >= 0.5 || c.raised >= 0.5);
  run('barrier_jersey', 0, END, (c) => farL(c) - 0.35);
  const wrap = (gap: number, spacing: number) => ((gap % spacing) + spacing) % spacing;
  const towards = (gap: number) => LIT.trench + wrap(gap, TRENCH_LAMPS.gap) / 6;
  run('wall_trench', 9900, 13344, (c) => edgeR(c) + 0.75, (s) => ({ variant: towards(TRENCH_LAMPS.from - s) }), (c) => c.trench > 0.9);
  // A flipped wall runs back from its far end.
  run('wall_trench', 9900, 13344, (c) => farL(c) - 0.75, (s) => ({ flip: true, variant: towards(s + BEND.wall_trench! - TRENCH_LAMPS.from - TRENCH_LAMPS.gap / 2) }), (c) => c.trench > 0.9);
  for (const { asset, track: [from, to], median } of RAIL_LINES) run(asset, from, to, (c) => edgeL(c) - c.median / 2, {}, (c) => c.median > median);
  run('rail_station', 11496, 11592, (c) => edgeL(c) - c.median / 2);
  const beside = (first: number) => (s: number) => ({ variant: LIT.wall + wrap(first - s, STREET_LAMPS.gap) / 2 });
  run('wall_sound', 960, 1260, (c) => edgeR(c) + 7, beside(STREET_LAMPS.from + 26));
  run('wall_sound', 2040, 2328, (c) => farL(c) - 7, { flip: true });
  run('wall_sound', 3400, 3640, (c) => edgeR(c) + 6, beside(STREET_LAMPS.from + 26));
  run('wall_sound', 9360, 9648, (c) => edgeR(c) + 6, beside(STREET_LAMPS.from));

  /* Street lighting changes character with each district. */
  const led = (s: number) => +LED_LIT.has(lampsAt(s));
  const inTrench = (s: number) => s > 9880 && s < 13360;
  for (let post: number = STREET_LAMPS.from; post < END - 26; post += STREET_LAMPS.gap) {
    const s = clearPost(post);
    if (inTrench(s) || (s > 4560 && s < 6540) || (s > LOOP - 30 && s < LAKE_START + 80)) continue;
    const across = clearPost(post + 26), c = at(s), other = at(across);
    if (s < OHARE || s > RETURN_LIGHTS) {
      // Seat the pedestal on the ballast while keeping the heads at their original height.
      put('lamp_twin', s, edgeL(c) - c.median / 2, { h: MEDIAN_HEIGHT, tall: 1.074 });
      lamp(s, edgeL(c) - c.median / 2 + 3.4, 14, 1.15);
      lamp(s, edgeL(c) - c.median / 2 - 3.4, 14, 1);
      if (c.raised < 0.1) {
        put('lamp_arm', across, edgeR(other) + 1.7, { variant: led(across) });
        lamp(across, edgeR(other) - 2.2, 13, 1.1);
      }
    } else {
      // On the parapet, or on the rock beside the lake.
      put('lamp_arm', s, edgeR(c) + 1.7, { h: c.raised > 0.3 && !shore(s) ? 0.6 : 0, variant: led(s) });
      lamp(s, edgeR(c) - 2.2, 13, 1.25);
      put('lamp_arm', across, farL(other) - 1.7, { yaw: HALF_TURN, h: other.raised > 0.3 ? 0.6 : 0, variant: led(across) });
      lamp(across, farL(other) + 2.2, 13, 1.1);
    }
  }
  for (let post = 4580; post < 6540; post += 52) {
    const s = clearPost(post), c = at(s);
    put('lamp_arm', s, edgeR(c) + 1.7, { h: c.raised > 0.3 ? 0.6 : 0, variant: led(s) });
    lamp(s, edgeR(c) - 2.2, 13, 1.3);
  }
  for (let s: number = TRENCH_LAMPS.from; s < 13344; s += TRENCH_LAMPS.gap) {
    const c = at(s), across = s + TRENCH_LAMPS.gap / 2, left = farL(at(across));
    put('lamp_trench', s, edgeR(c) + 0.7);
    lamp(s, edgeR(c) - 1.8, 9, 0.72);
    put('lamp_trench', across, left - 0.7, { yaw: HALF_TURN });
    lamp(across, left + 1.8, 9, 0.6);
  }
  const mast = (s: number, d: number) => {
    put('lamp_highmast', s, d, { h: groundBeside(at(s)), variant: led(s) });
    lamp(s, d, 30, 3.4);
  };
  for (const s of [1420, 1560, 1700, 3080, 3260, 5150, 5400, 6700, 6900, 7300, 7650, 7950, 8900, 9080]) mast(s, edgeR(at(s)) + 26 + random() * 14);
  for (const s of [1490, 1640, 3170, 5280, 6800, 7450, 7800, 9000]) mast(s, farL(at(s)) - 26 - random() * 14);
  for (let s = LAKE_START + 140; s < 22900; s += 170) {
    mast(s, edgeR(at(s)) + 34);
    mast(s + 85, farL(at(s)) - 30);
  }

  /* Overhead structures. */
  const span = (c: Section) => (edgeR(c) - edgeL(c) + 3.4) / 30;
  const middle = (c: Section) => (edgeR(c) + edgeL(c)) / 2;
  const signals = (s: number) => {
    const c = at(s);
    put('gantry_smart', s, middle(c), { stretch: span(c) });
    for (const side of [-1, 1]) lamp(s, middle(c) + side * 13 * span(c), 5.6, .32, 'under');
    for (let l = 0; l < Math.round(c.lanes); l++) {
      const shut = SHUT.some((k) => k.lane === l && k.from - s < 760 && k.to - s > 40);
      const ending = !shut && lanes.openAhead(l, s) < 420;
      put('signal_head', s - 0.8, laneCentre(l), { h: 5.75, variant: shut ? 1 : ending ? 2 : 0 });
    }
  };
  for (const s of [180, 700, 1240, 1740, 1980, 2560, 3130, 3480, 3830, 4250, 5890, 8740, 8930, 10600, 10890, 11990]) signals(s);

  const guide = (s: number, ids: readonly (readonly [SignId, number])[], frame: AssetName = 'gantry_truss', size = 1) => {
    const c = at(s);
    put(frame, s, middle(c), { stretch: span(c) });
    for (const [id, lane] of ids) {
      put('sign_large', s - 1.35, laneCentre(lane), { h: 5.3, stretch: size, tall: size, variant: signVariant(id) });
      lamp(s - 1.6, laneCentre(lane), 5.3, .5, 'under');
    }
  };
  const arc: Yard['arc'] = (s, ids) => guide(s, ids, 'gantry_arc', 1.4);
  guide(440, [['chicago', 1.2], ['roselle-half', 3.6]]);
  guide(1090, [['chicago', 1.5], ['roselle', 4.4]]);
  guide(2380, [['chicago', 1.2], ['woodfield', 4]]);
  guide(2820, [['ohare-2', 1.4], ['golf', 4.4]]);
  guide(4080, [['kennedy', 1], ['ohare-2', 3.2]]);
  guide(5100, [['kennedy', 1], ['ohare', 3.4]]);
  guide(6230, [['kennedy', 1.2], ['ohare', 3.5]]);
  guide(8250, [['kennedy', 0.8], ['mannheim', 2.8]]);
  guide(9560, [['loop', 1], ['cumberland', 3.2]]);
  run('barrier_jersey', KENNEDY_SPLIT.from, KENNEDY_SPLIT.to, () => KENNEDY_SPLIT.divider);
  for (const s of [10790, 11315]) arc(s, [['express', .55], ['local', 3.15]]);
  guide(12240, [['loop', 0.8], ['ohio', 3]]);
  const cantilever = (s: number, id: SignId) => {
    const d = edgeR(at(s)) + 1.2;
    put('gantry_cantilever', s, d);
    put('sign_large', s - 1.35, d - 5.4, { h: 5.3, variant: signVariant(id) });
  };
  cantilever(3340, 'woodfield');
  cantilever(7060, 'ohare');
  cantilever(8620, 'cumberland');
  cantilever(10180, 'addison');
  cantilever(11620, 'fullerton');
  cantilever(12880, 'ohio');

  const bridge = (asset: 'overpass_steel' | 'overpass_concrete' | 'bridge_ped' | 'oasis', s: number, depth: number) => {
    put(asset, s, 0, { variant: LIT_MODELS[asset] });
    // The wall packs on the pier caps, and the slots let into the keel of the Oasis, one over each lane.
    if (asset.startsWith('overpass')) for (const d of [-3, -16]) lamp(s, d, 4.6, 0.9, 'under');
    if (asset === 'oasis') for (let l = 0; l < Math.round(at(s).lanes); l++) for (const side of [-OASIS_SLOT, OASIS_SLOT]) lamp(s + side, laneCentre(l), 6.2, .34, 'under');
    covers.push({ from: s - depth / 2, to: s + depth / 2 });
  };
  for (const [asset, s, depth] of BRIDGES) bridge(asset, s, depth);
  [10020, 10290, 10470, 10700, 10960, 11160, 11380, 11690, 11860, 12080, 12330, 12520, 12760, 12990, 13180].forEach((s, i) => {
    if (i % 5 === 3) bridge('bridge_ped', s, 4);
    else bridge(i % 2 ? 'overpass_concrete' : 'overpass_steel', s, 14);
  });
  const toll = (s: number, d: number, stretch: number) => {
    put('toll_arch', s, d, { stretch, variant: LIT_MODELS.toll_arch });
    // A pair of illuminators to a pool.
    for (const x of [-10.18, -2.78, 4.62, 12.02]) lamp(s - 1.9, d + x * stretch, 6.3, .4, 'under');
  };
  for (const s of [2660, 2690]) toll(s, middle(at(s)), span(at(s)) * 30 / 34);

  /* Roadside furniture. */
  for (const s of [330, 1960, 3440, 5820, 8880, 10840, 11930]) put('sign_diamond', s, edgeR(at(s)) + 2, { variant: signVariant('merge') });
  for (const s of [4640, 7120, 13720, 14120, 23100, 24140]) put('sign_diamond', s, edgeR(at(s)) + 1.4, { variant: signVariant(s === 7120 ? 'wet' : 'curve') });
  for (let s = 260; s < END; s += 610) {
    if (inTrench(s) || (s > LOOP && s < LAKE_START)) continue;
    const ids: readonly SignId[] = ['speed', 'mile', 'tollway'];
    put('sign_post', s, edgeR(at(s)) + 2.2, { variant: signVariant(ids[Math.floor(s / 610) % 3]!) });
  }
  const board = (s: number, d: number, yaw: number, id: SignId, h = 0) => put('billboard_led', s, d, { yaw, h, variant: signVariant(id) });
  board(860, 46, 0.24, 'noodle');
  board(2130, 44, 0.2, 'signal');
  board(3620, -78, -0.22, 'pie');
  board(5000, 48, 0.25, 'signal');
  board(8780, 50, 0.3, 'noodle');
  board(10400, 38, 0.2, 'pie', 7.5);
  board(11080, -66, -0.18, 'noodle', 7.5);
  board(12170, 36, 0.2, 'signal', 7.5);
  board(12930, -60, -0.2, 'pie', 7.5);

  /* Buildings, both sides, chosen by hand per district and jittered so no two stretches match. */
  const building = (asset: AssetName, s: number, gap: number, side: 1 | -1, turn = 0, tall = 0.9 + random() * 0.25) => {
    const c = at(s), d = side > 0 ? edgeR(c) + gap : farL(c) - gap;
    put(asset, s, d, { h: groundBeside(c), yaw: (side > 0 ? 0 : HALF_TURN) + turn, tall, variant: LIT_MODELS[asset] ?? 0 });
  };
  const campus: readonly AssetName[] = ['campus_twin', 'campus_slab', 'parking_deck', 'campus_curve', 'campus_atrium', 'campus_slab', 'campus_twin', 'campus_curve'];
  for (let i = 0; i < 25; i++) {
    const s = 60 + i * 172 + random() * 50;
    if (Math.abs(s - 4390) < 90) continue;
    building(campus[(i * 3 + 1) % campus.length]!, s, 52 + random() * 70, 1, (random() - 0.5) * 0.5);
    building(campus[(i * 5 + 2) % campus.length]!, s + 86, 60 + random() * 80, -1, (random() - 0.5) * 0.5);
    if (i % 3 === 0) building(campus[(i + 4) % campus.length]!, s + 40, 190 + random() * 60, 1, random());
  }
  building('water_tower', 1980, 60, 1);
  building('water_tower', 9240, 70, -1);
  for (let s = 100; s < OHARE + 400; s += 290) building('pylon', s, 150, -1, HALF_TURN / 2);
  building('terminal_hall', 5650, 120, -1);
  building('terminal_hall', 5950, 150, -1, 0.35);
  building('ohare_tower', 6320, 110, -1);
  building('parking_deck', 5300, 60, -1);
  building('parking_deck', 5480, 58, 1);
  for (const [s, gap, side] of [[7050, 90, 1], [7250, 105, 1], [7900, 80, -1], [8100, 95, -1]] as const) building('hangar', s, gap, side);
  for (const [s, gap, side] of [[4760, 60, 1], [5950, 64, 1], [6900, 70, -1], [8300, 62, 1], [8560, 60, -1], [8720, 70, 1], [9080, 60, -1], [9500, 74, 1]] as const) {
    building('logistics_dock', s, gap, side);
  }
  for (const [s, gap, side] of [[4980, 90, -1], [8420, 100, 1], [9380, 80, -1]] as const) building('logistics_tanks', s, gap, side);
  const row = ['loft_block', 'loft_corner', 'midrise_deco', 'loft_block', 'loft_corner', 'loft_block', 'midrise_deco'] as const;
  // Leave the trench wall clear of the whole block, including its long side when turned across the road.
  const block = (asset: typeof row[number], s: number, gap: number, side: 1 | -1) => {
    const turned = random() >= .5, bounds = BLOCKS[asset]!;
    const depth = turned ? bounds.end : bounds.front;
    building(asset, s, Math.max(gap, depth + 1.25), side, turned ? HALF_TURN / 2 : 0);
  };
  for (let i = 0; i < 56; i++) {
    const s = 9930 + i * 61 + random() * 14;
    if (Math.abs(s - 11090) > 45) block(row[i % row.length]!, s, 17 + random() * 9, 1);
    block(row[(i * 2 + 3) % row.length]!, s + 28, 17 + random() * 10, -1);
    if (i % 2) building(row[(i + 5) % row.length]!, s, 62 + random() * 40, i % 4 === 1 ? 1 : -1, random() * 6);
  }
  building('church', 11090, 34, 1);
  building('church', 12700, 40, -1);
  building('water_tower', 12420, 60, 1);

  /* Trees where there is a verge. */
  for (let s = 40; s < END; s += 23) {
    const c = at(s);
    if (inTrench(s) || c.raised > 0.05 || (s > 5200 && s < 8100) || (s > LOOP - 200 && s < LAKE_START + 200)) continue;
    if (random() < 0.62) put(random() < 0.5 ? 'tree_bare_a' : 'tree_bare_b', s, edgeR(c) + 13 + random() * 26, { yaw: random() * 6.28, tall: 0.75 + random() * 0.6 });
    if (random() < 0.5) put(random() < 0.5 ? 'tree_bare_b' : 'tree_bare_a', s + 9, farL(c) - 13 - random() * 26, { yaw: random() * 6.28, tall: 0.75 + random() * 0.6 });
  }

  /* Work zones. */
  HAZARDS.forEach((h, i) => {
    if (h.kind === 'barrel') {
      put('barrel', h.s, h.d, { hazard: i, yaw: random() * 6, ...(h.lamp === 'flare' ? { variant: LIT.flare } : h.lamp === undefined ? { variant: LIT.barrel } : { variant: LIT.taper, seed: h.lamp }) });
    }
    else if (h.kind === 'cushion') put('crash_cushion', h.s, h.d);
    else put('arrow_truck', h.s, h.d, { variant: h.d < LANE ? 1 : 0 });
  });

  /* Airfield: approach lights marching over the road towards a runway, then the field itself. */
  for (let i = -9; i <= 9; i++) {
    const s = AIRFIELD.crossing + i * 8, d = i * 34;
    const c = at(s);
    if (d > farL(c) - 12 && d < edgeR(c) + 10) continue;
    put('approach_lights', s, d, { h: groundBeside(c), yaw: Math.sign(i) * HALF_TURN / 2, variant: i + 9 });
  }
  const runway = (s: number, d: number, h: number, size: number, halo: number, color: Glint['color']) =>
    glints.push({ s, d, h: groundBeside(at(s)) + h, size, halo, color });
  for (let i = 0; i < 190; i++) {
    const along = AIRFIELD.from + (i % 95) * 32, far = i < 95 ? 235 : 290;
    runway(along, farL(at(along)) - far, .6, .25, 1.5, i % 4 ? [0.25, 0.8, 5] : [5, 5.2, 5.4]);
  }
  for (let i = -58; i < 60; i++) runway(6950 + i * 22, 215, .6, .22, 1.3, i % 5 ? [0.3, 4.6, 1.2] : [0.25, 0.8, 5]);
  // The runway this side, between the freight dock and the hangar: an edge light either side of it, and the mist holding their light.
  for (let i = 0; i < 64; i++) runway(6030 + (i % 32) * 30, i < 32 ? 82 : 142, .8, .28, 2.4, [7, 6.6, 5.6]);
  for (let i = 0; i < 20; i++) runway(5690 + i * 140, 170, 1, 0, 34, i % 3 ? [2.4, 3.4, 6] : [2, 4.6, 4]);

  /* Far-off streets and yards, so the dark beyond the road is a lived-in place. */
  for (let i = 0; i < END / 10.9; i++) {
    const s = random() * END, side = random() < 0.5 ? 1 : -1, c = at(s);
    if ((s > LOOP && s < TUNNEL.to) || (s > 23000 && s < 36600 && (side > 0 || s > 30500))) continue;
    const base = side > 0 ? edgeR(c) : farL(c);
    const pick = random();
    glints.push({
      s, d: base + side * (120 + random() * 330), h: groundBeside(c) + 5 + random() * 9, size: 0.3, halo: 2.2 + random() * 2,
      color: pick < 0.62 ? [6, 3.1, 0.95] : pick < 0.85 ? [4.6, 4.9, 5.4] : pick < 0.93 ? [4, 0.2, 0.1] : [0.3, 3.4, 1.4],
    });
  }

  const yard: Yard = {
    track, at, edgeR, farL, put, run, lamp, building, guide, arc, signals, board, toll,
    glint: (g) => void glints.push(g), cover: (from, to, span) => void covers.push({ from, to, span }),
  };
  layDowntown(yard);
  layShore(yard);

  // Break the office park into clusters with parking ramps and setback roofs.
  for (const s of [690, 1830, 2720, 3860]) {
    building('parking_deck', s, 27, 1, -.12, .74);
    building('campus_atrium', s - 50, 185, -1, .28, 1.55);
  }
  // An apron on the far side of the approach, with a blue taxiway and green centreline.
  building('terminal_hall', 7610, 163, 1, -.18);
  building('ohare_tower', 7770, 110, 1, 0, 1.18);
  for (let i = 0; i < 66; i++) {
    const s = 7210 + i * 12;
    runway(s, 43 + 9 * Math.sin(i * .09), .85, .23, 2, [0.35, 1.4, 10]);
    if (i % 2 === 0) runway(s, 64, .85, .2, 1.6, [.3, 6, 2]);
  }
  // A second skyline rises behind the low brickwork on the trench rim.
  for (const s of [10160, 10820, 11280, 11760, 12640, 13020]) {
    building('slab_stone', s, 134, 1, -.24, .68 + random() * .45);
    building('campus_twin', s - 120, 155, -1, .16, 1.25);
  }
  // The speed traps stand on top of gantries that are already there. Only Wacker needs one of its own.
  for (const { district, s } of TRAPS) {
    const d = middle(at(s));
    if (district === 'wacker') signals(s);
    put('sign_large', s - 1.35, d, { h: 6.9, variant: signVariant('trap') });
    lamp(s - 1.6, d, 6.9, .5, 'under');
  }
  return {
    placements,
    lamps: lamps.sort((a, b) => a.s - b.s),
    glints: glints.sort((a, b) => a.s - b.s),
    covers: covers.sort((a, b) => a.from - b.from),
  };
}
