import { CanvasTexture, Color, LinearMipmapLinearFilter, SRGBColorSpace, Vector2, Vector3, Vector4 } from 'three';
import type { CarId } from '../sim/cars';
import { FLEET, PATROL, RIVAL } from '../sim/fleet';
import { MPH, Pl } from '../sim/player';
import { DECK, GORE_HALF, KENNEDY_SPLIT, routeDistrict, splitAt, tunnelAt } from '../world/fork';
import { Po, type Sim } from '../sim/sim';
import { type District, LANE } from '../world/corridor';
import { Fr, makeFrame, makeSection, Sec, sectionAt, type Track } from '../world/track';
import { type Look, LOOKS } from './garage';
import { shared } from './shaders';
import { Sc, type ShowCar } from './showCar';
import { beacon, signals } from './vehicles';
import { wetGlass } from './weather';

/** Layout units, and canvas pixels per unit. */
const W = 1024, H = 640, HALF = H / 2, DENSITY = 1;
const FONT = 'Overpass, Arial, sans-serif';
const DIM = '#dce7ee', UNLIT = '#151b21';
const BARS = 44;
/** Top left corner of the route map. */
const MAP_X = 44, MAP_Y = HALF + 44;
/** Dial faces on the sheet: centre and radius. The kit's gauges look at these places. */
const SPEEDO = [170, 160, 150], REVS = [500, 160, 150];
const SMALL = [[740, 84, 70], [900, 84, 70], [740, 236, 70], [900, 236, 70]] as const;
/** Where a dial starts, and how far round it runs, radians clockwise. */
const SWEEP_FROM = Math.PI * .75, SWEEP = Math.PI * 1.5;
/** The last number on the speedometer. */
const TOP = { mph: 240, kph: 360 };

/** A place for live digits: middle, baseline, and size against the ones on the sheet. Nothing shows at size zero. */
type Readout = readonly [x: number, y: number, size: number];

/** What each car gives its driver to read. */
interface Panel {
  /** Mechanical dials, a vacuum-fluorescent panel, or a screen. */
  readonly kind: 'dials' | 'tubes' | 'screen';
  readonly ink: string;
  readonly needle?: string;
  /** The last number on the rev counter, thousands. */
  readonly revs?: number;
  readonly speed: Readout;
  readonly gear: Readout;
  /** Rev bars: height of the first, how the rest climb, width, and the line they stand on. */
  readonly tach?: { readonly foot: number; readonly top: number; readonly bend: number; readonly wide: number; readonly base: number };
  /** A route map in the middle of the dash, or a radio of the car's own age. */
  readonly centre: 'map' | 'tuner' | 'deck';
  /** Readings thrown on the windshield: right of and above straight ahead as tangents, size, and brightness. */
  readonly glass?: readonly [right: number, up: number, size: number, gain: number];
  /** What the windshield shows besides speed: the pull on the car in g, or what the motors are giving and taking back. */
  readonly force?: 'pull' | 'torque';
}

const OFF: Readout = [0, 0, 0];
const PANELS: Record<CarId, Panel> = {
  gt90: { kind: 'screen', ink: '#f3efe6', speed: [512, 226, 1], gear: [268, 226, .72], tach: { foot: 22, top: 46, bend: 1, wide: 12, base: 306 }, centre: 'map' },
  halsted: { kind: 'tubes', ink: '#54ffc4', speed: [452, 268, 1.05], gear: [850, 262, .82], tach: { foot: 22, top: 96, bend: 1.7, wide: 15, base: 122 }, centre: 'deck' },
  cybertruck: { kind: 'screen', ink: '#eaf6ff', speed: OFF, gear: OFF, centre: 'map', glass: [0, -.108, .00056, 1.8], force: 'torque' },
  kspec: { kind: 'screen', ink: '#f4f8ff', speed: [512, 226, 1], gear: [268, 226, .72], tach: { foot: 46, top: 46, bend: 1, wide: 17, base: 306 }, centre: 'map' },
  calumet: { kind: 'dials', ink: '#e6e2c6', needle: '#ff8a1f', revs: 7, speed: OFF, gear: OFF, centre: 'tuner' },
  stateline: { kind: 'dials', ink: '#c9f2dc', needle: '#ff5a1c', speed: OFF, gear: OFF, centre: 'tuner' },
  kinzie: { kind: 'dials', ink: '#f2f4f2', needle: '#ff3b20', revs: 10, speed: OFF, gear: OFF, centre: 'deck' },
  interceptor: { kind: 'dials', ink: '#ff9b3a', needle: '#ff2c1a', speed: OFF, gear: OFF, centre: 'deck' },
  cicero: { kind: 'dials', ink: '#ffc04a', needle: '#ff6a18', revs: 9, speed: OFF, gear: OFF, centre: 'deck' },
  meridian: { kind: 'screen', ink: '#ffc27a', speed: OFF, gear: [512, 248, .82], tach: { foot: 30, top: 30, bend: 1, wide: 14, base: 306 }, centre: 'map', glass: [0, -.150, .00042, 1.5] },
  sheridan: { kind: 'screen', ink: '#d9ff8f', speed: OFF, gear: [512, 236, 1.1], tach: { foot: 24, top: 58, bend: 1.5, wide: 14, base: 306 }, centre: 'map', glass: [0, -.112, .00050, 1.6], force: 'pull' },
  zephyr: { kind: 'screen', ink: '#9fe4ff', speed: [812, 196, .8], gear: [512, 226, 1.15], tach: { foot: 34, top: 34, bend: 1, wide: 11, base: 306 }, centre: 'map', glass: [0, -.150, .00042, 1.5] },
};

/** Does this car throw its readings on the windshield? */
export const headUp = (car: CarId) => !!PANELS[car].glass;

/** Which bars of a seven-segment digit are lit: top, upper right, lower right, bottom, lower left, upper left, middle. */
const SEGMENTS = [0b0111111, 0b0000110, 0b1011011, 0b1001111, 0b1100110, 0b1101101, 0b1111101, 0b0000111, 0b1111111, 0b1101111];

/** How many vehicles the mirrors show either way. */
const SHOWN = 3;
const BEHIND = 220;
/** What they know of each: metres across from us, back to its near end and its far one, and its width, then its height, how bright its lamps are (below zero for the red ones), its signals and its beacon. */
export const enum B { Across, Near, Far, Width, Tall, Lamps, Signals, Beacon, Stride }

const FLEET_DIM = new Float32Array(FLEET.length * 3);
for (let i = 0; i < FLEET.length; i++) {
  FLEET_DIM[i * 3] = FLEET[i]!.length;
  FLEET_DIM[i * 3 + 1] = FLEET[i]!.height;
  FLEET_DIM[i * 3 + 2] = FLEET[i]!.width;
}

/** Find what the mirrors show: the nearest vehicles following, then the nearest going away on the other carriageway. The road bends by `kappa`. */
export function fillMirrors(sim: Sim, kappa: number, out: Float32Array): void {
  const { pose, traffic, oncoming, track, f: sf } = sim, pf = pose.f;
  const ps = pf[Po.S]!, pd = pf[Po.D]!, ppsi = pf[Po.Psi]!, alpha = sf[0]!, time = sf[2]!;
  const L = track.length, half = L * .5, raySlope = .69 + (ppsi < 0 ? -ppsi : ppsi);
  out.fill(0);
  for (let side = 0; side < 2; side++) {
    const cars = side ? oncoming : traffic, count = side ? oncoming.s.length : traffic.count, first = side * SHOWN * B.Stride;
    const { kind: kinds, prevS, s: cs, d: cd } = cars;
    for (let i = 0; i < count; i++) {
      const kind = kinds[i]!, fi = kind * 3, length = FLEET_DIM[fi]!;
      const prev = prevS[i]!;
      let d0 = ps - prev;
      if (d0 > half) d0 -= L;
      else if (d0 < -half) d0 += L;
      let d1 = cs[i]! - prev;
      if (d1 > half) d1 -= L;
      else if (d1 < -half) d1 += L;
      const gap = d0 - alpha * d1;
      // One drawing level still shows until its tail has gone by.
      if (gap + length * .5 < 1 || gap > BEHIND) continue;
      const d = side ? cd[i]! : traffic.prevD[i]! + alpha * (cd[i]! - traffic.prevD[i]!);
      const sBehind = ps - gap;
      const split = sBehind > KENNEDY_SPLIT.from && sBehind < DECK.to ? splitAt(sBehind) : undefined;
      if (split && (d > split.divider) !== (pd > split.divider)) continue;
      const height = FLEET_DIM[fi + 1]!, width = FLEET_DIM[fi + 2]!;
      const near = gap - length * .5, far = gap + length * .5, across = d - pd + .5 * kappa * gap * gap;
      // Even the outermost door mirror ray (slope .69 from 1 m out) must reach the flank or the 1.5 m halo.
      if ((across < 0 ? -across : across) > 2.5 + width * .5 + far * raySlope) continue;
      let o = first + (SHOWN - 1) * B.Stride;
      if (out[o + B.Width] && near >= out[o + B.Near]!) continue;
      for (; o > first && (!out[o - B.Stride + B.Width] || near < out[o - B.Stride + B.Near]!); o -= B.Stride) out.copyWithin(o, o - B.Stride, o);
      out[o + B.Across] = across;
      out[o + B.Near] = near;
      out[o + B.Far] = far;
      out[o + B.Width] = width;
      out[o + B.Tall] = height;
      out[o + B.Lamps] = side ? -1 : kind === RIVAL ? 1 + 2.4 * traffic.beams : 1;
      out[o + B.Signals] = side || kind === PATROL ? 0 : signals(traffic, i, time);
      out[o + B.Beacon] = !side && kind === PATROL ? 2 + beacon(time) : 0;
    }
  }
}

/** Two screens, with two rows of digits underneath for the speed and gear readouts. */
function sheet(): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = W * DENSITY;
  canvas.height = W * DENSITY;
  const c = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!c) throw new Error('The dashboard needs a 2D canvas');
  c.scale(DENSITY, DENSITY);
  return c;
}

/** Everything the driver reads, on one canvas: instruments on top, the middle of the dash below, then loose digits. */
export class Dash {
  readonly texture: CanvasTexture;
  private readonly c = sheet();
  readonly uniforms = {
    uDash: { value: new Float32Array(16) },
    uBehind: { value: new Float32Array(SHOWN * 2 * B.Stride) },
    uAccent: { value: new Color() },
    uNeedle: { value: new Color() },
    uSpeedAt: { value: new Vector3() }, uGearAt: { value: new Vector3() }, uTurnAt: { value: new Vector3() },
    uBars: { value: new Vector2() }, uBand: { value: new Vector2() }, uRed: { value: 1 },
  };
  private readonly ink = new Color();
  private readonly glass = new Vector4();
  private readonly feelState = new Float64Array(3);
  private district?: District;
  private car?: CarId;
  private accent = '';
  private metric = false;
  private readonly route = new Path2D();
  private readonly bounds: { x: number; z: number; k: number };
  private readonly here = makeFrame();
  private readonly section = makeSection();

  constructor(private readonly track: Track) {
    this.texture = new CanvasTexture(this.c.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.generateMipmaps = true;
    this.texture.flipY = false;
    this.texture.minFilter = LinearMipmapLinearFilter;
    Object.assign(shared, { uCluster: { value: this.texture }, uInk: { value: this.ink }, uHud: { value: this.glass } });
    const points = Array.from({ length: 220 }, (_, i) => track.sample((i / 220) * track.length, makeFrame()));
    const xs = points.map((p) => p.px), zs = points.map((p) => p.pz);
    const x = Math.min(...xs), z = Math.min(...zs), k = Math.min(380 / (Math.max(...xs) - x), 236 / (Math.max(...zs) - z));
    this.bounds = { x, z, k };
    for (const p of points) this.route.lineTo(MAP_X + (p.px - x) * k, MAP_Y + (p.pz - z) * k);
    this.route.closePath();
  }

  update(sim: Sim, { f: show }: ShowCar, car: CarId, accent: string, metric: boolean): void {
    wetGlass(sim.windshield);
    this.reflect(sim);
    const { player, pose, scoring } = sim, pf = pose.f, plf = player.f, ps = pf[Po.S]!, pd = pf[Po.D]!, pv = pf[Po.V]!;
    const rpm = show[Sc.Rpm]!, district = routeDistrict(ps, pd), panel = PANELS[car], { uniforms } = this;
    const styleChanged = car !== this.car || accent !== this.accent || metric !== this.metric;
    if (styleChanged) {
      this.district = district;
      this.car = car;
      this.accent = accent;
      this.metric = metric;
      this.lay(panel, LOOKS[car]);
      this.drawInstruments(panel, LOOKS[car]);
      this.drawCentre(panel, district);
      this.drawDigits(panel);
      this.texture.needsUpdate = true;
    } else if (district !== this.district) {
      this.district = district;
      if (panel.centre === 'map') {
        this.drawCentre(panel, district);
        this.texture.needsUpdate = true;
      }
    }
    const split = splitAt(ps, 1150), dash = uniforms.uDash.value, frame = shared.uFrame.value;
    const hd = this.here.f, L = this.track.length;
    let ws = ps;
    if (ws < 0 || ws >= L) {
      ws %= L;
      if (ws < 0) ws += L;
    }
    hd[Fr.S] = ws;
    hd[Fr.D] = 0;
    this.track.resolve(this.here);
    const { x, z, k } = this.bounds, speed = pv * (metric ? 3.6 : MPH);
    frame[64] = Math.round(speed);
    frame[65] = player.gear;
    frame[66] = Math.floor((rpm < 1 ? rpm : 1) * (BARS - 1));
    frame[67] = player.boosting ? -plf[Pl.Boost]! : plf[Pl.Boost]!;
    this.feel(sim, show, panel);
    dash[4] = panel.centre === 'map' ? MAP_X + (hd[Fr.Px]! - x) * k : -99;
    dash[5] = MAP_Y + (hd[Fr.Pz]! - z) * k;
    dash[6] = sim.f[2]!;
    dash[7] = scoring.combo;
    dash[8] = speed / (metric ? TOP.kph : TOP.mph);
    dash[9] = rpm * .94;
    dash[10] = split && ps < split.from ? (pd > split.divider ? 1 : -1) : 0;
  }

  /** Tell the shader where this car's live readings go. */
  private lay({ kind, ink, needle = ink, speed, gear, tach, centre, glass }: Panel, { red }: Look): void {
    const { uAccent, uNeedle, uSpeedAt, uGearAt, uTurnAt, uBars, uBand, uRed } = this.uniforms;
    uRed.value = red;
    this.ink.set(ink);
    uNeedle.value.set(needle);
    uAccent.value.set(centre === 'map' ? this.accent : ink);
    uSpeedAt.value.fromArray(speed);
    uGearAt.value.fromArray(gear);
    if (kind === 'dials') uTurnAt.value.set(REVS[0]!, 262, .62);
    else uTurnAt.value.set(867, 57, kind === 'tubes' ? .8 : 1);
    uBars.value.set(tach ? tach.base - tach.top - 4 : 0, tach ? tach.base + 4 : 0);
    uBand.value.set(480, HALF + (centre === 'map' ? 292 : centre === 'deck' ? 132 : -99));
    if (glass) this.glass.fromArray(glass);
    else this.glass.set(0, 0, 1, 0);
  }

  /** What the windshield shows of the forces on the car, settling as a weight on a spring would. */
  private feel(sim: Sim, show: Float64Array, { force }: Panel): void {
    const { player, pose, f: sf } = sim, plf = player.f, pf = pose.f, time = sf[2]!;
    const { tune } = player, braking = plf[Pl.Braking]!, throttle = show[Sc.Throttle]!, st = this.feelState, near = 1 - Math.exp((st[0]! - time) * 11);
    st[0] = time;
    const v = pf[Po.V]!, v8 = v > 8 ? v : 8, pr = tune.power / (tune.traction * v8);
    const coast = throttle < .05 ? tune.coast / tune.brakes : 0;
    const torque = throttle * (pr < 1 ? pr : 1) - (braking > coast ? braking : coast);
    const fx = st[1] = st[1]! + (plf[Pl.Ay]! / 9.81 - st[1]!) * near;
    const fy = st[2] = st[2]! + ((force === 'torque' ? torque : plf[Pl.Ax]! / 9.81) - st[2]!) * near;
    const frame = shared.uFrame.value;
    frame[72] = fx;
    frame[73] = fy;
    frame[74] = force === 'torque' ? 2 : force === 'pull' ? 1 : 0;
  }

  /** What is behind us, and where the road it is on ends either side of the car. */
  private reflect(sim: Sim): void {
    const { pose, track } = sim, pf = pose.f, ps = pf[Po.S]!, pd = pf[Po.D]!, dash = this.uniforms.uDash.value;
    const hd = this.here.f, L = track.length;
    let ws = ps;
    if (ws < 0 || ws >= L) {
      ws %= L;
      if (ws < 0) ws += L;
    }
    hd[Fr.S] = ws;
    hd[Fr.D] = pd;
    track.resolve(this.here);
    const kappa = hd[Fr.Kappa]!;
    const sf = sectionAt(ps, this.section).f, shoulderL = sf[Sec.ShoulderL]!, shoulderR = sf[Sec.ShoulderR]!, lanes = sf[Sec.Lanes]!;
    const split = splitAt(ps) ?? splitAt(ps - BEHIND);
    dash[0] = ps; dash[1] = pd / LANE; dash[2] = pf[Po.Psi]!; dash[3] = tunnelAt(ps, pd);
    dash[12] = -shoulderL - pd; dash[13] = lanes * LANE + shoulderR - pd; dash[14] = kappa;
    // Sign the road coordinate by which edge it bounds, even as we cross the old divider after a merge.
    dash[11] = split ? pd > split.divider ? -split.divider - GORE_HALF : split.divider - GORE_HALF : 0;
    // A positive length runs back to the entrance. After the merge, a negative one locates the far end.
    dash[15] = split ? ps < split.to ? ps - split.from : split.to - ps : 0;
    fillMirrors(sim, kappa, this.uniforms.uBehind.value);
  }

  private text(text: string, x: number, y: number, size: number, align: CanvasTextAlign = 'left', color = DIM, weight = 600): void {
    const { c } = this;
    c.textAlign = align;
    c.fillStyle = color;
    c.font = `${weight} ${size}px ${FONT}`;
    c.fillText(text, x, y, 500);
  }

  private drawInstruments({ kind, ink, revs = 8, tach, speed, gear }: Panel, { badge, red }: Look): void {
    const { c, metric } = this;
    c.fillStyle = '#030507';
    c.fillRect(0, 0, W, HALF);
    if (kind === 'dials') {
      const top = metric ? TOP.kph : TOP.mph, step = metric ? 60 : 40;
      this.drawDial(SPEEDO, ink, top / step, 4, (i) => String(i * step), metric ? 'km/h' : 'mph', 2);
      this.drawDial(REVS, ink, revs, 4, String, 'rpm x1000', red * .94);
      this.text(badge, SPEEDO[0]!, 262, 19, 'center', ink, 700);
      ['Boost', 'Temp', 'Oil', 'Volts'].forEach((name, i) => this.drawDial(SMALL[i]!, ink, 4, 2, (j) => ['E', '', '', '', 'F'][j]!, name, 2));
      return;
    }
    if (tach) for (let i = 0; i < BARS; i++) {
      const { foot, top, bend, wide, base } = tach, x = i / (BARS - 1), h = foot + (top - foot) * x ** bend;
      c.fillStyle = x > red ? '#ff4038' : x > red - .14 ? '#ffb347' : kind === 'tubes' ? ink : this.accent;
      c.fillRect(44 + x * (W - 100), base - h, wide, h);
    }
    const unit = metric ? 'km/h' : 'mph';
    if (kind === 'tubes') {
      // One sheet of phosphor: every segment shows, faint, whether it is lit or not.
      for (let i = 0; i < 3; i++) this.segments(8, speed[0] + (i - 1) * 108 * speed[2], speed[1], speed[2], '#08211a');
      this.segments(8, gear[0], gear[1], gear[2], '#08211a');
      this.text(unit, 640, 262, 40, 'left', ink, 700);
      this.text('GEAR', 850, 300, 26, 'center', '#ffb347', 700);
      this.text('rpm x100', 48, 158, 24, 'left', '#ffb347', 700);
      ['FUEL', 'TEMP'].forEach((name, k) => {
        this.text(name, 48, 214 + k * 56, 24, 'left', '#ffb347', 700);
        for (let i = 0; i < 10; i++) {
          c.fillStyle = i < 7 - 2 * k ? ink : '#08211a';
          c.fillRect(120 + i * 13, 194 + k * 56, 9, 22);
        }
      });
      return;
    }
    const wide = speed[2] === 1;
    if (wide) {
      // The rim of the wheel crops the corners, so everything gathers round the speed.
      this.text('Gear', gear[0], 108, 34, 'center');
      this.text(unit, 706, 130, 44, 'left', ink, 700);
      this.text('Boost', 706, 184, 34);
      c.fillStyle = UNLIT;
      c.fillRect(706, 200, 188, 24);
    } else if (speed[2]) {
      this.text(unit, speed[0], 240, 34, 'center');
      this.text(badge, 90, 70, 34, 'left', ink, 700);
      this.text('LAP', 90, 140, 28, 'left');
      this.text('90', 90, 210, 74, 'left', ink, 800);
    }
  }

  /** A printed face. `majors` numbered marks with `minors` between, red from `red` of the way round. */
  private drawDial([x, y, r]: readonly number[], ink: string, majors: number, minors: number, name: (i: number) => string, title: string, red: number): void {
    const { c } = this, cx = x!, cy = y!, k = r! / 150;
    const face = c.createRadialGradient(cx, cy, r! * .1, cx, cy, r!);
    face.addColorStop(0, '#14130f');
    face.addColorStop(1, '#050505');
    c.fillStyle = face;
    c.beginPath();
    c.arc(cx, cy, r!, 0, Math.PI * 2);
    c.fill();
    c.lineWidth = 7 * k;
    c.strokeStyle = '#e02a1c';
    if (red < 1) {
      c.beginPath();
      c.arc(cx, cy, 134 * k, SWEEP_FROM + SWEEP * red, SWEEP_FROM + SWEEP);
      c.stroke();
    }
    for (let i = 0; i <= majors * minors; i++) {
      const t = i / (majors * minors), a = SWEEP_FROM + SWEEP * t, major = i % minors === 0, long = major ? 22 : 11;
      c.strokeStyle = t >= red ? '#ff5a48' : ink;
      c.lineWidth = (major ? 5 : 2.4) * k;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * 141 * k, cy + Math.sin(a) * 141 * k);
      c.lineTo(cx + Math.cos(a) * (141 - long) * k, cy + Math.sin(a) * (141 - long) * k);
      c.stroke();
      if (major) this.text(name(i / minors), cx + Math.cos(a) * 98 * k, cy + Math.sin(a) * 98 * k + 10 * k, r! > 100 ? 28 : 21, 'center', ink, 700);
    }
    this.text(title, cx, cy + (r! > 100 ? 62 : 58), r! > 100 ? 20 : 16, 'center', ink, 600);
  }

  /** Slanted seven-segment digit, centred on `x` and standing on `y`, in the units of the loose digits. */
  private segments(digit: number, x: number, y: number, size: number, color: string): void {
    const { c } = this, w = 34, h = 64, t = 9;
    c.save();
    c.transform(size, 0, -.09 * size, size, x, y);
    c.fillStyle = color;
    // Middle of each bar, and whether it lies flat.
    ([[0, 2 * h, 1], [w, 1.5 * h, 0], [w, .5 * h, 0], [0, 0, 1], [-w, .5 * h, 0], [-w, 1.5 * h, 0], [0, h, 1]] as const).forEach(([sx, sy, flat], i) => {
      if (!(SEGMENTS[digit]! >> i & 1)) return;
      const long = (flat ? w : h / 2) - 3;
      c.beginPath();
      for (const [a, b] of [[-long, 0], [-long + t, t], [long - t, t], [long, 0], [long - t, -t], [-long + t, -t]] as const) c.lineTo(sx + (flat ? a : b), -sy - t + (flat ? b : a));
      c.fill();
    });
    c.restore();
  }

  /** Loose digits, 200 apart in two rows of five. The shader picks from them as we drive. */
  private drawDigits({ kind }: Panel): void {
    this.c.fillStyle = '#000';
    this.c.fillRect(0, H, W, W - H);
    for (let i = 0; i < 10; i++) {
      const x = (i % 5 + .5) * 200, y = H + 160 + Math.floor(i / 5) * 192;
      if (kind === 'tubes') this.segments(i, x, y, 1, '#fff');
      else this.text(String(i), x, y, 186, 'center', '#fff', 800);
    }
  }

  private drawCentre({ centre, ink }: Panel, { name, detail }: District): void {
    const { c, accent } = this;
    c.fillStyle = '#05090d';
    c.fillRect(0, HALF, W, HALF);
    if (centre === 'tuner') {
      // A lit glass scale with the pointer parked on the only station that matters.
      const glow = c.createLinearGradient(0, HALF + 40, 0, HALF + 285);
      glow.addColorStop(0, '#0c2019');
      glow.addColorStop(1, '#1d4434');
      c.fillStyle = glow;
      c.fillRect(0, HALF + 40, W, 245);
      const at = (mhz: number) => 80 + (mhz - 87) / 21 * 864;
      c.fillStyle = ink;
      for (let mhz = 88; mhz <= 108; mhz++) c.fillRect(at(mhz) - 2.5, HALF + 175, 5, mhz % 4 ? 26 : 50);
      for (let mhz = 88; mhz <= 108; mhz += 4) this.text(String(mhz), at(mhz), HALF + 150, 66, 'center', ink, 700);
      this.text('FM  All Night Radio', 80, HALF + 262, 32, 'left', ink, 700);
      c.fillStyle = '#ff4a1c';
      c.fillRect(at(90.1) - 5, HALF + 52, 10, 220);
      return;
    }
    if (centre === 'deck') {
      c.fillStyle = '#050403';
      c.fillRect(0, HALF, W, HALF);
      this.segments(9, 110, HALF + 218, 1.25, ink);
      this.segments(0, 226, HALF + 218, 1.25, ink);
      this.segments(1, 356, HALF + 218, 1.25, ink);
      c.fillStyle = ink;
      c.fillRect(282, HALF + 202, 18, 18);
      this.text('FM  STEREO', 60, HALF + 286, 38, 'left', '#ffb347', 700);
      this.segments(2, 590, HALF + 282, .62, ink);
      this.segments(4, 700, HALF + 282, .62, ink);
      this.segments(7, 770, HALF + 282, .62, ink);
      c.fillRect(638, HALF + 224, 11, 11);
      c.fillRect(636, HALF + 256, 11, 11);
      return;
    }
    // Map: the loop, where the car is on it, and what is playing.
    c.lineJoin = 'round';
    c.lineWidth = 15;
    c.strokeStyle = '#16232d';
    c.stroke(this.route);
    c.lineWidth = 5;
    c.strokeStyle = accent;
    c.stroke(this.route);
    this.text(name, 480, HALF + 92, 42, 'left', ink, 700);
    this.text(detail, 480, HALF + 141, 34);
    c.fillStyle = accent;
    c.fillRect(480, HALF + 176, 480, 3);
    this.text('90.1 All Night Radio', 480, HALF + 226, 34, 'left', ink);
  }
}
