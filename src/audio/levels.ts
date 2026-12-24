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
  /** 0 outside, 1 with the tunnel closed in all round. */
  tunnel: number;
  /** 1 while driving, lower on the title screen and after a wreck. */
  presence: number;
}

/** Gains for every loop, all 0 to 1, plus playback rates for the engine layers. */
export interface MixLevels {
  engine_low: number; engine_mid: number; engine_high: number;
  rateLow: number; rateMid: number; rateHigh: number;
  rain_outside: number; rain_cabin: number; tyre_hiss: number; scrape: number;
  /** Low-pass cutoff for sound arriving from outside the car, Hz. */
  outsideCutoff: number;
  /** How much of the outside world rings back off the tunnel walls. */
  echo: number;
}

export const makeLevels = (): MixLevels => ({
  engine_low: 0, engine_mid: 0, engine_high: 0, rateLow: 1, rateMid: 1, rateHigh: 1, rain_outside: 0, rain_cabin: 0, tyre_hiss: 0, scrape: 0, outsideCutoff: 20000, echo: 0,
});

const clamp = (x: number) => Math.max(0, Math.min(1, x));
/** Engine speeds each recorded layer was made at. */
const LAYER = { low: 0.26, mid: 0.58, high: 0.95 } as const;

/** Turn game state into mix levels. Engine layers cross-fade at equal power, so loudness stays level through the revs. */
export function mixLevels(input: MixInput, out: MixLevels): MixLevels {
  const { rpm, cabin, presence } = input;
  const pace = clamp(input.speed / 95);
  const load = 0.42 + 0.58 * clamp(input.throttle) + (input.boosting ? 0.12 : 0);
  const engine = clamp(load) * (0.35 + 0.65 * presence) * (1 - 0.35 * cabin);

  const toMid = clamp((rpm - LAYER.low) / (LAYER.mid - LAYER.low)), toHigh = clamp((rpm - LAYER.mid) / (LAYER.high - LAYER.mid));
  out.engine_low = engine * Math.cos((toMid * Math.PI) / 2);
  out.engine_mid = engine * Math.sin((toMid * Math.PI) / 2) * Math.cos((toHigh * Math.PI) / 2);
  out.engine_high = engine * Math.sin((toHigh * Math.PI) / 2);
  out.rateLow = Math.max(0.5, Math.min(2, rpm / LAYER.low));
  out.rateMid = Math.max(0.5, Math.min(2, rpm / LAYER.mid));
  out.rateHigh = Math.max(0.5, Math.min(2, rpm / LAYER.high));

  // A bridge leaves the rain falling either side. In the tunnel there is none to hear.
  const tunnel = clamp(input.tunnel), shelter = (0.35 + 0.65 * clamp(input.open)) * (1 - tunnel);
  out.rain_outside = (1 - cabin) * shelter * (0.62 + 0.30 * pace);
  out.rain_cabin = cabin * shelter * (0.70 + 0.30 * pace);
  out.tyre_hiss = clamp(Math.pow(pace, 0.8) * 0.85 + clamp(input.slide) * 0.35) * (1 - 0.45 * cabin);
  out.scrape = input.scraping ? clamp(0.4 + pace) : 0;
  out.outsideCutoff = 20000 * Math.pow(0.075, clamp(cabin));
  out.echo = 0.62 * Math.sin((tunnel * Math.PI) / 2);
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
    gain: clamp((0.15 + 0.85 * near * near) * (0.35 + speed / 45)),
    pan: side * (0.35 + 0.55 * near),
    rate: Math.max(0.75, Math.min(1.5, 0.72 + speed / 55 + seed * 0.12)),
  };
}
