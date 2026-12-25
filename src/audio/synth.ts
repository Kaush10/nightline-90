import { rng } from '../sim/rng';
import { type Score, SCORES, SECTION, STEPS, type SynthId } from './scores';

/**
 * Music worked out note by note, for the tracks the station plays without a recording.
 * Every note, echo and tail wraps past the end to the start, so a finished track loops with no seam.
 */
export const RATE = 24000;
/** Every track is levelled to this, in LUFS, and nothing in one reaches past the ceiling. */
export const LOUDNESS = -15, CEILING = .68;
const TAU = Math.PI * 2;

export interface Tape { readonly left: Float32Array; readonly right: Float32Array }
type Voice = (t: number) => number;

const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);
const attack = (t: number, seconds: number) => Math.min(1, t / seconds);
/** Hold for `seconds`, then let go over `tail`. */
const gate = (t: number, seconds: number, tail: number) => (t < seconds ? 1 : Math.max(0, 1 - (t - seconds) / tail));

/** A sawtooth with its corner rounded off, so it does not fold back below the sample rate. */
function saw(phase: number, step: number): number {
  let x = 2 * phase - 1;
  if (phase < step) x += ((phase / step) - 1) ** 2;
  else if (phase > 1 - step) x -= (((phase - 1) / step) + 1) ** 2;
  return x;
}
/** Several saws a little out of tune with each other, `spread` either side of the note. */
function saws(note: number, count: number, spread: number, random: () => number): () => number {
  const steps = Array.from({ length: count }, (_, i) => hz(note) * (1 + spread * (count > 1 ? 2 * i / (count - 1) - 1 : 0)) / RATE), phases = steps.map(() => random());
  return () => {
    let sum = 0;
    for (let i = 0; i < count; i++) sum += saw(phases[i] = (phases[i]! + steps[i]!) % 1, steps[i]!);
    return sum / Math.sqrt(count);
  };
}
/** A resonant filter, returning low and band. `damp` runs from .2, which whistles, to 2, which does not. */
function resonator(damp: number) {
  let a = 0, b = 0, g = 0, h = 0;
  const out = { low: 0, band: 0 };
  return {
    out,
    tune(corner: number) {
      g = Math.tan(Math.PI * Math.min(corner, RATE * .42) / RATE);
      h = 1 / (1 + g * (g + damp));
    },
    run(x: number) {
      out.band = h * (a + g * (x - b));
      out.low = b + g * out.band;
      a = 2 * out.band - a;
      b = 2 * out.low - b;
      return out.low;
    },
  };
}
/** A filter whose corner falls from `from` to `to` after the note starts. */
function sweep(source: () => number, from: number, to: number, fall: number, damp = 1.3): Voice {
  const filter = resonator(damp);
  let n = 0;
  return (t) => {
    if (n++ % 16 === 0) filter.tune(to + (from - to) * Math.exp(-t * fall));
    return filter.run(source());
  };
}
const highpass = (source: () => number, corner: number): (() => number) => {
  const filter = resonator(1.4);
  filter.tune(corner);
  return () => {
    const x = source();
    return x - filter.run(x) - 1.4 * filter.out.band;
  };
};

/** Loudness by ITU-R BS.1770, ungated, in LUFS. */
export function loudness({ left, right }: Tape): number {
  // The two filters of the standard, solved for this sample rate: a shelf for the head, then a high-pass for the ear.
  const g = 10 ** (3.99984 / 20), k = Math.tan(Math.PI * 1681.974 / RATE), q = .7071752, a = 1 + k / q + k * k, m = g ** .4996668;
  const shelf = [(g + m * k / q + k * k) / a, 2 * (k * k - g) / a, (g - m * k / q + k * k) / a, 2 * (k * k - 1) / a, (1 - k / q + k * k) / a] as const;
  const j = Math.tan(Math.PI * 38.13547 / RATE), p = .5003270, c = 1 + j / p + j * j, pass = [1, -2, 1, 2 * (j * j - 1) / c, (1 - j / p + j * j) / c] as const;
  let power = 0;
  for (const channel of [left, right]) {
    let a1 = 0, a2 = 0, b1 = 0, b2 = 0;
    for (const x of channel) {
      const y = shelf[0] * x + a1;
      a1 = shelf[1] * x - shelf[3] * y + a2;
      a2 = shelf[2] * x - shelf[4] * y;
      const z = pass[0] * y + b1;
      b1 = pass[1] * y - pass[3] * z + b2;
      b2 = pass[2] * y - pass[4] * z;
      power += z * z;
    }
  }
  return -.691 + 10 * Math.log10(power / left.length);
}

export function compose(id: SynthId): Tape {
  const score: Score = SCORES[id], { chords, sections, pad, comp, bass, arp, kick, snare, hat, lead, pump } = score;
  const step = 60 / score.bpm / 4, bars = sections.length * SECTION, size = Math.round(bars * STEPS * step * RATE), long = STEPS * step, random = rng(90);
  const bus = () => new Float32Array(size), pair = () => ({ left: bus(), right: bus() });
  const warm = pair(), dry = pair(), wet = pair(), low = bus(), hall = bus();
  const at = (bar: number, k: number) => Math.round((bar * STEPS + k + (k % 2 ? score.swing ?? 0 : 0)) * step * RATE);
  const noise = () => random() * 2 - 1;

  // Each sound is worked out once and laid down wherever it is played, the way a sampler does it.
  const shots = new Map<string, Float32Array>();
  const shot = (key: string, seconds: number, make: () => Voice): Float32Array => {
    let tape = shots.get(key);
    if (!tape) {
      const voice = make();
      shots.set(key, tape = Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => voice(i / RATE)));
    }
    return tape;
  };
  /** Write a sound into a bus, wrapping round the end, with a share of it sent to the hall. */
  const lay = (to: Tape, start: number, tape: Float32Array, gain: number, pan: number, send = 0) => {
    const l = gain * Math.cos((pan + 1) * Math.PI / 4), r = gain * Math.sin((pan + 1) * Math.PI / 4), h = gain * send;
    for (let i = 0, j = start % size; i < tape.length; i++) {
      const x = tape[i]!;
      to.left[j]! += x * l;
      to.right[j]! += x * r;
      hall[j]! += x * h;
      if (++j === size) j = 0;
    }
  };

  const chordOf = (bar: number) => chords[bar % chords.length]!;
  const line = (lines: readonly string[], bar: number, k: number) => lines[bar % lines.length]![k]!;
  const above = (notes: readonly number[], n: number) => notes[n % notes.length]! + 12 * Math.floor(n / notes.length);

  const padShot = (note: number, side: number) => shot(`pad${note}${side}`, long + 1.1, () => {
    const source = saws(note, pad.voice === 'super' ? 3 : 2, pad.voice === 'super' ? .008 : .0045, random), rise = pad.voice === 'super' ? .05 : .4;
    let chop = 1;
    const shape = (t: number) => {
      if (pad.gate) chop += ((pad.gate[Math.floor(t / step)] === 'x' ? 1 : .22) - chop) * .008;
      return chop * attack(t, rise) * gate(t, long - .1, 1.2) ** 2;
    };
    if (pad.voice !== 'choir') {
      const voice = sweep(source, 1900, 3600, 1.1);
      return (t) => voice(t) * shape(t);
    }
    // Three resonances of an open mouth.
    const mouth = ([[620, 1], [1060, .55], [2500, .22]] as const).map(([corner, gain]) => {
      const filter = resonator(.22);
      filter.tune(corner * (1 + .03 * side));
      return { filter, gain };
    });
    return (t) => {
      const x = source();
      let sum = x * .05;
      for (const { filter, gain } of mouth) {
        filter.run(x);
        sum += filter.out.band * gain * .42;
      }
      return sum * shape(t);
    };
  });
  /** An electric piano: a tine that rings against the note, then only the note. */
  const keys = (note: number, soft: boolean) => shot(`keys${note}${soft}`, soft ? .5 : 1.5, () => {
    const w = TAU * hz(note), bright = soft ? .5 : 1.1;
    return (t) => (Math.sin(w * t + bright * Math.exp(-t * 5) * Math.sin(w * t)) + .11 * bright * Math.sin(w * 7 * t) * Math.exp(-t * 22)) * attack(t, .004) * Math.exp(-t * (soft ? 6 : 2.6)) * gate(t, soft ? .4 : 1.3, soft ? .1 : .2);
  });
  const bassShot = (note: number, seconds: number, from: number) => shot(`bass${note}|${from}`, seconds + .08, () => {
    const w = TAU * hz(note), end = (t: number) => attack(t, .003) * gate(t, seconds, .08);
    switch (bass.voice) {
      case 'octave': {
        const voice = sweep(saws(note, 2, .003, random), 2600, 260, 13, .9);
        return (t) => (voice(t) * .75 + Math.sin(w * t) * .5) * end(t);
      }
      case 'reese': {
        // Two saws beating slowly against each other, over a still sub.
        const voice = sweep(saws(note + 12, 3, .009, random), 260, 620, 1.2, .8);
        return (t) => (Math.tanh(voice(t) * 1.6) * .42 + Math.sin(w * t) * .8) * end(t) * attack(t, .02);
      }
      case 'growl': {
        const voice = sweep(saws(note, 3, .006, random), 2300, 420, 11, .5), rasp = sweep(saws(note + 12, 1, 0, random), 1500, 500, 9, .7);
        return (t) => (Math.tanh((voice(t) + .5 * rasp(t)) * 2.4) * .52 + Math.sin(w * t) * .5) * end(t);
      }
      case 'picked': {
        const voice = sweep(saws(note, 2, .0025, random), 1900, 420, 7, 1.1);
        return (t) => (voice(t) * .7 + Math.sin(w * t) * .55) * Math.exp(-t * 2.2) * end(t);
      }
      case 'sub': {
        // Slides up or down from the note before, and leans on its own harmonics so a small speaker still hears it.
        const start = hz(from), stop = hz(note);
        let phase = 0;
        return (t) => {
          phase += TAU * (stop + (start - stop) * Math.exp(-t * 26)) / RATE;
          return Math.tanh(Math.sin(phase) * 1.9) * .85 * Math.exp(-t * .9) * end(t);
        };
      }
      case 'round':
        return (t) => (Math.sin(w * t) + .34 * Math.sin(2 * w * t) * Math.exp(-t * 7) + .16 * Math.sin(3 * w * t) * Math.exp(-t * 11)) * end(t) * .9;
    }
  });
  const arpShot = (note: number) => shot(`arp${note}`, 1.3, () => {
    const w = TAU * hz(note);
    if (arp!.voice === 'saw') {
      const voice = sweep(saws(note, 2, .005, random), 3200, 500, 15, .7);
      return (t) => voice(t) * attack(t, .003) * Math.exp(-t * 7);
    }
    if (arp!.voice === 'glass') return (t) => Math.sin(w * t + .9 * Math.exp(-t * 5) * Math.sin(3.007 * w * t)) * attack(t, .006) * Math.exp(-t * 3.6) * gate(t, 1, .3);
    return (t) => (Math.sin(w * t) + .42 * Math.sin(2 * w * t + .4) * Math.exp(-t * 9) + .2 * Math.sin(3.01 * w * t) * Math.exp(-t * 16)) * attack(t, .0015) * Math.exp(-t * 5.5);
  });
  const leadShot = (note: number, seconds: number) => shot(`lead${note}|${seconds}`, seconds + .5, () => {
    const w = TAU * hz(note), body = (rise: number) => (t: number) => attack(t, rise) * gate(t, seconds, .45) ** 2;
    switch (lead.voice) {
      case 'saw': {
        const voice = sweep(saws(note, 3, .005, random), 1500, 2500, 5, 1.1), shape = body(.025);
        return (t) => voice(t) * .75 * shape(t) * (1 - .12 * attack(t, .7) * (1 + Math.sin(TAU * 5.2 * t)));
      }
      case 'horn': {
        // Breath first, then the note opens and starts to waver.
        const breath = sweep(noise, 1500, 700, 6, .5), shape = body(.07);
        let phase = 0;
        return (t) => {
          phase += w / RATE * (1 + .0045 * attack(t, .9) * Math.sin(TAU * 4.9 * t));
          const open = .55 + .55 * attack(t, .25);
          return (Math.sin(phase) + .52 * open * Math.sin(2 * phase) + .30 * open * Math.sin(3 * phase) + .12 * open * Math.sin(4 * phase) + breath(t) * .10) * .62 * shape(t);
        };
      }
      case 'hook': {
        const voice = sweep(saws(note, 2, .006, random), 2600, 700, 5, 1.0), shape = body(.004);
        return (t) => (voice(t) * .7 + Math.sin(w * t) * .4) * Math.exp(-t * 1.5) * shape(t);
      }
      case 'bell': {
        // A cowbell: two square-ish tones a rough fifth apart, with the edge taken off.
        const square = (f: number, t: number) => Math.tanh(3 * Math.sin(TAU * f * t)), voice = resonator(.9);
        voice.tune(1500);
        return (t) => voice.run(square(hz(note), t) + .7 * square(hz(note) * 1.483, t)) * .6 * attack(t, .002) * (.75 * Math.exp(-t * 16) + .25 * Math.exp(-t * 5)) * gate(t, .4, .1);
      }
    }
  });

  const kickShot = shot('kick', .42, () => (t) => Math.tanh(1.5 * Math.sin(TAU * (46 * t + 5.4 * (1 - Math.exp(-t * 32)))) * Math.exp(-t * (11 - 4 * kick.weight))) * .8 * gate(t, .3, .12) + (t < .004 ? .22 * (1 - t / .004) : 0));
  const snareShot = shot('snare', .5, () => {
    const hiss = highpass(noise, snare.voice === 'clap' ? 900 : 1100), body = sweep(hiss, 7000, 3600, 8, 1.2);
    switch (snare.voice) {
      // A room held open, then shut.
      case 'gated': return (t) => (body(t) * .75 * (.35 + .65 * Math.exp(-t * 18)) + Math.sin(TAU * (178 * t + 1.1 * (1 - Math.exp(-t * 40)))) * .7 * Math.exp(-t * 15)) * gate(t, .19, .035);
      case 'crack': return (t) => Math.tanh(1.7 * (body(t) * .8 * Math.exp(-t * 13) + Math.sin(TAU * (196 * t + 1.6 * (1 - Math.exp(-t * 45)))) * .8 * Math.exp(-t * 17)));
      // Several hands, never quite together.
      case 'clap': return (t) => body(t) * (t < .03 ? Math.exp(-(t % .0105) * 210) : Math.exp(-(t - .03) * 17));
      case 'rim': return (t) => (Math.sin(TAU * 1720 * t) * .35 + Math.sin(TAU * 470 * t) * .6) * Math.exp(-t * 62) * attack(t, .0006) + body(t) * .10 * Math.exp(-t * 22);
    }
  });
  const hatShot = (kind: string) => shot(`hat${kind}`, kind === 'o' ? .24 : .07, () => {
    const voice = highpass(noise, 6200);
    return (t) => voice() * Math.exp(-t * (kind === 'o' ? 17 : 75)) * (kind === '-' ? .42 : kind === 'o' ? .8 : 1);
  });

  // The kick makes room for itself: this is how far the rest steps back through each bar.
  const barSize = Math.ceil(long * RATE), ducks = kick.line.map((pattern) => {
    const curve = new Float32Array(barSize).fill(1);
    [...pattern].forEach((hit, k) => {
      if (hit !== '.') for (let i = 0, j = at(0, k); j < barSize; i++, j++) curve[j] = Math.min(curve[j]!, 1 - pump * (hit === 'x' ? 1 : .5) * attack(i / RATE, .004) * Math.exp(-i / RATE * 8));
    });
    return curve;
  });
  const duck = bus().fill(1);
  let before = chordOf(bars - 1)[0]!;

  for (let bar = 0; bar < bars; bar++) {
    const part = sections[Math.floor(bar / SECTION)]!, [root, ...notes] = chordOf(bar) as [number, ...number[]], plays = (letter: string) => part.includes(letter);
    const turn = bar % SECTION === SECTION - 1, next = sections[(Math.floor(bar / SECTION) + 1) % sections.length]!;
    if (plays('p')) notes.forEach((note, i) => {
      for (const side of [-1, 1]) lay(warm, at(bar, 0), padShot(note + (i === 0 && side > 0 ? 12 : 0), side), pad.gain, side * .8, .5);
    });
    if (plays('k')) duck.set(ducks[bar % ducks.length]!.subarray(0, Math.min(barSize, size - at(bar, 0))), at(bar, 0));
    for (let k = 0; k < STEPS; k++) {
      const start = at(bar, k), beat = k % 4 === 0;
      if (plays('b')) {
        const digit = line(bass.line, bar, k);
        if (digit !== '.') {
          const note = root + parseInt(digit, 36), tape = bassShot(note, bass.length * step, bass.voice === 'sub' ? before : 0);
          for (let i = 0, j = start % size; i < tape.length; i++, j = j + 1 === size ? 0 : j + 1) low[j]! += tape[i]! * bass.gain;
          before = note;
        }
      }
      if (comp && plays('c')) {
        const hit = line(comp.line, bar, k);
        if (hit !== '.') notes.forEach((note, i) => lay(warm, start + Math.round(i * .006 * RATE), keys(note, hit === '-'), comp.gain, (i / (notes.length - 1) - .5) * .9, .35));
      }
      if (arp && plays('a')) {
        const digit = line(arp.line, bar, k);
        if (digit !== '.') lay(wet, start, arpShot(above(notes, Number(digit)) + 12), arp.gain * (beat ? 1 : .8), k % 8 < 4 ? -.45 : .45, .5);
      }
      if (plays('k')) {
        const hit = line(kick.line, bar, k);
        if (hit !== '.') lay(dry, start, kickShot, (hit === 'x' ? 1 : .55) * kick.weight, 0);
      }
      const fill = score.toms && turn && plays('s') && k >= 12;
      if (plays('s') && !fill) {
        const hit = line(snare.line, bar, k);
        if (hit !== '.') lay(dry, start, snareShot, (hit === 'x' ? 1 : .4) * snare.gain, .05, .55);
      }
      if (fill) lay(dry, start, shot(`tom${k}`, .4, () => {
        const f = 168 - 24 * (k - 12);
        return (t) => Math.sin(TAU * (f * t + 1.4 * (1 - Math.exp(-t * 22)))) * Math.exp(-t * 9) * gate(t, .3, .1);
      }), .5, (k - 13.5) * .4, .5);
      if (plays('h')) {
        const hit = line(hat.line, bar, k);
        if (hit !== '.') lay(dry, start, hatShot(hit), hat.gain * (beat ? .13 : .17), -.22, .06);
      }
    }
    // Air rushing in ahead of a fuller section, and a soft crash where it lands.
    if (turn && next.length > part.length) {
      lay(wet, at(bar, 0), shot('riser', long, () => {
        const filter = resonator(.8);
        return (t) => {
          filter.tune(300 + 4200 * (t / long) ** 2);
          filter.run(noise());
          return filter.out.band * (t / long) ** 2 * gate(t, long - .03, .03);
        };
      }), .13, 0, .4);
      lay(dry, at((bar + 1) % bars, 0), shot('crash', 1.6, () => {
        const voice = highpass(noise, 3800);
        return (t) => voice() * attack(t, .004) * Math.exp(-t * 3.4) * gate(t, 1.4, .2);
      }), .11, .3, .3);
    }
    if (plays('l')) for (const [b, k, note, length] of lead.notes) if (b === bar % 8) lay(wet, at(bar, k), leadShot(note, length * step), lead.gain, .1, .55);
  }
  if (score.dust) for (let i = 0, crackle = 0; i < size; i++) {
    if (random() < 9 / RATE) crackle = noise() * 9;
    crackle *= .86;
    const x = (noise() * .16 + crackle) * score.dust;
    dry.left[i]! += x;
    dry.right[i]! += x * .8;
  }

  // The pads' filter drifts and their chorus swims, both in whole turns of the track so the loop has no seam.
  const swim = (offset: number, side: Float32Array): Float32Array => {
    const out = bus(), turns = Math.round(size / RATE * .55), [dark, bright] = pad.tone;
    let y = 0, z = 0, k = 0;
    for (let i = -4096; i < size; i++) {
      const j = (i + size) % size, phase = TAU * j / size;
      if (j % 32 === 0) k = 1 - Math.exp(-TAU * (dark + (bright - dark) * (.5 - .5 * Math.cos(2 * phase))) / RATE);
      const back = (.011 + .0032 * Math.sin(phase * turns + offset)) * RATE, whole = Math.floor(back), part = back - whole;
      const late = side[(j - whole + size) % size]! * (1 - part) + side[(j - whole - 1 + size) % size]! * part;
      y += (side[j]! * .75 + late * .6 - y) * k;
      z += (y - z) * k;
      if (i >= 0) out[i] = z;
    }
    return out;
  };
  const pads = { left: swim(0, warm.left), right: swim(Math.PI * .6, warm.right) };

  // Dotted eighths thrown from ear to ear, duller each time. Twice round, so the tail of the end is under the start.
  const delay = Math.round(3 * step * RATE), echo = pair();
  for (let i = 0, l = 0, r = 0; i < size * 2; i++) {
    const j = i % size, from = (j - delay + size) % size;
    l += ((wet.right[from]! + echo.right[from]!) * .44 - l) * .55;
    r += ((wet.left[from]! + echo.left[from]!) * .44 - r) * .55;
    echo.left[j] = l;
    echo.right[j] = r;
  }

  // The hall: eight delays feeding each other, losing their top end every time round. It starts early so its own tail is already there.
  const lines = [1123, 1327, 1553, 1787, 2011, 2267, 2539, 2803].map((length) => ({ tape: new Float32Array(length), keep: 10 ** (-3 * length / (2.6 * RATE)), damp: 0, at: 0 }));
  const room = pair(), early = Math.round(.018 * RATE);
  for (let i = -Math.min(size, 3 * RATE); i < size; i++) {
    const j = (i + size) % size, x = hall[(j - early + size) % size]! * .5;
    let sum = 0, l = 0, r = 0;
    for (const d of lines) sum += d.damp = d.damp + (d.tape[d.at]! * d.keep - d.damp) * .5;
    for (let n = 0; n < 8; n++) {
      const d = lines[n]!, y = d.damp;
      if (n % 2) r += n % 4 === 1 ? y : -y;
      else l += n % 4 === 0 ? y : -y;
      d.tape[d.at] = x + y - sum * .25;
      if (++d.at === d.tape.length) d.at = 0;
    }
    if (i >= 0) {
      room.left[i] = l * score.hall;
      room.right[i] = r * score.hall;
    }
  }

  const mix = (side: 'left' | 'right') => {
    const out = bus(), a = pads[side], b = wet[side], c = echo[side], d = dry[side], e = room[side];
    for (let i = 0; i < size; i++) out[i] = Math.tanh((a[i]! + (b[i]! + c[i]!) * .95 + e[i]! + low[i]!) * duck[i]! + d[i]!);
    return out;
  };
  const tape = { left: mix('left'), right: mix('right') }, level = 10 ** ((LOUDNESS - loudness(tape)) / 20), knee = .4;
  for (const side of [tape.left, tape.right]) for (let i = 0; i < size; i++) {
    const x = side[i]! * level, over = Math.abs(x) - knee;
    side[i] = over > 0 ? Math.sign(x) * (knee + (CEILING - knee) * Math.tanh(over / (CEILING - knee))) : x;
  }
  return tape;
}
