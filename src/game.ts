import { tunnelAt, upperDeck } from './world/fork';
import type { Mixer } from './audio/mixer';
import type { MixInput } from './audio/levels';
import { CAMERA_MODES, CAMERA_NAMES, type CameraMode } from './render/cameraRig';
import type { Stage } from './render/stage';
import { type Controls, makeControls, MPH } from './sim/player';
import { autopilot, type Sim } from './sim/sim';
import { districtAt, LANE } from './world/corridor';
import type { Hud } from './ui/hud';
import type { Action, Input } from './ui/input';
import { bindPhoto, savePhoto } from './ui/photo';
import type { Menu, Outcome } from './ui/menu';
import { type BestRun, type Saved, store } from './ui/settings';

/** title: the car drives itself. drive: the player does. wrecked: the run is over and results are up. */
type Phase = 'title' | 'drive' | 'wrecked';

const CRUISE = 41;
const START_LANE = 2;
const START_SPEED = 44;
const MILE = 1609.344;
/** Seconds after a crash before the results appear. */
const RESULTS_AFTER = 1.15;

/** Runs the show: turns input into simulation steps, and simulation events into picture and sound. */
export class Game {
  phase: Phase = 'title';
  paused = false;
  /** JavaScript time of the last frame, ms. */
  cpu = 0;
  /** Set by the verification harness to drive the car itself. */
  driver: ((controls: Controls) => void) | null = null;
  private startS = 0;
  private handing = 0;
  private wreckT = 0;
  private outcome: Outcome | null = null;
  private last = 0;
  private tempo = 1;
  private readonly manual = makeControls();
  private readonly auto = makeControls();
  private readonly mix: MixInput = { speed: 0, rpm: 0.2, throttle: 0, slide: 0, boosting: false, scraping: false, cabin: 0, open: 1, crossing: 0, rain: 1, draft: 0, tunnel: 0, presence: 0 };
  private readonly train = { distance: Infinity, pan: 0 };
  private readonly jet = { distance: Infinity, pan: 0 };

  constructor(
    readonly sim: Sim, readonly stage: Stage, private readonly input: Input, private readonly hud: Hud, private readonly menu: Menu, private readonly mixer: Mixer, private readonly saved: Saved,
  ) {
    stage.rig.mode = saved.camera;
    bindPhoto(stage, () => this.act('photo'), () => this.act('confirm'));
    this.title(0);
  }

  /** Back to the title scene, cruising through the chosen district. */
  title(startS: number): void {
    this.keep();
    this.startS = startS;
    this.stage.hero.replay = undefined;
    this.phase = 'title';
    this.paused = false;
    this.place(startS, CRUISE);
    this.stage.rig.handover = 0;
    this.hud.show(false);
    this.menu.show('title');
  }

  /** Hand the moving car over: same world, same moment, the camera sweeps round and the player has the wheel. */
  play(): void {
    if (this.phase !== 'title') return;
    this.phase = 'drive';
    this.handing = 1;
    this.sim.beginRun();
    this.input.release();
    this.hud.reset();
    this.hud.show(true);
    this.menu.show(null);
  }

  raceBest(): void {
    const replay = this.saved.best?.replay;
    if (!replay || this.phase !== 'title') return;
    this.stage.hero.replay = replay;
    this.launch();
  }

  restart(): void {
    if (this.phase === 'title') return;
    this.keep();
    this.launch();
  }

  private launch(): void {
    this.paused = false;
    this.phase = 'drive';
    this.handing = 0;
    this.stage.rig.handover = 1;
    const { replay } = this.stage.hero;
    if (replay) this.place(this.sim.track.wrap(replay.path[0]! / 100), replay.speed, replay.path[1]! / (100 * LANE) - .5);
    else this.place(this.startS, START_SPEED);
    this.input.release();
    this.hud.reset();
    this.hud.show(true);
    this.menu.show(null);
    void this.mixer.unlock();
  }

  /** Leaving a run part way counts the same as wrecking: the score stands. */
  keep(): void {
    if (this.phase === 'drive') this.bank();
  }

  setPaused(paused: boolean): void {
    if (this.phase === 'title' || (this.phase === 'wrecked' && paused)) return;
    if (this.stage.rig.photo.active) {
      if (paused) return;
      this.stage.rig.photo.active = false;
      document.body.classList.remove('photograph', 'clean');
    }
    this.paused = paused;
    this.input.release();
    this.menu.show(paused ? 'pause' : null);
    void (paused ? this.mixer.suspend() : this.mixer.unlock());
  }

  setCamera(mode: CameraMode): void {
    this.stage.rig.mode = mode;
    this.saved.camera = mode;
    store(this.saved);
  }

  act(action: Action): void {
    if (this.stage.rig.photo.active) {
      if (action === 'photo' || action === 'pause') this.setPaused(false);
      if (action === 'confirm') {
        savePhoto(this.stage);
        this.menu.toast('Saved 3840 × 2160 PNG');
      }
      if (action === 'flash') document.body.classList.toggle('clean');
      return;
    }
    if (this.menu.inSettings) {
      if (action === 'pause') this.menu.closeSettings();
      return;
    }
    switch (action) {
      case 'photo':
        if (this.phase !== 'drive' || this.paused) return;
        this.paused = true;
        this.input.release();
        void this.mixer.suspend();
        this.stage.rig.photo.active = true;
        this.stage.rig.photo.rainTime = this.sim.time % 3600;
        this.stage.pipeline.rush.value = 0;
        document.body.classList.add('photograph');
        return;
      case 'camera': {
        if (this.phase !== 'drive') return;
        const next = CAMERA_MODES[(CAMERA_MODES.indexOf(this.stage.rig.mode) + 1) % CAMERA_MODES.length]!;
        this.setCamera(next);
        this.menu.toast(CAMERA_NAMES[next]);
        return;
      }
      case 'flash':
        if (this.phase === 'drive' && !this.paused) this.sim.flash();
        return;
      case 'restart': return this.restart();
      case 'pause': return this.setPaused(!this.paused);
      case 'confirm':
        if (this.paused) this.setPaused(false);
        else if (this.phase === 'title') this.menu.confirm();
        else if (this.phase === 'wrecked') this.restart();
        return;
    }
    const _exhaustive: never = action;
    return _exhaustive;
  }

  /** One display frame. `gap` is the time since the last one, seconds. */
  frame(gap: number): void {
    const begun = performance.now(), { sim, stage } = this;
    this.input.poll();
    if (this.paused) {
      const { photo } = stage.rig;
      if (photo.active) {
        if (!photo.freeze) photo.rainTime += gap;
        stage.update(0, false);
      }
      stage.render();
      this.cpu = performance.now() - begun;
      return;
    }
    const goal = this.phase === 'wrecked' && this.wreckT < 0.9 ? 0.28 : 1;
    this.tempo += (goal - this.tempo) * Math.min(1, gap * 7);
    const dt = Math.min(gap, 0.1) * this.tempo;
    // The elapsed interval belongs to the previous frame. A collision
    // detected below starts its results delay at this frame's timestamp.
    if (this.phase === 'wrecked') {
      const before = this.wreckT;
      this.wreckT += gap;
      if (before < RESULTS_AFTER && this.wreckT >= RESULTS_AFTER) this.menu.results(this.outcome!);
    }
    sim.advance(dt, this.controls(gap));
    this.drainEvents();
    this.scrape();
    stage.pipeline.shock.value *= Math.exp(-gap * 3.2);
    stage.pipeline.rush.value = Math.pow(Math.min(1.1, sim.pose.v / 92), 2.2) + .16 * sim.player.draft + (sim.player.boosting ? 0.45 : 0);
    stage.pipeline.fade.value = Math.min(1, stage.pipeline.fade.value + gap * 4.5);
    stage.update(dt, this.phase !== 'title');
    stage.render();
    if (this.phase === 'drive') this.hud.update(sim, gap, stage.rig.seated, stage.hero.lead);
    this.listen(gap);
    this.cpu = performance.now() - begun;
  }

  private place(s: number, v: number, lane = districtAt(s).id === 'wacker' ? 1 : START_LANE): void {
    const { sim, stage } = this;
    sim.reset(s, lane, v);
    stage.knock(null);
    stage.rig.cut(sim);
    stage.pipeline.fade.value = 0.25;
    stage.pipeline.shock.value = 0;
    this.tempo = 1;
    this.wreckT = 0;
  }

  private controls(gap: number): Controls {
    const { sim, auto, manual } = this;
    if (this.driver) {
      this.driver(manual);
      return manual;
    }
    if (this.phase === 'title') return autopilot(sim, CRUISE, auto);
    this.input.read(manual);
    if (this.handing > 0) {
      // Ease from autopilot to player over the sweep, or at once when they grab the wheel.
      this.handing = Math.max(0, this.handing - gap / (this.input.active ? 0.35 : 2.6));
      autopilot(sim, CRUISE + 6, auto);
      manual.steer += (auto.steer - manual.steer) * this.handing;
      // A driver on either pedal takes both pedals immediately.
      if (!manual.throttle && !manual.brake) {
        manual.throttle = auto.throttle * this.handing;
        manual.brake = auto.brake * this.handing;
      }
    }
    return manual;
  }

  private drainEvents(): void {
    const { sim, stage, hud, mixer } = this, { events } = sim;
    for (const e of events) {
      mixer.event(e);
      switch (e.kind) {
        case 'near-miss':
          stage.rig.shake(e.grade === 'razor' ? .19 : e.grade === 'close' ? .12 : .065);
          hud.event(e);
          break;
        case 'needle':
          stage.rig.shake(.21);
          hud.event(e);
          break;
        case 'slipstream': case 'tier': case 'flyover': case 'route':
          hud.event(e);
          break;
        case 'bump':
          stage.rig.shake(0.3 + e.force * 0.4);
          this.throwSparks(14, e.side, 5);
          break;
        case 'barrel':
          stage.knock(e.index);
          stage.rig.shake(0.35);
          break;
        case 'wreck':
          this.phase = 'wrecked';
          this.wreckT = 0;
          this.outcome = this.bank();
          stage.rig.shake(1);
          stage.pipeline.shock.value = 1;
          this.throwSparks(70, 0, 13);
          hud.show(false);
          break;
        case 'flash':
          stage.hero.flash();
          break;
        case 'thunder': case 'pass':
          break;
        default: {
          const _exhaustive: never = e;
          return _exhaustive;
        }
      }
    }
    events.length = 0;
  }

  private throwSparks(n: number, side: number, spread: number): void {
    const { position: p, right, fwd } = this.stage.hero.body, v = this.sim.pose.v * 0.72;
    this.stage.sparks.burst(n, p.x + right.x * side + fwd.x * 1.4, p.y + 0.5, p.z + right.z * side + fwd.z * 1.4, fwd.x * v - right.x * side * 3, 1.5, fwd.z * v - right.z * side * 3, spread);
  }

  private scrape(): void {
    const { contact, v } = this.sim.player;
    if (contact.side && v > 8 && !this.sim.wrecked) this.throwSparks(3, contact.side, 5);
  }

  /** Work out how the run went and save it if it is the best yet. Done at once, so no key press can lose it. */
  private bank(): Outcome {
    const { scoring } = this.sim, { saved } = this;
    const run: BestRun = { score: Math.round(scoring.score), combo: scoring.bestCombo, topMph: Math.round(scoring.topSpeed * MPH), miles: scoring.distance / MILE };
    const best = saved.best, record = run.score > (best?.score ?? 0);
    if (record) {
      saved.best = { ...run, replay: this.sim.recording.save(saved.car) };
      store(saved);
    }
    return { run, best, record, seconds: this.sim.recording.ticks / 120, misses: scoring.nearMisses, looped: scoring.distance >= this.sim.track.length };
  }

  /** Point the microphones: where trains and jets are relative to the camera, and what is overhead. */
  private listen(gap: number): void {
    const { sim, stage, mix, mixer } = this, { player, pose } = sim, { rig, movers, hero } = stage;
    mix.speed = pose.v;
    mix.rpm = player.rpm;
    mix.throttle = player.throttle;
    mix.slide = player.slide;
    mix.boosting = player.boosting;
    mix.scraping = player.contact.side !== 0 && pose.v > 4;
    mix.cabin = rig.seated ? 1 : 0;
    mix.open = upperDeck(pose.s, pose.d) ? 1 : stage.field.open(pose.s, pose.d);
    mix.crossing = stage.field.crossing(pose.s);
    mix.tunnel = tunnelAt(pose.s, pose.d);
    mix.rain = sim.storm.intensity;
    mix.draft = player.draft;
    mix.presence = this.phase === 'drive' ? 1 : 0.35;
    this.train.distance = movers.train.distance;
    this.train.pan = movers.train.pan(hero.body.right);
    this.jet.distance = movers.jet.distance;
    this.jet.pan = movers.jet.pan(hero.body.right);
    mixer.update(mix, this.train, this.jet, stage.car, sim.windshield, gap);
  }

  /** Clock for requestAnimationFrame. */
  tick(now: number): number {
    const gap = this.last ? (now - this.last) / 1000 : 1 / 60;
    this.last = now;
    return gap;
  }
}
