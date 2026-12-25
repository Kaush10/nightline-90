import type { CarId } from '../sim/cars';
import type { Windshield } from '../sim/storm';
import type { SimEvent } from '../sim/sim';
import { stalkClick, tunnelEcho } from './effects';
import { synthesise } from './fallback';
import { doppler, ENGINES, makeLevels, mixLevels, passSound, type MixInput, type PassSound } from './levels';
import stems from './stems.json';

export type StemName = keyof typeof stems;
const NAMES = Object.keys(stems) as StemName[];
/** Evens out the recordings, from their measured loudness. */
const TRIM: Record<StemName, number> = {
  engine_low: 0.30, engine_mid: 0.25, engine_high: 0.21, rain_outside: 0.42, rain_cabin: 1.6, tyre_hiss: 0.19, wiper: 0.6, pass_car_a: 0.62, pass_car_b: 0.7,
  pass_semi: 0.7, scrape: 0.26, bump: 0.7, wreck: 0.8, surge: 0.36, jet: 0.42, train: 0.2, thunder: 0.6, pulse: 0.3,
};
const FADE = 0.12;

/** Fold a loop's tail over its head, so encoder padding never clicks at the seam. */
export function seamless(context: BaseAudioContext, source: AudioBuffer, overlap = 0.25): AudioBuffer {
  const rate = source.sampleRate, skip = Math.floor(rate * 0.06), fade = Math.floor(rate * overlap);
  const length = source.length - skip * 2 - fade;
  if (length <= fade) return source;
  const out = context.createBuffer(source.numberOfChannels, length, rate);
  for (let c = 0; c < source.numberOfChannels; c++) {
    const from = source.getChannelData(c), to = out.getChannelData(c);
    to.set(from.subarray(skip, skip + length));
    for (let i = 0; i < fade; i++) {
      const x = ((i / fade) * Math.PI) / 2;
      to[i] = from[skip + i]! * Math.sin(x) + from[skip + length + i]! * Math.cos(x);
    }
  }
  return out;
}

/** Bytes of one recording, or null when it is missing or the connection drops part way. */
export const loadStem = (url: string): Promise<ArrayBuffer | null> => fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);

interface Loop { readonly source: AudioBufferSourceNode; readonly gain: GainNode }

/** Everything heard. Silent until `unlock` runs inside a click or key press, as browsers require. */
export class Mixer {
  /** Stems that fell back to synthesis. */
  readonly missing: StemName[] = [];
  private context: AudioContext | null = null;
  private readonly files = new Map<StemName, Promise<ArrayBuffer | null>>();
  private readonly buffers = new Map<StemName, AudioBuffer>();
  private readonly loops = new Map<StemName, Loop>();
  private readonly levels = makeLevels();
  private master!: GainNode;
  private musicBus!: GainNode;
  private outside!: BiquadFilterNode;
  private echo!: GainNode;
  private intake!: BiquadFilterNode;
  private glassRain!: GainNode;
  private blade!: GainNode;
  private storm!: GainNode;
  private thunder!: GainNode;
  private click!: AudioBuffer;
  private readonly far = new Map<'train' | 'jet', { gain: GainNode; pan: StereoPannerNode }>();
  private volume = 0.8;
  private music = 0.6;
  private boosted = false;
  private underpass = false;
  private jetWait = 0;
  private lastMix = -1;
  private wiperPhase = 0;
  private pass = 0;

  constructor(base: string) {
    // Bytes can load before the first click. Decoding needs the audio context, so it waits.
    for (const name of NAMES) {
      this.files.set(name, loadStem(`${base}audio/${name}.mp3`));
    }
  }

  get running(): boolean {
    return this.context?.state === 'running';
  }

  setVolume(volume: number, music: number): void {
    this.volume = volume;
    this.music = music;
    if (!this.context) return;
    this.master.gain.setTargetAtTime(volume * volume * 1.2, this.context.currentTime, 0.05);
    this.musicBus.gain.setTargetAtTime(music * music * TRIM.pulse, this.context.currentTime, 0.1);
  }

  /** Start audio. Safe to call again: later calls only resume a suspended context. */
  async unlock(): Promise<void> {
    if (this.context) {
      // Always asked for: a suspend still in flight reports itself as running.
      await this.context.resume();
      return;
    }
    let context: AudioContext;
    try {
      context = new AudioContext({ latencyHint: 'interactive' });
    } catch {
      return; // No audio device. The game is fully playable in silence.
    }
    this.context = context;
    const limiter = new DynamicsCompressorNode(context, { threshold: -9, knee: 8, ratio: 9, attack: 0.003, release: 0.18 });
    this.master = new GainNode(context, { gain: 0 });
    this.musicBus = new GainNode(context, { gain: 0 });
    this.outside = new BiquadFilterNode(context, { type: 'lowpass', frequency: 20000, Q: 0.4 });
    this.outside.connect(this.master);
    this.echo = new GainNode(context, { gain: 0 });
    const reflections = new ConvolverNode(context, { buffer: tunnelEcho(context) });
    this.outside.connect(this.echo).connect(reflections).connect(this.master);
    // A short, bright return from the low deck precedes the diffuse tail.
    this.echo.connect(new DelayNode(context, { delayTime: .031 }))
      .connect(new GainNode(context, { gain: .32 })).connect(this.master);
    this.intake = new BiquadFilterNode(context, { type: 'peaking', Q: 1.4, gain: 3 });
    this.intake.connect(this.outside);
    this.blade = new GainNode(context, { gain: 0 });
    this.blade.connect(this.master);
    this.glassRain = new GainNode(context, { gain: 0 });
    this.glassRain.connect(this.master);
    // Keep the direct clap and both diffuse returns behind the same
    // gate, including the tail of a strike just before the portal.
    this.thunder = new GainNode(context);
    this.storm = new GainNode(context);
    this.thunder.connect(this.storm).connect(this.master);
    const roll = new BiquadFilterNode(context, { type: 'lowpass', frequency: 680 });
    this.thunder.connect(roll);
    roll.connect(new DelayNode(context, { delayTime: .31 })).connect(new GainNode(context, { gain: .43 })).connect(this.storm);
    roll.connect(new DelayNode(context, { delayTime: .76 })).connect(new GainNode(context, { gain: .24 })).connect(this.storm);
    this.click = stalkClick(context);
    this.musicBus.connect(this.master);
    this.master.connect(limiter).connect(context.destination);
    await Promise.all(NAMES.map(async (name) => {
      const bytes = await this.files.get(name)!;
      let buffer: AudioBuffer | null = null;
      try {
        buffer = bytes && (await context.decodeAudioData(bytes));
      } catch {
        buffer = null;
      }
      if (!buffer) {
        this.missing.push(name);
        buffer = synthesise(name, context);
      }
      this.buffers.set(name, stems[name].loop ? seamless(context, buffer) : buffer);
    }));
    this.files.clear();
    for (const name of ['engine_low', 'engine_mid', 'engine_high'] as const) this.startLoop(name, this.intake);
    for (const name of ['tyre_hiss', 'rain_outside', 'scrape'] as const) this.startLoop(name, this.outside);
    // Split the sharp impacts off the exterior recording above the muffled roof bed.
    const taps = new BiquadFilterNode(context, { type: 'highpass', frequency: 2700 });
    this.loops.get('rain_outside')!.source.connect(taps).connect(this.glassRain);
    this.startLoop('rain_cabin', this.master);
    this.startLoop('pulse', this.musicBus).gain.gain.value = 1;
    const pan = new StereoPannerNode(context);
    pan.connect(this.outside);
    this.far.set('train', { gain: this.startLoop('train', pan).gain, pan });
    this.setVolume(this.volume, this.music);
  }

  /** Follow the game. Called once per frame. */
  update(input: MixInput, train: { distance: number; pan: number }, jet: { distance: number; pan: number }, car: CarId, glass: Windshield, dt: number): void {
    const { context } = this;
    if (!context || !this.loops.size) return;
    const now = context.currentTime, m = mixLevels(input, this.levels, car, glass.spray);
    // The shortest continuous glide takes 35 ms. Schedule targets on the audio
    // clock without queuing the same transition several times per physics tick.
    if (now - this.lastMix >= 1 / 120) {
      this.lastMix = now;
      const sky = (1 - input.tunnel) * (1 - .52 * input.cabin);
      if (this.storm.gain.value !== sky) this.storm.gain.value = sky;
      this.intake.frequency.setTargetAtTime(ENGINES[car].hz * (.53 + input.rpm), now, .048);
      this.intake.gain.setTargetAtTime(1 + 4 * input.throttle + 2 * input.tunnel, now, .06);
      this.glassRain.gain.setTargetAtTime(m.windshield * .48, now, .048);
      this.loops.get('rain_cabin')!.source.playbackRate.setTargetAtTime(.86 + .19 * input.rain + .001 * input.speed, now, .2);
      this.glide('engine_low', m.engine_low, now);
      this.glide('engine_mid', m.engine_mid, now);
      this.glide('engine_high', m.engine_high, now);
      this.glide('rain_outside', m.rain_outside, now);
      this.glide('rain_cabin', m.rain_cabin, now);
      this.glide('tyre_hiss', m.tyre_hiss, now);
      this.glide('scrape', m.scrape, now);
      this.loops.get('engine_low')!.source.playbackRate.setTargetAtTime(m.rateLow, now, 0.04);
      this.loops.get('engine_mid')!.source.playbackRate.setTargetAtTime(m.rateMid, now, 0.04);
      this.loops.get('engine_high')!.source.playbackRate.setTargetAtTime(m.rateHigh, now, 0.04);
      this.outside.frequency.setTargetAtTime(m.outsideCutoff, now, 0.08);
      this.echo.gain.setTargetAtTime(m.echo, now, m.rush > 0 ? .035 : FADE);
      this.glide('train', Math.min(1, 18 / Math.max(train.distance, 12)) * (train.distance < 260 ? 1 : 0), now);
      this.far.get('train')!.pan.pan.setTargetAtTime(train.pan, now, 0.1);
    }
    if (!this.underpass && m.rush > .18) {
      this.play('pass_car_a', .32 * input.speed / 95, 0, 1.45 + .005 * input.speed);
      this.underpass = true;
    }
    if (!m.rush) this.underpass = false;

    this.jetWait -= dt;
    if (jet.distance < 420 && this.jetWait <= 0) {
      this.jetWait = 12;
      this.play('jet', 0.9, jet.pan * 0.5, 1);
    }
    if (input.boosting && !this.boosted) this.play('surge', 0.8, 0, 1);
    this.boosted = input.boosting;
    const stroke = glass.phase;
    const phase = input.cabin < .5 || stroke === 0 ? 0 : stroke < .5 ? 1 : 2;
    if (phase !== this.wiperPhase) {
      this.blade.gain.setTargetAtTime(phase ? 1 : 0, now, .014);
      if (phase) {
        const rate = .88 + .5 * glass.rate;
        this.play('wiper', .36 + .15 * m.windshield, phase === 1 ? -.18 : .12, rate, this.blade);
      } else if (input.cabin && this.wiperPhase === 2) {
        this.sound(this.click, .16, -.2, .66, this.master);
      }
      this.wiperPhase = phase;
    }
  }

  private truck(sound: PassSound, speed: number): void {
    const { context } = this, buffer = this.buffers.get('pass_semi');
    if (!context || !buffer) return;
    const now = context.currentTime, span = .24 + 7 / speed;
    const source = new AudioBufferSourceNode(context, { buffer });
    const pan = new StereoPannerNode(context, { pan: sound.pan });
    const gain = new GainNode(context, { gain: 0 });
    source.connect(gain).connect(pan).connect(this.outside);
    gain.gain.linearRampToValueAtTime(sound.gain * TRIM.pass_semi, now + .09);
    source.playbackRate.setValueAtTime(sound.rate * doppler(speed), now);
    source.playbackRate.exponentialRampToValueAtTime(sound.rate * doppler(-speed), now + span);
    pan.pan.linearRampToValueAtTime(sound.pan * .47, now + span);
    // The recorded rush peaks at .95 s. Start near it as the cab passes the listener.
    source.start(now, .68);
  }

  event(e: SimEvent): void {
    switch (e.kind) {
      case 'pass': {
        const sound = passSound(e.clearance, e.closing, e.side, e.heavy, (this.pass = (this.pass + 0.618) % 1));
        if (sound && e.heavy) return this.truck(sound, Math.abs(e.closing));
        if (sound) this.play(sound.stem, sound.gain, sound.pan, sound.rate);
        return;
      }
      case 'bump': return this.play('bump', 0.4 + e.force * 0.6, e.side * 0.6, 0.9 + e.force * 0.2);
      case 'barrel': return this.play('bump', 0.7, 0, 1.35);
      case 'wreck': return this.play('wreck', 1, 0, 1);
      case 'thunder': return this.play('thunder', .6, 0, .95, this.thunder);
      case 'needle': return this.play('surge', .46, 0, 1.65);
      case 'slipstream': return this.play('pass_car_a', .22, 0, 1.24);
      case 'near-miss': case 'tier': case 'flyover': case 'route': return;
      case 'flash': return this.sound(this.click, 0.5, 0, 1, this.master);
    }
    const _exhaustive: never = e;
    return _exhaustive;
  }

  private glide(name: StemName, level: number, now: number): void {
    this.loops.get(name)!.gain.gain.setTargetAtTime(level * TRIM[name], now, name === 'tyre_hiss' ? .045 : FADE);
  }

  /** Hush everything, for the pause menu and hidden tabs. */
  async suspend(): Promise<void> {
    await this.context?.suspend();
  }

  private startLoop(name: StemName, to: AudioNode): Loop {
    const context = this.context!;
    const source = new AudioBufferSourceNode(context, { buffer: this.buffers.get(name)!, loop: true });
    const gain = new GainNode(context, { gain: 0 });
    source.connect(gain).connect(to);
    source.start();
    const loop = { source, gain };
    this.loops.set(name, loop);
    return loop;
  }

  private play(name: StemName, level: number, pan: number, rate: number, to: AudioNode = this.outside): void {
    const buffer = this.buffers.get(name);
    if (buffer) this.sound(buffer, level * TRIM[name], pan, rate, to);
  }

  private sound(buffer: AudioBuffer, gain: number, pan: number, rate: number, to: AudioNode): void {
    if (!this.context) return;
    const source = new AudioBufferSourceNode(this.context, { buffer, playbackRate: rate });
    source.connect(new GainNode(this.context, { gain })).connect(new StereoPannerNode(this.context, { pan })).connect(to);
    source.start();
  }
}
