import { LAKE_LEVEL } from './corridor';
import { makeFrame } from './track';
import { rng } from '../sim/rng';
import type { AssetName, Yard } from './layout';

export const LAKE_BRIDGES = [23700, 24800, 25940, 27340, 28600, 29920] as const;

/** The lake is on the passenger side. Beyond the toll plaza the shipping channel opens on both sides. */
export function layShore({ track, at, put, arc, guide, lamp, cover, signals, edgeR, farL, glint, toll }: Yard): void {
  const random = rng(312), frame = makeFrame();
  guide(22900, [['lake', 1.5]]);
  guide(24400, [['oak', 1.5]]);
  guide(26600, [['lake', 1.5]]);
  guide(29240, [['skyway', 1.5]]);
  arc(30740, [['calumet', 1.5]]);
  guide(35900, [['rockford', 1.5]]);
  guide(38340, [['rockford', 1.5]]);
  guide(39700, [['chicago', 2]]);
  for (const s of [23500, 26300, 28700, 31160, 36450, 38000]) signals(s);
  for (const s of LAKE_BRIDGES) {
    put(s === 23700 || s === 25940 || s === 28600 ? 'lake_bow' : 'lake_arch', s, -2);
    cover(s - 2, s + 2);
  }
  for (let i = 0; i < 10; i++) {
    const right = 24930 + i * 32, left = right + 620;
    put('curve_right', right, farL(at(right)) - 1, { yaw: -.25 });
    put('curve_left', left, edgeR(at(left)) + 1, { yaw: .25 });
  }
  /** A building on the far side, with its feet at the waterline. */
  const quay = (asset: AssetName, s: number, gap: number, turn: number, tall: number) => {
    track.sample(s, frame);
    put(asset, s, farL(at(s)) - gap, { h: LAKE_LEVEL - frame.py + 24 * frame.ry, yaw: Math.PI + turn, tall });
  };
  const towers: readonly AssetName[] = ['tower_facet', 'slab_curtain', 'tower_deco', 'slab_stone', 'midrise_deco', 'campus_twin'];
  for (let i = 0, s = 23000; s < 30500; i++, s += 85 + random() * 45) {
    if (Math.abs(s - 25180) < 106 || Math.abs(s - 27710) < 125) continue;
    const approach = (s > 24750 && s < 25180) || (s > 27280 && s < 27710);
    const front = approach ? (i % 2 ? 'slab_stone' : 'midrise_deco') : towers[i % towers.length]!;
    quay(front, s, 25 + random() * 50, random() * .4, .65 + random() * .65);
    quay(towers[(i * 5 + 3) % towers.length]!, s + 38, 145 + random() * 75, random(), 1.1 + random());
  }
  quay('tower_braced', 25180, 51, -.25, 1);
  quay('tower_monolith', 27710, 83, .48, 1);
  for (let s = 23000; s < 30400; s += 24) {
    const edge = edgeR(at(s));
    put('revetment', s, edge, { dEnd: edgeR(at(s + 24)) });
    // On the coping, which leans with the road.
    glint({ s, d: edge + .35, h: .78, banked: true, color: [.18, 2.6, 4.5], halo: .9, size: .18 });
  }
  for (const s of [31280, 31318]) toll(s, 8, .67);
  for (const start of [31800, 34168]) {
    // Rise towards the navigation span, then settle back to the approach height.
    for (let i = 0; i < 28; i++) {
      const s = start + 32 * i;
      put('sky_truss', s, -1.2, { dEnd: -1.2, variant: i });
    }
    for (let s = start; s < start + 896; s += 32) lamp(s, 13.8, 12.25, 1.05);
  }
  for (const s of [32950, 33430, 33910]) put('sky_pylon', s, -1.2);
  for (let s = 30560, i = 0; s < 38400; s += 156, i++) {
    const side = i % 2 ? 1 : -1, c = at(s);
    const h = -track.sample(s, frame).py;
    const edge = side > 0 ? edgeR(c) : farL(c);
    const yaw = (side > 0 ? 0 : Math.PI) + random() * .75;
    put(i % 3 ? 'cargo_crane' : 'refinery', s, edge + side * (92 + random() * 64), { h, yaw, tall: .85 + random() * .5 });
    put(i % 4 ? 'logistics_tanks' : 'refinery', s, edge - side * (230 + random() * 54), { h, yaw, tall: 1.35 });
  }
}
