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
  /** How far the engine has been revved on show, 0 to 1. */
  rev: number;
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

export const enum MI {
  Speed, Rpm, Throttle, Slide, Cabin, Open, Rain, Draft, Crossing, Tunnel, Presence, Rev, Count,
}

export class MixData implements MixInput {
  readonly f = new Float64Array([0, 0.2, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0]);
  boosting = false;
  scraping = false;
  get speed() { return this.f[MI.Speed]!; } set speed(v: number) { this.f[MI.Speed] = v; }
  get rpm() { return this.f[MI.Rpm]!; } set rpm(v: number) { this.f[MI.Rpm] = v; }
  get throttle() { return this.f[MI.Throttle]!; } set throttle(v: number) { this.f[MI.Throttle] = v; }
  get slide() { return this.f[MI.Slide]!; } set slide(v: number) { this.f[MI.Slide] = v; }
  get cabin() { return this.f[MI.Cabin]!; } set cabin(v: number) { this.f[MI.Cabin] = v; }
  get open() { return this.f[MI.Open]!; } set open(v: number) { this.f[MI.Open] = v; }
  get rain() { return this.f[MI.Rain]!; } set rain(v: number) { this.f[MI.Rain] = v; }
  get draft() { return this.f[MI.Draft]!; } set draft(v: number) { this.f[MI.Draft] = v; }
  get crossing() { return this.f[MI.Crossing]!; } set crossing(v: number) { this.f[MI.Crossing] = v; }
  get tunnel() { return this.f[MI.Tunnel]!; } set tunnel(v: number) { this.f[MI.Tunnel] = v; }
  get presence() { return this.f[MI.Presence]!; } set presence(v: number) { this.f[MI.Presence] = v; }
  get rev() { return this.f[MI.Rev]!; } set rev(v: number) { this.f[MI.Rev] = v; }
}

export const makeMixInput = (): MixData => new MixData();

export const enum ML {
  EngineLow, EngineMid, EngineHigh, RateLow, RateMid, RateHigh,
  RainOutside, RainCabin, Windshield, TyreHiss, Scrape, OutsideCutoff,
  Echo, Rush, Lope, LopeHz, Whine, RateWhine, Motor, RateMotor, Count,
}

export class LevelsData implements MixLevels {
  readonly f = new Float64Array(ML.Count);
  constructor() {
    this.f[ML.RateLow] = this.f[ML.RateMid] = this.f[ML.RateHigh] = this.f[ML.RateWhine] = this.f[ML.RateMotor] = 1;
    this.f[ML.OutsideCutoff] = 20000;
    this.f[ML.LopeHz] = 6;
  }
  get engine_low() { return this.f[ML.EngineLow]!; } set engine_low(v: number) { this.f[ML.EngineLow] = v; }
  get engine_mid() { return this.f[ML.EngineMid]!; } set engine_mid(v: number) { this.f[ML.EngineMid] = v; }
  get engine_high() { return this.f[ML.EngineHigh]!; } set engine_high(v: number) { this.f[ML.EngineHigh] = v; }
  get rateLow() { return this.f[ML.RateLow]!; } set rateLow(v: number) { this.f[ML.RateLow] = v; }
  get rateMid() { return this.f[ML.RateMid]!; } set rateMid(v: number) { this.f[ML.RateMid] = v; }
  get rateHigh() { return this.f[ML.RateHigh]!; } set rateHigh(v: number) { this.f[ML.RateHigh] = v; }
  get rain_outside() { return this.f[ML.RainOutside]!; } set rain_outside(v: number) { this.f[ML.RainOutside] = v; }
  get rain_cabin() { return this.f[ML.RainCabin]!; } set rain_cabin(v: number) { this.f[ML.RainCabin] = v; }
  get windshield() { return this.f[ML.Windshield]!; } set windshield(v: number) { this.f[ML.Windshield] = v; }
  get tyre_hiss() { return this.f[ML.TyreHiss]!; } set tyre_hiss(v: number) { this.f[ML.TyreHiss] = v; }
  get scrape() { return this.f[ML.Scrape]!; } set scrape(v: number) { this.f[ML.Scrape] = v; }
  get outsideCutoff() { return this.f[ML.OutsideCutoff]!; } set outsideCutoff(v: number) { this.f[ML.OutsideCutoff] = v; }
  get echo() { return this.f[ML.Echo]!; } set echo(v: number) { this.f[ML.Echo] = v; }
  get rush() { return this.f[ML.Rush]!; } set rush(v: number) { this.f[ML.Rush] = v; }
  get lope() { return this.f[ML.Lope]!; } set lope(v: number) { this.f[ML.Lope] = v; }
  get lopeHz() { return this.f[ML.LopeHz]!; } set lopeHz(v: number) { this.f[ML.LopeHz] = v; }
  get whine() { return this.f[ML.Whine]!; } set whine(v: number) { this.f[ML.Whine] = v; }
  get rateWhine() { return this.f[ML.RateWhine]!; } set rateWhine(v: number) { this.f[ML.RateWhine] = v; }
  get motor() { return this.f[ML.Motor]!; } set motor(v: number) { this.f[ML.Motor] = v; }
  get rateMotor() { return this.f[ML.RateMotor]!; } set rateMotor(v: number) { this.f[ML.RateMotor] = v; }
}

export const makeLevels = (): MixLevels => new LevelsData();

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
  const inf = 'f' in input ? (input as MixData).f : null;
  const speed = inf ? inf[MI.Speed]! : input.speed;
  const rpm = inf ? inf[MI.Rpm]! : input.rpm;
  const throttleIn = inf ? inf[MI.Throttle]! : input.throttle;
  const slide = inf ? inf[MI.Slide]! : input.slide;
  const cabin = inf ? inf[MI.Cabin]! : input.cabin;
  const openIn = inf ? inf[MI.Open]! : input.open;
  const rain = inf ? inf[MI.Rain]! : input.rain;
  const draft = inf ? inf[MI.Draft]! : input.draft;
  const crossing = inf ? inf[MI.Crossing]! : input.crossing;
  const tunnelIn = inf ? inf[MI.Tunnel]! : input.tunnel;
  const presence = inf ? inf[MI.Presence]! : input.presence;
  const rev = inf ? inf[MI.Rev]! : input.rev;
  const paceRaw = speed / 95, pace = paceRaw < 0 ? 0 : paceRaw > 1 ? 1 : paceRaw;
  const thr = throttleIn < 0 ? 0 : throttleIn > 1 ? 1 : throttleIn;
  const loadRaw = 0.42 + 0.58 * thr + (input.boosting ? 0.12 : 0), load = loadRaw < 0 ? 0 : loadRaw > 1 ? 1 : loadRaw;
  const { pitch, crossover, lope, whine, shrill, electric }: Engine = ENGINES[car];
  const power = load * (0.35 + 0.65 * presence) * (1 - 0.35 * cabin), engine = electric ? 0 : power;
  const midRaw = (rpm - LAYER.low) / (crossover - LAYER.low), toMid = midRaw < 0 ? 0 : midRaw > 1 ? 1 : midRaw;
  const highRaw = (rpm - crossover) / (LAYER.high - crossover), toHigh = highRaw < 0 ? 0 : highRaw > 1 ? 1 : highRaw;
  const f = (out as LevelsData).f;
  const midA = toMid * Math.PI * 0.5, highA = toHigh * Math.PI * 0.5;
  f[ML.EngineLow] = engine * Math.cos(midA);
  f[ML.EngineMid] = engine * Math.sin(midA) * Math.cos(highA);
  f[ML.EngineHigh] = engine * Math.sin(highA);
  const rp = rpm * pitch;
  const rl = rp / LAYER.low, rm = rp / LAYER.mid, rh = rp / LAYER.high;
  f[ML.RateLow] = rl < 0.5 ? 0.5 : rl > 2 ? 2 : rl;
  f[ML.RateMid] = rm < 0.5 ? 0.5 : rm > 2 ? 2 : rm;
  f[ML.RateHigh] = rh < 0.5 ? 0.5 : rh > 2 ? 2 : rh;
  const lopeRaw = 1.25 - rpm * 1.6;
  f[ML.Lope] = lope * (lopeRaw < 0 ? 0 : lopeRaw > 1 ? 1 : lopeRaw);
  f[ML.LopeHz] = 4 + 16 * rpm;
  const rpmWhine = rpm * 1.5 - .4;
  f[ML.Whine] = shrill * presence * (1 - .3 * cabin) * (whine === 'gears' ? pace : thr * (rpmWhine < 0 ? 0 : rpmWhine > 1 ? 1 : rpmWhine));
  f[ML.RateWhine] = whine === 'gears' ? .22 + .62 * pace : .55 + .75 * rpm;

  const spin = pace + .45 * rev, spin25 = spin * 2.5;
  f[ML.Motor] = electric ? power * (.45 + .55 * (spin25 < 1 ? spin25 : 1)) : 0;
  f[ML.RateMotor] = .30 + 1.55 * spin;

  const tunnel = tunnelIn < 0 ? 0 : tunnelIn > 1 ? 1 : tunnelIn;
  const open = openIn < 0 ? 0 : openIn > 1 ? 1 : openIn;
  const shelter = (0.35 + 0.65 * open) * (1 - tunnel);
  const rainNorm = rain / .2, swell = shelter * (rainNorm < 1 ? rainNorm : 1) * (.44 + .56 * rain * rain);
  f[ML.RainOutside] = (1 - cabin) * swell * (.66 + .34 * pace);
  f[ML.RainCabin] = cabin * swell * (.70 + .28 * pace);
  const wsRaw = (.12 + .48 * pace) * rain * openIn + spray * .73;
  f[ML.Windshield] = cabin * (1 - tunnel) * (wsRaw < 0 ? 0 : wsRaw > 1 ? 1 : wsRaw);
  const rush = f[ML.Rush] = crossing * pace * (1 - tunnel);
  const wind = 1 - .32 * draft;
  const hissRaw = Math.pow(pace, .8) * .78 * wind + slide * .35 + rush * .65;
  f[ML.TyreHiss] = (hissRaw < 0 ? 0 : hissRaw > 1 ? 1 : hissRaw) * (1 - 0.45 * cabin);
  const scrRaw = 0.4 + pace;
  f[ML.Scrape] = input.scraping ? (scrRaw > 1 ? 1 : scrRaw) : 0;
  f[ML.OutsideCutoff] = (20000 - 8700 * tunnel - 5400 * rush) * Math.pow(.075, cabin);
  f[ML.Echo] = .71 * Math.sin(tunnel * Math.PI * 0.5) + .23 * rush;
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
