/** One step of the quality ladder, best first. `pixels` caps the output resolution in megapixels. */
export interface QualityLevel {
  readonly name: string;
  readonly pixels: number;
  readonly rain: number;
  /** Most samples per pixel for smooth edges. */
  readonly samples: number;
  /** How far vehicles and their lamps are drawn, metres. */
  readonly reach: number;
}
export const LEVELS: readonly QualityLevel[] = [
  { name: 'Ultra', pixels: 8.3, rain: 1, samples: 4, reach: 1250 },
  { name: 'High', pixels: 3.7, rain: 0.9, samples: 4, reach: 1150 },
  { name: 'Medium', pixels: 2.1, rain: 0.7, samples: 4, reach: 1000 },
  { name: 'Low', pixels: 1.25, rain: 0.5, samples: 2, reach: 850 },
  { name: 'Lite', pixels: 0.75, rain: 0.35, samples: 0, reach: 700 },
];

/** Offer a twofold linear reconstruction on 4K-class displays. */
export const largeOutput = (width: number, height: number) => width * height >= 6_000_000;

const WINDOW = 90;
const FASTEST = 1000 / 120;

/** The display's own frame interval in ms, timed while there is nothing to draw yet. */
export async function displayInterval(): Promise<number> {
  const frame = () => new Promise<number>(requestAnimationFrame), gaps: number[] = [];
  for (let last = await frame(); gaps.length < 24;) {
    const now = await frame();
    gaps.push(now - last);
    last = now;
  }
  return gaps.sort((a, b) => a - b)[6]!;
}

/**
 * Holds the display's refresh rate, up to 120 Hz, by moving along the quality ladder. `refresh` is the
 * display's own frame interval, so a 60 Hz screen is not mistaken for a slow machine, nor the reverse.
 */
export class AutoQuality {
  level: number;
  private readonly gaps = new Float32Array(WINDOW);
  private readonly sorted = new Float32Array(WINDOW);
  private n = 0;
  private calm = 0;
  private slow = false;
  /** Windows of calm needed before trying a higher level. Doubles each time a climb fails. */
  private patience = 6;
  private climbed = false;

  constructor(start: number, private refresh: number) {
    this.level = start;
  }

  interrupt(): void {
    this.n = this.calm = 0;
    this.slow = false;
  }

  /** Feed one frame interval in ms. Returns true when the level changed. */
  sample(gap: number): boolean {
    this.gaps[this.n++] = gap;
    if (this.n < WINDOW) return false;
    this.n = 0;
    this.sorted.set(this.gaps);
    this.sorted.sort();
    this.refresh = Math.max(FASTEST, Math.min(this.refresh, this.sorted[Math.floor(WINDOW * 0.2)]!));
    const p95 = this.sorted[Math.floor(WINDOW * 0.95)]!, limit = this.refresh * 1.3;
    // Give intermittent stalls a second window. A slow p80 still costs a level immediately.
    if (p95 > limit && (this.slow || this.sorted[Math.floor(WINDOW * 0.8)]! > limit) && this.level < LEVELS.length - 1) {
      if (this.climbed) this.patience *= 2;
      this.climbed = false;
      this.slow = false;
      this.calm = 0;
      this.level++;
      return true;
    }
    this.slow = p95 > limit;
    this.calm = p95 < this.refresh * 1.12 ? this.calm + 1 : 0;
    if (this.calm >= this.patience && this.level > 0) {
      this.calm = 0;
      this.climbed = true;
      this.level--;
      return true;
    }
    return false;
  }
}
