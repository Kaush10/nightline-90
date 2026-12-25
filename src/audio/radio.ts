import { RATE, SCORES, type SynthId, type Tape } from './synth';

/** One thing the station can play: a recording to stream, or a score to work out here. */
export interface Track {
  readonly id: string;
  readonly title: string;
  readonly artist: string;
  readonly source: { readonly file: string } | { readonly synth: SynthId };
  /** Times round before the next track. A full-length song plays once. */
  readonly loops: number;
}
export interface Station { readonly name: string; readonly tracks: readonly Track[] }

/** What the station plays when its manifest cannot be read. */
const FALLBACK: Station = {
  name: '90.1 All Night Radio',
  tracks: (['sodium-vapor', 'lower-wacker', 'toll-plaza', 'lake-effect'] as const).map((id) => ({
    id, title: id.split('-').map((word) => word[0]!.toUpperCase() + word.slice(1)).join(' '), artist: 'Night Dispatch', source: { synth: id }, loops: 4,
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
    const loops = Number.isInteger(entry.loops) && (entry.loops as number) > 0 ? entry.loops as number : 'synth' in source ? 4 : 1;
    tracks.push({ id, title, artist: text(entry.artist) ? entry.artist : '', source, loops });
  }
  return tracks.length ? { name: text(raw.station) ? raw.station : FALLBACK.name, tracks } : FALLBACK;
}

interface Deck { readonly gain: GainNode; pause(paused: boolean): void; stop(): void }

/** Seconds one track takes to give way to the next. */
const CROSSFADE = 2.2;

function composeAway(id: SynthId): Promise<Tape> {
  const worker = new Worker(new URL('./radio.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Tape>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<Tape>) => resolve(data);
    worker.onerror = (e) => reject(new Error(e.message));
    worker.postMessage(id);
  }).finally(() => worker.terminate());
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
  /** Rises with every request, so a slow load that has been overtaken is dropped. */
  private request = 0;
  private held = false;
  private readonly broken = new Set<string>();
  readonly ready: Promise<void>;

  constructor(private readonly base: string, wanted: string | null) {
    this.ready = fetch(`${base}manifest.json`).then((r) => (r.ok ? r.json() as Promise<unknown> : null)).catch(() => null).then((raw) => {
      this.station = parseStation(raw);
      this.index = Math.max(0, this.station.tracks.findIndex((t) => t.id === wanted));
      this.changed();
    });
  }

  get track(): Track { return this.station.tracks[this.index]!; }
  /** Sound is coming out, or will once the track has loaded. */
  get playing(): boolean { return this.on && !!this.context; }

  /** Plug into the speakers and start, once the browser allows sound. */
  async connect(context: AudioContext, out: AudioNode): Promise<void> {
    this.context = context;
    this.out = out;
    await this.ready;
    if (this.on) await this.tune(this.index);
  }

  /** Move along the dial, skipping recordings that would not play. */
  step(way: 1 | -1): Promise<void> {
    const { tracks } = this.station;
    let to = this.index;
    do to = (to + way + tracks.length) % tracks.length; while (this.broken.has(tracks[to]!.id) && to !== this.index);
    return this.play(to);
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
      this.request++;
      this.fade(undefined);
      this.changed();
    }
  }

  /** Hold a streamed recording still while the whole mix is suspended. */
  hold(held: boolean): void {
    this.held = held;
    this.deck?.pause(held);
  }

  private async tune(index: number): Promise<void> {
    this.index = index;
    this.changed();
    const { context } = this, { track } = this, request = ++this.request;
    if (!context) return;
    try {
      const deck = 'file' in track.source ? await this.stream(context, track, track.source.file) : await this.synthesise(context, track, track.source.synth);
      if (request !== this.request) return deck.stop();
      this.fade(deck);
    } catch {
      // A recording that is missing or will not decode is passed over for the rest of the night.
      this.broken.add(track.id);
      if (request === this.request && this.broken.size < this.station.tracks.length) await this.step(1);
    }
  }

  private fade(next: Deck | undefined): void {
    const { deck: old, context } = this, now = context?.currentTime ?? 0;
    this.deck = next;
    if (next) {
      next.gain.connect(this.out!);
      next.gain.gain.setValueCurveAtTime(RISE, now, old ? CROSSFADE : .8);
      next.pause(this.held);
    }
    if (!old) return;
    old.gain.gain.cancelScheduledValues(now);
    old.gain.gain.setTargetAtTime(0, now, CROSSFADE / 5);
    setTimeout(() => old.stop(), CROSSFADE * 1000);
  }

  /** Called by a deck that is running out. */
  private finish(request: number): void {
    if (request === this.request) void this.step(1);
  }

  private async stream(context: AudioContext, track: Track, file: string): Promise<Deck> {
    const audio = new Audio(this.base + file), gain = new GainNode(context, { gain: 0 }), request = this.request;
    let rounds = track.loops;
    audio.loop = rounds > 1;
    let last = 0;
    audio.addEventListener('timeupdate', () => {
      if (audio.currentTime < last) rounds--;
      last = audio.currentTime;
      if (rounds <= 1 && audio.duration - audio.currentTime < CROSSFADE) this.finish(request);
    });
    context.createMediaElementSource(audio).connect(gain);
    await audio.play();
    return {
      gain,
      pause: (paused) => void (paused ? audio.pause() : audio.play().catch(() => {})),
      stop: () => {
        audio.pause();
        audio.removeAttribute('src');
        gain.disconnect();
      },
    };
  }

  private async synthesise(context: AudioContext, track: Track, id: SynthId): Promise<Deck> {
    const request = this.request, { left, right } = await composeAway(id);
    const buffer = new AudioBuffer({ length: left.length, numberOfChannels: 2, sampleRate: RATE });
    buffer.copyToChannel(left as Float32Array<ArrayBuffer>, 0);
    buffer.copyToChannel(right as Float32Array<ArrayBuffer>, 1);
    const gain = new GainNode(context, { gain: 0 }), source = new AudioBufferSourceNode(context, { buffer, loop: true });
    source.connect(gain);
    source.start();
    const end = context.currentTime + buffer.duration * track.loops - CROSSFADE;
    // The audio clock stops with the mix, so check against it and not the wall clock.
    const clock = setInterval(() => {
      if (context.currentTime >= end) this.finish(request);
    }, 1000);
    return { gain, pause: () => {}, stop: () => {
      clearInterval(clock);
      source.stop();
      gain.disconnect();
    } };
  }
}
/** Equal power, so the sum holds steady while two tracks cross. */
const RISE = Float32Array.from({ length: 33 }, (_, i) => Math.sin((i / 32) * Math.PI / 2));
