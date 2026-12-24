import { rng } from '../sim/rng';
import type { StemName } from './mixer';

/** Stand-ins for stems that fail to load, drawn sample by sample from noise and harmonics. */
type Voice = (t: number, noise: () => number, seconds: number) => number;

const engine = (hz: number, bite: number): Voice => (t) => {
  let sum = 0;
  for (let k = 1; k <= 9; k++) sum += Math.sin(t * Math.PI * 2 * hz * k * 0.5 + k * 1.7) / Math.pow(k, 1.25 - bite * 0.5);
  return Math.tanh(sum * (0.7 + bite)) * 0.5;
};
/** Noise through a one-pole low-pass. `tone` runs from 0, dull, to 1, white. */
const hiss = (tone: number, level: number): Voice => {
  let held = 0;
  return (_, noise) => (held += (noise() - held) * tone) * level / Math.sqrt(tone);
};
const swell = (voice: Voice, peak: number): Voice => (t, noise, seconds) => {
  const x = t / seconds, shape = x < peak ? x / peak : (1 - x) / (1 - peak);
  return voice(t, noise, seconds) * shape * shape;
};
const hit = (voice: Voice, decay: number): Voice => (t, noise, seconds) => voice(t, noise, seconds) * Math.exp(-t * decay);
const both = (a: Voice, b: Voice): Voice => (t, noise, seconds) => a(t, noise, seconds) + b(t, noise, seconds);

const VOICES: Record<StemName, readonly [seconds: number, voice: () => Voice]> = {
  engine_low: [2, () => engine(46, 0.1)],
  engine_mid: [2, () => engine(110, 0.4)],
  engine_high: [2, () => engine(200, 0.7)],
  rain_outside: [4, () => hiss(0.7, 0.16)],
  rain_cabin: [4, () => hiss(0.12, 0.2)],
  tyre_hiss: [3, () => hiss(0.45, 0.2)],
  wiper: [0.9, () => swell(hiss(0.2, 0.25), 0.5)],
  pass_car_a: [1.1, () => swell(hiss(0.3, 0.6), 0.3)],
  pass_car_b: [0.8, () => swell(hiss(0.5, 0.7), 0.25)],
  pass_semi: [2, () => swell(hiss(0.1, 0.9), 0.3)],
  scrape: [2, () => both(hiss(0.6, 0.3), engine(310, 1))],
  bump: [0.5, () => hit(both(hiss(0.1, 0.9), engine(60, 0)), 14)],
  wreck: [2.6, () => hit(hiss(0.35, 1.1), 2.2)],
  surge: [1.8, () => swell((t) => Math.sin(t * t * 900 + t * 700) * 0.3, 0.6)],
  jet: [7, () => swell(hiss(0.16, 0.8), 0.45)],
  train: [3, () => both(hiss(0.1, 0.35), (t) => Math.sin(t * 520) * Math.exp(-((t * 3) % 1) * 18) * 0.35)],
  thunder: [5, () => swell(hiss(0.012, 0.9), 0.2)],
  pulse: [9.6, () => (t) => {
    const root = [55, 55, 43.65, 49][Math.floor(t / 2.4) % 4]!, step = (t / 0.3) % 1;
    return Math.sin(t * Math.PI * 2 * root) * Math.exp(-step * 2.2) * 0.4 + Math.sin(t * Math.PI * 2 * root * 3.01) * 0.05;
  }],
};

export function synthesise(name: StemName, context: BaseAudioContext): AudioBuffer {
  const [seconds, make] = VOICES[name], voice = make();
  const buffer = context.createBuffer(1, Math.floor(seconds * context.sampleRate), context.sampleRate);
  const data = buffer.getChannelData(0), random = rng(7), noise = () => random() * 2 - 1;
  for (let i = 0; i < data.length; i++) data[i] = voice(i / context.sampleRate, noise, seconds);
  return buffer;
}
