import { BufferAttribute, BufferGeometry } from 'three';
import { districtAt, LANE } from '../world/corridor';
import { groundBeside } from '../world/layout';
import { makeFrame, makeSection, sectionAt, type Track } from '../world/track';
import type { LampField } from './lamps';

const STEP = 4;
/** Extra rows past the seam, so any window along the loop is one unbroken index range. */
const OVERLAP = 2000;
const OUT = [0, 0.5, 0.75, 3, 8, 18, 42, 100, 200, 330] as const;
const MAIN = 9, FAR = 8, MEDIAN = 4;
const COLUMNS = OUT.length * 2 + MAIN + FAR + MEDIAN;

const LAMP_TINT: Record<'addams' | 'ohare' | 'kennedy', readonly [number, number, number]> = {
  addams: [1.0, 0.70, 0.40], ohare: [1.0, 0.84, 0.64], kennedy: [1.0, 0.62, 0.30],
};
export const lampTint = (s: number) => LAMP_TINT[districtAt(s).id];

/** The whole corridor surface, both carriageways, median and verges, as one mesh ordered along the road. */
export class RoadMesh {
  readonly geometry = new BufferGeometry();

  constructor(private readonly track: Track, lamps: LampField) {
    const rows = Math.ceil((track.length + OVERLAP) / STEP) + 1;
    const count = rows * COLUMNS;
    const position = new Float32Array(count * 3), normal = new Int8Array(count * 4);
    const road = new Float32Array(count * 4), shape = new Uint8Array(count * 4), light = new Float32Array(count * 3);
    const f = makeFrame(), c = makeSection();

    for (let row = 0; row < rows; row++) {
      const along = row * STEP, s = track.wrap(along);
      track.sample(s, f);
      sectionAt(s, c);
      const tint = lampTint(s), ground = groundBeside(c);
      const flat = Math.hypot(f.fx, f.fz), hx = -f.fz / flat, hz = f.fx / flat;
      const slab = s > 9750 && s < 13400 ? 1 : s > 13750 && s < 15900 ? 0.8 : c.raised;
      let col = 0;
      /** Vertex at road offset d, lifted by h, then `out` metres level to the side for the verges. */
      const vertex = (d: number, h: number, out: number, x: number, lanes: number, shoulder: number, kind: readonly [number, number, number], lit: number) => {
        const i = row * COLUMNS + col++;
        position[i * 3] = f.px + f.rx * d + hx * out;
        position[i * 3 + 1] = f.py + f.ry * d + h;
        position[i * 3 + 2] = f.pz + f.rz * d + hz * out;
        const steep = out === 0 ? 1 : 0;
        normal.set([(steep ? f.ux : 0) * 127, (steep ? f.uy : 1) * 127, (steep ? f.uz : 0) * 127], i * 4);
        road.set([along, x, lanes, shoulder], i * 4);
        shape.set([kind[0] * 255, kind[1] * 255, kind[2] * 255, slab * 255], i * 4);
        light.set([lit * tint[0], lit * tint[1], lit * tint[2]], i * 3);
      };
      const right = c.lanes * LANE + c.shoulderR, inner = -c.shoulderL;
      const farInner = inner - c.median, farRight = c.shoulderL + c.oncoming * LANE + c.shoulderR, farEdge = farInner - farRight;
      const verge = (edge: number, side: 1 | -1, k: number) => {
        const out = OUT[k]!;
        // Deck fascia or trench wall sits at half a metre out; beyond it is open ground.
        const roll = Math.sin(s * 0.013 + out * 0.09 + side) * Math.min(1, out / 60) * 2.2 + Math.min(out, 60) * 0.012;
        const ditch = -0.55 * Math.exp(-(((out - 8) / 5) ** 2)) * (1 - c.trench) * (1 - c.raised);
        const h = k === 0 ? 0 : k === 1 ? -0.02 - 1.7 * c.raised : ground + (k === 2 ? 0 : roll + ditch);
        const lit = lamps.at(s, edge + side * out, Math.max(0, h)) * (k > 1 ? 0.8 : 1);
        vertex(edge, h, side * out, 0, 0, 0, [1, 0, 0], lit);
      };
      for (let k = OUT.length - 1; k >= 0; k--) verge(farEdge, -1, k);
      for (let k = 0; k < FAR; k++) {
        const x = farRight - c.shoulderL - (farRight * k) / (FAR - 1), d = farInner - c.shoulderL - x;
        vertex(d, 0, 0, x, c.oncoming, c.shoulderR, [0, 0, 1], lamps.at(s, d));
      }
      for (let k = 0; k < MEDIAN; k++) {
        const t = [0, 0.02, 0.98, 1][k]!, d = farInner + c.median * t;
        vertex(d, k === 0 || k === 3 ? 0 : -0.12, 0, 0, 0, 0, [0, 1, 0], lamps.at(s, d));
      }
      for (let k = 0; k < MAIN; k++) {
        const d = inner + ((right - inner) * k) / (MAIN - 1);
        vertex(d, 0, 0, d, c.lanes, c.shoulderR, [0, 0, 0], lamps.at(s, d));
      }
      for (let k = 0; k < OUT.length; k++) verge(right, 1, k);
    }

    const index = new Uint32Array((rows - 1) * (COLUMNS - 1) * 6);
    let cursor = 0;
    for (let row = 0; row < rows - 1; row++) {
      for (let col = 0; col < COLUMNS - 1; col++) {
        const a = row * COLUMNS + col, b = a + COLUMNS;
        index.set([a, a + 1, b, a + 1, b + 1, b], cursor);
        cursor += 6;
      }
    }
    this.geometry.setAttribute('position', new BufferAttribute(position, 3));
    this.geometry.setAttribute('normal', new BufferAttribute(normal, 4, true));
    this.geometry.setAttribute('aRoad', new BufferAttribute(road, 4));
    this.geometry.setAttribute('aShape', new BufferAttribute(shape, 4, true));
    this.geometry.setAttribute('aLight', new BufferAttribute(light, 3));
    this.geometry.setIndex(new BufferAttribute(index, 1));
  }

  /** Draw only the rows between `from` and `to` metres. */
  show(from: number, to: number): void {
    const a = Math.floor(this.track.wrap(from) / STEP), n = Math.ceil((to - from) / STEP);
    const perRow = (COLUMNS - 1) * 6;
    this.geometry.setDrawRange(a * perRow, n * perRow);
  }
}
