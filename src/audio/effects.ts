import { rng } from '../sim/rng';

/** Sounds that are quicker to work out than to download. */

/** The high-beam stalk: a sharp tick as the contact closes and a duller one as it springs back. */
export function stalkClick(context: BaseAudioContext): AudioBuffer {
  const rate = context.sampleRate, buffer = context.createBuffer(1, Math.floor(rate * 0.12), rate), data = buffer.getChannelData(0), random = rng(3);
  for (const [at, hz, level] of [[0, 3100, 0.9], [0.062, 1900, 0.6]] as const) {
    for (let i = Math.floor(at * rate), t = 0; i < data.length; i++, t += 1 / rate) {
      data[i]! += level * (Math.sin(t * hz * Math.PI * 2) * 0.6 + (random() * 2 - 1) * 0.5) * Math.exp(-t * 420) + level * 0.35 * Math.sin(t * 240 * Math.PI * 2) * Math.exp(-t * 110);
    }
  }
  return buffer;
}

/** Seconds for a sound to die away between the walls of the tunnel. */
const RING = 2.4;

/** What a clap in the tunnel sounds like: slaps off the walls and roof, then a tail that loses its top end first. */
export function tunnelEcho(context: BaseAudioContext): AudioBuffer {
  const rate = context.sampleRate, buffer = context.createBuffer(2, Math.floor(rate * RING), rate);
  for (let ear = 0; ear < 2; ear++) {
    const data = buffer.getChannelData(ear), random = rng(17 + ear);
    let dull = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / rate, noise = random() * 2 - 1;
      dull += (noise - dull) * (0.05 + 0.5 * Math.exp(-t * 3.2));
      data[i] = dull * Math.exp((-6.9 * t) / RING) * Math.min(1, t / 0.03) * 0.5;
    }
    for (let slap = 1; slap <= 9; slap++) data[Math.floor(rate * (0.011 * slap + 0.007 * random()))]! += (slap % 2 ? 0.8 : -0.8) * Math.exp(-slap * 0.32);
  }
  return buffer;
}

const tone = (context: BaseAudioContext, seconds: number, voice: (t: number, noise: number) => number): AudioBuffer => {
  const rate = context.sampleRate, buffer = context.createBuffer(1, Math.floor(rate * seconds), rate), data = buffer.getChannelData(0), random = rng(29);
  for (let i = 0; i < data.length; i++) data[i] = voice(i / rate, random() * 2 - 1);
  return buffer;
};

/** Door skin on door skin: a bright, ragged ring with none of the weight of a crash. */
export function graze(context: BaseAudioContext): AudioBuffer {
  let held = 0;
  return tone(context, .42, (t, noise) => {
    held += (noise - held) * .34;
    let ring = 0;
    for (let k = 0; k < 6; k++) ring += Math.sin(t * Math.PI * 2 * [1730, 2390, 3170, 4210, 5480, 6930][k]! * (1 - .05 * t)) / (1.4 + k * .4);
    const chatter = .55 + .45 * Math.sin(t * Math.PI * 2 * (96 - 70 * t)) * Math.sin(t * Math.PI * 2 * 37);
    return Math.tanh(((noise - held) * .75 + ring * .3) * chatter * 1.6) * Math.min(1, t * 900) * Math.exp(-t * 11) * .8;
  });
}

/** Air snapped shut between two mirrors. */
export function whip(context: BaseAudioContext): AudioBuffer {
  let low = 0, band = 0;
  return tone(context, .34, (t, noise) => {
    const f = .08 + .62 * Math.exp(-(((t - .10) / .07) ** 2));
    low += f * band;
    band += f * (noise - low - .5 * band);
    return band * Math.min(1, t / .05) * Math.exp(-Math.max(0, t - .10) * 15) * .5;
  });
}

/** A blade of air: the slot between two cars shuts, the pitch falls straight through it, and the pressure thumps the door. */
export function slice(context: BaseAudioContext): AudioBuffer {
  let low = 0, band = 0, phase = 0;
  return tone(context, .46, (t, noise) => {
    const open = Math.exp(-(((t - .045) / .035) ** 2)), f = .06 + .84 * Math.exp(-t * 17);
    low += f * band;
    band += f * (noise - low - .32 * band);
    phase += (46 + 110 * Math.exp(-t * 26)) / context.sampleRate;
    const thump = Math.sin(phase * Math.PI * 2) * Math.exp(-t * 11) * Math.min(1, t * 160);
    return Math.tanh(band * (open + .5 * Math.exp(-t * 13)) * Math.min(1, t * 220) * .8 + thump * .72) * .72;
  });
}

/** One second of whistle that loops without a seam, for a turbo or a set of straight-cut gears. */
export const whistle = (context: BaseAudioContext): AudioBuffer => tone(context, 1, (t) =>
  (Math.sin(t * 2100 * Math.PI * 2) + .34 * Math.sin(t * 4200 * Math.PI * 2 + 1) + .22 * Math.sin(t * 2107 * Math.PI * 2)) * (.86 + .14 * Math.sin(t * 9 * Math.PI * 2)) * .5);

/** One second of electric drive that loops without a seam: a hum from each of two motors a shade apart, and the teeth of their gears singing above it. */
export const motor = (context: BaseAudioContext): AudioBuffer => tone(context, 1, (t, noise) => {
  const hum = (hz: number, turn = 0) => Math.sin((t * hz + turn) * Math.PI * 2);
  const low = .50 * hum(118) + .34 * hum(236, .2) + .20 * hum(121, .5);
  const teeth = .42 * hum(944, .1) + .32 * hum(968, .6) + .20 * hum(1888, .3) + .10 * hum(2904);
  return Math.tanh((low + teeth * (.84 + .16 * hum(7)) + noise * .012) * .9) * .6;
});

/** Boost let go: a hiss that flutters as the blades stall. */
export function dump(context: BaseAudioContext): AudioBuffer {
  let low = 0, band = 0;
  return tone(context, .55, (t, noise) => {
    const f = .20 + .52 * Math.exp(-t * 8);
    low += f * band;
    band += f * (noise - low - .9 * band);
    return band * (1 - .55 * Math.max(0, Math.sin(t * (34 - 14 * t) * Math.PI * 2))) * Math.min(1, t * 220) * Math.exp(-t * 7.5) * .7;
  });
}

/** Fuel going off in a hot exhaust: a ragged run of pops, each its own size. */
export function crackle(context: BaseAudioContext): AudioBuffer {
  const pops = [[.03, 1], [.085, .55], [.16, .8], [.21, .36], [.31, .5], [.45, .24]] as const;
  let dull = 0;
  return tone(context, .7, (t, noise) => {
    dull += (noise - dull) * .30;
    let out = 0;
    for (const [at, size] of pops) if (t > at) out += size * (dull * 2.1 * Math.exp((at - t) * 95) + Math.sin((t - at) * 92 * Math.PI * 2) * Math.exp((at - t) * 44));
    return Math.tanh(out * 1.3) * .8;
  });
}

/** A struck bell with a short tail. Played faster it climbs the scale. */
export const chime = (context: BaseAudioContext): AudioBuffer => tone(context, .7, (t) =>
  (Math.sin(t * 587.33 * Math.PI * 2) + .45 * Math.sin(t * 587.33 * 2.004 * Math.PI * 2) * Math.exp(-t * 9) + .16 * Math.sin(t * 587.33 * 5.4 * Math.PI * 2) * Math.exp(-t * 26))
  * Math.min(1, t * 500) * Math.exp(-t * 6.5) * .5);
