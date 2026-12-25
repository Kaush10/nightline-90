import { rng } from '../sim/rng';

/**
 * Music worked out note by note, for the tracks the station plays without a recording.
 * Every note, echo and tail wraps past the end to the start, so a finished track loops with no seam.
 */
export const RATE = 24000;
const STEPS = 16;

interface Score {
  readonly bpm: number;
  readonly bars: number;
  /** One chord a bar, as MIDI notes, repeated to the end. The bass takes its root from the first. */
  readonly chords: readonly (readonly number[])[];
  /** Sixteen steps a bar. A digit is semitones above the root, a dot rests. */
  readonly bass: string;
  readonly bassLength: number;
  /** Which chord note each step plucks, climbing an octave past the top one. */
  readonly arp: string;
  readonly kick: string;
  readonly snare: string;
  readonly hat: string;
  /** Bar, step, MIDI note and length in steps. */
  readonly lead: readonly (readonly [bar: number, step: number, note: number, length: number])[];
  /** Brightness of the pad and bass, 0 to 1. */
  readonly open: number;
  /** How far the kick pushes everything else down, 0 to 1. */
  readonly pump: number;
}

export const SCORES = {
  'sodium-vapor': {
    bpm: 100, bars: 16, chords: [[45, 57, 60, 64], [41, 57, 60, 65], [48, 55, 60, 64], [43, 55, 59, 62]],
    bass: '0.0.0.0.0.0.0.0.', bassLength: .8, arp: '0.12.31.0.12.34.', kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.',
    lead: [[4, 0, 76, 10], [4, 12, 74, 4], [5, 0, 72, 14], [6, 0, 79, 8], [6, 8, 76, 8], [7, 0, 74, 14], [12, 0, 76, 6], [12, 8, 79, 8], [13, 0, 77, 12], [14, 0, 76, 8], [14, 8, 72, 8], [15, 0, 71, 15]],
    open: .5, pump: .45,
  },
  'lower-wacker': {
    bpm: 82, bars: 12, chords: [[38, 57, 60, 65], [34, 58, 62, 65], [31, 58, 62, 67], [33, 57, 61, 64]],
    bass: '0.....0...7.0...', bassLength: 2.4, arp: '..2...1...3...0.', kick: 'x.....x...x.....', snare: '....x.......x..x', hat: 'x.x.x.x.x.x.x.x.',
    lead: [[2, 4, 77, 6], [2, 12, 74, 6], [3, 4, 73, 10], [6, 4, 81, 6], [6, 12, 79, 4], [7, 2, 76, 12], [10, 0, 77, 4], [10, 6, 74, 4], [10, 12, 70, 6], [11, 4, 69, 11]],
    open: .28, pump: .2,
  },
  'toll-plaza': {
    bpm: 122, bars: 16, chords: [[40, 55, 59, 64], [40, 55, 59, 66], [36, 55, 60, 64], [38, 54, 57, 62]],
    bass: '0.000.000.0c0.7.', bassLength: .6, arp: '0123123023413210', kick: 'x...x...x...x...', snare: '....x.......x...', hat: 'x.xxx.xxx.xxx.xx',
    lead: [[8, 0, 83, 3], [8, 4, 81, 3], [8, 8, 78, 6], [9, 0, 79, 12], [10, 0, 76, 3], [10, 4, 79, 3], [10, 8, 83, 6], [11, 0, 81, 14], [14, 0, 84, 6], [14, 8, 83, 6], [15, 0, 78, 14]],
    open: .66, pump: .55,
  },
  'lake-effect': {
    bpm: 70, bars: 10, chords: [[36, 60, 64, 71], [33, 60, 64, 69], [41, 60, 65, 69], [43, 59, 62, 69], [36, 60, 64, 67]],
    bass: '0.......0.....7.', bassLength: 6, arp: '3...2...1...2...', kick: 'x.........x.....', snare: '........x.......', hat: '....x.......x...',
    lead: [[1, 0, 76, 14], [2, 4, 81, 12], [3, 0, 79, 8], [3, 8, 74, 8], [6, 0, 84, 14], [7, 0, 81, 8], [7, 8, 77, 8], [8, 0, 74, 16]],
    open: .34, pump: .1,
  },
} as const satisfies Record<string, Score>;
export type SynthId = keyof typeof SCORES;

const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);
const TAU = Math.PI * 2;
/** A sawtooth with its corner rounded off, so it does not fold back below the sample rate. */
function saw(phase: number, step: number): number {
  let x = 2 * phase - 1;
  if (phase < step) x -= ((phase / step) - 1) ** 2 * -1;
  else if (phase > 1 - step) x -= (((phase - 1) / step) + 1) ** 2;
  return x;
}

export interface Tape { readonly left: Float32Array; readonly right: Float32Array }

export function compose(id: SynthId): Tape {
  const { bpm, bars, chords, bass, bassLength, arp, kick, snare, hat, lead, open, pump }: Score = SCORES[id];
  const step = 60 / bpm / 4, size = Math.round(bars * STEPS * step * RATE);
  const buses = () => ({ left: new Float32Array(size), right: new Float32Array(size) });
  const warm = buses(), dry = buses(), wet = buses(), random = rng(90);
  const at = (bar: number, k: number) => Math.round((bar * STEPS + k) * step * RATE);

  /** Write one voice into a bus, wrapping round the end. */
  const lay = (bus: Tape, start: number, seconds: number, gain: number, pan: number, voice: (t: number, i: number) => number) => {
    const n = Math.round(seconds * RATE), l = gain * Math.cos((pan + 1) * Math.PI / 4), r = gain * Math.sin((pan + 1) * Math.PI / 4);
    for (let i = 0, j = start % size; i < n; i++) {
      const x = voice(i / RATE, i);
      bus.left[j]! += x * l;
      bus.right[j]! += x * r;
      if (++j === size) j = 0;
    }
  };
  /** Saws through a two-pole low-pass whose corner falls from `from` to `to`. */
  const strings = (note: number, spread: number, from: number, to: number, fall: number) => {
    const a = hz(note) * (1 - spread) / RATE, b = hz(note) * (1 + spread) / RATE;
    let p = random(), q = random(), y = 0, z = 0;
    return (t: number) => {
      p = (p + a) % 1;
      q = (q + b) % 1;
      const k = 1 - Math.exp(-TAU * (to + (from - to) * Math.exp(-t * fall)) / RATE);
      y += ((saw(p, a) + saw(q, b)) * .5 - y) * k;
      return z += (y - z) * k;
    };
  };
  const pluck = (note: number, decay: number) => {
    const w = TAU * hz(note);
    return (t: number) => (Math.sin(w * t) + .42 * Math.sin(2 * w * t + .4) * Math.exp(-t * 9) + .2 * Math.sin(3.01 * w * t) * Math.exp(-t * 16)) * Math.min(1, t * 700) * Math.exp(-t * decay);
  };

  for (let bar = 0; bar < bars; bar++) {
    const chord = chords[bar % chords.length]!, root = chord[0]!, notes = chord.slice(1), last = bars - bar <= 1, full = bar >= bars / 4;
    const long = STEPS * step;
    notes.forEach((note, i) => {
      for (const side of [-1, 1]) {
        const voice = strings(note + (side > 0 ? 12 * (i === 0 ? 1 : 0) : 0), .0032 + .001 * i, 500 + 2600 * open, 320 + 1500 * open, .7);
        lay(warm, at(bar, 0), long + .5, .15, side * .72, (t) => voice(t) * Math.min(1, t / .22) * Math.min(1, (long + .5 - t) / .5));
      }
    });
    for (let k = 0; k < STEPS; k++) {
      const start = at(bar, k), b = bass[k]!, a = arp[k]!;
      if (b !== '.') {
        const note = root + parseInt(b, 36), voice = strings(note, .002, 900 + 2600 * open, 130, 9), w = TAU * hz(note), length = bassLength * step * 1.4;
        lay(warm, start, length + .05, .62, 0, (t) => (voice(t) * .85 + Math.sin(w * t) * .55) * Math.min(1, t * 400) * Math.min(1, (length + .05 - t) / .05));
      }
      if (a !== '.' && full) {
        const n = Number(a), note = notes[n % notes.length]! + 12 * (1 + Math.floor(n / notes.length));
        lay(wet, start, 1.1, .13, k % 2 ? .5 : -.5, pluck(note, 5.5));
      }
      if (kick[k] === 'x' && bar > 0) lay(dry, start, .34, .78, 0, (t) => Math.sin(TAU * (47 * t + 5.6 * (1 - Math.exp(-t * 34)))) * Math.exp(-t * 9.5) + (t < .003 ? .3 : 0));
      if (snare[k] === 'x' && full) {
        let held = 0;
        lay(dry, start, .26, .30, .06, (t) => {
          const noise = random() * 2 - 1;
          held += (noise - held) * .25;
          return ((noise - held) * .9 + Math.sin(TAU * 184 * t) * .5 * Math.exp(-t * 14)) * Math.exp(-t * 17);
        });
      }
      if (hat[k] === 'x' && (full || bar % 2)) {
        let held = 0;
        const loud = k % 4 === 2 ? .15 : .085;
        lay(dry, start, .07, loud, -.24, (t) => {
          const noise = random() * 2 - 1;
          held += (noise - held) * .7;
          return (noise - held) * Math.exp(-t * (k % 4 === 2 ? 38 : 80));
        });
      }
    }
    // A sweep of noise into the turnaround.
    if (last) {
      let held = 0;
      lay(wet, at(bar, 8), 8 * step, .10, 0, (t) => (held += (random() * 2 - 1 - held) * (.02 + .3 * (t / (8 * step)) ** 2)) * (t / (8 * step)) ** 2);
    }
  }
  for (const [bar, k, note, length] of lead) {
    const w = TAU * hz(note), seconds = length * step;
    lay(wet, at(bar, k), seconds + .5, .15, .12, (t) => {
      const bend = Math.sin(TAU * 5.1 * t) * .0045 * Math.min(1, t * 1.6);
      return (Math.sin(w * t * (1 + bend / 8)) + .3 * Math.sin(w * 2 * t) + .14 * Math.sin(w * 3 * t)) * Math.min(1, t / .03) * (t < seconds ? 1 : Math.exp(-(t - seconds) * 8)) * Math.exp(-t * .8);
    });
  }

  // Dotted eighths thrown from ear to ear. Twice round, so the tail of the end is under the start.
  const delay = Math.round(3 * step * RATE), echo = buses();
  for (let i = 0; i < size * 2; i++) {
    const j = i % size, from = (j - delay + size) % size;
    echo.left[j] = (wet.right[from]! + echo.right[from]!) * .46;
    echo.right[j] = (wet.left[from]! + echo.left[from]!) * .46;
  }

  const beat = at(0, 4), left = new Float32Array(size), right = new Float32Array(size);
  let power = 0;
  for (let i = 0; i < size; i++) {
    const duck = 1 - pump * Math.exp(-((i % beat) / RATE) * 8);
    left[i] = Math.tanh((warm.left[i]! + (wet.left[i]! + echo.left[i]!) * .9) * duck * 1.15 + dry.left[i]!);
    right[i] = Math.tanh((warm.right[i]! + (wet.right[i]! + echo.right[i]!) * .9) * duck * 1.15 + dry.right[i]!);
    power += left[i]! ** 2 + right[i]! ** 2;
  }
  // Every track sits at the same loudness, a sixth of full scale.
  const level = LOUDNESS / Math.sqrt(power / (2 * size));
  for (let i = 0; i < size; i++) {
    left[i]! *= level;
    right[i]! *= level;
  }
  return { left, right };
}
export const LOUDNESS = 1 / 6;
