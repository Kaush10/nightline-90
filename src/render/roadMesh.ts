import { BufferAttribute, BufferGeometry } from 'three';
import { FORK, lampsAt, LANE, TUNNEL } from '../world/corridor';
import { CANYON } from '../world/downtown';
import { DECK, GORE_D, inFork } from '../world/fork';
import { AIRFIELD, groundBeside, MEDIAN_HEIGHT } from '../world/layout';
import { type Frame, makeFrame, makeSection, sectionAt, type Track } from '../world/track';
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

const VERGE = [1, 0, 0] as const, BALLAST = [0, 1, 0] as const, ONCOMING = [0, 0, 1] as const, PAVED = [0, 0, 0] as const;

/** Rows of vertices across the road, joined into one surface. */
class Sheet {
  readonly geometry = new BufferGeometry();
  private readonly position: Float32Array;
  private readonly normal: Int8Array;
  private readonly road: Float32Array;
  private readonly shape: Uint8Array;
  private readonly light: Int16Array;
  private readonly side: Int16Array;
  private i = 0;
  /** What every vertex of the current row shares. */
  private f: Frame = makeFrame();
  private along = 0;
  private slab = 0;
  private roof = 0;
  private s = 0;
  private upper = false;
  private tint: Rgb = MOODS.wacker.lamp;

  constructor(private readonly rows: number, private readonly columns: number, private readonly lamps: LampField) {
    const n = rows * columns;
    this.position = new Float32Array(n * 3);
    this.normal = new Int8Array(n * 4);
    this.road = new Float32Array(n * 4);
    this.shape = new Uint8Array(n * 4);
    this.light = new Int16Array(n * 4);
    this.side = new Int16Array(n * 4);
  }

  row(f: Frame, along: number, s: number, slab: number, upper = false): void {
    this.upper = upper;
    this.f = f;
    this.along = along;
    this.slab = slab;
    this.tint = upper ? MOODS.loop.lamp : lampTint(s);
    this.roof = !upper && s >= TUNNEL.from && s <= TUNNEL.to ? 1 : 0;
    this.s = s;
  }

  /** Vertex at road offset d, lifted by h, then `out` metres level to the side for the verges. */
  vertex(d: number, h: number, out: number, x: number, lanes: number, shoulder: number, kind: Rgb, lit: number): void {
    const { f, tint, position, normal, road, shape, light, side } = this, flat = Math.hypot(f.fx, f.fz), hx = -f.fz / flat, hz = f.fx / flat;
    // Written one by one: a list per attribute here is most of the garbage of loading.
    const i = this.i++, p = i * 3, q = i * 4, level = out !== 0;
    position[p] = f.px + f.rx * d + hx * out;
    position[p + 1] = f.py + f.ry * d + h;
    position[p + 2] = f.pz + f.rz * d + hz * out;
    normal[q] = level ? 0 : f.ux * 127;
    normal[q + 1] = level ? 127 : f.uy * 127;
    normal[q + 2] = level ? 0 : f.uz * 127;
    road[q] = this.along;
    road[q + 1] = x;
    road[q + 2] = lanes;
    road[q + 3] = shoulder;
    shape[q] = kind[0] * 255;
    shape[q + 1] = kind[1] * 255;
    shape[q + 2] = kind[2] * 255;
    shape[q + 3] = this.slab * 255;
    // Water runs down a grade and collects on the low side of banked turns.
    const fall = (kind === ONCOMING ? -f.ry : f.ry) * (x - lanes * LANE * .5);
    const unit = 32767 / BRIGHT;
    light[q] = lit * tint[0] * unit;
    light[q + 1] = lit * tint[1] * unit;
    light[q + 2] = lit * tint[2] * unit;
    light[q + 3] = (Math.min(1, Math.abs(f.fy) * 45) + Math.max(-1, Math.min(1, fall * 1.7))) * unit;
    side[q] = hx * 32767;
    side[q + 1] = hz * 32767;
    side[q + 2] = this.roof * 32767;
    side[q + 3] = (this.upper ? 1 : this.lamps.open(this.s, d)) * 32767;
  }

  finish(rowStarts?: Uint32Array): BufferGeometry {
    const { rows, columns, geometry, position } = this, index = new Uint32Array((rows - 1) * (columns - 1) * 6);
    let cursor = 0;
    // Surfaces meet at separate vertices so each side keeps its own material and UVs.
    const samePosition = (a: number, b: number) => {
      const i = a * 3, j = b * 3;
      return position[i] === position[j] && position[i + 1] === position[j + 1] && position[i + 2] === position[j + 2];
    };
    const triangle = (a: number, b: number, c: number) => {
      if (samePosition(a, b) || samePosition(b, c) || samePosition(c, a)) return;
      index[cursor++] = a;
      index[cursor++] = b;
      index[cursor++] = c;
    };
    for (let row = 0; row < rows - 1; row++) {
      for (let col = 0; col < columns - 1; col++) {
        const a = row * columns + col, b = a + columns;
        triangle(a, a + 1, b);
        triangle(a + 1, b + 1, b);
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
      // Pavement instead of grass, and level, where buildings stand along the street.
      const town = Math.max(0, Math.min(1, (s - CANYON.from + 90) / 60, (TUNNEL.to + 60 - s) / 60));
      const field = Math.max(0, Math.min(1, (s - AIRFIELD.from + 200) / 200, (AIRFIELD.to + 200 - s) / 200));
      const kind: Rgb = town > 0.5 ? [0.6, 0, 0] : VERGE;
      const verge = (edge: number, side: 1 | -1, k: number) => {
        // The walls of the tunnel and the trench stand between the road and the bank.
        const out = OUT[k]! + (k ? (s >= TUNNEL.from && s <= TUNNEL.to ? 1 : .42 * c.trench) : 0);
        // Deck fascia sits at half a metre out; beyond it is open ground.
        const roll = Math.sin(s * 0.013 + out * 0.09 + side) * Math.min(1, out / 60) * 2.2 + Math.min(out, 60) * 0.012;
        const ditch = -0.55 * Math.exp(-(((out - 8) / 5) ** 2)) * wild;
        // Drop the embankment below the independent water surface.
        if (k > 1 && s > (side > 0 ? 23000 : 30600) && s < 36600) {
          sheet.vertex(edge, -f.py - f.ry * edge - 4, side * .75, 0, 0, 0, VERGE, 0);
          return;
        }
        const h = k === 0 ? 0 : k === 1 ? -0.02 - 1.7 * c.raised : ground + (k === 2 ? 0 : (roll * (1 - field) + ditch) * (1 - town));
        const lit = lamps.at(s, edge + side * out, Math.max(0, h)) * (k > 1 ? 0.8 : 1);
        sheet.vertex(edge, h, side * out, town > 0.5 ? out : 0, 0, 0, k > 1 ? kind : VERGE, lit);
      };
      for (let k = OUT.length - 1; k >= 0; k--) verge(farEdge, -1, k);
      for (let k = 0; k < FAR; k++) {
        const x = farRight - c.shoulderL - (farRight * k) / (FAR - 1), d = farInner - c.shoulderL - x;
        sheet.vertex(d, 0, 0, x, c.oncoming, c.shoulderR, ONCOMING, lamps.at(s, d));
      }
      for (let k = 0; k < MEDIAN; k++) {
        const t = [0, 0.02, 0.98, 1][k]!, d = farInner + c.median * t;
        sheet.vertex(d, k === 0 || k === 3 ? 0 : MEDIAN_HEIGHT, 0, 0, 0, 0, BALLAST, lamps.at(s, d));
      }
      for (let k = 0; k < MAIN; k++) {
        const d = inner + ((right - inner) * k) / (MAIN - 1);
        sheet.vertex(d, 0, 0, d, lanes, right - lanes * LANE, PAVED, lamps.at(s, Math.min(d, forked ? GORE_D : d)));
      }
      for (let k = 0; k < OUT.length; k++) verge(right, 1, k);
    }
    this.rowStarts = new Uint32Array(rows);
    this.geometry = sheet.finish(this.rowStarts);
    this.ramp = this.buildRamp(lamps);
    this.upper = this.buildRamp(lamps, true);
  }

  /** Its own lanes, counted from its own left edge. It overlaps one row of the main road at either end. */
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
        sheet.vertex(d, 0, 0, d - first, c.lanes - first / LANE, c.shoulderR, PAVED, lamps.at(s, d, 0, upper));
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
