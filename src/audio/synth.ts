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

function saw(phase: number, step: number): number {
  let x = 2 * phase - 1;
  if (phase < step) {
    const t = phase / step - 1;
    x += t * t;
  } else if (phase > 1 - step) {
    const t = (phase - 1) / step + 1;
    x -= t * t;
  }
  return x;
}

function saws(note: number, count: number, spread: number, random: () => number): () => number {
  const f = hz(note);
  if (count === 1) {
    const s0 = f / RATE;
    let p0 = random();
    return () => {
      p0 = (p0 + s0) % 1;
      return saw(p0, s0);
    };
  }
  if (count === 2) {
    const s0 = f * (1 - spread) / RATE, s1 = f * (1 + spread) / RATE;
    let p0 = random(), p1 = random();
    return () => {
      p0 += s0; if (p0 >= 1) p0 -= 1;
      p1 += s1; if (p1 >= 1) p1 -= 1;
      return (saw(p0, s0) + saw(p1, s1)) / Math.SQRT2;
    };
  }
  if (count === 3) {
    const s0 = f * (1 - spread) / RATE, s1 = f / RATE, s2 = f * (1 + spread) / RATE, root = Math.sqrt(3);
    let p0 = random(), p1 = random(), p2 = random();
    return () => {
      p0 += s0; if (p0 >= 1) p0 -= 1;
      p1 += s1; if (p1 >= 1) p1 -= 1;
      p2 += s2; if (p2 >= 1) p2 -= 1;
      return (saw(p0, s0) + saw(p1, s1) + saw(p2, s2)) / root;
    };
  }
  const steps = new Float64Array(count), phases = new Float64Array(count), root = Math.sqrt(count);
  for (let i = 0; i < count; i++) {
    steps[i] = f * (1 + spread * (2 * i / (count - 1) - 1)) / RATE;
    phases[i] = random();
  }
  return () => {
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const s = steps[i]!;
      let p = phases[i]! + s;
      if (p >= 1) p -= 1;
      phases[i] = p;
      sum += saw(p, s);
    }
    return sum / root;
  };
}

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

function sweep(source: () => number, from: number, to: number, fall: number, damp = 1.3): Voice {
  let a = 0, b = 0, g = 0, h = 0, n = 0;
  const maxC = RATE * .42, span = from - to;
  return (t) => {
    if ((n++ & 15) === 0) {
      const c = to + span * Math.exp(-t * fall);
      g = Math.tan(Math.PI * (c < maxC ? c : maxC) / RATE);
      h = 1 / (1 + g * (g + damp));
    }
    const band = h * (a + g * (source() - b));
    const low = b + g * band;
    a = 2 * band - a;
    b = 2 * low - b;
    return low;
  };
}

const highpass = (source: () => number, corner: number): (() => number) => {
  const g = Math.tan(Math.PI * Math.min(corner, RATE * .42) / RATE), h = 1 / (1 + g * (g + 1.4));
  let a = 0, b = 0;
  return () => {
    const x = source();
    const band = h * (a + g * (x - b));
    const low = b + g * band;
    a = 2 * band - a;
    b = 2 * low - b;
    return x - low - 1.4 * band;
  };
};

export function loudness({ left, right }: Tape): number {
  const g = 10 ** (3.99984 / 20), k = Math.tan(Math.PI * 1681.974 / RATE), q = .7071752, a = 1 + k / q + k * k, m = g ** .4996668;
  const s0 = (g + m * k / q + k * k) / a, s1 = 2 * (k * k - g) / a, s2 = (g - m * k / q + k * k) / a, s3 = 2 * (k * k - 1) / a, s4 = (1 - k / q + k * k) / a;
  const j = Math.tan(Math.PI * 38.13547 / RATE), p = .5003270, c = 1 + j / p + j * j;
  const p3 = 2 * (j * j - 1) / c, p4 = (1 - j / p + j * j) / c;
  let power = 0;
  const len = left.length;
  for (let ch = 0; ch < 2; ch++) {
    const channel = ch ? right : left;
    let a1 = 0, a2 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const x = channel[i]!;
      const y = s0 * x + a1;
      a1 = s1 * x - s3 * y + a2;
      a2 = s2 * x - s4 * y;
      const z = y + b1;
      b1 = -2 * y - p3 * z + b2;
      b2 = y - p4 * z;
      power += z * z;
    }
  }
  return -.691 + 10 * Math.log10(power / len);
}

export function compose(id: SynthId): Tape {
  const score: Score = SCORES[id], { chords, sections, pad, comp, bass, arp, kick, snare, hat, lead, pump } = score;
  const step = 60 / score.bpm / 4, bars = sections.length * SECTION, size = Math.round(bars * STEPS * step * RATE), long = STEPS * step, random = rng(90);
  const bus = () => new Float32Array(size), pair = () => ({ left: bus(), right: bus() });
  const warm = pair(), dry = pair(), wet = pair(), low = bus(), hall = bus();
  const at = (bar: number, k: number) => Math.round((bar * STEPS + k + (k % 2 ? score.swing ?? 0 : 0)) * step * RATE);
  const noise = () => random() * 2 - 1;

  const shots = new Map<string, Float32Array>();
  const shot = (key: string, seconds: number, make: () => Voice): Float32Array => {
    let tape = shots.get(key);
    if (!tape) {
      const voice = make(), len = Math.round(seconds * RATE);
      tape = new Float32Array(len);
      for (let i = 0; i < len; i++) tape[i] = voice(i / RATE);
      shots.set(key, tape);
    }
    return tape;
  };
  const lay = (to: Tape, start: number, tape: Float32Array, gain: number, pan: number, send = 0) => {
    const l = gain * Math.cos((pan + 1) * Math.PI / 4), r = gain * Math.sin((pan + 1) * Math.PI / 4), h = gain * send;
    const toL = to.left, toR = to.right, len = tape.length;
    let i = 0, j = start % size;
    if (h) {
      while (i < len) {
        const end = Math.min(len, i + size - j);
        for (; i < end; i++, j++) {
          const x = tape[i]!;
          toL[j] = toL[j]! + x * l;
          toR[j] = toR[j]! + x * r;
          hall[j] = hall[j]! + x * h;
        }
        if (j === size) j = 0;
      }
    } else {
      while (i < len) {
        const end = Math.min(len, i + size - j);
        for (; i < end; i++, j++) {
          const x = tape[i]!;
          toL[j] = toL[j]! + x * l;
          toR[j] = toR[j]! + x * r;
        }
        if (j === size) j = 0;
      }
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
      const g = gate(t, long - .1, 1.2);
      return chop * attack(t, rise) * g * g;
    };
    if (pad.voice !== 'choir') {
      const voice = sweep(source, 1900, 3600, 1.1);
      return (t) => voice(t) * shape(t);
    }
    const tilt = 1 + .03 * side;
    const g0 = Math.tan(Math.PI * (620 * tilt) / RATE), h0 = 1 / (1 + g0 * (g0 + .22));
    const g1 = Math.tan(Math.PI * (1060 * tilt) / RATE), h1 = 1 / (1 + g1 * (g1 + .22));
    const g2 = Math.tan(Math.PI * (2500 * tilt) / RATE), h2 = 1 / (1 + g2 * (g2 + .22));
    let a0 = 0, b0 = 0, a1 = 0, b1 = 0, a2 = 0, b2 = 0;
    return (t) => {
      const x = source();
      const m0 = h0 * (a0 + g0 * (x - b0)), l0 = b0 + g0 * m0;
      a0 = 2 * m0 - a0; b0 = 2 * l0 - b0;
      const m1 = h1 * (a1 + g1 * (x - b1)), l1 = b1 + g1 * m1;
      a1 = 2 * m1 - a1; b1 = 2 * l1 - b1;
      const m2 = h2 * (a2 + g2 * (x - b2)), l2 = b2 + g2 * m2;
      a2 = 2 * m2 - a2; b2 = 2 * l2 - b2;
      return (x * .05 + m0 * .42 + m1 * .55 * .42 + m2 * .22 * .42) * shape(t);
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

  const swim = (offset: number, side: Float32Array): Float32Array => {
    const out = bus(), turns = Math.round(size / RATE * .55), [dark, bright] = pad.tone;
    const span = bright - dark;
    let y = 0, z = 0, k = 0;
    let j = ((size - 4096) % size + size) % size;
    for (let i = -4096; i < size; i++) {
      const phase = TAU * j / size;
      if ((j & 31) === 0) k = 1 - Math.exp(-TAU * (dark + span * (.5 - .5 * Math.cos(2 * phase))) / RATE);
      const back = (.011 + .0032 * Math.sin(phase * turns + offset)) * RATE, whole = back | 0, part = back - whole;
      let p0 = j - whole;
      if (p0 < 0) p0 += size;
      let p1 = p0 - 1;
      if (p1 < 0) p1 += size;
      const late = side[p0]! * (1 - part) + side[p1]! * part;
      y += (side[j]! * .75 + late * .6 - y) * k;
      z += (y - z) * k;
      if (i >= 0) out[i] = z;
      if (++j === size) j = 0;
    }
    return out;
  };
  const pads = { left: swim(0, warm.left), right: swim(Math.PI * .6, warm.right) };

  const delay = Math.round(3 * step * RATE), echo = pair();
  const wetL = wet.left, wetR = wet.right, echoL = echo.left, echoR = echo.right;
  for (let pass = 0, l = 0, r = 0; pass < 2; pass++) {
    let from = size - delay;
    for (let j = 0; j < size; j++) {
      l += ((wetR[from]! + echoR[from]!) * .44 - l) * .55;
      r += ((wetL[from]! + echoL[from]!) * .44 - r) * .55;
      echoL[j] = l;
      echoR[j] = r;
      if (++from === size) from = 0;
    }
  }

  const l0 = 1123, l1 = 1327, l2 = 1553, l3 = 1787, l4 = 2011, l5 = 2267, l6 = 2539, l7 = 2803;
  const t0 = new Float32Array(l0), t1 = new Float32Array(l1), t2 = new Float32Array(l2), t3 = new Float32Array(l3);
  const t4 = new Float32Array(l4), t5 = new Float32Array(l5), t6 = new Float32Array(l6), t7 = new Float32Array(l7);
  const k0 = 10 ** (-3 * l0 / (2.6 * RATE)), k1 = 10 ** (-3 * l1 / (2.6 * RATE)), k2 = 10 ** (-3 * l2 / (2.6 * RATE)), k3 = 10 ** (-3 * l3 / (2.6 * RATE));
  const k4 = 10 ** (-3 * l4 / (2.6 * RATE)), k5 = 10 ** (-3 * l5 / (2.6 * RATE)), k6 = 10 ** (-3 * l6 / (2.6 * RATE)), k7 = 10 ** (-3 * l7 / (2.6 * RATE));
  let d0 = 0, d1 = 0, d2 = 0, d3 = 0, d4 = 0, d5 = 0, d6 = 0, d7 = 0;
  let a0 = 0, a1 = 0, a2 = 0, a3 = 0, a4 = 0, a5 = 0, a6 = 0, a7 = 0;
  const room = pair(), roomL = room.left, roomR = room.right, early = Math.round(.018 * RATE), hallGain = score.hall;
  const pre = Math.min(size, 3 * RATE);
  let hj = (size - pre) % size, hSrc = (hj - early + size) % size;
  for (let i = -pre; i < size; i++) {
    const x = hall[hSrc]! * .5;
    d0 += (t0[a0]! * k0 - d0) * .5;
    d1 += (t1[a1]! * k1 - d1) * .5;
    d2 += (t2[a2]! * k2 - d2) * .5;
    d3 += (t3[a3]! * k3 - d3) * .5;
    d4 += (t4[a4]! * k4 - d4) * .5;
    d5 += (t5[a5]! * k5 - d5) * .5;
    d6 += (t6[a6]! * k6 - d6) * .5;
    d7 += (t7[a7]! * k7 - d7) * .5;
    const fb = (d0 + d1 + d2 + d3 + d4 + d5 + d6 + d7) * .25;
    t0[a0] = x + d0 - fb; if (++a0 === l0) a0 = 0;
    t1[a1] = x + d1 - fb; if (++a1 === l1) a1 = 0;
    t2[a2] = x + d2 - fb; if (++a2 === l2) a2 = 0;
    t3[a3] = x + d3 - fb; if (++a3 === l3) a3 = 0;
    t4[a4] = x + d4 - fb; if (++a4 === l4) a4 = 0;
    t5[a5] = x + d5 - fb; if (++a5 === l5) a5 = 0;
    t6[a6] = x + d6 - fb; if (++a6 === l6) a6 = 0;
    t7[a7] = x + d7 - fb; if (++a7 === l7) a7 = 0;
    if (i >= 0) {
      roomL[i] = (d0 - d2 + d4 - d6) * hallGain;
      roomR[i] = (d1 - d3 + d5 - d7) * hallGain;
    }
    if (++hj === size) hj = 0;
    if (++hSrc === size) hSrc = 0;
  }

  const mix = (side: 'left' | 'right') => {
    const out = bus(), a = pads[side], b = wet[side], c = echo[side], d = dry[side], e = room[side];
    for (let i = 0; i < size; i++) out[i] = Math.tanh((a[i]! + (b[i]! + c[i]!) * .95 + e[i]! + low[i]!) * duck[i]! + d[i]!);
    return out;
  };
  const tape = { left: mix('left'), right: mix('right') }, level = 10 ** ((LOUDNESS - loudness(tape)) / 20), knee = .4, head = CEILING - knee;
  for (let ch = 0; ch < 2; ch++) {
    const side = ch ? tape.right : tape.left;
    for (let i = 0; i < size; i++) {
      const x = side[i]! * level, ax = x < 0 ? -x : x;
      if (ax > knee) side[i] = (x < 0 ? -1 : 1) * (knee + head * Math.tanh((ax - knee) / head));
      else side[i] = x;
    }
  }
  return tape;
}
