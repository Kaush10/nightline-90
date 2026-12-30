import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { fleetKit } from '../src/render/fleetKit';
import { materialIndex } from '../src/render/materials';
import { lake } from '../src/render/weather';
import { LampField, Sweep } from '../src/render/lamps';
import { LIGHT_LOOKS, LIGHT_STRIDE } from '../src/render/lightRecord';
import { resetSpill, shared, SPILL, spillLight } from '../src/render/shaders';
import { TrapLights } from '../src/render/traps';
import { Works } from '../src/render/works';
import { TUNNEL, TUNNEL_SHAPE } from '../src/world/corridor';
import { HAZARDS } from '../src/world/hazards';
import { laneCentre, LaneSchedule } from '../src/world/lanes';
import { buildLayout, LIT, OASIS_SLOT } from '../src/world/layout';
import { makeFrame, makeSection, sectionAt, Track } from '../src/world/track';
import { TRAPS } from '../src/world/traps';

const track = new Track();
const layout = buildLayout(track, new LaneSchedule(track));
const field = new LampField(track, layout);

it('keeps the rear roof lenses in front of the panel behind them', () => {
  for (const { name, lod0, emitters } of fleetKit().values()) {
    const mesh = new Mesh(lod0, new MeshBasicMaterial({ side: DoubleSide }));
    const lamps = emitters.filter(({ kind, up }) => kind === 'tail' && up > 3);
    expect(lamps).toHaveLength(2);
    for (const { right, up } of lamps) {
      const ray = new Raycaster(new Vector3(right, up - .02, 12), new Vector3(0, 0, -1));
      const hits = ray.intersectObject(mesh);
      const tail = (i: number) => lod0.getAttribute('aMat').getX(i) === materialIndex.get('lamp_tail');
      const lens = hits.find(hit => tail(hit.face!.a))!, panel = hits.find(hit => !tail(hit.face!.a))!;
      expect.soft(lens.distance, name).toBeLessThan(panel.distance);
    }
  }
});

it('puts the far quay foundations at lake level through the banks', () => {
  const water = lake().geometry.getAttribute('position').getY(0);
  const frame = makeFrame();
  const quay = layout.placements.filter(p => p.asset === 'tower_facet' && p.s >= 23000 && p.s < 30500 && p.d < -24);
  expect(quay.length).toBeGreaterThan(0);
  for (const { s, h } of quay) {
    track.sample(s, frame);
    expect(frame.py - 24 * frame.ry + h).toBeCloseTo(water);
  }
});

describe('light on the carriageway', () => {
  it('follows the diagonal Jane Byrne deck from the right lanes to the left lanes', () => {
    expect(field.open(14376, 19)).toBeLessThan(.1);
    expect(field.open(14376, 2)).toBe(1);
    expect(field.open(14398, 2)).toBeLessThan(.1);
    expect(field.open(14398, 19)).toBe(1);
  });

  it('has a penumbra on both sides of a full-width overpass', () => {
    for (const d of [-12, 2, 19]) {
      expect(field.open(2230, d)).toBe(0);
      for (const direction of [-1, 1]) {
        const edge = field.open(2230 + direction * 8, d);
        expect(edge).toBeGreaterThan(0);
        expect(edge).toBeLessThan(1);
        expect(field.open(2230 + direction * 15, d)).toBe(1);
      }
    }
  });

  it('lights every lane below the slots in the keel of the Oasis', () => {
    const { s } = layout.placements.find((p) => p.asset === 'oasis')!, { lanes } = sectionAt(s, makeSection());
    for (let l = 0; l < Math.round(lanes); l++) {
      expect(field.open(s, laneCentre(l))).toBe(0);
      for (const side of [-OASIS_SLOT, OASIS_SLOT]) expect(field.at(s + side, laneCentre(l)), `lane ${l}`).toBeGreaterThan(field.at(s + 4 * side, laneCentre(l)) * 1.3);
    }
  });

  it('keeps local pools under working fixtures and leaves the failed ones dark', () => {
    const bays = layout.placements.filter(p => p.asset === 'tunnel_bay' && p.s > TUNNEL.from + 100);
    const bright = bays.find(p => p.seed < .8)!, dark = bays.find(p => p.seed > .93)!;
    const d = TUNNEL_SHAPE.tubes[0];
    expect(field.at(bright.s + 6, d)).toBeGreaterThan(field.at(bright.s, d));
    expect(field.at(dark.s + 6, d)).toBeLessThan(field.at(bright.s + 6, d) * .5);
  });

  it('lets light down onto the road below every exit shaft', () => {
    const shafts = layout.placements.filter(p => p.asset === 'tunnel_shaft');
    expect(shafts.length).toBeGreaterThan(0);
    for (const { s } of shafts) expect(field.at(s + 6, 8.4)).toBeGreaterThan(field.at(s + 18, 8.4) * 1.3);
  });
});

describe('street light passing over a car', () => {
  const frame = makeFrame();

  it('never jumps, all the way round and on both decks', () => {
    const lamp = new Float32Array(8);
    for (const d of [2, 9, 16]) {
      let wash = 0, jump = 0;
      for (let s = 0; s < track.length; s += .1) {
        field.passing(track.sampleAt(s, d, frame), lamp);
        if (s) jump = Math.max(jump, Math.abs(lamp[4]! - wash));
        wash = lamp[4]!;
      }
      expect(jump).toBeLessThan(.2);
    }
  });

  it('keeps each approach, portal and exit on its own deck', () => {
    const lamp = new Float32Array(8);
    for (const s of [19689, 19708, 19728, 20400, 22398, 22441]) {
      const lower = field.passing(track.sampleAt(s, 5.55, frame), lamp);
      expect(layout.lamps[lower]!.mount).toBe(s < TUNNEL.from ? 'road' : 'under');
      const upper = field.passing(track.sampleAt(s, 12.95, frame), lamp);
      expect(layout.lamps[upper]!.mount).toBe('upper');
    }
  });

  it('keeps following the same gantry through a lane change after Wacker', () => {
    const sweep = new Sweep(field);
    let jump = 0;
    for (let i = -18; i <= 12; i++) {
      const last = sweep.lamp[0]!;
      sweep.step(track.sampleAt(23500 + i * 40 / 60, 7.4 - i * .08, frame), 40, 1 / 60, false);
      if (i > -18 && sweep.lamp[4]! > .3) jump = Math.max(jump, Math.abs(last - sweep.lamp[0]!));
    }
    expect(jump).toBeLessThan(2);
  });

  it('settles immediately when motion is reduced and starts fresh on relocation', () => {
    const sweep = new Sweep(field), fresh = new Sweep(field);
    for (const dt of [0, 1 / 60]) {
      sweep.cut();
      sweep.step(track.sampleAt(1738, 12.58, frame), 40, 0, false);
      expect(sweep.lamp[4]).toBeGreaterThan(.9);
      sweep.step(frame, 40, dt, true);
      expect([sweep.lamp[4], sweep.lamp[5], sweep.lamp[7]]).toEqual([0, 0, 0]);
      sweep.step(frame, 40, .1, false);
      expect(sweep.lamp[4]).toBeGreaterThan(0);
      sweep.step(track.sampleAt(20406, 5.55, frame), 62, 0, false);
      fresh.step(frame, 62, 0, false);
      expect(sweep.lamp).toEqual(fresh.lamp);
    }
  });

  it('keeps the reflected row steady between posts, through a dead bay and the last shaft', () => {
    for (const calm of [false, true]) for (const s of [33, 20406, 22368, 22380]) {
      const sweep = new Sweep(field);
      sweep.step(track.sampleAt(s - .1, 5.55, frame), 48, 0, calm);
      const slope = sweep.lamp[7]!, spacing = sweep.lamp[6]!;
      sweep.step(track.sampleAt(s + .1, 5.55, frame), 48, .2 / 48, calm);
      expect(Math.abs(Math.atan(sweep.lamp[7]!) - Math.atan(slope))).toBeLessThan(.08);
      expect(Math.abs(sweep.lamp[6]! - spacing)).toBeLessThan(.5);
      if (calm) expect(sweep.lamp[7]).toBe(0);
    }
  });

  it('glides from one lamp to another beside it in a change of lanes', () => {
    const sweep = new Sweep(field), was = new Float32Array(8);
    let jump = 0;
    for (let t = 0; t < 400; t += 1 / 60) {
      sweep.step(track.sampleAt(40 * t, 8.5 + 4.5 * Math.sin(1.1 * t), frame), 40, 1 / 60, false);
      const { lamp } = sweep;
      if (Math.min(lamp[4]!, was[4]!) > .3) for (let i = 0; i < 3; i++) jump = Math.max(jump, Math.abs(lamp[i]! - was[i]!));
      was.set(lamp);
    }
    expect(jump).toBeLessThan(4);
  });

  const drive = (from: number, v: number, calm: boolean) => {
    const sweep = new Sweep(field), light: number[] = [], wash: number[] = [];
    for (let t = 0; t < 4; t += 1 / 120) {
      sweep.step(track.sampleAt(from + v * t, 5.5, frame), v, 1 / 120, calm);
      if (t < 1) continue;
      light.push(sweep.lamp[3]!);
      wash.push(sweep.lamp[4]!);
    }
    const swing = (x: number[]) => Math.max(...x) - Math.min(...x);
    return { light: swing(light), wash: swing(wash) };
  };

  it('washes over in full on the open road, more softly down a fast tunnel, and not at all in calm motion', () => {
    const open = drive(10700, 60, false), tunnel = drive(20400, 62, false);
    expect(open.wash).toBeGreaterThan(.9);
    expect(tunnel.wash).toBeLessThan(open.wash);
    for (const [from, moving] of [[10700, open], [20400, tunnel]] as const) {
      const calm = drive(from, 60, true);
      expect(calm.wash).toBe(0);
      expect(calm.light).toBeLessThan(moving.light * .6);
    }
  });
});

describe('light that events throw around them', () => {
  const lights = new Float32Array(400 * LIGHT_STRIDE), spill = () => shared.uFrame.value.slice(SPILL);
  const truck = HAZARDS.find(({ kind }) => kind === 'truck')!, { s, district } = TRAPS[0]!;

  it('comes from the lamp that throws the most on the car, and is gone with it on the next frame', () => {
    resetSpill(new Vector3(1, 2, 1));
    expect(spill()).toEqual(new Float32Array(8));
    lights.set([1, 2, 3, 0, 10, 20, 30]);
    spillLight(lights, 0, .1, .5);
    expect([...spill()]).toEqual([1, 2, 3, .5, 1, 2, 3, 1]);
    // Three times as bright, and too far off to show.
    lights.set([1, 14, 1, 0, 90, 90, 90]);
    spillLight(lights, 0, .1, .5);
    expect(spill()[0]).toBe(1);
    // Dimmer, and right beside the car.
    lights.set([2, 2, 1, 0, 20, 20, 20]);
    spillLight(lights, 0, .1, .5);
    expect([...spill()]).toEqual([2, 2, 1, .5, 2, 2, 2, expect.closeTo(4 / 3, 5)]);
  });

  it('is amber from the arrow board, and stronger as the car comes up to it', () => {
    const works = new Works(track), near = (gap: number) => {
      const f = track.sample(truck.s - gap, makeFrame());
      resetSpill(new Vector3(f.px, f.py, f.pz));
      works.write(track.wrap(truck.s - gap), 1, .7, lights, 0);
      return spill();
    };
    const [x, y, z, , r, g, b, matters] = near(20), at = track.sample(truck.s, makeFrame());
    expect(Math.hypot(x! - at.px, y! - at.py, z! - at.pz)).toBeLessThan(8);
    expect(r! > g! && g! > 5 * b!).toBe(true);
    expect(near(200)[7]).toBeLessThan(matters! / 5);
  });

  it('is the flash of a speed trap over everything else, from the middle of the road, softer in calm motion and with no lamp of its own to see', () => {
    const traps = new TrapLights(track), flash = (calm: boolean, time: number) => {
      const f = track.sample(s, makeFrame());
      resetSpill(new Vector3(f.px, f.py, f.pz));
      return traps.write(s, time, calm, lights, 0);
    };
    expect(flash(false, 1)).toBe(4);
    expect(spill()[7]).toBe(0);
    traps.trip(district, 1);
    expect(flash(false, 1)).toBe(6);
    const [x, y, z, , bright] = spill(), road = sectionAt(s, makeSection()), f = track.sample(s, makeFrame());
    const across = (x! - f.px) * f.rx + (y! - f.py) * f.ry + (z! - f.pz) * f.rz;
    expect(across > 0 && across < road.lanes * 3.7).toBe(true);
    // A patrol car two lanes over with its beacon at its brightest.
    lights.set(LIGHT_LOOKS.blue!.color.map((c) => c * 12.1), 4);
    lights.set([f.px + 7, f.py, f.pz]);
    spillLight(lights, 0, .04, .045);
    expect(spill()[4]).toBe(bright);
    flash(true, 1);
    expect(spill()[4]! / bright!).toBeCloseTo(.25, 3);
  });

  it('is on every barrel with a flare or a lamp, and each lens knows the beat of its own lamp', () => {
    const barrels = layout.placements.filter(({ asset }) => asset === 'barrel');
    for (const barrel of barrels) {
      const { lamp } = HAZARDS[barrel.hazard!]!;
      expect(barrel.variant).toBe(lamp === undefined ? LIT.barrel : lamp === 'flare' ? LIT.flare : LIT.taper);
      if (barrel.variant === LIT.taper) expect(barrel.seed).toBe(lamp);
    }
    expect(new Set(barrels.map(({ variant }) => variant))).toEqual(new Set([LIT.barrel, LIT.flare, LIT.taper]));
  });
});
