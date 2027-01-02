import type { CarId } from '../sim/cars';
import type { Windshield } from '../sim/storm';
import type { SimEvent } from '../sim/sim';
import { chime, crackle, dump, graze, motor, slice, stalkClick, tunnelEcho, whip, whistle } from './effects';
import { synthesise } from './fallback';
import { doppler, ENGINES, type LevelsData, makeLevels, MI, type MixData, type MixInput, mixLevels, ML, passSound, type PassSound } from './levels';
import { Radio } from './radio';
import stems from './stems.json';

export type StemName = keyof typeof stems;
const NAMES = Object.keys(stems) as StemName[];
/** Evens out the recordings, from their measured loudness. */
const TRIM: Record<StemName, number> = {
  engine_low: 0.30, engine_mid: 0.25, engine_high: 0.21, rain_outside: 0.42, rain_cabin: 1.6, tyre_hiss: 0.19, wiper: 0.6, pass_car_a: 0.62, pass_car_b: 0.7,
  pass_semi: 0.7, scrape: 0.26, bump: 0.7, wreck: 0.8, surge: 0.36, jet: 0.42, train: 0.2, thunder: 0.6,
};
/** The radio against the road at full music volume. */
const RADIO = .62;

const FADE = 0.12;

/** Fold a loop's tail over its head in place, returning loop bounds so encoder padding never clicks without duplicating the buffer. */
export function seamless(source: AudioBuffer, overlap = 0.25): { readonly start: number; readonly end: number } | null {
  const rate = source.sampleRate, skip = Math.floor(rate * 0.06), fade = Math.floor(rate * overlap);
  const length = source.length - skip * 2 - fade;
  if (length <= fade) return null;
  const step = (Math.PI / 2) / fade;
  for (let c = 0; c < source.numberOfChannels; c++) {
    const data = source.getChannelData(c);
    for (let i = 0; i < fade; i++) {
      const x = i * step;
      data[skip + i] = data[skip + i]! * Math.sin(x) + data[skip + length + i]! * Math.cos(x);
    }
  }
  return { start: skip / rate, end: (skip + length) / rate };
}

/** Bytes of one recording, or null when it is missing or the connection drops part way. */
export const loadStem = (url: string, signal?: AbortSignal): Promise<ArrayBuffer | null> => fetch(url, { signal }).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);

interface Scene { readonly world: number; readonly air: number; readonly traffic: boolean; readonly bay: number; readonly radio: number; readonly tone: number }
const SHUT = { world: 0, air: 400, traffic: false, bay: 0 } as const;
const ROAD = { world: 1, air: 24000, traffic: true, bay: 0 } as const;
const SCENES = {
  menu: { world: .3, air: 1400, traffic: false, bay: 0, radio: .9, tone: 18000 },
  radio: { ...SHUT, radio: 1, tone: 18000 },
  garage: { ...SHUT, bay: .7, radio: .45, tone: 3200 },
  career: { ...SHUT, radio: .6, tone: 2400 },
  settings: { ...SHUT, radio: .75, tone: 3200 },
  results: { ...SHUT, radio: .75, tone: 5000 },
  paused: { ...SHUT, radio: .5, tone: 850 },
  drive: { ...ROAD, radio: 1, tone: 18000 },
  wreck: { ...ROAD, radio: .32, tone: 620 },
} as const satisfies Record<string, Scene>;
export type MixScene = keyof typeof SCENES;
/** Rates that walk a bell up a pentatonic scale, one link of the chain at a time. */
const CLIMB = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24].map((n) => 2 ** (n / 12));

export type UiSound = 'press' | 'road' | 'buy' | 'star' | 'level' | 'deny';

interface Loop { readonly source: AudioBufferSourceNode; readonly gain: GainNode }

/** Everything heard. Silent until `unlock` runs inside a click or key press, as browsers require. */
export class Mixer {
  /** Stems that fell back to synthesis. */
  readonly missing: StemName[] = [];
  private context: AudioContext | null = null;
  private readonly files = new Map<StemName, Promise<ArrayBuffer | null>>();
  private readonly buffers = new Map<StemName, AudioBuffer>();
  private readonly loopBounds = new Map<StemName, { readonly start: number; readonly end: number }>();
  private readonly loops = new Map<StemName, Loop>();
  private readonly levels = makeLevels();
  private master!: GainNode;
  private world!: GainNode;
  private air!: BiquadFilterNode;
  private drivetrain!: GainNode;
  private bay!: GainNode;
  private fx!: GainNode;
  private musicBus!: GainNode;
  /** Between the radio and its volume: ducked and dulled when something else needs the ear. */
  private duck!: GainNode;
  private tone!: BiquadFilterNode;
  private scene: MixScene = 'menu';
  private outside!: BiquadFilterNode;
  private echo!: GainNode;
  private intake!: BiquadFilterNode;
  /** All of the engine, beating at idle with whatever `beat` lets through. */
  private exhaust!: GainNode;
  private beat!: GainNode;
  private cam!: OscillatorNode;
  private whine!: Loop;
  private motor!: Loop;
  private glassRain!: GainNode;
  private blade!: GainNode;
  private storm!: GainNode;
  private thunder!: GainNode;
  private click!: AudioBuffer;
  private graze!: AudioBuffer;
  private whip!: AudioBuffer;
  private slice!: AudioBuffer;
  private chime!: AudioBuffer;
  private dump!: AudioBuffer;
  private crackle!: AudioBuffer;
  private loopEngineLow!: Loop;
  private loopEngineMid!: Loop;
  private loopEngineHigh!: Loop;
  private loopRainOutside!: Loop;
  private loopRainCabin!: Loop;
  private loopTyreHiss!: Loop;
  private loopScrape!: Loop;
  private loopTrain!: Loop;
  private trainPan!: StereoPannerNode;
  private volume = 0.8;
  private muted = false;
  private music = 0.6;
  private effects = 1;
  private boosted = false;
  private underpass = false;
  /** Unboxed per-frame scalars: 0=jetWait, 1=lastMix, 2=load, 3=lifted, 4=pass. */
  private readonly f = new Float64Array([0, -1, 0, 0, 0]);
  private readonly sent = new Float64Array(27).fill(NaN);
  private wiperPhase = 0;
  /** The engine heard last. */
  private car: CarId = 'gt90';
  private revving = false;
  private resumeId = 0;
  readonly radio: Radio;

  constructor(private readonly base: string, track: string | null, private readonly signal: AbortSignal) {
    this.radio = new Radio(`${base}audio/radio/`, track, signal);
    signal.addEventListener('abort', () => {
      this.resumeId++;
      void this.context?.close();
      this.context = null;
      this.sent.fill(NaN);
      this.loops.clear();
      this.buffers.clear();
    });
  }

  load(): void {
    if (this.context || this.files.size) return;
    for (const name of NAMES) this.files.set(name, loadStem(`${this.base}audio/${name}.mp3`, this.signal));
  }

  get running(): boolean {
    return this.context?.state === 'running';
  }

  setVolume(volume: number, music: number, effects: number): void {
    this.volume = volume;
    this.music = music;
    this.effects = effects;
    if (!this.context) return;
    this.master.gain.setTargetAtTime(this.muted ? 0 : volume * volume * 1.2, this.context.currentTime, 0.05);
    this.musicBus.gain.setTargetAtTime(music * music * RADIO, this.context.currentTime, 0.1);
    this.fx.gain.setTargetAtTime(effects * effects, this.context.currentTime, 0.05);
  }

  mute(on: boolean): void {
    this.muted = on;
    this.setVolume(this.volume, this.music, this.effects);
  }

  /** Rebalance the road and the radio for a new scene. */
  setScene(scene: MixScene): void {
    if (this.scene === scene) return;
    this.scene = scene;
    this.applyScene();
  }

  private applyScene(): void {
    if (!this.context) return;
    const { scene } = this;
    const { world, air, radio, tone } = SCENES[scene], now = this.context.currentTime, over = scene === 'wreck' ? .05 : .22;
    this.world.gain.setTargetAtTime(world, now, over);
    this.air.frequency.setTargetAtTime(Math.min(air, this.context.sampleRate / 2), now, over);
    this.duck.gain.cancelScheduledValues(now);
    this.duck.gain.setTargetAtTime(radio, now, over);
    this.tone.frequency.setTargetAtTime(tone, now, over);
  }

  /** Start audio. Safe to call again: later calls only resume a suspended context. */
  async unlock(): Promise<void> {
    if (this.signal.aborted) return;
    if (this.context) {
      const id = ++this.resumeId;
      // A suspend still in flight reports itself as running. A browser can
      // also refuse a resume until the next gesture.
      try {
        await this.context.resume();
        if (id === this.resumeId) this.radio.hold(false);
      } catch {
        if (id === this.resumeId) this.radio.hold(true);
      }
      return;
    }
    let context: AudioContext;
    try {
      context = new AudioContext({ latencyHint: 'interactive' });
    } catch {
      return; // No audio device. The game is fully playable in silence.
    }
    this.load();
    this.context = context;
    this.sent.fill(NaN);
    const limiter = new DynamicsCompressorNode(context, { threshold: -9, knee: 8, ratio: 9, attack: 0.003, release: 0.18 });
    this.master = new GainNode(context, { gain: 0 });
    this.world = new GainNode(context, { gain: 1 });
    this.air = new BiquadFilterNode(context, { type: 'lowpass', frequency: context.sampleRate / 2, Q: .4 });
    this.fx = new GainNode(context, { gain: 1 });
    this.bay = new GainNode(context, { gain: 0 });
    this.drivetrain = new GainNode(context, { gain: 1 });
    this.musicBus = new GainNode(context, { gain: 0 });
    this.duck = new GainNode(context, { gain: 1 });
    this.tone = new BiquadFilterNode(context, { type: 'lowpass', frequency: 18000, Q: .4 });
    this.outside = new BiquadFilterNode(context, { type: 'lowpass', frequency: 20000, Q: 0.4 });
    this.outside.connect(this.world);
    this.drivetrain.connect(this.outside);
    this.drivetrain.connect(this.bay).connect(this.fx);
    this.echo = new GainNode(context, { gain: 0 });
    const reflections = new ConvolverNode(context, { buffer: tunnelEcho(context) });
    this.outside.connect(this.echo).connect(reflections).connect(this.world);
    // A short, bright return from the low deck precedes the diffuse tail.
    this.echo.connect(new DelayNode(context, { delayTime: .031 }))
      .connect(new GainNode(context, { gain: .32 })).connect(this.world);
    this.intake = new BiquadFilterNode(context, { type: 'peaking', Q: 1.4, gain: 3 });
    this.intake.connect(this.drivetrain);
    this.exhaust = new GainNode(context, { gain: 1 });
    this.exhaust.connect(this.intake);
    this.beat = new GainNode(context, { gain: 0 });
    this.beat.connect(this.exhaust.gain);
    this.cam = new OscillatorNode(context, { frequency: 6 });
    this.cam.connect(this.beat);
    this.cam.start();
    this.blade = new GainNode(context, { gain: 0 });
    this.blade.connect(this.world);
    this.glassRain = new GainNode(context, { gain: 0 });
    this.glassRain.connect(this.world);
    // Keep the direct clap and both diffuse returns behind the same
    // gate, including the tail of a strike just before the portal.
    this.thunder = new GainNode(context);
    this.storm = new GainNode(context);
    this.thunder.connect(this.storm).connect(this.world);
    const roll = new BiquadFilterNode(context, { type: 'lowpass', frequency: 680 });
    this.thunder.connect(roll);
    roll.connect(new DelayNode(context, { delayTime: .31 })).connect(new GainNode(context, { gain: .43 })).connect(this.storm);
    roll.connect(new DelayNode(context, { delayTime: .76 })).connect(new GainNode(context, { gain: .24 })).connect(this.storm);
    this.click = stalkClick(context);
    this.graze = graze(context);
    this.whip = whip(context);
    this.slice = slice(context);
    this.chime = chime(context);
    this.dump = dump(context);
    this.crackle = crackle(context);
    this.whine = this.loop(whistle(context), this.drivetrain);
    this.motor = this.loop(motor(context), this.intake);
    this.world.connect(this.air).connect(this.fx).connect(this.master);
    this.tone.connect(this.duck).connect(this.musicBus).connect(this.master);
    this.applyScene();
    this.setVolume(this.volume, this.music, this.effects);
    this.radio.hold(context.state !== 'running');
    if (this.radio.held) void this.wake();
    void this.radio.connect(context, this.tone);
    // Leave nearly 4 dB after the compressor for what outruns it: impacts, crossfades and needles in a row.
    this.master.connect(limiter).connect(new GainNode(context, { gain: .65 })).connect(context.destination);
    await Promise.all(NAMES.map(async (name) => {
      const bytes = await this.files.get(name)!;
      let buffer: AudioBuffer | null = null;
      try {
        buffer = bytes && (await context.decodeAudioData(bytes));
      } catch {
        buffer = null;
      }
      if (this.signal.aborted) return;
      if (!buffer) {
        this.missing.push(name);
        buffer = synthesise(name, context);
      }
      if (stems[name].loop) {
        const bounds = seamless(buffer);
        if (bounds) this.loopBounds.set(name, bounds);
      }
      this.buffers.set(name, buffer);
    }));
    this.files.clear();
    if (this.signal.aborted) return;
    this.loopEngineLow = this.startLoop('engine_low', this.exhaust);
    this.loopEngineMid = this.startLoop('engine_mid', this.exhaust);
    this.loopEngineHigh = this.startLoop('engine_high', this.exhaust);
    this.loopTyreHiss = this.startLoop('tyre_hiss', this.outside);
    this.loopRainOutside = this.startLoop('rain_outside', this.outside);
    this.loopScrape = this.startLoop('scrape', this.outside);
    // Split the sharp impacts off the exterior recording above the muffled roof bed.
    const taps = new BiquadFilterNode(context, { type: 'highpass', frequency: 2700 });
    this.loopRainOutside.source.connect(taps).connect(this.glassRain);
    this.loopRainCabin = this.startLoop('rain_cabin', this.world);
    const pan = this.trainPan = new StereoPannerNode(context);
    pan.connect(this.outside);
    this.loopTrain = this.startLoop('train', pan);
  }

  /** Follow the game. Called once per frame. */
  update(input: MixInput | MixData, train: Float64Array | { distance: number; pan: number }, jet: Float64Array | { distance: number; pan: number }, car: CarId, glass: Windshield, dt: number): void {
    const { context, f } = this;
    if (!context || !this.loops.size) return;
    const now = context.currentTime, { traffic, bay } = SCENES[this.scene];
    mixLevels(input, this.levels, car, glass.spray);
    const mf = (this.levels as LevelsData).f, inf = 'f' in input ? input.f : null;
    const rush = mf[ML.Rush]!, overhead = rush > .18;
    const throttle = inf ? inf[MI.Throttle]! : input.throttle;
    if (context.state !== 'running' || this.scene === 'paused') {
      f[2] = throttle;
      this.boosted = input.boosting;
      this.underpass = overhead;
      return;
    }
    const rev = inf ? inf[MI.Rev]! : input.rev, rpm = inf ? inf[MI.Rpm]! : input.rpm;
    const speed = inf ? inf[MI.Speed]! : input.speed, cabin = inf ? inf[MI.Cabin]! : input.cabin;
    if (now - f[1]! >= 1 / 120) {
      f[1] = now;
      const sent = this.sent, tunnel = inf ? inf[MI.Tunnel]! : input.tunnel, rain = inf ? inf[MI.Rain]! : input.rain;
      const sky = (1 - tunnel) * (1 - .52 * cabin);
      if (sent[0] !== sky) { sent[0] = sky; this.storm.gain.value = sky; }
      const rev2 = rev * 2;
      let v = bay * (rev2 < 1 ? rev2 : 1);
      if (sent[26] !== v) { sent[26] = v; this.bay.gain.setTargetAtTime(v, now, .05); }
      v = ENGINES[car].hz * (.53 + rpm);
      if (sent[1] !== v) { sent[1] = v; this.intake.frequency.setTargetAtTime(v, now, .048); }
      v = 1 + 4 * throttle + 2 * tunnel;
      if (sent[2] !== v) { sent[2] = v; this.intake.gain.setTargetAtTime(v, now, .06); }
      v = mf[ML.Windshield]! * .48;
      if (sent[3] !== v) { sent[3] = v; this.glassRain.gain.setTargetAtTime(v, now, .048); }
      v = .86 + .19 * rain + .001 * speed;
      if (sent[4] !== v) { sent[4] = v; this.loopRainCabin.source.playbackRate.setTargetAtTime(v, now, .2); }
      v = mf[ML.EngineLow]! * TRIM.engine_low;
      if (sent[5] !== v) { sent[5] = v; this.loopEngineLow.gain.gain.setTargetAtTime(v, now, FADE); }
      v = mf[ML.EngineMid]! * TRIM.engine_mid;
      if (sent[6] !== v) { sent[6] = v; this.loopEngineMid.gain.gain.setTargetAtTime(v, now, FADE); }
      v = mf[ML.EngineHigh]! * TRIM.engine_high;
      if (sent[7] !== v) { sent[7] = v; this.loopEngineHigh.gain.gain.setTargetAtTime(v, now, FADE); }
      v = mf[ML.RainOutside]! * TRIM.rain_outside;
      if (sent[8] !== v) { sent[8] = v; this.loopRainOutside.gain.gain.setTargetAtTime(v, now, FADE); }
      v = mf[ML.RainCabin]! * TRIM.rain_cabin;
      if (sent[9] !== v) { sent[9] = v; this.loopRainCabin.gain.gain.setTargetAtTime(v, now, FADE); }
      v = mf[ML.TyreHiss]! * TRIM.tyre_hiss;
      if (sent[10] !== v) { sent[10] = v; this.loopTyreHiss.gain.gain.setTargetAtTime(v, now, .045); }
      v = mf[ML.Scrape]! * TRIM.scrape;
      if (sent[11] !== v) { sent[11] = v; this.loopScrape.gain.gain.setTargetAtTime(v, now, FADE); }
      v = mf[ML.Lope]!;
      if (sent[12] !== v) { sent[12] = v; this.beat.gain.setTargetAtTime(v, now, .05); }
      v = mf[ML.LopeHz]!;
      if (sent[13] !== v) { sent[13] = v; this.cam.frequency.setTargetAtTime(v, now, .05); }
      v = mf[ML.Whine]! * .05;
      if (sent[14] !== v) { sent[14] = v; this.whine.gain.gain.setTargetAtTime(v, now, .22); }
      v = mf[ML.RateWhine]!;
      if (sent[15] !== v) { sent[15] = v; this.whine.source.playbackRate.setTargetAtTime(v, now, .18); }
      v = mf[ML.Motor]! * .23;
      if (sent[16] !== v) { sent[16] = v; this.motor.gain.gain.setTargetAtTime(v, now, .06); }
      v = mf[ML.RateMotor]!;
      if (sent[17] !== v) { sent[17] = v; this.motor.source.playbackRate.setTargetAtTime(v, now, .05); }
      v = mf[ML.RateLow]!;
      if (sent[18] !== v) { sent[18] = v; this.loopEngineLow.source.playbackRate.setTargetAtTime(v, now, 0.04); }
      v = mf[ML.RateMid]!;
      if (sent[19] !== v) { sent[19] = v; this.loopEngineMid.source.playbackRate.setTargetAtTime(v, now, 0.04); }
      v = mf[ML.RateHigh]!;
      if (sent[20] !== v) { sent[20] = v; this.loopEngineHigh.source.playbackRate.setTargetAtTime(v, now, 0.04); }
      v = mf[ML.OutsideCutoff]!;
      if (sent[21] !== v) { sent[21] = v; this.outside.frequency.setTargetAtTime(v, now, 0.08); }
      v = mf[ML.Echo]!;
      const echoTc = rush > 0 ? .035 : FADE;
      if (sent[22] !== v || sent[25] !== echoTc) { sent[22] = v; sent[25] = echoTc; this.echo.gain.setTargetAtTime(v, now, echoTc); }
      const tDist = train instanceof Float64Array ? train[0]! : train.distance;
      let trainLevel = 0;
      if (tDist < 260) {
        const ratio = 18 / (tDist > 12 ? tDist : 12);
        trainLevel = ratio < 1 ? ratio : 1;
      }
      v = trainLevel * TRIM.train;
      if (sent[23] !== v) { sent[23] = v; this.loopTrain.gain.gain.setTargetAtTime(v, now, FADE); }
      v = train instanceof Float64Array ? train[1]! : train.pan;
      if (sent[24] !== v) { sent[24] = v; this.trainPan.pan.setTargetAtTime(v, now, 0.1); }
    }
    const revving = rev > 0;
    if (car === this.car && revving === this.revving && f[2]! > .6 && throttle < .2 && rpm > .5 && now - f[3]! > .5) {
      f[3] = now;
      const engine = ENGINES[car], presence = inf ? inf[MI.Presence]! : input.presence;
      this.sound(this.crackle, .15 * engine.crackle * presence, 0, .82 + .3 * engine.pitch * rpm, this.exhaust);
      if (engine.whine === 'turbo') this.sound(this.dump, .20 * engine.shrill * presence, 0, .9 + .3 * rpm, this.drivetrain);
    }
    f[2] = throttle;
    this.car = car;
    this.revving = revving;
    if (!this.underpass && overhead) {
      if (traffic) this.play('pass_car_a', .32 * speed / 95, 0, 1.45 + .005 * speed);
      this.underpass = true;
    }
    if (!rush) this.underpass = false;

    const jetWait = f[0] = f[0]! - dt;
    const jDist = jet instanceof Float64Array ? jet[0]! : jet.distance;
    if (traffic && jDist < 420 && jetWait <= 0) {
      f[0] = 12;
      this.play('jet', 0.9, (jet instanceof Float64Array ? jet[1]! : jet.pan) * 0.5, 1);
    }
    if (input.boosting && !this.boosted) this.play('surge', 0.8, 0, 1);
    this.boosted = input.boosting;
    const stroke = glass.phase;
    const phase = cabin < .5 || stroke === 0 ? 0 : stroke < .5 ? 1 : 2;
    if (phase !== this.wiperPhase) {
      this.blade.gain.setTargetAtTime(phase ? 1 : 0, now, .014);
      if (phase) {
        const rate = .88 + .5 * glass.rate;
        this.play('wiper', .36 + .15 * mf[ML.Windshield]!, phase === 1 ? -.18 : .12, rate, this.blade);
      } else if (cabin && this.wiperPhase === 2) {
        this.sound(this.click, .16, -.2, .66, this.world);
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
    const { world, traffic } = SCENES[this.scene];
    if (!this.running || !world || (!traffic && e.kind !== 'thunder')) return;
    switch (e.kind) {
      case 'pass': {
        const seed = this.f[4] = (this.f[4]! + 0.618) % 1;
        const sound = passSound(e.clearance, e.closing, e.side, e.heavy, seed);
        if (sound && e.heavy) return this.truck(sound, Math.abs(e.closing));
        if (sound) this.play(sound.stem, sound.gain, sound.pan, sound.rate);
        return;
      }
      case 'bump': {
        // Skin on skin rings. The harder it lands, the more of the crunch comes through underneath.
        const pan = e.side * .7;
        this.sound(this.graze, .34 + .3 * e.force, pan, (e.against === 'car' ? 1.06 : .82) - .16 * e.force, this.outside);
        this.play('bump', .18 + e.force * .82, pan * .8, 1.12 - e.force * .24);
        if (e.force > .35) this.dip(.45);
        return;
      }
      case 'crunch':
        this.sound(this.graze, .16 + .26 * e.force, e.side * .6, .74, this.outside);
        return this.play('bump', .3 + .6 * e.force, e.side * .5, .84 - .14 * e.force);
      case 'barrel': return this.play('bump', 0.7, 0, 1.35);
      case 'wreck': return this.play('wreck', 1, 0, 1);
      case 'near-miss': {
        // Each grade adds a layer: air, then a blade of it, then a chord. The bell climbs with the chain.
        const step = CLIMB[Math.min(e.combo - 1, CLIMB.length - 1)]!, pan = e.side * .85;
        if (e.grade === 'razor') {
          this.sound(this.slice, .62, pan, 1, this.outside);
          this.sound(this.whip, .5, pan, 1.34, this.outside);
          this.sound(this.chime, .085, e.side * .3, step, this.world);
          this.sound(this.chime, .06, e.side * .3, step * 1.5, this.world);
          return this.dip(.62);
        }
        const close = e.grade === 'close';
        this.sound(this.whip, close ? .62 : .48, pan, close ? 1.12 : .96, this.outside);
        if (close) this.sound(this.slice, .24, pan, 1.3, this.outside);
        return this.sound(this.chime, close ? .075 : .055, e.side * .3, step, this.world);
      }
      case 'thunder': return e.far ? this.play('thunder', .32, 0, .66, this.thunder) : this.play('thunder', .6, 0, .95, this.thunder);
      case 'wave':
        // A thump against the wall, then the whole weight of it coming down.
        this.sound(this.whip, .4, .6, .5, this.outside);
        return this.play('pass_semi', .55, .55, .62);
      case 'needle':
        // Both doors at once, a hair apart.
        this.sound(this.slice, .5, -.9, .92, this.outside);
        this.sound(this.slice, .5, .9, 1.04, this.outside);
        this.play('surge', .46, 0, 1.65);
        this.dip(.55);
        return this.peal([0, 4, 7, 12], .1);
      case 'slipstream': return this.play('pass_car_a', .22, 0, 1.24);
      case 'tier': case 'flyover': case 'route': return;
      case 'challenge':
        // The stalk going three times, and two notes that ask a question.
        this.sound(this.click, .5, 0, .9, this.world);
        return this.peal([0, 5], .1);
      case 'duel':
        this.play('surge', .5, 0, 1.3);
        this.dip(.55);
        return this.peal([0, 7, 12], .12);
      case 'overtake': return this.peal([7, 12], .08);
      case 'beaten':
        this.play('surge', .46, 0, 1.65);
        this.dip(.5);
        return this.peal([0, 4, 7, 12, 16], .14);
      case 'lost': return this.peal([7, 3, 0], .08);
      case 'flash':
        // The stalk pulled, and pulled again.
        this.sound(this.click, .5, 0, 1, this.world);
        return this.sound(this.click, .42, 0, .8, this.world, .23);
      case 'clear-lane': return this.peal([4, 11], .1);
      case 'trap':
        // The shutter, the flash going off, and two bells.
        this.sound(this.click, .6, 0, 1.9, this.world);
        this.sound(this.click, .5, 0, 1.4, this.world, .07);
        this.sound(this.whip, .34, 0, 1.7, this.outside);
        this.dip(.62);
        return this.peal([7, 12], .12);
    }
    const _exhaustive: never = e;
    return _exhaustive;
  }

  /** Placing the car at the start of a run is not a throttle lift. */
  resetThrottle(): void {
    this.f[2] = 0;
  }

  /** Drop the radio for a beat under something loud. */
  private dip(to: number): void {
    const now = this.context?.currentTime;
    if (now === undefined || !this.duck) return;
    this.duck.gain.setTargetAtTime(to, now, .02);
    this.duck.gain.setTargetAtTime(SCENES[this.scene].radio, now + .28, .3);
  }

  /** Bells one after another, `steps` semitones up. */
  private peal(steps: readonly number[], gain: number, to: AudioNode = this.fx): void {
    const { context } = this;
    if (!context) return;
    steps.forEach((n, i) => {
      const source = new AudioBufferSourceNode(context, { buffer: this.chime, playbackRate: 2 ** (n / 12) });
      source.connect(new GainNode(context, { gain })).connect(to);
      source.start(context.currentTime + i * .075);
    });
  }

  /** Sounds of the menus. */
  ui(sound: UiSound): void {
    if (!this.running) return;
    switch (sound) {
      case 'press': return this.sound(this.click, .2, 0, 1.5, this.master);
      case 'deny': return this.sound(this.click, .4, 0, .5, this.master);
      case 'road': return this.sound(this.whip, .5, 0, .96, this.fx);
      case 'buy': return this.peal([0, 7, 12, 16], .16, this.master);
      case 'star': return this.peal([7, 14], .17, this.master);
      case 'level': return this.peal([0, 4, 7, 12, 16, 19], .16, this.master);
    }
    const _exhaustive: never = sound;
    return _exhaustive;
  }

  /** Pick up again when the tab comes back, if sound had ever started. */
  async wake(): Promise<void> {
    if (this.context) await this.unlock();
  }

  /** Stop everything, for hidden tabs. */
  async suspend(): Promise<void> {
    this.resumeId++;
    this.radio.hold(true);
    await this.context?.suspend();
  }

  private startLoop(name: StemName, to: AudioNode): Loop {
    const loop = this.loop(this.buffers.get(name)!, to, this.loopBounds.get(name));
    this.loops.set(name, loop);
    return loop;
  }

  /** Something that never stops, silent for now. */
  private loop(buffer: AudioBuffer, to: AudioNode, bounds?: { readonly start: number; readonly end: number }): Loop {
    const context = this.context!;
    const source = new AudioBufferSourceNode(context, {
      buffer, loop: true, loopStart: bounds?.start ?? 0, loopEnd: bounds?.end ?? 0,
    });
    const gain = new GainNode(context, { gain: 0 });
    source.connect(gain).connect(to);
    source.start(0, bounds?.start ?? 0);
    return { source, gain };
  }

  private play(name: StemName, level: number, pan: number, rate: number, to: AudioNode = this.outside): void {
    const buffer = this.buffers.get(name);
    if (buffer) this.sound(buffer, level * TRIM[name], pan, rate, to);
  }

  private sound(buffer: AudioBuffer, gain: number, pan: number, rate: number, to: AudioNode, delay = 0): void {
    if (!this.context) return;
    const source = new AudioBufferSourceNode(this.context, { buffer, playbackRate: rate });
    source.connect(new GainNode(this.context, { gain })).connect(new StereoPannerNode(this.context, { pan })).connect(to);
    source.start(this.context.currentTime + delay);
  }
}
