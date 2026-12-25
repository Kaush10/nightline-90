import type { CarId } from '../sim/cars';
/** What the mixer needs to know about the game each frame. */
export interface MixInput {
  /** Player speed, m/s. */
  speed: number;
  /** Engine speed, 0 to about 1. */
  rpm: number;
  throttle: number;
  /** 0 to 1, tyres past their grip. */
  slide: number;
  boosting: boolean;
  scraping: boolean;
  /** 1 with the driver's ears inside the car, 0 outside. */
  cabin: number;
  /** 1 in the open, 0 under a bridge deck. */
  open: number;
  rain: number;
  draft: number;
  crossing: number;
  /** 0 outside, 1 with the tunnel closed in all round. */
  tunnel: number;
  /** 1 while driving, lower on the title screen and after a wreck. */
  presence: number;
}

/** Gains for every loop, all 0 to 1, plus playback rates for the engine layers. */
export interface MixLevels {
  engine_low: number; engine_mid: number; engine_high: number;
  rateLow: number; rateMid: number; rateHigh: number;
  rain_outside: number; rain_cabin: number; windshield: number; tyre_hiss: number; scrape: number;
  /** Low-pass cutoff for sound arriving from outside the car, Hz. */
  outsideCutoff: number;
  /** How much of the outside world rings back off the tunnel walls. */
  echo: number;
  rush: number;
  /** A big cam's uneven idle: how deep it beats, and how fast, Hz. */
  lope: number; lopeHz: number;
  /** Turbo whistle, or straight-cut gears. */
  whine: number; rateWhine: number;
  /** Electric motors and their inverter. */
  motor: number; rateMotor: number;
}

export const makeLevels = (): MixLevels => ({
  engine_low: 0, engine_mid: 0, engine_high: 0, rateLow: 1, rateMid: 1, rateHigh: 1, rain_outside: 0, rain_cabin: 0, windshield: 0, tyre_hiss: 0, scrape: 0, outsideCutoff: 20000, echo: 0, rush: 0, lope: 0, lopeHz: 6, whine: 0, rateWhine: 1, motor: 0, rateMotor: 1,
});

const clamp = (x: number) => Math.max(0, Math.min(1, x));
/** Engine speeds each recorded layer was made at. */
const LAYER = { low: 0.26, mid: 0.58, high: 0.95 } as const;

export interface Engine {
  /** Intake resonance, pitch ratio and revs where the intake overtakes the exhaust. */
  readonly pitch: number;
  readonly crossover: number;
  readonly hz: number;
  /** Depth of the beat at idle. */
  readonly lope: number;
  /** What whistles, and how loudly. A turbo also dumps its boost when the driver lifts. */
  readonly whine: 'turbo' | 'gears' | null;
  /** Nothing burns in it. Two motors sing with the road speed instead. */
  readonly electric?: true;
  readonly shrill: number;
  /** Unburnt fuel going off in the exhaust when the driver lifts. */
  readonly crackle: number;
}

export const ENGINES = {
  gt90: { pitch: 1, crossover: .58, hz: 490, lope: .10, whine: null, shrill: 0, crackle: .30 },
  halsted: { pitch: 1.22, crossover: .46, hz: 1080, lope: .03, whine: 'turbo', shrill: .55, crackle: .55 },
  cybertruck: { pitch: 1, crossover: .58, hz: 620, lope: 0, whine: null, shrill: 0, crackle: 0, electric: true },
  kspec: { pitch: 1.135, crossover: .49, hz: 940, lope: 0, whine: 'turbo', shrill: .32, crackle: .20 },
  calumet: { pitch: .66, crossover: .76, hz: 135, lope: .55, whine: null, shrill: 0, crackle: .85 },
  stateline: { pitch: .74, crossover: .70, hz: 180, lope: .42, whine: null, shrill: 0, crackle: 1 },
  kinzie: { pitch: 1.44, crossover: .41, hz: 1460, lope: .20, whine: 'turbo', shrill: .42, crackle: .95 },
  interceptor: { pitch: .84, crossover: .68, hz: 215, lope: .08, whine: 'turbo', shrill: .85, crackle: .65 },
  cicero: { pitch: 1.19, crossover: .47, hz: 1160, lope: .02, whine: null, shrill: 0, crackle: .60 },
  meridian: { pitch: 1.08, crossover: .53, hz: 720, lope: 0, whine: null, shrill: 0, crackle: .45 },
  sheridan: { pitch: 1.27, crossover: .50, hz: 840, lope: .05, whine: 'gears', shrill: .30, crackle: .50 },
  zephyr: { pitch: 1.3, crossover: .44, hz: 1240, lope: 0, whine: 'gears', shrill: .75, crackle: .75 },
} satisfies Record<CarId, Engine>;

/** Turn game state into mix levels. Engine layers cross-fade at equal power, so loudness stays level through the revs. */
export function mixLevels(input: MixInput, out: MixLevels, car: CarId = 'gt90', spray = 0): MixLevels {
  const { rpm, cabin, presence } = input;
  const pace = clamp(input.speed / 95);
  const load = 0.42 + 0.58 * clamp(input.throttle) + (input.boosting ? 0.12 : 0);
  const { pitch, crossover, lope, whine, shrill, electric }: Engine = ENGINES[car];
  const power = clamp(load) * (0.35 + 0.65 * presence) * (1 - 0.35 * cabin), engine = electric ? 0 : power;
  const toMid = clamp((rpm - LAYER.low) / (crossover - LAYER.low)), toHigh = clamp((rpm - crossover) / (LAYER.high - crossover));
  out.engine_low = engine * Math.cos((toMid * Math.PI) / 2);
  out.engine_mid = engine * Math.sin((toMid * Math.PI) / 2) * Math.cos((toHigh * Math.PI) / 2);
  out.engine_high = engine * Math.sin((toHigh * Math.PI) / 2);
  out.rateLow = Math.max(0.5, Math.min(2, rpm * pitch / LAYER.low));
  out.rateMid = Math.max(0.5, Math.min(2, rpm * pitch / LAYER.mid));
  out.rateHigh = Math.max(0.5, Math.min(2, rpm * pitch / LAYER.high));
  // The beat smooths out as the revs come up.
  out.lope = lope * clamp(1.25 - rpm * 1.6);
  out.lopeHz = 4 + 16 * rpm;
  // Exhaust gas spins a turbo. Road speed turns the gears, whatever the throttle does.
  out.whine = shrill * presence * (1 - .3 * cabin) * (whine === 'gears' ? pace : clamp(input.throttle) * clamp(rpm * 1.5 - .4));
  out.rateWhine = whine === 'gears' ? .22 + .62 * pace : .55 + .75 * rpm;

  // Torque makes the motors loud and the road turns them, so the note climbs without a break.
  out.motor = electric ? power * (.45 + .55 * Math.min(1, pace * 2.5)) : 0;
  out.rateMotor = .30 + 1.55 * pace;

  // A bridge leaves the rain falling either side. In the tunnel there is none to hear.
  const tunnel = clamp(input.tunnel), shelter = (0.35 + 0.65 * clamp(input.open)) * (1 - tunnel);
  const swell = shelter * Math.min(1, input.rain / .2) * (.44 + .56 * input.rain ** 2);
  out.rain_outside = (1 - cabin) * swell * (.66 + .34 * pace);
  out.rain_cabin = cabin * swell * (.70 + .28 * pace);
  out.windshield = cabin * (1 - tunnel) * clamp((.12 + .48 * pace) * input.rain * input.open + spray * .73);
  out.rush = input.crossing * pace * (1 - tunnel);
  // The wake of a lead car cuts the wind until the driver pulls out.
  const wind = 1 - .32 * input.draft;
  out.tyre_hiss = clamp(Math.pow(pace, .8) * .78 * wind + input.slide * .35 + out.rush * .65) * (1 - 0.45 * cabin);
  out.scrape = input.scraping ? clamp(0.4 + pace) : 0;
  out.outsideCutoff = (20000 - 8700 * tunnel - 5400 * out.rush) * Math.pow(.075, cabin);
  out.echo = .71 * Math.sin((tunnel * Math.PI) / 2) + .23 * out.rush;
  return out;
}

export interface PassSound { readonly stem: 'pass_car_a' | 'pass_car_b' | 'pass_semi'; readonly gain: number; readonly pan: number; readonly rate: number }

/** Pick the whoosh for a vehicle going by, or null when it is too slow or too far to hear. */
export function passSound(clearance: number, closing: number, side: -1 | 1, heavy: boolean, seed: number): PassSound | null {
  const speed = Math.abs(closing);
  if (speed < 5 || clearance > 5) return null;
  const near = 1 - clamp(clearance / 5);
  return {
    stem: heavy ? 'pass_semi' : clearance < 0.95 ? 'pass_car_b' : 'pass_car_a',
    gain: clamp((0.15 + 0.85 * near * near) * ((heavy ? .55 : .35) + speed / 45)),
    pan: side * (0.35 + 0.55 * near),
    rate: heavy ? .78 + .28 * clamp(speed / 48) : Math.max(.75, Math.min(1.5, .72 + speed / 55 + seed * .12)),
  };
}

/** Radial motion reverses at closest approach. */
export function doppler(closing: number): number {
  return 343 / (343 - closing);
}
