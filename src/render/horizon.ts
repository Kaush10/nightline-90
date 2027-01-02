import type { BufferGeometry } from 'three';
import { rng } from '../sim/rng';
import { makeFrame, makeSection, sectionAt, type Track } from '../world/track';
import { groundBeside } from '../world/layout';
import { downtownBlocks } from './cityKit';
import { Forge, type Outline, round, type Vec } from './forge';

/** A place beside the route, and the way the road runs there: `along` with the traffic, `out` to its right, level. */
interface Site { readonly x: number; readonly y: number; readonly z: number; readonly along: readonly [number, number]; readonly out: readonly [number, number] }

/**
 * Everything on the skyline between the roadside and the cloud, right round the lap: the airport, the west side's
 * roofs, downtown, the pier and shipping on the lake, and the steel mills. One mesh at fixed coordinates, one draw.
 */
export function horizon(track: Track): BufferGeometry {
  const f = new Forge(), random = rng(1893), frame = makeFrame(), section = makeSection();
  const road: number[] = [];
  for (let s = 0; s < track.length; s += 60) {
    track.sample(s, frame);
    road.push(frame.px, frame.pz);
  }
  const open = (x: number, z: number, room: number) => {
    const r2 = room * room;
    for (let i = 0; i < road.length; i += 2) {
      const dx = road[i]! - x, dz = road[i + 1]! - z;
      if (dx * dx + dz * dz < r2) return false;
    }
    return true;
  };
  const site = (s: number, d: number): Site => {
    const at = track.wrap(s);
    track.sample(at, frame);
    const flat = Math.hypot(frame.fx, frame.fz), ax = frame.fx / flat, az = frame.fz / flat;
    return { x: frame.px - az * d, y: frame.py + groundBeside(sectionAt(at, section)), z: frame.pz + ax * d, along: [ax, az], out: [-az, ax] };
  };
  /** From a site, metres right, up and ahead. */
  const from = ({ x, y, z, along, out }: Site, right: number, up: number, ahead: number): Vec =>
    [x + out[0] * right + along[0] * ahead, y + up, z + out[1] * right + along[1] * ahead];
  /** A block square to the road, `wide` across it and `long` beside it. */
  const block = (at: Site, right: number, ahead: number, wide: number, long: number, y0: number, y1: number, roof = 'roof') => {
    const corner = (i: number, j: number) => {
      const [x, , z] = from(at, right + i * wide / 2, 0, ahead + j * long / 2);
      return [x, z] as const;
    };
    const plan: Outline = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    f.prism(plan, at.y + y0, at.y + y1, roof);
  };
  const beacon = ([x, y, z]: Vec, size = .8) => f.use('lamp_red').box(x - size, y, z - size, x + size, y + 2 * size, z + size);

  downtownBlocks(f, track);
  airport();
  westSide();
  lakefront();
  mills();
  return f.geometry();

  function airport(): void {
    // Tollway offices, then the hotels round the terminals, with their names in light along the roof.
    for (let s = 260; s < 9500; s += 44 + 46 * random()) {
      const near = s > 4300, at = site(s, (random() < .5 ? 1 : -1) * (230 + (near ? 560 : 720) * random()));
      if (!open(at.x, at.z, 165)) continue;
      const wide = 24 + 24 * random(), long = 34 + 44 * random(), tall = (near ? 24 : 16) + (near ? 92 : 58) * random() ** 1.9;
      f.use(random() > .5 ? 'curtain_blue' : random() > .4 ? 'stone' : 'curtain_black');
      block(at, 0, 0, wide, long, -26, tall);
      f.use('concrete_dark');
      block(at, 0, 0, wide * .4, long * .3, tall, tall + 5);
      const lit = (['accent_cyan', 'accent_warm', 'lamp_blue', 'accent_magenta'] as const)[Math.floor(random() * 4)]!;
      if (tall > 40 && random() < .7) for (const face of [-1, 1]) {
        f.use(lit).beam(from(at, face * (wide / 2 + .4), tall - 2.2, -long * .3), from(at, face * (wide / 2 + .4), tall - 2.2, long * .3), .5, 2.2)
          .beam(from(at, -wide * .3, tall - 2.2, face * (long / 2 + .4)), from(at, wide * .3, tall - 2.2, face * (long / 2 + .4)), .5, 2.2);
      }
      if (tall > 74) beacon(from(at, 0, tall + 5, 0));
    }
    // Concourses across the field, glazed end to end, with a tail at every gate.
    for (const [s, d, length] of [[5560, -430, 520], [7240, -330, 460], [8060, 300, 380]] as const) {
      const at = site(s, d), way = Math.sign(d);
      f.use('curtain_black');
      block(at, 0, 0, 34, length, -14, 15);
      f.use('concrete_dark');
      block(at, way * 40, 0, 46, length * .36, -14, 27);
      for (const [y, thick] of [[4.6, 2.3], [10.4, 3.2]] as const) f.use('accent_warm').beam(from(at, -way * 17.6, y, -length / 2), from(at, -way * 17.6, y, length / 2), .5, thick);
      for (let i = 0; i < length / 46; i++) jet(at, -way * 52, i * 46 - length / 2 + 23, way);
      for (let ahead = -length / 2; ahead <= length / 2; ahead += 84) {
        f.use('steel').beam(from(at, -way * 26, 0, ahead), from(at, -way * 26, 27, ahead), .7);
        f.use('lamp_white').beam(from(at, -way * 26, 27, ahead - 3), from(at, -way * 26, 27, ahead + 3), 1.1);
      }
    }
  }

  /** Nose in to the gate, its fin lit from the stabiliser. */
  function jet(at: Site, right: number, ahead: number, way: number): void {
    const p = (r: number, y: number, a: number) => from(at, right + way * r, y, ahead + a);
    f.use('hazard_white').beam(p(-17, 5.2, 0), p(17, 5.2, 0), 4, 4).beam(p(17, 5.2, 0), p(22, 4.7, 0), 2.2, 2.4).beam(p(-17, 5.6, 0), p(-24, 7, 0), 1.8, 2.2);
    f.use('steel').beam(p(3, 4, 0), p(-6, 5, 17), 4.6, .5).beam(p(3, 4, 0), p(-6, 5, -17), 4.6, .5);
    f.use(random() > .5 ? 'accent_cyan' : random() > .5 ? 'accent_magenta' : 'hazard_white').quad(p(-16, 7, 0), p(-23, 7, 0), p(-25.5, 16, 0), p(-21.5, 16, 0));
    for (const side of [-2.06, 2.06]) f.use('accent_warm').beam(p(-14, 6, side), p(15, 6, side), .1, .42);
  }

  function westSide(): void {
    // Flats, water tanks on legs and parish steeples behind the brick along the trench.
    for (let s = 9500, i = 0; s < 15100; s += 62 + 58 * random(), i++) for (const side of [-1, 1]) {
      const at = site(s, side * (180 + 420 * random()));
      if (!open(at.x, at.z, 150)) continue;
      const wide = 20 + 26 * random(), long = 26 + 38 * random(), tall = 14 + 52 * random() ** 2.2;
      f.use(random() > .24 ? 'stone_brown' : 'curtain_black');
      block(at, 0, 0, wide, long, -34, tall);
      if (i % 4 === 1) {
        f.use('steel_rust');
        for (const [r, a] of [[-3, -3], [3, -3], [3, 3], [-3, 3]] as const) f.beam(from(at, r, tall, a), from(at, r * .7, tall + 9, a * .7), .5);
        const [x, , z] = from(at, 0, 0, 0);
        f.use('bark').prism(round(3.6, 9, x, z), at.y + tall + 9, at.y + tall + 15).loft(round(3.9, 9, x, z), at.y + tall + 15, round(.2, 9, x, z), at.y + tall + 18);
      } else if (i % 7 === 3) {
        f.use('stone');
        block(at, 0, long / 2, 8, 8, 0, tall + 12);
        const [x, , z] = from(at, 0, 0, long / 2);
        f.use('steel_green').loft(round(4.6, 8, x, z), at.y + tall + 12, round(.15, 8, x, z), at.y + tall + 34);
        f.use('accent_warm').beam(from(at, -4.1, tall + 8, long / 2 - 2), from(at, -4.1, tall + 8, long / 2 + 2), .2, 5);
      }
    }
  }

  function lakefront(): void {
    const lake = (s: number, d: number): Site => ({ ...site(s, d), y: 0 });
    // Navy Pier: lamps down both rails, the headhouse, the wheel and the domed ballroom at the far end.
    const pier = lake(24060, 0), deck = (d: number, y: number, a: number) => from(pier, d, y, a);
    f.use('concrete').beam(deck(80, 1.4, 0), deck(840, 1.4, 0), 62, 5);
    for (const a of [-30, 30]) {
      f.use('accent_warm').beam(deck(90, 4.6, a), deck(838, 4.6, a), .7, 1);
      for (let d = 100; d < 838; d += 36) f.use('steel').beam(deck(d, 4, a), deck(d, 12, a), .4).use('lamp_sodium').beam(deck(d, 12, a), deck(d, 13.3, a), 1.3);
    }
    f.use('stone_brown');
    block(pier, 165, 0, 60, 46, 4, 21);
    for (const a of [-17, 17]) {
      f.use('stone_brown');
      block(pier, 140, a, 11, 11, 4, 44);
      f.use('accent_warm');
      block(pier, 140, a, 11.6, 11.6, 34, 36.5);
    }
    f.use('curtain_blue');
    block(pier, 268, 0, 92, 40, 4, 19);
    f.use('stone_brown');
    block(pier, 640, 0, 250, 40, 4, 17);
    const [bx, , bz] = deck(800, 0, 0);
    for (let i = 0; i < 6; i++) {
      const ring = (t: number) => round(25 * Math.cos(t * Math.PI / 2) + .2, 18, bx, bz);
      f.use(i % 2 ? 'accent_warm' : 'stone').loft(ring(i / 6), 15 + 21 * Math.sin(i / 6 * Math.PI / 2), ring((i + 1) / 6), 15 + 21 * Math.sin((i + 1) / 6 * Math.PI / 2));
    }
    const hub = 40, reach = 32, rim = (i: number, r: number, a: number) => deck(400 + Math.cos(i * Math.PI / 21) * r, hub + Math.sin(i * Math.PI / 21) * r, a);
    for (const a of [-3, 3]) for (let i = 0; i < 42; i++) {
      f.use(i % 14 < 7 ? 'accent_cyan' : 'accent_magenta').beam(rim(i, reach, a), rim(i + 1, reach, a), .8);
      if (i % 2 === 0) f.use(i % 4 ? 'lamp_blue' : 'accent_magenta').beam(rim(i, 3, a * .5), rim(i, reach, a), .34);
    }
    for (let i = 0; i < 42; i += 2) f.use('lamp_white').beam(rim(i, reach + 1.6, -1.6), rim(i, reach + 1.6, 1.6), 1.9);
    for (const a of [-9, 9]) for (const d of [-19, 19]) f.use('hazard_white').beam(deck(400 + d, 4, a), deck(400, hub, a * .4), 1.5);

    // The harbour light on its breakwater, two water cribs, and ore boats waiting out the storm.
    const light = lake(23560, 1080);
    f.use('concrete_dark').beam(from(light, -40, .6, -330), from(light, 30, .6, 260), 9, 4);
    f.use('hazard_white').loft(round(6.2, 12, light.x, light.z), 2, round(3.8, 12, light.x, light.z), 24).use('hazard_red').prism(round(4.7, 12, light.x, light.z), 24, 25);
    f.use('lamp_led').prism(round(2.6, 10, light.x, light.z), 25, 28.6, 'hazard_red');
    f.use('hazard_white');
    block(light, 9, 0, 11, 11, 2, 9, 'hazard_red');
    for (const [s, d] of [[25060, 1720], [27900, 2150]] as const) {
      const at = lake(s, d);
      f.use('stone').prism(round(15, 14, at.x, at.z), -2, 9).use('steel_rust').prism(round(9, 12, at.x, at.z), 9, 17);
      f.use('accent_warm').prism(round(15.2, 14, at.x, at.z), 9, 9.9);
      f.use('steel').beam(from(at, 0, 17, 0), from(at, 0, 31, 0), 1);
      beacon(from(at, 0, 31, 0), 1.1);
    }
    for (const [s, d, turn] of [[24800, 980, .2], [27050, 900, -.35], [28900, 1250, .15], [30050, 760, -.1]] as const) {
      const at = lake(s, d), p = (a: number, y: number, r: number) => from(at, r + a * turn, y, a);
      f.use('steel_rust').beam(p(-96, 3.4, 0), p(92, 3.4, 0), 20, 9).beam(p(92, 4.2, 0), p(108, 5.4, 0), 9, 8);
      f.use('hazard_white').beam(p(-88, 14, 0), p(-70, 14, 0), 15, 13).beam(p(82, 12.5, 0), p(91, 12.5, 0), 13, 10);
      for (const r of [-7.7, 7.7]) f.use('accent_warm').beam(p(-87, 14.5, r), p(-71, 14.5, r), .2, 1.4).beam(p(-87, 18, r), p(-71, 18, r), .2, 1).beam(p(83, 15.2, r), p(90, 15.2, r), .2, 1.3);
      for (let a = -60; a < 78; a += 17) f.use('lamp_sodium').beam(p(a, 11, -9), p(a, 12.1, -9), .8).beam(p(a, 11, 9), p(a, 12.1, 9), .8);
      f.use('steel').beam(p(-82, 20, 0), p(-82, 33, 0), .7).beam(p(86, 17, 0), p(86, 30, 0), .7);
      f.use('lamp_white').beam(p(-82, 33, 0), p(-82, 34.6, 0), 1.5).beam(p(86, 30, 0), p(86, 31.6, 0), 1.5);
    }
  }

  function mills(): void {
    // Blast furnaces, stoves and rolling sheds from the end of the Skyway to the state line and round to the tollway.
    for (let s = 35900, i = 0; s < 40400; s += 205 + 80 * random(), i++) {
      const side = i % 2 ? -1 : 1, at = site(s, side * (270 + 190 * random())), far = site(s + 110, -side * (420 + 330 * random()));
      if (open(at.x, at.z, 190)) furnace(at, side, .85 + .5 * random());
      if (open(far.x, far.z, 230)) i % 3 ? shed(far, side, 150 + 130 * random()) : stacks(far, 4 + i % 3);
    }
  }

  function chimney(at: Site, right: number, ahead: number, radius: number, tall: number): void {
    const [x, , z] = from(at, right, 0, ahead);
    f.use('stack_steel').loft(round(radius, 10, x, z), at.y - 30, round(radius * .66, 10, x, z), at.y + tall);
    for (const share of [.62, .99]) f.use('lamp_red').prism(round(radius * (1.04 - .33 * share), 10, x, z), at.y + tall * share, at.y + tall * share + 1.5);
  }

  function stacks(at: Site, count: number): void {
    f.use('steel_dark');
    block(at, 0, 0, 44, 34 * count, -30, 24);
    f.use('accent_warm').beam(from(at, -22.4, 17, -15 * count), from(at, -22.4, 17, 15 * count), .4, 1.5);
    for (let i = 0; i < count; i++) chimney(at, 6, (i - (count - 1) / 2) * 32, 5.6, 92 + 26 * (i % 2));
  }

  function shed(at: Site, side: number, long: number): void {
    f.use('steel_rust');
    block(at, 0, 0, 58, long, -30, 19);
    f.use('steel_dark');
    block(at, 0, 0, 15, long * .94, 19, 26);
    // Molten light in the roof monitor and through the open end doors.
    for (const face of [-1, 1]) f.use('lamp_sodium').beam(from(at, face * 7.8, 22.4, -long * .45), from(at, face * 7.8, 22.4, long * .45), .3, 1.1);
    f.use('accent_warm').beam(from(at, side * 29.3, 6, -long * .4), from(at, side * 29.3, 6, long * .4), .3, 1.8);
    chimney(at, 20, long * .3, 3.4, 58);
  }

  function furnace(at: Site, side: number, size: number): void {
    const p = (r: number, y: number, a: number) => from(at, side * r * size, y * size, a * size);
    // Four legs and a gallery round the shell, the skip hoist running up to the bell, the downcomer coming back.
    f.use('steel_dark');
    for (const r of [-11, 11]) for (const a of [-11, 11]) {
      f.beam(p(r, -30, a), p(r * .8, 64, a * .8), 1.7);
      for (let y = 8; y < 60; y += 13) f.beam(p(r, y, a), p(-r, y + 13, a), .6);
    }
    const [x, , z] = p(0, 0, 0), ring = (r: number) => round(r * size, 12, x, z), y = (h: number) => at.y + h * size;
    f.use('steel_rust').loft(ring(9), y(-20), ring(9), y(16)).loft(ring(9), y(16), ring(6), y(52)).loft(ring(6), y(52), ring(2.2), y(66));
    for (const h of [17, 32, 47, 62]) f.use('steel').prism(ring(12.5 - h * .06), y(h), y(h + .7)).use('accent_warm').loft(ring(12.7 - h * .06), y(h + .8), ring(12.7 - h * .06), y(h + 1.7));
    f.use('lamp_sodium').loft(ring(9.4), y(3), ring(9.4), y(7));
    f.use('steel_dark').beam(p(0, 0, -78), p(0, 70, -4), 4.6 * size, 3.4 * size).use('accent_warm').beam(p(0, 3, -78), p(0, 73, -4), .5 * size);
    f.use('steel_rust').beam(p(0, 66, 0), p(0, 74, 9), 3.2 * size).beam(p(0, 74, 9), p(0, 24, 34), 3.2 * size);
    beacon(p(0, 76, 5), 1.2);
    for (const a of [40, 53, 66]) {
      const [sx, , sz] = p(0, 0, a), stove = (r: number) => round(r * size, 12, sx, sz);
      f.use('stack_steel').loft(stove(5.4), y(-30), stove(5.4), y(34)).loft(stove(5.4), y(34), stove(3.8), y(38.5)).loft(stove(3.8), y(38.5), stove(.3), y(40));
      f.use('accent_warm').loft(stove(5.6), y(30), stove(5.6), y(30.8));
    }
    chimney(at, side * 16 * size, 82 * size, 4 * size, 88 * size);
  }
}
