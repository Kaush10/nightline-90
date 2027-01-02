import { BufferAttribute, BufferGeometry } from 'three';
import { FORK, lampsAt, LANE, TUNNEL } from '../world/corridor';
import { CANYON } from '../world/downtown';
import { DECK, GORE_D, inFork } from '../world/fork';
import { AIRFIELD, groundBeside, MEDIAN_HEIGHT } from '../world/layout';
import { Fr, type FrameData, makeFrame, makeSection, sectionAt, type Track } from '../world/track';
import { MOODS } from './moods';
import type { LampField } from './lamps';

const STEP = 4;
/** Brightest light a vertex can hold. The shader scales it back up. */
const BRIGHT = 16;
/** Extra rows past the seam, so any window along the loop is one unbroken index range. */
const OVERLAP = 2000;
const OUT = [0, 0.5, 0.75, 3, 8, 18, 42, 100, 200, 330] as const;
const MAIN = 9, FAR = 8, MEDIAN = 4, RAMP = 6;
const COLUMNS = OUT.length * 2 + MAIN + FAR + MEDIAN;
/** Where the pavement stops on either side of the fork's divider, under the foot of a barrier. */
const NOSE = 0.35;

type Rgb = readonly [number, number, number];
/** Street lighting at a point of the route, matched to the lamps standing beside it. */
const lampTint = (s: number): Rgb => MOODS[s < TUNNEL.from || s > TUNNEL.to ? lampsAt(s) : s < TUNNEL.emerald ? 'wacker' : 'emerald'].lamp;

const VERGE = [1, 0, 0] as const, PLAZA = [0.6, 0, 0] as const, BALLAST = [0, 1, 0] as const, ONCOMING = [0, 0, 1] as const, PAVED = [0, 0, 0] as const;
const MEDIAN_T = [0, 0.02, 0.98, 1] as const;
const UNIT = 32767 / BRIGHT;

class Sheet {
  readonly geometry = new BufferGeometry();
  private readonly position: Float32Array;
  private readonly normal: Int8Array;
  private readonly road: Float32Array;
  private readonly shape: Uint8Array;
  private readonly light: Int16Array;
  private readonly side: Int16Array;
  private i = 0;
  private px = 0;
  private py = 0;
  private pz = 0;
  private rx = 0;
  private ry = 0;
  private rz = 0;
  private ux = 0;
  private uy = 0;
  private uz = 0;
  private fyAbs = 0;
  private along = 0;
  private slab = 0;
  private roof = 0;
  private hx = 0;
  private hz = 0;
  private t0 = 0;
  private t1 = 0;
  private t2 = 0;

  constructor(private readonly rows: number, private readonly columns: number, private readonly lamps: LampField) {
    const n = rows * columns;
    this.position = new Float32Array(n * 3);
    this.normal = new Int8Array(n * 4);
    this.road = new Float32Array(n * 4);
    this.shape = new Uint8Array(n * 4);
    this.light = new Int16Array(n * 4);
    this.side = new Int16Array(n * 4);
  }

  row(f: FrameData, along: number, s: number, slab: number, upper = false): void {
    const ff = f.f;
    this.px = ff[Fr.Px]!; this.py = ff[Fr.Py]!; this.pz = ff[Fr.Pz]!;
    const fx = ff[Fr.Fx]!, fy = ff[Fr.Fy]!, fz = ff[Fr.Fz]!;
    this.rx = ff[Fr.Rx]!; this.ry = ff[Fr.Ry]!; this.rz = ff[Fr.Rz]!;
    this.ux = ff[Fr.Ux]! * 127; this.uy = ff[Fr.Uy]! * 127; this.uz = ff[Fr.Uz]! * 127;
    this.fyAbs = Math.min(1, Math.abs(fy) * 45);
    this.along = along;
    this.slab = slab * 255;
    const tint = upper ? MOODS.loop.lamp : lampTint(s);
    this.t0 = tint[0] * UNIT; this.t1 = tint[1] * UNIT; this.t2 = tint[2] * UNIT;
    this.roof = !upper && s >= TUNNEL.from && s <= TUNNEL.to ? 32767 : 0;
    const flat = Math.hypot(fx, fz);
    this.hx = -fz / flat;
    this.hz = fx / flat;
    this.lamps.prepareRow(s, upper);
  }

  vertex(d: number, h: number, out: number, x: number, lanes: number, shoulder: number, kind: Rgb, lit: number): void {
    const { position, normal, road, shape, light, side, hx, hz } = this;
    const i = this.i++, p = i * 3, q = i * 4, level = out !== 0;
    position[p] = this.px + this.rx * d + hx * out;
    position[p + 1] = this.py + this.ry * d + h;
    position[p + 2] = this.pz + this.rz * d + hz * out;
    normal[q] = level ? 0 : this.ux;
    normal[q + 1] = level ? 127 : this.uy;
    normal[q + 2] = level ? 0 : this.uz;
    road[q] = this.along;
    road[q + 1] = x;
    road[q + 2] = lanes;
    road[q + 3] = shoulder;
    shape[q] = kind[0] * 255;
    shape[q + 1] = kind[1] * 255;
    shape[q + 2] = kind[2] * 255;
    shape[q + 3] = this.slab;
    const fall = (kind === ONCOMING ? -this.ry : this.ry) * (x - lanes * LANE * .5);
    const f17 = fall * 1.7;
    light[q] = lit * this.t0;
    light[q + 1] = lit * this.t1;
    light[q + 2] = lit * this.t2;
    light[q + 3] = (this.fyAbs + (f17 < -1 ? -1 : f17 > 1 ? 1 : f17)) * UNIT;
    side[q] = hx * 32767;
    side[q + 1] = hz * 32767;
    side[q + 2] = this.roof;
    side[q + 3] = this.lamps.openRow(d) * 32767;
  }

  finish(rowStarts?: Uint32Array): BufferGeometry {
    const { rows, columns, geometry, position } = this, index = new Uint32Array((rows - 1) * (columns - 1) * 6);
    let cursor = 0;
    for (let row = 0; row < rows - 1; row++) {
      const base = row * columns;
      for (let col = 0; col < columns - 1; col++) {
        const a = base + col, a1 = a + 1, b = a + columns, b1 = b + 1;
        const ia = a * 3, ia1 = a1 * 3, ib = b * 3, ib1 = b1 * 3;
        const ax = position[ia]!, ay = position[ia + 1]!, az = position[ia + 2]!;
        const a1x = position[ia1]!, a1y = position[ia1 + 1]!, a1z = position[ia1 + 2]!;
        const bx = position[ib]!, by = position[ib + 1]!, bz = position[ib + 2]!;
        const b1x = position[ib1]!, b1y = position[ib1 + 1]!, b1z = position[ib1 + 2]!;
        const a1b = a1x === bx && a1y === by && a1z === bz;
        if (!a1b && !(ax === a1x && ay === a1y && az === a1z) && !(ax === bx && ay === by && az === bz)) {
          index[cursor++] = a;
          index[cursor++] = a1;
          index[cursor++] = b;
        }
        if (!a1b && !(a1x === b1x && a1y === b1y && a1z === b1z) && !(b1x === bx && b1y === by && b1z === bz)) {
          index[cursor++] = a1;
          index[cursor++] = b1;
          index[cursor++] = b;
        }
      }
      if (rowStarts) rowStarts[row + 1] = cursor;
    }
    geometry.setAttribute('position', new BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new BufferAttribute(this.normal, 4, true));
    geometry.setAttribute('aRoad', new BufferAttribute(this.road, 4));
    geometry.setAttribute('aShape', new BufferAttribute(this.shape, 4, true));
    geometry.setAttribute('aLight', new BufferAttribute(this.light, 4, true));
    geometry.setAttribute('aSide', new BufferAttribute(this.side, 4, true));
    geometry.setIndex(new BufferAttribute(new Uint32Array(index.buffer.transfer(cursor * Uint32Array.BYTES_PER_ELEMENT)), 1));
    return geometry;
  }
}

/** The whole corridor surface, both carriageways, median and verges, as one mesh ordered along the road. */
export class RoadMesh {
  readonly geometry: BufferGeometry;
  readonly rowStarts: Uint32Array;
  /** The fork's flyover. */
  readonly ramp: BufferGeometry;
  readonly upper: BufferGeometry;

  constructor(private readonly track: Track, lamps: LampField) {
    // Duplicate the first rows exactly, including their paint and noise coordinates.
    // Two coincident rows at the join keep the UV reset off the visible triangles.
    const lap = Math.round(track.length / STEP) + 1;
    const rows = lap + Math.ceil(OVERLAP / STEP) + 1, sheet = new Sheet(rows, COLUMNS, lamps);
    const f = makeFrame(), c = makeSection();

    for (let row = 0; row < rows; row++) {
      const along = row === lap - 1 ? track.length : (row % lap) * STEP, s = track.wrap(along);
      track.sample(s, f);
      sectionAt(s, c);
      sheet.row(f, along, s, Math.min(1, Math.max(c.trench, c.raised)));
      const forked = inFork(s) || s === FORK.from || s === FORK.to, lanes = forked ? FORK.gore : c.lanes;
      const right = forked ? GORE_D - NOSE : lanes * LANE + c.shoulderR, inner = -c.shoulderL;
      const farInner = inner - c.median, farRight = c.shoulderL + c.oncoming * LANE + c.shoulderR, farEdge = farInner - farRight;
      const ground = groundBeside(c), wild = (1 - c.trench) * (1 - Math.min(1, c.raised));
      const town = Math.max(0, Math.min(1, (s - CANYON.from + 90) / 60, (TUNNEL.to + 60 - s) / 60));
      const field = Math.max(0, Math.min(1, (s - AIRFIELD.from + 200) / 200, (AIRFIELD.to + 200 - s) / 200));
      const kind: Rgb = town > 0.5 ? PLAZA : VERGE;
      const outShift = s >= TUNNEL.from && s <= TUNNEL.to ? 1 : .42 * c.trench;
      const ff = f.f, fpy = ff[Fr.Py]!, fry = ff[Fr.Ry]!, h1 = -0.02 - 1.7 * c.raised;
      const dropLeft = s > 30600 && s < 36600, dropRight = s > 23000 && s < 36600;
      for (let k = OUT.length - 1; k >= 0; k--) {
        if (k > 1 && dropLeft) {
          sheet.vertex(farEdge, -fpy - fry * farEdge - 4, -.75, 0, 0, 0, VERGE, 0);
          continue;
        }
        const out = OUT[k]! + (k ? outShift : 0);
        let h = 0;
        if (k === 1) h = h1;
        else if (k > 1) {
          const roll = Math.sin(s * 0.013 + out * 0.09 - 1) * Math.min(1, out / 60) * 2.2 + Math.min(out, 60) * 0.012;
          const d8 = (out - 8) / 5;
          const ditch = -0.55 * Math.exp(-(d8 * d8)) * wild;
          h = ground + (k === 2 ? 0 : (roll * (1 - field) + ditch) * (1 - town));
        }
        const lit = lamps.atRow(farEdge - out, h > 0 ? h : 0) * (k > 1 ? 0.8 : 1);
        sheet.vertex(farEdge, h, -out, town > 0.5 ? out : 0, 0, 0, k > 1 ? kind : VERGE, lit);
      }
      for (let k = 0; k < FAR; k++) {
        const x = farRight - c.shoulderL - (farRight * k) / (FAR - 1), d = farInner - c.shoulderL - x;
        sheet.vertex(d, 0, 0, x, c.oncoming, c.shoulderR, ONCOMING, lamps.atRow(d));
      }
      for (let k = 0; k < MEDIAN; k++) {
        const d = farInner + c.median * MEDIAN_T[k]!;
        sheet.vertex(d, k === 0 || k === 3 ? 0 : MEDIAN_HEIGHT, 0, 0, 0, 0, BALLAST, lamps.atRow(d));
      }
      for (let k = 0; k < MAIN; k++) {
        const d = inner + ((right - inner) * k) / (MAIN - 1);
        sheet.vertex(d, 0, 0, d, lanes, right - lanes * LANE, PAVED, lamps.atRow(Math.min(d, forked ? GORE_D : d)));
      }
      for (let k = 0; k < OUT.length; k++) {
        if (k > 1 && dropRight) {
          sheet.vertex(right, -fpy - fry * right - 4, .75, 0, 0, 0, VERGE, 0);
          continue;
        }
        const out = OUT[k]! + (k ? outShift : 0);
        let h = 0;
        if (k === 1) h = h1;
        else if (k > 1) {
          const roll = Math.sin(s * 0.013 + out * 0.09 + 1) * Math.min(1, out / 60) * 2.2 + Math.min(out, 60) * 0.012;
          const d8 = (out - 8) / 5;
          const ditch = -0.55 * Math.exp(-(d8 * d8)) * wild;
          h = ground + (k === 2 ? 0 : (roll * (1 - field) + ditch) * (1 - town));
        }
        const lit = lamps.atRow(right + out, h > 0 ? h : 0) * (k > 1 ? 0.8 : 1);
        sheet.vertex(right, h, out, town > 0.5 ? out : 0, 0, 0, k > 1 ? kind : VERGE, lit);
      }
    }
    this.rowStarts = new Uint32Array(rows);
    this.geometry = sheet.finish(this.rowStarts);
    this.ramp = this.buildRamp(lamps);
    this.upper = this.buildRamp(lamps, true);
  }

  private buildRamp(lamps: LampField, upper = false): BufferGeometry {
    const { from, to } = upper ? DECK : FORK;
    const rows = (to - from) / STEP + 3, sheet = new Sheet(rows, RAMP, lamps), f = makeFrame(), c = makeSection();
    const first = upper ? DECK.divider : (FORK.gore + 1) * LANE, left = upper ? first : GORE_D + NOSE;
    for (let row = 0; row < rows; row++) {
      const s = from + (row - 1) * STEP;
      this.track.sampleAt(s, first + .1, f);
      sectionAt(s, c);
      sheet.row(f, s, s, 1, upper);
      const right = c.lanes * LANE + c.shoulderR;
      for (let k = 0; k < RAMP; k++) {
        const d = left + ((right - left) * k) / (RAMP - 1);
        sheet.vertex(d, 0, 0, d - first, c.lanes - first / LANE, c.shoulderR, PAVED, lamps.atRow(d));
      }
    }
    return sheet.finish();
  }
}

export type RoadSurface = Pick<RoadMesh, 'geometry' | 'rowStarts'>;

/** Draw only the rows between `from` and `to` metres. */
export function showRoad({ geometry, rowStarts }: RoadSurface, track: Track, from: number, to: number): void {
  const a = Math.floor(track.wrap(from) / STEP), n = Math.ceil((to - from) / STEP) + 2;
  const start = rowStarts[a]!;
  geometry.setDrawRange(start, rowStarts[a + n]! - start);
}
