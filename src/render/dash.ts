import { CanvasTexture, LinearFilter, SRGBColorSpace } from 'three';
import { MPH } from '../sim/player';
import type { Sim } from '../sim/sim';
import { type District, districtAt } from '../world/corridor';
import { makeFrame, type Track } from '../world/track';

/** Layout units, and canvas pixels per unit. */
const W = 1024, H = 640, HALF = H / 2, DENSITY = 0.75;
const FONT = 'Overpass, Arial, sans-serif';
const EVERY = 1 / 15;
const INK = '#eef4f8', DIM = '#7d8b96', UNLIT = '#151b21';
const BARS = 44, METER = 32;
/** Top left corner of the route map. */
const MAP_X = 44, MAP_Y = HALF + 44;

/** A 2D canvas kept in main memory: uploading a GPU-backed one stalls the frame for several milliseconds. */
function sheet(): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = W * DENSITY;
  canvas.height = H * DENSITY;
  const c = canvas.getContext('2d', { alpha: false, willReadFrequently: true })!;
  c.scale(DENSITY, DENSITY);
  return c;
}

/** The two screens in the cockpit, one canvas: instrument cluster on top, map and radio below. */
export class Dash {
  readonly texture: CanvasTexture;
  private readonly c = sheet();
  /** Everything that only changes with the district or the settings, drawn once and copied. */
  private readonly still = sheet();
  private drawn = '';
  private wait = 0;
  private readonly route = new Path2D();
  private readonly bounds: { x: number; z: number; k: number };
  private readonly here = makeFrame();

  constructor(private readonly track: Track) {
    this.texture = new CanvasTexture(this.c.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.flipY = false;
    this.texture.minFilter = LinearFilter;
    const points = Array.from({ length: 220 }, (_, i) => track.sample((i / 220) * track.length, makeFrame()));
    const xs = points.map((p) => p.px), zs = points.map((p) => p.pz);
    const x = Math.min(...xs), z = Math.min(...zs), k = Math.min(380 / (Math.max(...xs) - x), 236 / (Math.max(...zs) - z));
    this.bounds = { x, z, k };
    for (const p of points) this.route.lineTo(MAP_X + (p.px - x) * k, MAP_Y + (p.pz - z) * k);
    this.route.closePath();
  }

  update(sim: Sim, dt: number, accent: string, metric: boolean): void {
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = EVERY;
    const { c } = this, { player, pose, scoring } = sim, district = districtAt(pose.s);
    const key = district.id + accent + metric;
    if (key !== this.drawn) {
      this.drawn = key;
      this.drawStill(district, accent, metric);
    }
    c.drawImage(this.still.canvas, 0, 0, W, H);

    c.textBaseline = 'alphabetic';
    c.fillStyle = INK;
    c.textAlign = 'center';
    c.font = `600 186px ${FONT}`;
    c.fillText(String(Math.round(pose.v * (metric ? 3.6 : MPH))), W / 2, HALF * 0.66);
    c.textAlign = 'left';
    c.font = `700 84px ${FONT}`;
    c.fillText(String(player.gear), 62, HALF * 0.52);
    /* Tachometer: a row of bars that fills towards the red line. */
    const lit = Math.floor(Math.min(1, player.rpm) * (BARS - 1));
    for (let i = 0; i <= lit; i++) {
      const x = i / (BARS - 1), h = 26 + 22 * x;
      c.fillStyle = x > 0.88 ? '#ff4038' : x > 0.74 ? '#ffb347' : accent;
      c.fillRect(44 + x * (W - 100), HALF - 14 - h, 12, h);
    }
    c.fillStyle = player.boosting ? '#ffffff' : accent;
    c.fillRect(W - 250, HALF * 0.40, 188 * player.boost, 26);

    const at = this.track.sample(pose.s, this.here), { x, z, k } = this.bounds;
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.arc(MAP_X + (at.px - x) * k, MAP_Y + (at.pz - z) * k, 11, 0, 7);
    c.fill();
    for (let i = 0; i < METER; i++) {
      const h = 6 + 34 * Math.abs(Math.sin(sim.time * (2.1 + (i % 5) * 0.4) + i * 1.3)) * Math.abs(Math.sin(i * 0.7 + sim.time));
      c.fillStyle = i / METER < Math.min(1, scoring.combo / 12) ? '#ffffff' : accent;
      c.fillRect(480 + i * 15, HALF + 292 - h, 9, h);
    }
    this.texture.needsUpdate = true;
  }

  private drawStill(district: District, accent: string, metric: boolean): void {
    const c = this.still;
    const label = (text: string, x: number, y: number, size: number, align: CanvasTextAlign = 'left', color = DIM, weight = 600) => {
      c.textAlign = align;
      c.fillStyle = color;
      c.font = `${weight} ${size}px ${FONT}`;
      c.fillText(text, x, y, 500);
    };
    c.fillStyle = '#030507';
    c.fillRect(0, 0, W, HALF);
    label(metric ? 'KM/H' : 'MPH', W / 2, HALF * 0.80, 30, 'center');
    label('GEAR', 62, HALF * 0.66, 24);
    label('10:47', 62, 58, 24);
    label('BOOST', W - 62, HALF * 0.66, 24, 'right');
    label('38°F  RAIN', W - 62, 58, 24, 'right');
    c.fillStyle = UNLIT;
    c.fillRect(W - 250, HALF * 0.40, 188, 26);
    for (let i = 0; i < BARS; i++) {
      const x = i / (BARS - 1), h = 26 + 22 * x;
      c.fillRect(44 + x * (W - 100), HALF - 14 - h, 12, h);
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
