import { vi } from 'vitest';

const clock = { now: 0 };

class Param {
  private start: number;
  private events: { at: number; to: number; over: number }[] = [];
  constructor(start: number) { this.start = start; }
  get value(): number { return this.at(clock.now); }
  set value(to: number) { this.start = to; this.events = []; }
  at(t: number): number {
    return this.events.reduce((from, { at, to, over }, i) => {
      if (at > t) return from;
      const end = Math.min(t, this.events[i + 1]?.at ?? t);
      return over ? to + (from - to) * Math.exp(-(end - at) / over) : to;
    }, this.start);
  }
  setTargetAtTime(to: number, at: number, over: number): void {
    while (this.events[1] && this.events[1].at <= clock.now) {
      const start = this.at(this.events[1].at);
      this.events.shift();
      this.start = start;
    }
    this.events = [...this.events.filter((e) => e.at !== at), { at, to, over }].sort((a, b) => a.at - b.at);
  }
  cancelScheduledValues(from: number): void { this.events = this.events.filter((e) => e.at < from); }
  setValueAtTime(to: number, at: number): void { this.setTargetAtTime(to, at, 0); }
  linearRampToValueAtTime(to: number, at: number): void { this.setTargetAtTime(to, at, 0); }
  exponentialRampToValueAtTime(to: number, at: number): void { this.setTargetAtTime(to, at, 0); }
}

const PARAMS = ['gain', 'frequency', 'playbackRate', 'pan', 'delayTime', 'Q'] as const;
type Options = Partial<Record<(typeof PARAMS)[number], number>> & { buffer?: Buffer };
interface Buffer { stem?: string; readonly sampleRate: number; readonly length: number; readonly numberOfChannels: number; getChannelData(): Float32Array }

class Node {
  readonly to: (Node | Param)[] = [];
  readonly gain: Param;
  readonly frequency: Param;
  readonly buffer?: Buffer;
  constructor(readonly context: Context, options: Options = {}) {
    for (const name of PARAMS) Object.assign(this, { [name]: new Param(options[name] ?? (name === 'gain' ? 1 : 0)) });
    this.gain = (this as unknown as Record<string, Param>).gain!;
    this.frequency = (this as unknown as Record<string, Param>).frequency!;
    this.buffer = options.buffer;
  }
  connect<T extends Node | Param>(to: T): T {
    this.to.push(to);
    return to;
  }
  start(): void { this.context.started.push(this); }
  loudness(t: number): number {
    const own = this instanceof Gain ? (this as Node).gain.at(t) : 1;
    return this === this.context.destination ? 1 : own * this.to.reduce((sum, to) => sum + (to instanceof Node ? to.loudness(t) : 0), 0);
  }
}
class Gain extends Node {}
class Filter extends Node {}
class Plain extends Node {}

const buffer = (length: number, stem?: string): Buffer => {
  const data = new Float32Array(length);
  return { stem, length, sampleRate: 8000, numberOfChannels: 1, getChannelData: () => data };
};

class Context {
  static last: Context;
  readonly sampleRate = 8000;
  readonly started: Node[] = [];
  readonly destination: Node;
  state = 'running';
  constructor() {
    this.destination = new Plain(this);
    Context.last = this;
  }
  get currentTime(): number { return clock.now; }
  createBuffer(_channels: number, length: number): Buffer { return buffer(length); }
  decodeAudioData(bytes: ArrayBuffer): Promise<Buffer> { return Promise.resolve(buffer(16000, new TextDecoder().decode(bytes))); }
}

export function plugIn() {
  clock.now = 0;
  vi.stubGlobal('fetch', (url: string) => Promise.resolve(url.includes('/radio/')
    ? new Response(null, { status: 404 }) : new Response(/([a-z_]+)\.mp3$/.exec(url)![1]!)));
  vi.stubGlobal('AudioContext', Context);
  vi.stubGlobal('GainNode', Gain);
  vi.stubGlobal('BiquadFilterNode', Filter);
  for (const name of ['DynamicsCompressorNode', 'ConvolverNode', 'DelayNode', 'OscillatorNode', 'AudioBufferSourceNode', 'StereoPannerNode']) vi.stubGlobal(name, class extends Plain {});
  const loop = (stem: string) => Context.last.started.find((node) => node.buffer?.stem === stem)!;
  return {
    wait: (seconds: number) => { clock.now += seconds; },
    loop: (stem: string, later = 0) => loop(stem).loudness(clock.now + later),
    shots: (act: () => void) => {
      const before = Context.last.started.length;
      act();
      return Context.last.started.slice(before).map((node) => ({ stem: node.buffer?.stem ?? 'made', loudness: node.loudness(clock.now) }));
    },
    through: (node: unknown) => ({ loudness: (node as Node).loudness(clock.now), to: (node as Node).to }),
  };
}
