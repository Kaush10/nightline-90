// Each 5 km of travel crosses another front moving against the driver.
// A stopped car still sees the weather pass. The pulse and sound clocks
// run in seconds so vehicle speed cannot stretch a lightning strike.
const PERIOD = 64;
/** How hard it rains through a front, as pairs of phase and rain: drizzle, a downpour, the squall, and back to drizzle. Eased from each to the next. */
const FRONT = new Float64Array([0, .2, 11, .2, 25, .78, 37, .78, 43, 1, 53, 1, PERIOD, .2]);

function rainAt(t: number): number {
  let k = 0;
  while (t > FRONT[k + 2]!) k += 2;
  const from = FRONT[k]!, low = FRONT[k + 1]!, x = (t - from) / (FRONT[k + 2]! - from);
  return low + (FRONT[k + 3]! - low) * x * x * (3 - 2 * x);
}

/** What a quick run can be given: the fronts as they come, or one stage of them that stays. */
export const WEATHERS: readonly { readonly name: string; readonly rain: number | null }[] =
  [{ name: 'Fronts', rain: null }, { name: 'Drizzle', rain: .2 }, { name: 'Downpour', rain: .78 }, { name: 'Squall', rain: 1 }];
/** How fast one weather turns into another, in rain a second. */
const TURN = .5;

/** Lightning in each front, by phase: the bolt overhead in the squall, and sheets that light the far cloud as it comes and goes. Each needs that much rain, so held drizzle has none and a held downpour only the sheets. */
const SHEET = .5, BOLT = .9;
const STRIKES = [{ at: 34, power: .42, rain: SHEET }, { at: 47, power: 1, rain: BOLT }, { at: 57, power: .34, rain: SHEET }] as const;
/** Rain hard enough to drive the lake over the wall of DuSable Lake Shore Drive, and the stretch of the loop beside it. */
const SURGE = .72, SHORE = { from: 23150, to: 30250 } as const;
/** Seconds a wave rears up behind the wall before it breaks, how long after that the car gets to it, and how long it takes to fall. */
const REAR = 1.7, LEAD = .7, WASH = 1.7;
/** Half the length of wall it comes over, metres. */
export const CREST = 26;
/** Numbers in the state of the weather. */
export const enum St { Intensity, Flash, Wind, Bearing, Phase, Age, Delay, Wave, Broke, Calm, Power, Glow, Count }
export const SKY = St.Count;
const INITIAL = new Float64Array([.78, 0, 0, 0, 36, 10, 0, 0, WASH, 3, 1, 0]);
export class Storm {
  /** Rain stuck at one strength, or null to let the fronts come and go. */
  private hold: number | null = null;
  private turning = false;
  get held(): number | null { return this.hold; }
  set held(rain: number | null) {
    this.hold = rain;
    this.intensity = rain ?? rainAt(this.phase);
    this.settle();
  }
  private settle(): void {
    this.turning = false;
    const rain = this.hold;
    if (rain === null) return;
    // Once the lighter weather has arrived, nothing from the old squall can still break or sound.
    const { f } = this;
    if (rain < (this.far ? SHEET : BOLT)) {
      f[St.Age] = INITIAL[St.Age]!;
      f[St.Flash] = f[St.Glow] = f[St.Delay] = 0;
    }
    if (rain <= SURGE) f[St.Broke] = WASH;
  }
  private cell = 0;
  readonly f = INITIAL.slice();

  reset(rain: number | null): void {
    // The front keeps moving. A strike or wave from the previous drive stays behind.
    const { phase } = this;
    this.f.set(INITIAL);
    this.phase = phase;
    this.cell = 0;
    this.held = rain;
  }

  /** Hold the rain, or let it go, and get there gradually. */
  turn(rain: number | null): void {
    this.hold = rain;
    this.turning = true;
  }

  get intensity(): number { return this.f[0]!; }
  set intensity(v: number) { this.f[0] = v; }
  get flash(): number { return this.f[1]!; }
  set flash(v: number) { this.f[1] = v; }
  get wind(): number { return this.f[2]!; }
  set wind(v: number) { this.f[2] = v; }
  get bearing(): number { return this.f[3]!; }
  set bearing(v: number) { this.f[3] = v; }
  get phase(): number { return this.f[4]!; }
  set phase(v: number) { this.f[4] = v; }
  /** Is the lightning a sheet behind far cloud, with no channel to see and its thunder a long way off? */
  get far(): boolean { return this.f[10]! < 1; }
  /** Where on the loop the lake is coming over the wall. */
  get wave(): number { return this.f[7]!; }
  /** Seconds since it broke. Negative while it rears up. */
  get broke(): number { return this.f[8]!; }

  /** How high the wave stands, 0 to 1. */
  get crest(): number {
    const t = this.broke, up = Math.max(0, Math.min(1, 1 + t / REAR));
    return t < 0 ? up * up * (3 - 2 * up) : Math.max(0, 1 - t / WASH) ** 1.6;
  }

  /** True while a wave is rearing up or washing across the road. */
  get waveActive(): boolean {
    return this.f[8]! < WASH;
  }

  /** Will the wave be coming down on the road at `s` in `ahead` seconds? */
  washes(s: number, ahead = 0): boolean {
    const t = this.broke + ahead;
    return t > -.2 && t < WASH && Math.abs(s - this.wave) < CREST;
  }

  /**
   * In a squall the lake comes over the wall every so often, up the road from a car at `s` doing `v`, in time to be seen and
   * steered round. Returns true as it breaks.
   */
  lake(dt: number, s: number, v: number): boolean {
    const f = this.f, before = f[8]!, after = f[8] = Math.min(WASH, before + dt);
    if (after === WASH && f[0]! > SURGE && s > SHORE.from && v > 15) {
      const calm = f[9] = f[9]! - dt, at = s + v * (REAR + LEAD);
      if (calm <= 0 && at < SHORE.to) {
        f[7] = at;
        f[8] = -REAR;
        // Where it broke is as good as a roll of the dice for when the next one will.
        f[9] = 8 + 5 * Math.sin(at);
      }
    }
    return before < 0 && after >= 0;
  }

  step(dt: number, sky: number, metres = 0): boolean {
    const f = this.f;
    const previous = f[4]!;
    const t = f[4] = (previous + dt + metres * PERIOD / 5000) % PERIOD;
    // Keep both branches numeric so changing fronts don't box rain on every tick.
    let rain = this.hold === null ? rainAt(t) : +this.hold;
    if (this.turning) {
      // Approach the current front, even when it is moving towards us.
      const before = f[St.Intensity]!, change = rain - before;
      if (Math.abs(change) <= TURN * dt) this.settle();
      else rain = before + Math.sign(change) * TURN * dt;
    }
    f[St.Intensity] = rain;
    const gust = Math.max(0, Math.min(1, (t - 32) / 10, (58 - t) / 7));
    f[2] = sky * gust * (7 * Math.sin(t * 1.37) + 4 * Math.sin(t * .63));
    let a = f[5]! + dt;
    for (let i = 0; i < STRIKES.length; i++) {
      const { at, power, rain: needs } = STRIKES[i]!;
      if (previous >= at || t < at || rain < needs) continue;
      const bearing = f[3] = Math.sin(++this.cell * 2.4) * .57;
      a = t - at;
      f[10] = power;
      f[6] = sky > 0 ? (power < 1 ? 3.1 : 1.65) + Math.abs(bearing) * (power < 1 ? 1 : 3) : 0;
    }
    f[5] = a;
    // The bolt is two hard pulses. A sheet swells and flickers as it runs through the cloud.
    f[1] = sky * (this.far ? (a > 1.4 ? 0 : f[10]! * Math.sin(Math.PI * a / 1.4) * (.85 + .15 * Math.sin(a * 13)))
      : a > 1 ? 0 : a < .18 ? .46 * Math.exp(-a * 15) : .66 * Math.exp(-8 * (a - .18)));
    // Record the low swell used for reduced motion so a paused seek has the same light as playback.
    const glow = f[St.Glow]!;
    const next = glow + (.35 * f[St.Flash]! - glow) * Math.min(1, dt * 4);
    f[St.Glow] = next < .002 && !f[St.Flash] ? 0 : next;
    if (!f[6]! || a < f[6]!) return false;
    f[6] = 0;
    return sky > 0;
  }
}

/** Each blade clears a fan. Store the film by angle so a stopped motor
 * leaves its last pass intact, even while the driver changes cameras. */
export const SECTORS = 192;

export class Windshield {
  readonly film = new Float32Array(SECTORS);
  /** Mutable scalars in unboxed storage: 0=water, 1=spray, 2=phase, 3=sweep, 4=rate, 5=wait. */
  private readonly f = new Float64Array(6);

  /** Wetness beyond the reach of the blades, and extra water from truck wakes. */
  get water(): number { return this.f[0]!; }
  set water(v: number) { this.f[0] = v; }
  get spray(): number { return this.f[1]!; }
  set spray(v: number) { this.f[1] = v; }
  get phase(): number { return this.f[2]!; }
  set phase(v: number) { this.f[2] = v; }
  get sweep(): number { return this.f[3]!; }
  set sweep(v: number) { this.f[3] = v; }
  get rate(): number { return this.f[4]!; }
  set rate(v: number) { this.f[4] = v; }

  reset(rain: number): void {
    this.film.fill(rain);
    const f = this.f;
    f[0] = rain;
    f[1] = f[2] = f[3] = f[4] = f[5] = 0;
  }

  step(dt: number, rain: number, speed: number, wake: number): void {
    const f = this.f;
    const spray = f[1] = f[1]! + (wake * rain - f[1]!) * Math.min(1, dt * (wake > f[1]! ? 11 : 3));
    const flux = rain * (.48 + Math.min(speed, 85) * .012) + spray * 2.5;
    const deposit = flux * dt * 1.65, drain = dt * (.48 + .006 * speed);
    const water = f[0] = f[0]! + (1 - f[0]!) * deposit - f[0]! * drain;
    const { film } = this, retained = 1 - drain - deposit;
    for (let i = 0; i < SECTORS; i++) film[i] = film[i]! * retained + deposit;

    // Finish the return stroke under cover. In mist the motor rests between passes.
    const wait = f[5] = f[5]! - dt;
    let phase = f[2]!;
    if (!phase && (flux < .05 || water < .12 || (wait > 0 && flux < .65))) return;
    const target = .52 + .53 * Math.min(1, flux * .82);
    const rate = f[4] = f[4]! + (target - f[4]!) * Math.min(1, dt * 6);
    const next = phase + rate * dt;
    phase = f[2] = next >= 1 ? 0 : next;
    const previous = f[3]!;
    const sweep = f[3] = .5 - .5 * Math.cos(2 * Math.PI * phase);
    const lo = Math.floor(Math.min(previous, sweep) * SECTORS);
    const hi = Math.ceil(Math.max(previous, sweep) * SECTORS);
    film.fill(0, lo, hi);
    if (!phase) {
      f[5] = Math.max(0, .65 - flux) * 3.6;
      f[4] = 0;
    }
  }
}
