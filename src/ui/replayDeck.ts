import { REPLAY_NAMES, REPLAY_VIEWS, type ReplayView } from '../render/cameraRig';
import type { Director } from '../render/director';
import type { SimEvent } from '../sim/sim';
import { element, h } from './dom';
import type { Action } from './input';

/** The bar moves this many times a second. */
const TICKS = 30;
/** How each thing worth finding is marked on the bar. */
const MARKS: Partial<Record<SimEvent['kind'], string>> = { 'near-miss': 'miss', needle: 'needle', overtake: 'miss', beaten: 'needle', trap: 'needle', 'clear-lane': 'miss', bump: 'hit', wreck: 'wreck' };

/** The controls of the replay: a bar to scrub, how fast it runs and where it is seen from. */
export class ReplayDeck {
  private readonly bar = element<HTMLInputElement>('#replay-bar');
  private readonly marks = element('#replay-marks');
  private readonly play = element('#replay-play');
  private readonly slow = element('#replay-slow');
  private readonly views = {} as Record<ReplayView, HTMLInputElement>;
  /** What the controls say now. Each is touched only when the replay has moved on from it. */
  private shown = -1;
  private playing: boolean | null = null;
  private slowed = false;
  private view: ReplayView | null = null;
  /** A drag stops the clip, and lets it go again if it was running. */
  private dragging = false;
  private resume = false;
  private levels: string[] = [];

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
    on('#replay-slow', 'flash');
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
  open(): void {
    const { replay, bar } = this, { length } = replay, steps = Math.ceil(length * TICKS);
    bar.max = String(length);
    this.levels = Array.from({ length: steps + 1 }, (_, i) => `${i / steps * 100}%`);
    this.marks.replaceChildren(...replay.notes().flatMap(([e, seconds]) => {
      const name = MARKS[e.kind];
      return name ? [h('i', { class: name, style: `left:${seconds / length * 100}%` })] : [];
    }));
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
    if (replay.playing !== this.playing) {
      this.playing = replay.playing;
      this.play.classList.toggle('rolling', this.playing);
      this.play.lastElementChild!.textContent = this.playing ? 'Pause' : 'Play';
    }
    if (replay.slow !== this.slowed) this.slow.ariaPressed = String(this.slowed = replay.slow);
    if (view !== this.view && view) this.views[this.view = view].checked = true;
  }
}
