import { SCORES, type SynthId } from './scores';
import { RATE, type Tape } from './synth';

/** One thing the station can play: a recording to stream, or a score to work out here. */
export interface Track {
  readonly id: string;
  readonly title: string;
  readonly artist: string;
  readonly source: { readonly file: string } | { readonly synth: SynthId };
  /** Times round before the next track. A full-length song plays once. */
  readonly loops: number;
  /** Optional attenuation for a louder recording, in decibels. */
  readonly trimDb?: number;
}
export interface Station { readonly name: string; readonly tracks: readonly Track[] }

/** What the station plays when its manifest cannot be read. */
const FALLBACK: Station = {
  name: '90.1 All Night Radio',
  tracks: (Object.keys(SCORES) as SynthId[]).map((id) => ({
    id, title: id.split('-').map((word) => word[0]!.toUpperCase() + word.slice(1)).join(' '), artist: 'Night Dispatch', source: { synth: id }, loops: 3,
  })),
};

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const text = (x: unknown): x is string => typeof x === 'string' && x.length > 0;

/** Read the manifest. People edit it by hand, so an entry that makes no sense is left out and the rest still play. */
export function parseStation(raw: unknown): Station {
  if (!isRecord(raw) || !Array.isArray(raw.tracks)) return FALLBACK;
  const tracks: Track[] = [];
  for (const entry of raw.tracks as unknown[]) {
    if (!isRecord(entry) || !text(entry.id) || !text(entry.title) || tracks.some((t) => t.id === entry.id)) continue;
    const { id, title, file, synth } = entry;
    const source = text(file) ? { file } : text(synth) && Object.hasOwn(SCORES, synth) ? { synth: synth as SynthId } : null;
    if (!source) continue;
    const loops = Number.isInteger(entry.loops) && (entry.loops as number) > 0 ? entry.loops as number : 'synth' in source ? 3 : 1;
    const trimDb = typeof entry.trimDb === 'number' && entry.trimDb < 0 ? entry.trimDb : undefined;
    tracks.push({ id, title, trimDb, artist: text(entry.artist) ? entry.artist : '', source, loops });
  }
  return tracks.length ? { name: text(raw.station) ? raw.station : FALLBACK.name, tracks } : FALLBACK;
}

interface Deck {
  readonly gain: GainNode;
  pause(paused: boolean): void;
  stop(): void;
}

/** Seconds one track takes to give way to the next. */
const CROSSFADE = 2.2;

function composeAway(id: SynthId, signal: AbortSignal): Promise<Tape> {
  const worker = new Worker(new URL('./radio.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Tape>((resolve, reject) => {
    signal.onabort = () => reject(signal.reason);
    worker.onmessage = ({ data }: MessageEvent<Tape>) => resolve(data);
    worker.onerror = (e) => reject(new Error(e.message));
    worker.onmessageerror = () => reject(new Error('The track could not be transferred'));
    worker.postMessage(id);
  }).finally(() => {
    signal.onabort = null;
    worker.terminate();
  });
}

/** The car's radio. Loads one track at a time and crossfades into it. */
export class Radio {
  station: Station = FALLBACK;
  index = 0;
  on = true;
  /** Called when the track, the station or the power changes. */
  changed: () => void = () => {};
  private context?: AudioContext;
  private out?: AudioNode;
  private deck?: Deck;
  private readonly fading = new Map<Deck, number>();
  private request?: AbortController;
  private retire?: number;
  held = false;
  private readonly broken = new Set<string>();
  readonly ready: Promise<void>;

  constructor(private readonly base: string, wanted: string | null, private readonly signal: AbortSignal) {
    this.ready = fetch(`${base}manifest.json`, { signal }).then((r) => (r.ok ? r.json() as Promise<unknown> : null)).catch(() => null).then((raw) => {
      if (signal.aborted) return;
      this.station = parseStation(raw);
      this.index = Math.max(0, this.station.tracks.findIndex((t) => t.id === wanted));
      this.changed();
    });
    signal.addEventListener('abort', () => {
      this.request?.abort();
      this.deck?.stop();
      this.stopFades();
      this.deck = this.context = this.out = undefined;
    });
  }

  get track(): Track { return this.station.tracks[this.index]!; }
  /** Sound is coming out, or will once the track has loaded. */
  get playing(): boolean { return this.on && !!this.context; }

  /** Plug into the speakers and start, once the browser allows sound. */
  async connect(context: AudioContext, out: AudioNode): Promise<void> {
    await this.ready;
    if (this.signal.aborted) return;
    this.context = context;
    this.out = out;
    if (this.on) await this.tune(this.index);
  }

  /** Move along the dial, skipping recordings that would not play. */
  async step(way: 1 | -1): Promise<void> {
    this.on = true;
    await this.ready;
    if (!this.on || this.signal.aborted) return;
    const { tracks } = this.station;
    let to = this.index;
    do to = (to + way + tracks.length) % tracks.length; while (this.broken.has(tracks[to]!.id) && to !== this.index);
    return this.tune(to);
  }

  play(index: number): Promise<void> {
    this.on = true;
    return this.tune(index);
  }

  /** Switch the radio on or off. */
  power(on: boolean): void {
    if (on) void this.play(this.index);
    else {
      this.on = false;
      this.request?.abort();
      this.fade(undefined);
      this.changed();
    }
  }

  /** Hold a streamed recording still while the whole mix is suspended. */
  hold(held: boolean): void {
    if (this.held === held) return;
    this.held = held;
    this.deck?.pause(held);
    if (held) this.stopFades();
  }

  private stopFades(): void {
    clearInterval(this.retire);
    this.retire = undefined;
    for (const deck of this.fading.keys()) deck.stop();
    this.fading.clear();
  }

  private async tune(index: number): Promise<void> {
    this.index = index;
    this.changed();
    const { context, track } = this;
    if (!context) return;
    const switching = this.request !== undefined;
    this.request?.abort();
    this.request = new AbortController();
    const { signal } = this.request;
    // Update the dial immediately. Let a burst of skips settle before opening
    // a stream or spending a full track's worth of work on the next score.
    if (switching) {
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 150);
        signal.onabort = () => { clearTimeout(timer); resolve(); };
      });
      signal.onabort = null;
      if (signal.aborted) return;
    }
    try {
      const deck = 'file' in track.source ? await this.stream(context, track, track.source.file, signal) : await this.synthesise(context, track, track.source.synth, signal);
      if (signal.aborted) return deck.stop();
      this.fade(deck);
      this.broken.delete(track.id);
    } catch {
      if (!signal.aborted) return this.failed(track);
    }
  }

  private async failed(track: Track): Promise<void> {
    this.broken.add(track.id);
    if (this.broken.size < this.station.tracks.length) await this.step(1);
    else this.power(false);
  }

  /** Fade the whole outgoing mix, including any unfinished fade from another skip. */
  private fade(next: Deck | undefined): void {
    if (!this.context) return;
    const { deck, fading, context } = this, now = context.currentTime;
    const duration = fading.size ? .18 : deck ? CROSSFADE : .8;
    if (deck) fading.set(deck, now + duration);
    this.deck = next;
    // The audio clock cannot retire a superseded track while suspended.
    if (this.held || context.state !== 'running') this.stopFades();
    // Repeated skips can shorten an outgoing tail, never extend it.
    for (const [old, end] of fading) {
      const until = Math.min(end, now + duration);
      fading.set(old, until);
      if (until > now) ramp(old.gain.gain, now, until - now, 0);
    }
    if (fading.size && this.retire === undefined) {
      this.retire = window.setInterval(() => {
        for (const [old, end] of fading) {
          if (context.currentTime < end) continue;
          old.stop();
          fading.delete(old);
        }
        if (!fading.size) this.stopFades();
      }, 100);
    }
    if (next) {
      next.gain.connect(this.out!);
      ramp(next.gain.gain, now, duration, 10 ** ((this.track.trimDb ?? 0) / 20));
      if (this.held) next.pause(true);
    }
  }

  private async stream(context: AudioContext, track: Track, file: string, signal: AbortSignal): Promise<Deck> {
    const audio = new Audio(this.base + file), gain = new GainNode(context, { gain: 0 });
    const source = context.createMediaElementSource(audio);
    let rounds = track.loops, last = 0;
    audio.loop = rounds > 1;
    audio.ontimeupdate = () => {
      if (audio.currentTime < last) rounds--;
      last = audio.currentTime;
      if (!signal.aborted && rounds <= 1 && audio.duration - last < CROSSFADE) void this.step(1);
    };
    source.connect(gain);
    const stop = () => {
      audio.ontimeupdate = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      source.disconnect();
      gain.disconnect();
    };
    const play = () => audio.play().catch((error: unknown) => {
      if (!signal.aborted && error instanceof DOMException && error.name === 'NotAllowedError') return this.hold(true);
      throw error;
    });
    signal.addEventListener('abort', stop);
    try {
      await play();
      audio.addEventListener('error', () => void this.failed(track), { signal, once: true });
    } catch (error) {
      if (!signal.aborted) stop();
      throw error;
    } finally {
      signal.removeEventListener('abort', stop);
    }
    return { gain, pause: (paused) => void (paused ? audio.pause() : play().catch(() => {})), stop };
  }

  private async synthesise(context: AudioContext, track: Track, id: SynthId, signal: AbortSignal): Promise<Deck> {
    const { left, right } = await composeAway(id, signal);
    signal.throwIfAborted();
    const buffer = new AudioBuffer({ length: left.length, numberOfChannels: 2, sampleRate: RATE });
    buffer.copyToChannel(left as Float32Array<ArrayBuffer>, 0);
    buffer.copyToChannel(right as Float32Array<ArrayBuffer>, 1);
    const gain = new GainNode(context, { gain: 0 }), source = new AudioBufferSourceNode(context, { buffer, loop: true });
    source.connect(gain);
    source.start();
    const end = context.currentTime + buffer.duration * track.loops - CROSSFADE;
    // The audio clock stops with the mix, so check against it and not the wall clock.
    const clock = setInterval(() => {
      if (!signal.aborted && context.currentTime >= end) void this.step(1);
    }, 1000);
    return { gain, pause: () => {}, stop: () => {
      clearInterval(clock);
      source.stop();
      source.disconnect();
      gain.disconnect();
    } };
  }
}

/** Complementary sine and cosine ramps. A skip can interrupt them at the current gain. */
function ramp(gain: AudioParam, now: number, duration: number, to: number): void {
  const from = gain.value;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(from, now);
  for (let i = 1; i <= 32; i++) {
    const phase = i * Math.PI / 64;
    gain.linearRampToValueAtTime(to ? to * Math.sin(phase) : from * Math.cos(phase), now + duration * i / 32);
  }
}
