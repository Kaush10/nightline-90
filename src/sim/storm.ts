// Each 5 km of travel crosses another front moving against the driver.
// A stopped car still sees the weather pass. The pulse and sound clocks
// run in seconds so vehicle speed cannot stretch a lightning strike.
const PERIOD = 64, STRIKE = 47;
export class Storm {
  intensity = 1;
  /** Rain stuck at one strength, or null to let the fronts come and go. */
  held: number | null = null;
  flash = 0;
  wind = 0;
  bearing = 0;
  private phase = 36;
  private age = 10;
  private delay = 0;
  private cell = 0;

  step(dt: number, sky: number, metres = 0): boolean {
    const previous = this.phase;
    const t = this.phase = (previous + dt + metres * PERIOD / 5000) % PERIOD;
    const rain = Math.max(0, Math.min(1, (t - 7) / 28, (PERIOD - t) / 13));
    this.intensity = this.held ?? .2 + .8 * rain * rain * (3 - 2 * rain);
    const gust = Math.max(0, Math.min(1, (t - 32) / 10, (58 - t) / 7));
    this.wind = sky * gust * (7 * Math.sin(t * 1.37) + 4 * Math.sin(t * .63));
    this.age += dt;
    if (previous < STRIKE && t >= STRIKE) {
      this.bearing = Math.sin(++this.cell * 2.4) * .57;
      this.age = t - STRIKE;
      this.delay = sky > 0 ? 1.65 + Math.abs(this.bearing) * 3 : 0;
    }
    const a = this.age;
    this.flash = sky * (a > 1 ? 0 : a < .18 ? .46 * Math.exp(-a * 15) : .66 * Math.exp(-8 * (a - .18)));
    if (!this.delay || a < this.delay) return false;
    this.delay = 0;
    return sky > 0;
  }
}

/** Each blade clears a fan. Store the film by angle so a stopped motor
 * leaves its last pass intact, even while the driver changes cameras. */
export const SECTORS = 192;

export class Windshield {
  readonly film = new Float32Array(SECTORS);
  /** Wetness beyond the reach of the blades, and extra water from truck wakes. */
  water = 0;
  spray = 0;
  phase = 0;
  sweep = 0;
  rate = 0;
  private wait = 0;

  reset(rain: number): void {
    this.film.fill(rain);
    this.water = rain;
    this.phase = this.sweep = this.rate = this.spray = this.wait = 0;
  }

  step(dt: number, rain: number, speed: number, wake: number): void {
    this.spray += (wake * rain - this.spray) * Math.min(1, dt * (wake > this.spray ? 11 : 3));
    const flux = rain * (.48 + Math.min(speed, 85) * .012) + this.spray * 2.5;
    const deposit = flux * dt * 1.65, drain = dt * (.48 + .006 * speed);
    this.water += (1 - this.water) * deposit - this.water * drain;
    const { film } = this, retained = 1 - drain - deposit;
    for (let i = 0; i < SECTORS; i++) film[i] = film[i]! * retained + deposit;

    // Finish the return stroke under cover. In mist the motor rests between passes.
    this.wait -= dt;
    if (!this.phase && (flux < .05 || this.water < .12 || (this.wait > 0 && flux < .65))) return;
    const target = .52 + .53 * Math.min(1, flux * .82);
    this.rate += (target - this.rate) * Math.min(1, dt * 6);
    const next = this.phase + this.rate * dt;
    this.phase = next >= 1 ? 0 : next;
    const previous = this.sweep;
    this.sweep = .5 - .5 * Math.cos(2 * Math.PI * this.phase);
    const lo = Math.floor(Math.min(previous, this.sweep) * SECTORS);
    const hi = Math.ceil(Math.max(previous, this.sweep) * SECTORS);
    film.fill(0, lo, hi);
    if (!this.phase) {
      this.wait = Math.max(0, .65 - flux) * 3.6;
      this.rate = 0;
    }
  }
}
