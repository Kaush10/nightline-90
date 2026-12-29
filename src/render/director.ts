import type { Recorder } from '../sim/replay';
import { FRAME } from '../sim/replay';
import { Sim, type SimEvent } from '../sim/sim';
import type { ReplayView } from './cameraRig';
import type { Stage } from './stage';

/**
 * Plays the tape of a run back through the live renderer. The tape is shown by a second simulation that is never stepped,
 * so the real one waits untouched and the car, its lamps, its wreckage and the weather are all drawn as they were driven.
 */
export class Director {
  active = false;
  playing = false;
  slow = false;
  /** Seconds into the clip. */
  private readonly clock = new Float64Array(1);
  get at(): number { return this.clock[0]!; }
  set at(v: number) { this.clock[0] = v; }
  private readonly tape: Recorder;
  private readonly copy: Sim;
  /** The next event the clip has not reached. */
  private next = 0;

  /** `feel` passes on what the lens and the ear make of an event, as the clip runs over it. */
  constructor(private readonly stage: Stage, private readonly feel: (e: SimEvent) => void) {
    this.tape = stage.sim.recording;
    this.copy = new Sim(stage.sim.track, undefined, this.tape);
  }

  get length(): number {
    return this.tape.length;
  }

  open(view: ReplayView): void {
    const { stage, copy, tape } = this, { rig, sim } = stage;
    copy.player.tune = sim.player.tune;
    copy.recall(tape.length);
    rig.finish = copy.pose.s;
    rig.finishD = copy.pose.d;
    this.active = this.playing = true;
    this.slow = false;
    this.show(copy);
    rig.replay = view;
    this.seek(0);
  }

  /** Back to the live world, as the clip left it. */
  close(): void {
    this.seek(this.length);
    this.show(this.stage.sim);
    this.stage.cutLights();
    this.stage.rig.replay = null;
    this.active = this.playing = false;
  }

  get view(): ReplayView | null {
    return this.stage.rig.replay;
  }

  /** Cut to another camera. */
  look(view: ReplayView): void {
    const { rig } = this.stage;
    rig.replay = view;
    rig.cut(this.copy);
  }

  /** Every event on the clip and the second it falls on. */
  notes(): (readonly [e: SimEvent, seconds: number])[] {
    const { tape } = this, list: (readonly [SimEvent, number])[] = [];
    for (let n = tape.firstNote; n < tape.lastNote; n++) if (tape.noteTime(n) >= 0) list.push([tape.noteAt(n), tape.noteTime(n)]);
    return list;
  }

  /** Run on from here, or from the beginning once it is over. */
  play(on: boolean): void {
    if (on && this.at >= this.length) this.seek(0);
    this.playing = on;
  }

  /**
   * Go to a moment of the clip. Everything in the air is a consequence of what came before it, so the clip is run through
   * unseen from its first frame. The same moment always looks the same, whichever way it is reached.
   */
  seek(seconds: number): void {
    const { stage, copy, tape } = this, { movers, rig, rush } = stage, end = Math.max(0, Math.min(this.length, seconds));
    const from = copy.time;
    stage.resetPicture();
    copy.recall(0, end === 0);
    for (let i = tape.firstBoostFrame; i < 0; i++) rush.boost(tape.boostingAt(i), FRAME);
    stage.placeCars(0);
    for (this.next = tape.firstNote; this.next < tape.lastNote && tape.noteTime(this.next) < 0;) this.next++;
    this.at = 0;
    // Preview the flash without consuming the first frame's sound or camera kick.
    if (end === 0) for (let i = this.next; i < tape.lastNote && tape.noteTime(i) === 0; i++) {
      const e = tape.noteAt(i);
      if (e.kind === 'trap') stage.picture(e);
    }
    this.runTo(end, false);
    movers.shift(copy.time - from);
    rig.cut(copy);
  }

  /** Let the clip run for `gap` seconds of real time. Returns how much of it went by. */
  advance(gap: number): number {
    if (!this.playing) return 0;
    const dt = Math.min(Math.min(gap, .1) * (this.slow ? .5 : 1), this.length - this.at);
    this.runTo(this.at + dt, true);
    // Hold on the last frame.
    if (this.at >= this.length) this.playing = false;
    return dt;
  }

  /** A display frame can span a whole burst of boost. Hold each recorded flag until the next film frame. */
  private runTo(end: number, watched: boolean): void {
    const { copy, tape, stage: { rush, rig, hero, effects } } = this;
    while (this.at < end) {
      const frame = (Math.floor(this.at / FRAME + 1e-10) + 1) * FRAME;
      const note = this.next < tape.lastNote ? tape.noteTime(this.next) : end;
      const next = Math.min(end, frame, note), dt = next - this.at;
      rush.step(copy, dt, rig.calm);
      this.at = next;
      const done = next === end;
      copy.recall(next, done);
      this.events(watched);
      // A display or event can split a film frame. Only its end advances the light and rain history.
      this.stage.placeCars(dt, frame - next < 1e-10 ? 0 : next - (frame - FRAME));
      if (!watched) effects.update(copy, hero.body, dt, done, done);
    }
  }

  /** Draw everything the clip has got to, and pass it on if anybody is watching. */
  private events(watched: boolean): void {
    const { tape, stage } = this;
    for (; this.next < tape.lastNote && tape.noteTime(this.next) <= this.at; this.next++) {
      const e = tape.noteAt(this.next);
      stage.picture(e);
      if (watched) this.feel(e);
    }
  }

  /** Put a world on screen. Trains and jets keep their own time, so they move to its moment. */
  private show(world: Sim): void {
    const { stage } = this;
    stage.movers.shift(world.time - stage.shown.time);
    stage.shown = world;
  }
}
