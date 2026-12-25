import { CanvasTexture, Color, LinearMipmapLinearFilter, SRGBColorSpace, Vector4 } from 'three';
import { FLEET } from '../sim/fleet';
import { MPH } from '../sim/player';
import { routeDistrict, splitAt, tunnelAt } from '../world/fork';
import type { Sim } from '../sim/sim';
import { type District, LANE } from '../world/corridor';
import { makeFrame, type Track } from '../world/track';
import type { Look } from './garage';
import { wetGlass } from './weather';

/** Layout units, and canvas pixels per unit. */
const W = 1024, H = 640, HALF = H / 2, DENSITY = 1;
const FONT = 'Overpass, Arial, sans-serif';
const INK = '#eef4f8', DIM = '#bccdd6', UNLIT = '#151b21';
const BARS = 44;
/** Top left corner of the route map. */
const MAP_X = 44, MAP_Y = HALF + 44;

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

/** The two screens in the cockpit, one canvas: instrument cluster on top, map and radio below. */
export class Dash {
  readonly texture: CanvasTexture;
  private readonly c = sheet();
  readonly uniforms = {
    uRear: { value: new Vector4() }, uTurn: { value: 0 },
    uBehind: { value: Array.from({ length: 6 }, () => new Vector4()) },
    uGauges: { value: new Vector4() }, uRadio: { value: new Vector4() }, uAccent: { value: new Color() },
  };
  private district?: District;
  private look?: Look;
  private accent = '';
  private metric = false;
  private readonly route = new Path2D();
  private readonly bounds: { x: number; z: number; k: number };
  private readonly here = makeFrame();

  constructor(private readonly track: Track) {
    this.texture = new CanvasTexture(this.c.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.generateMipmaps = true;
    this.texture.flipY = false;
    this.texture.minFilter = LinearMipmapLinearFilter;
    const points = Array.from({ length: 220 }, (_, i) => track.sample((i / 220) * track.length, makeFrame()));
    const xs = points.map((p) => p.px), zs = points.map((p) => p.pz);
    const x = Math.min(...xs), z = Math.min(...zs), k = Math.min(380 / (Math.max(...xs) - x), 236 / (Math.max(...zs) - z));
    this.bounds = { x, z, k };
    for (const p of points) this.route.lineTo(MAP_X + (p.px - x) * k, MAP_Y + (p.pz - z) * k);
    this.route.closePath();
  }

  update(sim: Sim, look: Look, accent: string, metric: boolean): void {
    wetGlass(sim.windshield);
    this.reflect(sim);
    const { player, pose, scoring } = sim, district = routeDistrict(pose.s, pose.d);
    if (district !== this.district || look !== this.look || accent !== this.accent || metric !== this.metric) {
      this.district = district;
      this.look = look;
      this.accent = accent;
      this.metric = metric;
      this.drawStill(district, look, accent, metric);
      this.uniforms.uAccent.value.set(accent);
      this.texture.needsUpdate = true;
    }
    const split = splitAt(pose.s, 1150);
    this.uniforms.uTurn.value = split && pose.s < split.from ? (pose.d > split.divider ? 1 : -1) : 0;
    const at = this.track.sample(pose.s, this.here), { x, z, k } = this.bounds;
    this.uniforms.uGauges.value.set(Math.round(pose.v * (metric ? 3.6 : MPH)), player.gear,
      Math.floor(Math.min(1, player.rpm) * (BARS - 1)), player.boosting ? -player.boost : player.boost);
    this.uniforms.uRadio.value.set(MAP_X + (at.px - x) * k, MAP_Y + (at.pz - z) * k, sim.time, scoring.combo);
  }

  /** Three nearest following vehicles and three receding across the median.
   * Work in road coordinates, with signed width distinguishing red tail lamps. */
  private reflect({ pose, traffic, oncoming, track }: Sim): void {
    const lights = this.uniforms.uBehind.value, split = splitAt(pose.s);
    const road = track.sampleAt(pose.s, pose.d, this.here);
    this.uniforms.uRear.value.set(pose.s, pose.d / LANE, pose.psi, tunnelAt(pose.s, pose.d));
    for (const light of lights) light.set(0, 200, 0, 0);
    for (let side = 0; side < 2; side++) {
      const cars = side ? oncoming : traffic, first = side * 3;
      for (let i = 0; i < (side ? oncoming.s.length : traffic.count); i++) {
        const gap = track.delta(cars.s[i]!, pose.s);
        if (gap < 2 || gap > 220) continue;
        if (split && (cars.d[i]! > split.divider) !== (pose.d > split.divider)) continue;
        const { length, height, width } = FLEET[cars.kind[i]!]!;
        const face = Math.max(1, gap - length * .5);
        let k = first + 2;
        if (face >= lights[k]!.y) continue;
        while (k > first && face < lights[k - 1]!.y) {
          lights[k]!.copy(lights[k - 1]!);
          k--;
        }
        const d = cars.d[i]! - pose.d + .5 * road.kappa * gap * gap;
        lights[k]!.set(d, face, (side ? -1 : 1) * width, height);
      }
    }
  }

  private drawStill(district: District, { badge, tach }: Look, accent: string, metric: boolean): void {
    const { c } = this;
    const label = (text: string, x: number, y: number, size: number, align: CanvasTextAlign = 'left', color = DIM, weight = 600) => {
      c.textAlign = align;
      c.fillStyle = color;
      c.font = `${weight} ${size}px ${FONT}`;
      c.fillText(text, x, y, 500);
    };
    c.fillStyle = '#030507';
    c.fillRect(0, 0, W, W);
    for (let i = 0; i < 10; i++) label(String(i), (i % 5 + 0.5) * 200, H + 160 + Math.floor(i / 5) * 192, 186, 'center', INK, 800);
    label(metric ? 'KM/H' : 'MPH', W / 2, HALF * 0.80, 40, 'center');
    label('GEAR', 112, HALF * 0.69, 34, 'center');
    label(badge, W / 2, 50, 33, 'center', INK, 700);
    label('BOOST', W - 62, HALF * 0.69, 34, 'right');
    label('RPM', 45, 271, 29);
    c.fillStyle = UNLIT;
    c.fillRect(W - 250, HALF * 0.40, 188, 26);
    for (let i = 0; i < BARS; i++) {
      const x = i / (BARS - 1), h = tach.foot + (48 - tach.foot) * x ** tach.bend;
      c.fillStyle = x > tach.red ? '#ff4038' : x > tach.red - 0.14 ? '#ffb347' : accent;
      c.fillRect(44 + x * (W - 100), HALF - 14 - h, tach.wide, h);
    }

    /* Centre screen: the loop, where the car is on it, and what is playing. */
    c.fillStyle = '#05090d';
    c.fillRect(0, HALF, W, HALF);
    c.lineJoin = 'round';
    c.lineWidth = 15;
    c.strokeStyle = '#16232d';
    c.stroke(this.route);
    c.lineWidth = 5;
    c.strokeStyle = accent;
    c.stroke(this.route);
    label(district.name, 480, HALF + 92, 42, 'left', INK, 700);
    label(district.detail, 480, HALF + 134, 28);
    c.fillStyle = accent;
    c.fillRect(480, HALF + 176, 480, 3);
    label('90.1 All Night Radio', 480, HALF + 226, 30, 'left', INK);
  }
}
