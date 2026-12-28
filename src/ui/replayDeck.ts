import { REPLAY_NAMES, REPLAY_VIEWS, type ReplayView } from '../render/cameraRig';
import type { Director } from '../render/director';
import { type Moment, moments } from '../sim/replay';
import type { SimEvent } from '../sim/sim';
import { clockText, element, h, Readout, speedText } from './dom';
import type { Action } from './input';

/** The bar moves this many times a second. */
const TICKS = 30;
/** How each thing worth finding is marked on the bar. */
const MARKS: Partial<Record<SimEvent['kind'], string>> = { 'near-miss': 'miss', needle: 'needle', overtake: 'duel', beaten: 'duel', trap: 'needle', 'clear-lane': 'miss', bump: 'hit', wreck: 'wreck' };

/** Seconds of road before a moment, to see it coming. */
const RUN_UP = 1.2;

function momentText(moment: Moment, metric: boolean): string {
  switch (moment.kind) {
    case 'trap': return `Trap ${speedText(moment.mph, metric)}`;
    case 'razor': return moment.passes > 1 ? `Razor ×${moment.passes}` : 'Razor';
    case 'needle': return 'Needle';
    case 'beaten': return 'Rival beaten';
    case 'overtake': return 'Overtake';
    case 'wreck': return 'Wreck';
  }
}

/** The controls of the replay: the moments worth finding, a bar to scrub, how fast it runs and where it is seen from. */
export class ReplayDeck {
  private readonly bar = element<HTMLInputElement>('#replay-bar');
  private readonly marks = element('#replay-marks');
  private readonly time = new Readout(element('#replay-at'));
  private readonly total = new Readout(element('#replay-length'));
  private readonly play = element('#replay-play');
  private readonly jumps = element('#replay-moments');
  private readonly half = element<HTMLInputElement>('#replay-speed [value=half]');
  private readonly full = element<HTMLInputElement>('#replay-speed [value=full]');
  private readonly views = {} as Record<ReplayView, HTMLInputElement>;
  /** What the controls say now. Each is touched only when the replay has moved on from it. */
  private shown = -1;
  private playing: boolean | null = null;
  private slowed: boolean | null = null;
  private view: ReplayView | null = null;
  /** A drag stops the clip, and lets it go again if it was running. */
  private dragging = false;
  private resume = false;
  private levels: string[] = [];
  /** What the clock says at each tenth of a second. */
  private times: string[] = [];

  constructor(private readonly replay: Director, act: (action: Action) => void) {
    const { bar } = this;
    bar.addEventListener('input', () => {
      if (!this.dragging) this.resume = replay.playing;
      this.dragging = true;
      replay.play(false);
      replay.seek(bar.valueAsNumber);
    });
    bar.addEventListener('change', () => {
      this.dragging = false;
      if (this.resume && replay.at < replay.length) replay.play(true);
    });
    const on = (selector: string, action: Action) => element(selector).addEventListener('click', () => act(action));
    on('#replay-play', 'confirm');
    on('#replay-restart', 'restart');
    this.half.addEventListener('change', () => { replay.slow = true; });
    this.full.addEventListener('change', () => { replay.slow = false; });
    element('#replay-hide').addEventListener('click', () => document.body.classList.add('clean'));
    on('#replay-photo', 'photo');
    on('#replay-back', 'pause');
    element('#replay-views').append(...REPLAY_VIEWS.map((view) => {
      const input = this.views[view] = h('input');
      Object.assign(input, { type: 'radio', name: 'replay-view', value: view });
      input.addEventListener('change', () => replay.look(view));
      return h('label', {}, input, REPLAY_NAMES[view]);
    }));
  }

  /** Lay a new clip out along the bar. */
  open(metric: boolean): void {
    const { replay, bar } = this, { length } = replay, notes = replay.notes(), steps = Math.ceil(length * TICKS);
    bar.max = String(length);
    this.levels = Array.from({ length: steps + 1 }, (_, i) => `${i / steps * 100}%`);
    this.times = Array.from({ length: Math.floor(length * 10) + 1 }, (_, i) => clockText(i / 10));
    this.total.set(clockText(length));
    this.marks.replaceChildren(...notes.flatMap(([e, seconds]) => {
      const name = MARKS[e.kind];
      return name ? [h('i', { class: name, style: `left:${seconds / length * 100}%` })] : [];
    }));
    this.jumps.replaceChildren(...moments(notes).map((moment) => h('button', {
      class: `card ${moment.kind}`, onclick: () => {
        replay.seek(moment.at - RUN_UP);
        replay.play(true);
      },
    }, momentText(moment, metric))));
    this.dragging = false;
    this.shown = -1;
    this.update();
  }

  /** Follow the replay, whether a key, a button or the clip itself moved it. */
  update(): void {
    const { replay, bar } = this, step = Math.round(replay.at * TICKS), { view } = replay;
    if (step !== this.shown) {
      this.shown = step;
      if (!this.dragging) bar.valueAsNumber = replay.at;
      bar.style.setProperty('--level', this.levels[Math.min(step, this.levels.length - 1)]!);
    }
    this.time.set(this.times[Math.floor(replay.at * 10)]!);
    if (replay.playing !== this.playing) {
      this.playing = replay.playing;
      this.play.classList.toggle('rolling', this.playing);
      this.play.lastElementChild!.textContent = this.playing ? 'Pause' : 'Play';
    }
    if (replay.slow !== this.slowed) ((this.slowed = replay.slow) ? this.half : this.full).checked = true;
    if (view !== this.view && view) this.views[this.view = view].checked = true;
  }
}
