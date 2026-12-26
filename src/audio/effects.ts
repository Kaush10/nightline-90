/** Sounds that are quicker to work out than to download. */

/** Inline Mulberry32 step (matches `sim/rng.ts` bit-for-bit without closure boxing). */
const nextSeed = (a: number) => (a + 0x6d2b79f5) >>> 0;
function randOf(a: number): number {
  let t = Math.imul(a ^ (a >>> 15), a | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** The high-beam stalk: a sharp tick as the contact closes and a duller one as it springs back. */
export function stalkClick(context: BaseAudioContext): AudioBuffer {
  const rate = context.sampleRate, inv = 1 / rate, len = Math.floor(rate * 0.12);
  const buffer = context.createBuffer(1, len, rate), data = buffer.getChannelData(0);
  let seed = 3;
  for (let p = 0; p < 2; p++) {
    const at = p === 0 ? 0 : 0.062, hz = p === 0 ? 3100 : 1900, level = p === 0 ? 0.9 : 0.6;
    const w = hz * Math.PI * 2, w240 = 240 * Math.PI * 2;
    for (let i = Math.floor(at * rate), t = 0; i < len; i++, t += inv) {
      seed = nextSeed(seed);
      const r = randOf(seed);
      data[i] = data[i]! + level * (Math.sin(t * w) * 0.6 + (r * 2 - 1) * 0.5) * Math.exp(-t * 420) + level * 0.35 * Math.sin(t * w240) * Math.exp(-t * 110);
    }
  }
  return buffer;
}

/** Seconds for a sound to die away between the walls of the tunnel. */
const RING = 2.4;

/** What a clap in the tunnel sounds like: slaps off the walls and roof, then a tail that loses its top end first. */
export function tunnelEcho(context: BaseAudioContext): AudioBuffer {
  const rate = context.sampleRate, inv = 1 / rate, len = Math.floor(rate * RING);
  const buffer = context.createBuffer(2, len, rate);
  for (let ear = 0; ear < 2; ear++) {
    const data = buffer.getChannelData(ear);
    let seed = (17 + ear) >>> 0, dull = 0;
    for (let i = 0; i < len; i++) {
      seed = nextSeed(seed);
      const t = i * inv, noise = randOf(seed) * 2 - 1;
      dull += (noise - dull) * (0.05 + 0.5 * Math.exp(-t * 3.2));
      const ramp = t < 0.03 ? t / 0.03 : 1;
      data[i] = dull * Math.exp((-6.9 * t) / RING) * ramp * 0.5;
    }
    for (let slap = 1; slap <= 9; slap++) {
      seed = nextSeed(seed);
      const idx = Math.floor(rate * (0.011 * slap + 0.007 * randOf(seed)));
      data[idx] = data[idx]! + (slap % 2 ? 0.8 : -0.8) * Math.exp(-slap * 0.32);
    }
  }
  return buffer;
}

const GRAZE_HZ = [1730, 2390, 3170, 4210, 5480, 6930] as const;

/** Door skin on door skin: a bright, ragged ring with none of the weight of a crash. */
export function graze(context: BaseAudioContext): AudioBuffer {
  const rate = context.sampleRate, inv = 1 / rate, len = Math.floor(rate * .42);
  const buffer = context.createBuffer(1, len, rate), data = buffer.getChannelData(0);
  let seed = 29, held = 0;
  for (let i = 0; i < len; i++) {
    seed = nextSeed(seed);
    const t = i * inv, noise = randOf(seed) * 2 - 1;
    held += (noise - held) * .34;
    let ring = 0;
    const scale = t * Math.PI * 2 * (1 - .05 * t);
    for (let k = 0; k < 6; k++) ring += Math.sin(scale * GRAZE_HZ[k]!) / (1.4 + k * .4);
    const chatter = .55 + .45 * Math.sin(t * Math.PI * 2 * (96 - 70 * t)) * Math.sin(t * Math.PI * 2 * 37);
    const att = t * 900 < 1 ? t * 900 : 1;
    data[i] = Math.tanh(((noise - held) * .75 + ring * .3) * chatter * 1.6) * att * Math.exp(-t * 11) * .8;
  }
  return buffer;
}

/** Air snapped shut between two mirrors. */
export function whip(context: BaseAudioContext): AudioBuffer {
  const rate = context.sampleRate, inv = 1 / rate, len = Math.floor(rate * .34);
  const buffer = context.createBuffer(1, len, rate), data = buffer.getChannelData(0);
  let seed = 29, low = 0, band = 0;
  for (let i = 0; i < len; i++) {
    seed = nextSeed(seed);
    const t = i * inv, noise = randOf(seed) * 2 - 1;
    const u = (t - .10) / .07;
    const f = .08 + .62 * Math.exp(-(u * u));
    low += f * band;
    band += f * (noise - low - .5 * band);
    const att = t < .05 ? t / .05 : 1;
    data[i] = band * att * Math.exp(-(t > .10 ? t - .10 : 0) * 15) * .5;
  }
  return buffer;
}

/** A blade of air: the slot between two cars shuts, the pitch falls straight through it, and the pressure thumps the door. */
export function slice(context: BaseAudioContext): AudioBuffer {
  const rate = context.sampleRate, inv = 1 / rate, len = Math.floor(rate * .46);
  const buffer = context.createBuffer(1, len, rate), data = buffer.getChannelData(0);
  let seed = 29, low = 0, band = 0, phase = 0;
  for (let i = 0; i < len; i++) {
    seed = nextSeed(seed);
    const t = i * inv, noise = randOf(seed) * 2 - 1;
    const u = (t - .045) / .035;
    const open = Math.exp(-(u * u)), f = .06 + .84 * Math.exp(-t * 17);
    low += f * band;
    band += f * (noise - low - .32 * band);
    phase += (46 + 110 * Math.exp(-t * 26)) * inv;
    const att1 = t * 160 < 1 ? t * 160 : 1, att2 = t * 220 < 1 ? t * 220 : 1;
    const thump = Math.sin(phase * Math.PI * 2) * Math.exp(-t * 11) * att1;
    data[i] = Math.tanh(band * (open + .5 * Math.exp(-t * 13)) * att2 * .8 + thump * .72) * .72;
  }
  return buffer;
}

/** One second of whistle that loops without a seam, for a turbo or a set of straight-cut gears. */
export function whistle(context: BaseAudioContext): AudioBuffer {
  const rate = context.sampleRate, inv = 1 / rate, len = Math.floor(rate);
  const buffer = context.createBuffer(1, len, rate), data = buffer.getChannelData(0);
  const twoPi = Math.PI * 2;
  for (let i = 0; i < len; i++) {
    const t = i * inv;
    data[i] = (Math.sin(t * 2100 * twoPi) + .34 * Math.sin(t * 4200 * twoPi + 1) + .22 * Math.sin(t * 2107 * twoPi)) * (.86 + .14 * Math.sin(t * 9 * twoPi)) * .5;
  }
  return buffer;
}

/** One second of electric drive that loops without a seam: a hum from each of two motors a shade apart, and the teeth of their gears singing above it. */
export function motor(context: BaseAudioContext): AudioBuffer {
  const rate = context.sampleRate, inv = 1 / rate, len = Math.floor(rate);
  const buffer = context.createBuffer(1, len, rate), data = buffer.getChannelData(0);
  const twoPi = Math.PI * 2;
  let seed = 29;
  for (let i = 0; i < len; i++) {
    seed = nextSeed(seed);
    const t = i * inv, noise = randOf(seed) * 2 - 1;
    const low = .50 * Math.sin(t * 118 * twoPi) + .34 * Math.sin((t * 236 + .2) * twoPi) + .20 * Math.sin((t * 121 + .5) * twoPi);
    const teeth = .42 * Math.sin((t * 944 + .1) * twoPi) + .32 * Math.sin((t * 968 + .6) * twoPi) + .20 * Math.sin((t * 1888 + .3) * twoPi) + .10 * Math.sin(t * 2904 * twoPi);
    data[i] = Math.tanh((low + teeth * (.84 + .16 * Math.sin(t * 7 * twoPi)) + noise * .012) * .9) * .6;
  }
  return buffer;
}

/** Boost let go: a hiss that flutters as the blades stall. */
export function dump(context: BaseAudioContext): AudioBuffer {
  const rate = context.sampleRate, inv = 1 / rate, len = Math.floor(rate * .55);
  const buffer = context.createBuffer(1, len, rate), data = buffer.getChannelData(0);
  let seed = 29, low = 0, band = 0;
  for (let i = 0; i < len; i++) {
    seed = nextSeed(seed);
    const t = i * inv, noise = randOf(seed) * 2 - 1;
    const f = .20 + .52 * Math.exp(-t * 8);
    low += f * band;
    band += f * (noise - low - .9 * band);
    const s = Math.sin(t * (34 - 14 * t) * Math.PI * 2);
    const att = t * 220 < 1 ? t * 220 : 1;
    data[i] = band * (1 - .55 * (s > 0 ? s : 0)) * att * Math.exp(-t * 7.5) * .7;
  }
  return buffer;
}

const CRACKLE_AT = [.03, .085, .16, .21, .31, .45] as const;
const CRACKLE_SIZE = [1, .55, .8, .36, .5, .24] as const;

/** Fuel going off in a hot exhaust: a ragged run of pops, each its own size. */
export function crackle(context: BaseAudioContext): AudioBuffer {
  const rate = context.sampleRate, inv = 1 / rate, len = Math.floor(rate * .7);
  const buffer = context.createBuffer(1, len, rate), data = buffer.getChannelData(0);
  let seed = 29, dull = 0;
  for (let i = 0; i < len; i++) {
    seed = nextSeed(seed);
    const t = i * inv, noise = randOf(seed) * 2 - 1;
    dull += (noise - dull) * .30;
    let out = 0;
    for (let k = 0; k < 6; k++) {
      const at = CRACKLE_AT[k]!;
      if (t > at) out += CRACKLE_SIZE[k]! * (dull * 2.1 * Math.exp((at - t) * 95) + Math.sin((t - at) * 92 * Math.PI * 2) * Math.exp((at - t) * 44));
    }
    data[i] = Math.tanh(out * 1.3) * .8;
  }
  return buffer;
}

/** A struck bell with a short tail. Played faster it climbs the scale. */
export function chime(context: BaseAudioContext): AudioBuffer {
  const rate = context.sampleRate, inv = 1 / rate, len = Math.floor(rate * .7);
  const buffer = context.createBuffer(1, len, rate), data = buffer.getChannelData(0);
  const twoPi = Math.PI * 2;
  for (let i = 0; i < len; i++) {
    const t = i * inv;
    const att = t * 500 < 1 ? t * 500 : 1;
    data[i] = (Math.sin(t * 587.33 * twoPi) + .45 * Math.sin(t * 587.33 * 2.004 * twoPi) * Math.exp(-t * 9) + .16 * Math.sin(t * 587.33 * 5.4 * twoPi) * Math.exp(-t * 26))
      * att * Math.exp(-t * 6.5) * .5;
  }
  return buffer;
}
