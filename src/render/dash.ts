import { CanvasTexture, LinearFilter, SRGBColorSpace } from 'three';
import { MPH } from '../sim/player';
import type { Sim } from '../sim/sim';
import { districtAt } from '../world/corridor';
import { makeFrame, type Track } from '../world/track';

const W = 1024, H = 640;
const FONT = 'Overpass, Arial, sans-serif';
const EVERY = 1 / 15;

/** The two screens in the cockpit, one canvas: instrument cluster on top, map and radio below. */
export class Dash {
  readonly texture: CanvasTexture;
  private readonly c: CanvasRenderingContext2D;
  private wait = 0;
  private readonly route: Path2D;
  private readonly bounds: { x: number; z: number; k: number };
  private readonly here = makeFrame();

  constructor(private readonly track: Track) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    this.c = canvas.getContext('2d', { alpha: false })!;
    this.texture = new CanvasTexture(canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = LinearFilter;
    const points = Array.from({ length: 220 }, (_, i) => track.sample((i / 220) * track.length, makeFrame()));
    const xs = points.map((p) => p.px), zs = points.map((p) => p.pz);
    const x = Math.min(...xs), z = Math.min(...zs), k = Math.min(380 / (Math.max(...xs) - x), 236 / (Math.max(...zs) - z));
    this.bounds = { x, z, k };
    this.route = new Path2D();
    for (const p of points) this.route.lineTo((p.px - x) * k, (p.pz - z) * k);
    this.route.closePath();
  }

  update(sim: Sim, dt: number, accent: string): void {
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = EVERY;
    const { c } = this, { player, pose, scoring } = sim;
    c.fillStyle = '#030507';
    c.fillRect(0, 0, W, H);

    const mph = Math.round(pose.v * MPH), half = H / 2;
    c.textBaseline = 'alphabetic';
    c.textAlign = 'center';
    c.fillStyle = '#eef4f8';
    c.font = `600 186px ${FONT}`;
    c.fillText(String(mph), W / 2, half * 0.66);
    c.fillStyle = '#7d8b96';
    c.font = `600 30px ${FONT}`;
    c.fillText('MPH', W / 2, half * 0.80);
    /* Tachometer: a row of bars that fills towards the red line. */
    const bars = 44, rpm = Math.min(1, player.rpm);
    for (let i = 0; i < bars; i++) {
      const x = i / (bars - 1), lit = x <= rpm;
      c.fillStyle = lit ? (x > 0.88 ? '#ff4038' : x > 0.74 ? '#ffb347' : accent) : '#151b21';
      const h = 26 + 22 * x;
      c.fillRect(44 + x * (W - 100), half - 14 - h, 12, h);
    }
    c.textAlign = 'left';
    c.fillStyle = '#eef4f8';
    c.font = `700 84px ${FONT}`;
    c.fillText(String(player.gear), 62, half * 0.52);
    c.fillStyle = '#7d8b96';
    c.font = `600 24px ${FONT}`;
    c.fillText('GEAR', 62, half * 0.66);
    c.textAlign = 'right';
    c.fillText('BOOST', W - 62, half * 0.66);
    c.fillStyle = '#151b21';
    c.fillRect(W - 250, half * 0.40, 188, 26);
    c.fillStyle = player.boosting ? '#ffffff' : accent;
    c.fillRect(W - 250, half * 0.40, 188 * player.boost, 26);
    c.fillStyle = '#7d8b96';
    c.fillText('38°F  RAIN', W - 62, 58);
    c.textAlign = 'left';
    c.fillText('10:47', 62, 58);

    /* Centre screen: the loop with the car on it, and what is playing. */
    c.save();
    c.translate(0, half);
    c.fillStyle = '#05090d';
    c.fillRect(0, 0, W, half);
    c.translate(44, 44);
    c.lineJoin = 'round';
    c.lineWidth = 15;
    c.strokeStyle = '#16232d';
    c.stroke(this.route);
    c.lineWidth = 5;
    c.strokeStyle = accent;
    c.stroke(this.route);
    const at = this.track.sample(pose.s, this.here), { x, z, k } = this.bounds;
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.arc((at.px - x) * k, (at.pz - z) * k, 11, 0, 7);
    c.fill();
    c.restore();
    const district = districtAt(pose.s);
    c.fillStyle = '#eef4f8';
    c.font = `700 42px ${FONT}`;
    c.fillText(district.name, 480, half + 92, 500);
    c.fillStyle = '#7d8b96';
    c.font = `600 28px ${FONT}`;
    c.fillText(district.detail, 480, half + 134);
    c.fillStyle = accent;
    c.fillRect(480, half + 176, 480, 3);
    c.fillStyle = '#eef4f8';
    c.font = `600 30px ${FONT}`;
    c.fillText('90.1 All Night Radio', 480, half + 226);
    for (let i = 0; i < 32; i++) {
      const h = 6 + 34 * Math.abs(Math.sin(sim.time * (2.1 + (i % 5) * 0.4) + i * 1.3)) * Math.abs(Math.sin(i * 0.7 + sim.time));
      c.fillStyle = i / 32 < Math.min(1, scoring.combo / 12) ? '#ffffff' : accent;
      c.fillRect(480 + i * 15, half + 292 - h, 9, h);
    }
    this.texture.needsUpdate = true;
  }
}
