import { routeDistrict, tunnelAt, upperDeck } from './world/fork';
import type { Mixer } from './audio/mixer';
import type { MixInput } from './audio/levels';
import { settle, stagesOf } from './career/career';
import { type Challenge, type ChallengeId, judge, type Reading, type Verdict } from './career/challenges';
import type { Style } from './career/shop';
import { CAMERA_MODES, type CameraMode } from './render/cameraRig';
import { CLOSE } from './render/effects';
import { LOOKS } from './render/garage';
import type { Stage } from './render/stage';
import { type Controls, makeControls, MPH } from './sim/player';
import { autopilot, type Sim, STEP } from './sim/sim';
import { DISTRICTS, districtAt, LANE } from './world/corridor';
import { taskText } from './ui/careerScreen';
import { distanceText, figures, speedText } from './ui/dom';
import { dial, type Hud } from './ui/hud';
import type { Action, Input } from './ui/input';
import { bindPhoto, savePhoto } from './ui/photo';
import type { Menu, Screen } from './ui/menu';
import type { Outcome } from './ui/results';
import { type BestRun, keep, type Saved, store } from './ui/settings';

/** title: the car drives itself behind the menus. drive: the player does. wrecked and finish: the run is over, one way or the other. */
type Phase = 'title' | 'drive' | 'wrecked' | 'finish';

const CRUISE = 41;
const START_LANE = 2;
const START_SPEED = 44;
const MILE = 1609.344;
/** Seconds after the end of a run before the results appear. */
const RESULTS_AFTER = 1.15;
/** Seconds between looks at how a challenge stands. */
const JUDGE_EVERY = 1 / 20;
/** The moment of a wreck: time all but stops, runs slow while the pieces fly, then picks up again. Speeds, and seconds after the blow. */
const CRUNCH = { hit: .1, hold: .14, slow: .36, back: .95 } as const;
/** How far the view opens for each kind of near miss, degrees. */
const KICK = { near: 1, close: 2.2, razor: 4.2 } as const;

/** Runs the show: turns input into simulation steps, and simulation events into picture and sound. */
export class Game {
  phase: Phase = 'title';
  paused = false;
  /** JavaScript time of the last frame, ms. */
  cpu = 0;
  /** Set by the verification harness to drive the car itself. */
  driver: ((controls: Controls) => void) | null = null;
  challenge: Challenge | null = null;
  /** Stars already won at this challenge, and the score a quick run has to pass to be the best yet. */
  private held = 0;
  private toBeat = Infinity;
  private startS = 0;
  /** Where on the loop the run being scored began. */
  private runFrom = 0;
  private handing = 0;
  private overT = 0;
  private judgeT = 0;
  private outcome: Outcome | null = null;
  /** What to do once the picture has dipped to black. */
  private pending: (() => void) | null = null;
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

  /** Dip to black, change the scene there, and come back up. */
  dip(change: () => void): void {
    this.pending = change;
  }

  /** Off the road and onto a screen, with the car cruising through the chosen district behind it. */
  title(startS: number, screen: Screen = 'hub'): void {
    const banked = this.keep();
    this.startS = startS;
    this.stage.hero.replay = undefined;
    this.enter(null);
    this.phase = 'title';
    this.paused = false;
    this.place(startS, CRUISE);
    this.stage.rig.cut(this.sim, 'hub');
    this.hud.show(false);
    this.mixer.setScene('menu');
    this.menu.show(screen);
    if (banked) this.menu.toast(`Banked ${banked.settlement.credits.toLocaleString('en-US')} credits`);
  }

  /** Hand the moving car over: same world, same moment, the camera sweeps round and the player has the wheel. */
  play(): void {
    if (this.phase !== 'title') return;
    this.handing = 1;
    this.sim.beginRun();
    this.stage.rig.go('drive', 2.1);
    this.begin();
  }

  /** Line up at the start of a challenge. */
  attempt(challenge: Challenge): void {
    this.keep();
    this.stage.hero.replay = undefined;
    this.enter(challenge);
    this.launch();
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
    const { challenge, sim, stage: { rig, hero: { replay } } } = this;
    this.paused = false;
    this.handing = 0;
    if (replay) this.place(sim.track.wrap(replay.path[0]! / 100), replay.speed, replay.path[1]! / (100 * LANE) - .5);
    else if (challenge) this.place(sim.track.wrap(DISTRICTS.find((d) => d.id === challenge.district)!.start + challenge.offset), START_SPEED);
    else this.place(this.startS, START_SPEED);
    rig.cut(sim, 'grid');
    rig.go('drive', 1.5);
    this.begin();
  }

  /** The road is the player's from here. */
  private begin(): void {
    this.phase = 'drive';
    this.runFrom = this.sim.pose.s;
    this.judgeT = 0;
    this.held = this.challenge ? this.saved.career.stars[this.challenge.id as ChallengeId] ?? 0 : 0;
    this.toBeat = this.challenge ? Infinity : this.saved.best?.score ?? Infinity;
    this.input.release();
    this.hud.reset();
    dial(LOOKS[this.stage.style.car].red);
    this.hud.setGoal(this.challenge);
    this.hud.show(true);
    this.menu.show(null);
    this.mixer.setScene('drive');
    void this.mixer.unlock();
  }

  /** Set the weather and traffic a challenge asks for, or put them back. */
  private enter(challenge: Challenge | null): void {
    this.challenge = challenge;
    this.sim.storm.held = challenge?.storm ?? null;
    this.sim.traffic.crowd = challenge?.crowd ?? 1;
  }

  /** Leaving a run part way counts the same as ending it: the score and the pay stand. */
  keep(): Outcome | null {
    return this.phase === 'drive' ? this.bank() : null;
  }

  /** Dress the car on the road and fit the parts its driver has bought for it. */
  dress(style: Style): void {
    this.stage.wear(style, stagesOf(this.saved.career, style.car));
  }

  setPaused(paused: boolean): void {
    if (this.phase === 'title' || (this.phase !== 'drive' && paused)) return;
    if (this.stage.rig.photo.active) {
      if (paused) return;
      this.stage.rig.photo.active = false;
      document.body.classList.remove('photograph', 'clean');
    }
    this.paused = paused;
    this.input.release();
    if (paused) {
      const { challenge, saved: { metric }, sim: { pose, scoring } } = this;
      this.menu.pause(challenge ? `${challenge.name}. ${taskText(challenge, metric)}.` : routeDistrict(pose.s, pose.d).name,
        [['Score', figures(scoring.score)], ['Distance', distanceText(scoring.distance, metric)], ['Top speed', speedText(scoring.topSpeed * MPH, metric)]]);
    }
    else this.menu.show(null);
    this.mixer.setScene(paused ? 'paused' : 'drive');
    if (!paused) void this.mixer.unlock();
  }

  setCamera(mode: CameraMode): void {
    this.stage.rig.view(mode);
    this.hud.view(mode);
    this.saved.camera = mode;
    keep(this.saved);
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
    if (action === 'track') return void this.mixer.radio.step(1);
    if (this.menu.inSettings && action !== 'pause') return;
    switch (action) {
      case 'photo':
        if (this.phase !== 'drive' || this.paused) return;
        this.paused = true;
        this.input.release();
        this.mixer.setScene('paused');
        this.stage.rig.photo.active = true;
        this.stage.rig.photo.rainTime = this.sim.time % 3600;
        this.stage.pipeline.rush.value = 0;
        document.body.classList.add('photograph');
        return;
      case 'camera': {
        if (this.phase !== 'drive' || this.paused) return;
        return this.setCamera(CAMERA_MODES[(CAMERA_MODES.indexOf(this.stage.rig.mode) + 1) % CAMERA_MODES.length]!);
      }
      case 'flash':
        if (this.phase === 'drive' && !this.paused) this.sim.flash();
        return;
      case 'restart':
        if (this.phase !== 'title') this.dip(() => this.restart());
        return;
      case 'pause':
        if (!this.menu.back()) this.setPaused(!this.paused);
        return;
      case 'confirm':
        if (this.paused) this.setPaused(false);
        else if (this.phase === 'title') this.menu.confirm();
        else if (this.phase !== 'drive' && this.overT >= RESULTS_AFTER) this.menu.confirm();
        else if (this.phase !== 'drive') this.dip(() => this.restart());
        return;
    }
    const _exhaustive: never = action;
    return _exhaustive;
  }

  /** One display frame. `gap` is the time since the last one, seconds. */
  frame(gap: number): void {
    const begun = performance.now(), { sim, stage } = this, { shock, impact, rush, fade } = stage.pipeline;
    this.input.poll();
    if (this.pending) {
      fade.value = Math.max(0, fade.value - gap * 7.5);
      if (!fade.value) {
        const change = this.pending;
        this.pending = null;
        change();
      }
    } else fade.value = Math.min(1, fade.value + gap * 3.4);
    if (this.paused) {
      const { photo } = stage.rig;
      if (photo.active) {
        if (!photo.freeze) photo.rainTime += gap;
        stage.update(0);
      }
      stage.render();
      this.cpu = performance.now() - begun;
      return;
    }
    const over = this.phase === 'wrecked' || this.phase === 'finish';
    if (this.phase === 'wrecked') {
      const { hit, hold, slow, back } = CRUNCH, since = this.overT;
      this.tempo = since < hold ? hit : since < back ? slow : Math.min(1, slow + (since - back) * 1.6);
    }
    const dt = Math.min(gap, 0.1) * this.tempo;
    // The elapsed interval belongs to the previous frame. A collision
    // detected below starts its results delay at this frame's timestamp.
    if (over) {
      const before = this.overT;
      this.overT += gap;
      if (before < RESULTS_AFTER && this.overT >= RESULTS_AFTER) {
        this.menu.results(this.outcome!);
        // The radio comes back up from under the wreckage.
        this.mixer.setScene('menu');
      }
    }
    // Stop on the finish tick. A long display frame must not cost a sprint star
    // or buy extra time in a timed challenge.
    const target = this.phase === 'drive' ? this.challenge?.goal : undefined;
    const remaining = target && target.measure !== 'sprint' ? target.seconds - (sim.recording.ticks + sim.alpha) * STEP : dt;
    sim.advance(Math.min(dt, remaining), this.controls(gap), target?.measure === 'sprint' ? target.metres : undefined);
    this.drainEvents();
    if (this.phase === 'drive' && this.challenge) {
      const { goal } = this.challenge;
      const finished = goal.measure === 'sprint' ? sim.scoring.distance >= goal.metres : sim.recording.ticks * STEP >= goal.seconds;
      if (finished || (this.judgeT += gap) >= JUDGE_EVERY) {
        this.judgeT = 0;
        this.referee(this.challenge);
      }
    }
    if (this.phase === 'drive' && sim.scoring.score > this.toBeat) {
      this.toBeat = Infinity;
      this.hud.shout('New best', 0, 'needle');
      this.mixer.ui('star');
    }
    shock.value *= Math.exp(-gap * 3.2);
    impact.value.z *= Math.exp(-gap * 5.5);
    rush.value = Math.pow(Math.min(1.1, sim.pose.v / 92), 2.2) + .16 * sim.player.draft + (sim.player.boosting ? 0.45 : 0) + (stage.rig.calm ? 0 : .5 * stage.effects.thrill ** 2);
    const show = this.phase === 'title' ? 1 : this.phase === 'finish' ? .7 : 0;
    stage.hero.show.value += (show - stage.hero.show.value) * Math.min(1, gap * 2.4);
    stage.update(dt, Math.min(gap, .1));
    stage.render();
    if (this.phase === 'drive') this.hud.update(sim, gap, stage.rig.seated, stage.hero.lead);
    this.listen(gap);
    this.cpu = performance.now() - begun;
  }

  private place(s: number, v: number, lane = districtAt(s).id === 'wacker' ? 1 : START_LANE): void {
    const { sim, stage } = this;
    this.dress(this.saved);
    sim.reset(s, lane, v);
    stage.knock(null);
    stage.effects.clear();
    stage.hero.mend();
    stage.pipeline.fade.value = 0;
    stage.pipeline.shock.value = stage.pipeline.impact.value.z = 0;
    this.tempo = 1;
    this.overT = 0;
  }

  private controls(gap: number): Controls {
    const { sim, auto, manual } = this;
    if (this.driver) {
      this.driver(manual);
      return manual;
    }
    if (this.phase === 'title' || this.phase === 'finish') return autopilot(sim, CRUISE, auto);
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
    const { sim, stage, hud, mixer } = this, { rig, effects, pipeline, hero } = stage, { events } = sim;
    for (const e of events) {
      // Behind the menus the road goes on, but nobody is keeping score.
      if (this.phase !== 'drive' && e.kind !== 'pass' && e.kind !== 'thunder' && e.kind !== 'barrel' && e.kind !== 'crunch') continue;
      mixer.event(e);
      switch (e.kind) {
        case 'near-miss':
          rig.shake(.05 + .15 * CLOSE[e.grade]);
          rig.kick(KICK[e.grade]);
          // The air packed between the two cars shoulders this one over.
          rig.knock(-e.side, .045 * CLOSE[e.grade] ** 2);
          effects.gust(sim, hero.body, e.side, CLOSE[e.grade]);
          hud.event(e);
          break;
        case 'needle':
          rig.shake(.21);
          rig.kick(5);
          effects.gust(sim, hero.body, -1, 1);
          effects.gust(sim, hero.body, 1, 1);
          if (!rig.calm) pipeline.shock.value = Math.max(pipeline.shock.value, .45);
          hud.event(e);
          break;
        case 'slipstream': case 'tier': case 'flyover': case 'route':
          hud.event(e);
          break;
        case 'bump':
          rig.shake(0.22 + e.force * 0.4);
          rig.knock(-e.side, .05 + .12 * e.force);
          if (!rig.calm) pipeline.impact.value.set(-e.side, e.side ? 0 : -1, .35 + .65 * e.force);
          effects.impact(sim, hero.body, e.side, e.along, e.force);
          break;
        case 'barrel':
          stage.knock(e.index);
          rig.shake(0.35);
          effects.impact(sim, hero.body, 0, 2.2, .1);
          break;
        case 'wreck':
          this.over('wrecked', null);
          rig.go('wreck', 1.6);
          rig.shake(1);
          rig.kick(-4);
          if (!rig.calm) pipeline.impact.value.set(-e.side, e.side ? 0 : -1, 1);
          pipeline.shock.value = 1;
          effects.shatter(sim, hero.body, e.side, e.along);
          hero.crumple(e.side, e.along);
          mixer.setScene('wreck');
          break;
        case 'crunch':
          rig.shake(.2 + .5 * e.force);
          effects.impact(sim, hero.body, e.side, e.along, e.force);
          effects.break(sim, hero.body, e.side, e.along, Math.round(18 * e.force), e.force);
          break;
        case 'flash':
          hero.flash();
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
    if (!sim.scoring.combo) mixer.unlink();
  }

  /** See how the challenge stands, and end it when there is nothing left to win or no time to win it in. */
  private referee(challenge: Challenge): void {
    const verdict = judge(challenge, this.reading(), this.held);
    if (this.hud.judge(verdict)) this.mixer.ui('star');
    if (!verdict.over) return;
    this.over('finish', verdict);
    // The autopilot takes it from here, so whatever was bent is straightened out of sight.
    this.sim.player.damage = 0;
    this.stage.rig.go('results', 2.2);
    this.mixer.setScene('menu');
  }

  private over(phase: 'wrecked' | 'finish', verdict: Verdict | null): void {
    this.outcome = this.bank(phase === 'wrecked', verdict);
    this.phase = phase;
    this.overT = 0;
    this.hud.show(false);
  }

  private reading(): Reading {
    const { scoring, recording } = this.sim;
    return {
      seconds: recording.ticks / 120, metres: scoring.distance, mph: scoring.topSpeed * MPH, score: scoring.score,
      misses: scoring.nearMisses, needles: scoring.needles, chain: scoring.bestCombo, drafted: scoring.drafted, hits: scoring.hits,
    };
  }

  /** Work out how the run went, pay the driver and save it all. Done at once, so no key press can lose it. */
  private bank(wrecked = false, verdict: Verdict | null = null): Outcome {
    const { scoring } = this.sim, { saved, challenge } = this;
    const run: BestRun = { score: Math.round(scoring.score), combo: scoring.bestCombo, topMph: Math.round(scoring.topSpeed * MPH), miles: scoring.distance / MILE };
    const best = saved.best, record = !challenge && run.score > (best?.score ?? 0);
    if (record) saved.best = { ...run, replay: this.sim.recording.save(this.stage.style.car) };
    const reading = this.reading(), attempt = challenge ? { challenge, verdict: verdict ?? judge(challenge, reading) } : undefined;
    const settlement = settle(saved.career, reading, this.runFrom, attempt);
    store(saved);
    return { run, best, record, wrecked, looped: scoring.distance >= this.sim.track.length, settlement, attempt };
  }

  /** Point the microphones: where trains and jets are relative to the camera, and what is overhead. */
  private listen(gap: number): void {
    const { sim, stage, mix, mixer } = this, { player, pose } = sim, { rig, movers, hero } = stage;
    mix.speed = pose.v;
    mix.rpm = player.rpm;
    mix.throttle = player.shifting ? .1 : player.throttle;
    mix.slide = player.slide;
    mix.boosting = player.boosting;
    mix.scraping = player.contact.side !== 0 && pose.v > 4;
    mix.cabin = rig.cabin;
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
    mixer.update(mix, this.train, this.jet, stage.style.car, sim.windshield, gap);
  }

  /** Clock for requestAnimationFrame. */
  tick(now: number): number {
    const gap = this.last ? (now - this.last) / 1000 : 1 / 60;
    this.last = now;
    return gap;
  }
}
