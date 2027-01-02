import type { Device } from './input';

export type Lesson = 'steer' | 'gas' | 'boost' | 'weave';
export interface Cue { readonly keys: readonly string[]; readonly text: string }

const LESSONS: readonly Lesson[] = ['steer', 'gas', 'boost', 'weave'];
const LONGEST = 5;
const WEAVE: Cue = { keys: [], text: 'Pass close to refill boost' };
const CUES: Record<Lesson, Record<Device, Cue>> = {
  steer: { keys: { keys: ['A', 'D'], text: 'Steer' }, pad: { keys: ['Left stick'], text: 'Steer' }, touch: { keys: [], text: 'Slide left thumb to steer' } },
  gas: { keys: { keys: ['W'], text: 'Gas' }, pad: { keys: ['RT'], text: 'Gas' }, touch: { keys: [], text: 'Hold Gas' } },
  boost: { keys: { keys: ['Shift'], text: 'Boost ready' }, pad: { keys: ['A'], text: 'Boost ready' }, touch: { keys: [], text: 'Boost ready. Tap Boost' } },
  weave: { keys: WEAVE, pad: WEAVE, touch: WEAVE },
};

export class Coach {
  private left: readonly Lesson[] = [];
  private shown = 0;

  begin(newcomer: boolean): void {
    this.left = newcomer ? LESSONS : [];
    this.shown = 0;
  }

  get busy(): boolean {
    return this.left.length > 0;
  }

  did(lesson: Lesson): void {
    if (!this.left.includes(lesson)) return;
    if (this.left[0] === lesson) this.shown = 0;
    this.left = this.left.filter((other) => other !== lesson);
  }

  tick(gap: number): void {
    this.shown += gap;
    if (this.shown > LONGEST) this.did(this.left[0]!);
  }

  cue(device: Device): Cue | null {
    const [lesson] = this.left;
    return lesson ? CUES[lesson][device] : null;
  }
}
