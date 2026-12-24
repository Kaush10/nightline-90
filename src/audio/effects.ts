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
