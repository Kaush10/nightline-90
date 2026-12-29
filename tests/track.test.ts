import { describe, expect, it } from 'vitest';
import architecture from '../public/models/architecture.glb?raw';
import highway from '../public/models/highway.glb?raw';
import { cityKit } from '../src/render/cityKit';
import { CLOSURES, districtAt, FORK, indoors, LANE, SECTIONS, TUNNEL, TUNNEL_SHAPE } from '../src/world/corridor';
import { CANYON } from '../src/world/downtown';
import { pavement, splitAt } from '../src/world/fork';
import { LaneSchedule } from '../src/world/lanes';
import { BEND, buildLayout, LIT } from '../src/world/layout';
import { makeFrame, makeSection, sectionAt, Track } from '../src/world/track';

const track = new Track();
/** The scene description at the front of a kit file. */
const described = (kit: string) => JSON.parse(kit.slice(kit.indexOf('{'), kit.lastIndexOf('}', kit.indexOf('BIN\0')) + 1));

describe('track', () => {
  it('is a closed loop of 40 km with no jump at the seam', () => {
    expect(track.length / 1000).toBeCloseTo(40, 0);
    const a = track.sample(track.length - 0.01, makeFrame()), b = track.sample(0.01, makeFrame());
    expect(Math.hypot(a.px - b.px, a.py - b.py, a.pz - b.pz)).toBeLessThan(0.05);
    expect(a.fx * b.fx + a.fy * b.fy + a.fz * b.fz).toBeGreaterThan(0.99999);
  });

  it('covers distance evenly, so s is a true arc length', () => {
    const a = makeFrame(), b = makeFrame();
    for (let s = 0; s < track.length; s += 97) {
      track.sample(s, a);
      track.sample(s + 2, b);
      expect(Math.hypot(a.px - b.px, a.py - b.py, a.pz - b.pz)).toBeCloseTo(2, 1);
    }
  });

  it('has continuous curvature, drivable radii and gentle grades', () => {
    let previous = track.sample(-4, makeFrame()).kappa;
    const f = makeFrame();
    for (let s = 0; s < track.length; s += 4) {
      track.sample(s, f);
      expect(Math.abs(f.kappa - previous)).toBeLessThan(1.2e-4);
      expect(Math.abs(f.kappa)).toBeLessThan(1 / 330);
      expect(Math.abs(f.grade)).toBeLessThan(0.05);
      previous = f.kappa;
    }
  });

  it('keeps an orthonormal frame and banks into every real curve', () => {
    const f = makeFrame();
    for (let s = 0; s < track.length; s += 50) {
      track.sample(s, f);
      expect(f.fx * f.rx + f.fy * f.ry + f.fz * f.rz).toBeCloseTo(0, 3);
      expect(f.rx * f.ux + f.ry * f.uy + f.rz * f.uz).toBeCloseTo(0, 3);
      expect(Math.hypot(f.ux, f.uy, f.uz)).toBeCloseTo(1, 3);
      if (Math.abs(f.kappa) > 1 / 900) expect(Math.sign(f.ry)).toBe(-Math.sign(f.kappa));
    }
  });

  it('measures signed distance across the seam', () => {
    expect(track.delta(track.length - 30, 20)).toBeCloseTo(50, 3);
    expect(track.delta(20, track.length - 30)).toBeCloseTo(-50, 3);
  });
});

describe('cross-section and lanes', () => {
  it('changes width without steps', () => {
    const a = makeSection(), b = makeSection();
    for (let s = 0; s < track.length; s += 2) {
      sectionAt(s, a);
      sectionAt(track.wrap(s + 2), b);
      expect(Math.abs(a.lanes - b.lanes)).toBeLessThan(0.05);
      expect(Math.abs(a.median - b.median)).toBeLessThan(0.2);
    }
  });

  it('starts sections inside the loop and in order', () => {
    const starts = SECTIONS.map((k) => k.at);
    expect(starts).toEqual([...starts].sort((x, y) => x - y));
    expect(starts.at(-1)!).toBeLessThan(track.length);
  });

  it('counts down to a closure and reopens after it', () => {
    const lanes = new LaneSchedule(track);
    for (const { lane, from, to } of CLOSURES) {
      expect(lanes.openAhead(lane, from - 200)).toBeGreaterThan(150);
      expect(lanes.openAhead(lane, from - 200)).toBeLessThanOrEqual(200);
      expect(lanes.openAhead(lane, (from + to) / 2)).toBe(0);
      expect(lanes.openAhead(lane, to + 30)).toBeGreaterThan(100);
    }
  });

  it('always leaves at least three open lanes', () => {
    const lanes = new LaneSchedule(track);
    for (let s = 0; s < track.length; s += 10) {
      expect([0, 1, 2, 3, 4, 5].filter((l) => lanes.openAhead(l, s) > 0).length).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('downtown', () => {
  const height = (s: number) => track.sample(s, makeFrame()).py;

  it('drives on from the Kennedy through the interchange and the Loop to Lower Wacker, the lake and the Skyway', () => {
    const passed: string[] = [];
    for (let s = 0; s < track.length; s += 20) if (districtAt(s).id !== passed.at(-1)) passed.push(districtAt(s).id);
    expect(passed).toEqual(['addams', 'ohare', 'kennedy', 'byrne', 'loop', 'wacker', 'lake', 'skyway']);
  });

  it('climbs over the interchange, then dives under the streets and stays down for the length of the tunnel', () => {
    const byrne = height((FORK.from + FORK.to) / 2), street = height(TUNNEL.from - 600);
    expect(byrne).toBeGreaterThan(street + 10);
    for (let s = TUNNEL.from + 300; s < TUNNEL.to - 300; s += 50) expect(height(s)).toBeLessThan(street - 10);
    expect(height(TUNNEL.to + 600)).toBeGreaterThan(height(TUNNEL.to - 300) + 10);
  });

  it('reverses through Oak Street and crests the shipping channel before descending to the tollway', () => {
    expect(track.sample(25000, makeFrame()).kappa).toBeGreaterThan(1 / 700);
    expect(track.sample(25600, makeFrame()).kappa).toBeLessThan(-1 / 700);
    expect(height(33800)).toBeGreaterThan(55);
    expect(height(39500)).toBeLessThan(1);
  });

  it('is closed in from portal to portal and open to the sky everywhere else', () => {
    expect(indoors(TUNNEL.from)).toBe(0);
    expect(indoors((TUNNEL.from + TUNNEL.to) / 2)).toBe(1);
    expect(indoors(TUNNEL.to)).toBe(0);
    expect(indoors(FORK.from)).toBe(0);
  });

  it('bends sharply both ways underground, banked into each turn, with the walls clear of every lane', () => {
    let left = 0, right = 0;
    const c = makeSection();
    for (let s = TUNNEL.from; s < TUNNEL.to; s += 10) {
      const f = track.sample(s, makeFrame());
      if (Math.abs(f.kappa) > 1 / 700) {
        expect(f.bank * f.kappa).toBeGreaterThan(0);
        if (f.kappa > 0) right++;
        else left++;
      }
      sectionAt(s, c);
      expect(TUNNEL_SHAPE.right).toBeGreaterThan(c.lanes * LANE + c.shoulderR);
      expect(Math.max(...TUNNEL_SHAPE.columns)).toBeLessThan(-c.shoulderL);
    }
    expect(left).toBeGreaterThan(15);
    expect(right).toBeGreaterThan(40);
  });
});

describe('scenery', () => {
  it('has a barrier on both sides of the road, all the way round', () => {
    const { placements } = buildLayout(track, new LaneSchedule(track));
    const edges = placements.filter((p) => ['barrier_jersey', 'barrier_glare', 'guardrail'].includes(p.asset));
    for (const right of [true, false]) {
      const sides = edges.filter((p) => p.d > 0 === right).map((p) => [p.s, p.s + BEND[p.asset]! * p.stretch] as const).sort((a, b) => a[0] - b[0]);
      let covered = 0;
      for (const [from, to] of sides) {
        expect(from - covered, `hole at ${covered.toFixed(0)} m`).toBeLessThan(0.1);
        covered = Math.max(covered, to);
      }
      expect(track.length - covered, 'hole at the seam').toBeLessThan(0.1);
    }
  });

  it('hangs the hull of either ramp clear of the road beside it', () => {
    const { lod0 } = cityKit().get('ramp_girder')!;
    lod0.computeBoundingBox();
    const ramps = buildLayout(track, new LaneSchedule(track)).placements.filter((p) => p.asset === 'ramp_girder');
    expect(new Set(ramps.map(({ s }) => splitAt(s)))).toHaveLength(2);
    for (const { s, d } of ramps) expect(d + lod0.boundingBox!.min.x, `at ${s.toFixed()} m`).toBeGreaterThan(pavement(s, 0, sectionAt(s, makeSection()), { left: 0, right: 0 }).right);
  });

  it('keeps buildings behind both edges of the Kennedy trench and the Loop sidewalks', () => {
    const kit = cityKit(), { nodes, meshes, accessors } = described(architecture);
    const bounds = (asset: string): { min: number[]; max: number[] }[] => {
      const drawn = kit.get(asset)?.lod0;
      if (drawn) {
        drawn.computeBoundingBox();
        return [{ min: drawn.boundingBox!.min.toArray(), max: drawn.boundingBox!.max.toArray() }];
      }
      const { mesh } = nodes.find(({ name }: { name: string }) => name === `${asset}_LOD0`);
      return meshes[mesh].primitives.map((p: { attributes: { POSITION: number } }) => accessors[p.attributes.POSITION]);
    };
    const walls = buildLayout(track, new LaneSchedule(track)).placements.filter(p => /^(slab|tower|podium|midrise|loft)_/.test(p.asset)
      && (districtAt(p.s).id === 'kennedy' || p.s > CANYON.from && p.s < CANYON.to));
    expect(walls.length).toBeGreaterThan(200);
    for (const { s, d, asset, yaw } of walls) {
      const c = sectionAt(s, makeSection()), side = Math.sign(d);
      const edge = (d > 0 ? c.lanes : c.oncoming) * LANE + c.shoulderR + (d > 0 ? 0 : 2 * c.shoulderL + c.median);
      const x = side * Math.cos(yaw), z = -side * Math.sin(yaw);
      const front = Math.min(...bounds(asset).map(({ min, max }) => x * (x < 0 ? max : min)[0]! + z * (z < 0 ? max : min)[2]!));
      expect(Math.abs(d) + front - edge, `${asset} at ${s.toFixed()} m`).toBeGreaterThan(s > CANYON.from ? 3 : 0);
    }
  });

  it('drops a pool of light on the road below each pair of lamps on the toll arches', () => {
    const { nodes } = described(highway), arch = nodes.find(({ name }: { name: string }) => name === 'toll_arch');
    const across: number[] = arch.children.map((k: number) => nodes[k]).filter(({ name }: { name: string }) => name.startsWith('emit_white')).map(({ translation }: { translation: number[] }) => translation[0]).sort((a: number, b: number) => a - b);
    expect(across).toHaveLength(8);
    const { placements, lamps } = buildLayout(track, new LaneSchedule(track));
    const arches = placements.filter((p) => p.asset === 'toll_arch');
    expect(arches.map((p) => p.s)).toEqual([2660, 2690, 31280, 31318]);
    for (const { s, d, stretch, variant } of arches) {
      expect(variant, `arch at ${s}`).toBe(LIT.toll);
      const pools = lamps.filter((l) => l.mount === 'under' && Math.abs(l.s - s) < 3).map((l) => l.d).sort((a, b) => a - b);
      expect(pools).toHaveLength(4);
      pools.forEach((pool, i) => expect(pool).toBeCloseTo(d + stretch * (across[2 * i]! + across[2 * i + 1]!) / 2, 1));
    }
  });

  it('stands the street lamps clear of the bridges', () => {
    const { placements } = buildLayout(track, new LaneSchedule(track)), half = { overpass_steel: 7, overpass_concrete: 7, bridge_ped: 2, oasis: 12, lake_arch: 2.45, lake_bow: 2.45 };
    const posts = placements.filter((p) => p.asset === 'lamp_twin' || p.asset === 'lamp_arm');
    for (const [asset, reach] of Object.entries(half)) for (const { s } of placements.filter((p) => p.asset === asset)) {
      expect.soft(posts.filter((p) => Math.abs(p.s - s) < reach), `${asset} at ${s}`).toEqual([]);
    }
  });

  it('keeps the shoulder posts and their pools beside the road as it widens', () => {
    const { placements, lamps } = buildLayout(track, new LaneSchedule(track));
    for (const { s, d, yaw, asset } of placements.filter(p => (p.asset === 'lamp_arm' || p.asset === 'lamp_trench') && !p.upper)) {
      const c = sectionAt(s, makeSection()), side = yaw ? -1 : 1;
      const edge = (yaw ? c.oncoming * LANE + c.median + 2 * c.shoulderL : c.lanes * LANE) + c.shoulderR;
      const trench = asset === 'lamp_trench';
      expect(side * d - edge, `post at ${s}`).toBeCloseTo(trench ? .7 : 1.7);
      const pool = lamps.find(l => l.s === s && l.mount === 'road' && l.d * side > 0);
      expect(pool?.d, `pool at ${s}`).toBeCloseTo(side * (edge - (trench ? 1.8 : 2.2)));
    }
  });

  it('keeps the posts out of sign faces and gantry footings', () => {
    const { placements } = buildLayout(track, new LaneSchedule(track));
    const posts = placements.filter(p => p.asset === 'lamp_arm');
    for (const { asset, s, d, stretch } of placements) {
      if (asset !== 'gantry_truss' && asset !== 'sign_post' && asset !== 'curve_right' && asset !== 'curve_left') continue;
      const truss = asset === 'gantry_truss';
      const hits = posts.filter(p => Math.abs(p.s - s) < (truss ? 1.6 : .2) && Math.abs(p.d - d - (truss ? 15 * stretch : 0)) < 1);
      expect.soft(hits, `${asset} at ${s}`).toEqual([]);
    }
  });

  it('grounds the twin lamp pedestals in the median', () => {
    const { placements } = buildLayout(track, new LaneSchedule(track));
    for (const { h, tall } of placements.filter(p => p.asset === 'lamp_twin')) {
      expect(h).toBeCloseTo(-.12);
      expect(h + 13.73 * tall).toBeCloseTo(14.63, 1);
    }
  });

  it('rakes each sound wall on the right from the street lamps beside it', () => {
    const { placements, lamps } = buildLayout(track, new LaneSchedule(track));
    const walls = placements.filter((p) => p.asset === 'wall_sound' && !p.flip);
    expect(walls.length).toBeGreaterThan(0);
    expect(Math.max(...walls.map((p) => p.variant)) + 1).toBeLessThan(LIT.trench);
    for (const { s, d, variant } of walls) {
      const next = s + 2 * (variant - LIT.wall), lamp = lamps.find((l) => l.mount === 'road' && Math.abs(l.s - next) < .5 && Math.abs(d - l.d - 8.7) < .6);
      expect(lamp, `wall at ${s}`).toBeDefined();
    }
  });

  it('keeps the neon brackets on the brick facades when the blocks move back', () => {
    const { placements } = buildLayout(track, new LaneSchedule(track));
    const brick = placements.filter(p => (p.asset === 'loft_corner' || p.asset === 'midrise_deco') && p.s > CANYON.from && p.s < CANYON.to && Math.abs(p.d) < 60);
    const sign = cityKit().get('blade_sign')!.lod0;
    sign.computeBoundingBox();
    let mounted = 0;
    for (const { s, d, asset } of brick) {
      const blade = placements.find(p => p.asset === 'blade_sign' && Math.sign(p.d) === Math.sign(d) && Math.abs(p.s - s) <= 24);
      if (!blade) continue;
      const wall = Math.abs(d) - (asset === 'loft_corner' ? 14 : 14.75);
      expect(Math.abs(blade.d) + sign.boundingBox!.max.x, `bracket at ${blade.s} m`).toBeGreaterThan(wall);
      expect(Math.abs(blade.d) - .5).toBeLessThan(wall);
      mounted++;
    }
    expect(mounted).toBe(6);
  });

  it('stands the buildings over Lower Wacker clear of the tunnel, growing away from it', () => {
    const over = buildLayout(track, new LaneSchedule(track)).placements.filter((p) => /^(slab|tower)_/.test(p.asset) && p.s > TUNNEL.from + 130 && p.s < TUNNEL.to - 60);
    expect(over.length).toBeGreaterThan(30);
    for (const { s, d, yaw, asset } of over) {
      expect(d > TUNNEL_SHAPE.right || d < TUNNEL_SHAPE.left, `${asset} at ${s.toFixed(0)} m stands ${d.toFixed(0)} m out`).toBe(true);
      // A building's origin is its front wall, and its floors run back from there.
      expect(Math.cos(yaw) * d, `${asset} at ${s.toFixed(0)} m faces out over the road`).toBeGreaterThan(0);
    }
  });
});
