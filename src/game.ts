import { DECK, routeDistrict } from './world/fork';
import type { Mixer } from './audio/mixer';
import { makeMixInput, MI } from './audio/levels';
import { settle, stagesOf } from './career/career';
import { type Challenge, type ChallengeId, judge, type Reading, type Verdict } from './career/challenges';
import { dayOf } from './career/daily';
import type { Style } from './career/shop';
import type { Ads, Deals } from './platform/adapter';
import { CAMERA_MODES, type CameraMode, REPLAY_VIEWS } from './render/cameraRig';
import { Director } from './render/director';
import { CLOSE } from './render/effects';
import { LOOKS } from './render/garage';
import { isPreset, type Preset } from './render/photoRig';
import { Sc } from './render/showCar';
import type { Stage } from './render/stage';
import { type Controls, makeControls, MPH, Pl } from './sim/player';
import { afterFinish } from './sim/replay';
import { autopilot, Po, type Sim, type SimEvent, STEP } from './sim/sim';
import { St } from './sim/storm';
import type { RivalId } from './sim/rivals';
import { type DistrictId, DISTRICTS, districtAt, LANE, TUNNEL } from './world/corridor';
import { taskText } from './ui/careerScreen';
import { distanceText, element, figures, speedText } from './ui/dom';
import { dial, type Hud } from './ui/hud';
import { type Action, type Input, isMove, type Move } from './ui/input';
import { Coach } from './ui/lesson';
import { bindPhoto, loosen, savePhoto } from './ui/photo';
import type { Menu, Screen, Standing } from './ui/menu';
import { ReplayDeck } from './ui/replayDeck';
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
  get cpu(): number { return this.f[0]!; }
  set cpu(v: number) { this.f[0] = v; }
  /** Set by the verification harness to drive the car itself. */
  driver: ((controls: Controls) => void) | null = null;
  challenge: Challenge | null = null;
  /** The rival this run was set up to meet, if any. */
  private guest: RivalId | null = null;
  /** The end of the last run, played back over its results. */
  readonly replay: Director;
  private readonly deck: ReplayDeck;
  private readonly coach = new Coach();
  private readonly restoreControls: () => void;
  /** Stars already won at this challenge, and the score a quick run has to pass to be the best yet. */
  private held = 0;
  private toBeat = Infinity;
  private startS = 0;
  /** Where on the loop the run being scored began. */
  private runFrom = 0;
  /** Unboxed per-frame scalars: 0=cpu, 1=handing, 2=overT, 3=judgeT, 4=last, 5=tempo. */
  private readonly f = new Float64Array([0, 0, 0, 0, 0, 1]);
  private outcome: Outcome | null = null;
  private deals: Deals = {};
  private runs = 0;
  private revived = false;
  private away = false;
  /** What to do once the picture has dipped to black. */
  private pending: (() => void) | null = null;
  /** The pause sheet was open when photo mode started, so photo mode goes back to it. */
  private sheet = false;
  private readonly manual = makeControls();
  private readonly auto = makeControls();
  private readonly mix = makeMixInput();
  private readonly train = new Float64Array([Infinity, 0]);
  private readonly jet = new Float64Array([Infinity, 0]);

  constructor(
    readonly sim: Sim, readonly stage: Stage, private readonly input: Input, private readonly hud: Hud, private readonly menu: Menu, private readonly mixer: Mixer, private readonly saved: Saved,
    private readonly ads?: Ads,
  ) {
    stage.rig.mode = saved.camera;
    this.restoreControls = bindPhoto(stage, () => this.act('photo'), () => this.act('confirm'));
    this.replay = new Director(stage, (e) => this.feel(e));
    this.deck = new ReplayDeck(this.replay, (action) => this.act(action));
    input.lift = () => menu.rev(false);
    this.title(0);
  }

  /** Dip to black, change the scene there, and come back up. */
  dip(change: (() => void) | null): void {
    this.pending = change;
  }

  /** Off the road and onto a screen, with the car cruising through the chosen district behind it. */
  title(startS: number, screen: Screen = 'hub'): void {
    const banked = this.keep();
    this.startS = startS;
    this.guest = null;
    this.stage.hero.replay = undefined;
    this.challenge = null;
    this.phase = 'title';
    this.paused = false;
    this.place(startS, CRUISE);
    this.stage.rig.cut(this.sim, 'hub');
    this.hud.show(false);
    this.menu.show(screen);
    if (banked) this.menu.toast(`Banked ${banked.settlement.credits.toLocaleString('en-US')} credits`);
  }

  /**
   * Hand the moving car over: same world, same moment, the camera sweeps round and the player has the wheel.
   * Behind the menus it may have cruised out of the district that was picked, or up onto the deck over it. Then the run lines up at its start.
   */
  play(startS: number): void {
    if (this.phase !== 'title') return;
    const { pose: { s, d }, traffic } = this.sim;
    this.startS = startS;
    // The traffic just picked may not be on the road yet either.
    if (routeDistrict(s, d) !== districtAt(startS) || traffic.crowd !== this.saved.crowd) return this.dip(() => this.launch());
    this.f[1] = 1;
    this.sim.beginRun();
    this.sim.duel.invite('locals');
    this.stage.rig.go('drive', 2.1);
    this.begin();
  }

  /** Line up at the start of a challenge. */
  attempt(challenge: Challenge): void {
    this.keep();
    this.stage.hero.replay = undefined;
    this.guest = null;
    this.challenge = challenge;
    this.launch();
  }

  /** A quick run from the top of a rival's district, who turns up as soon as it is under way. */
  duel(rival: RivalId, district: DistrictId): void {
    this.keep();
    this.stage.hero.replay = undefined;
    this.guest = rival;
    this.startS = DISTRICTS.find((d) => d.id === district)!.start;
    this.challenge = null;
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

  async retry(): Promise<void> {
    if (this.ads && this.phase === 'wrecked') await this.ads.interlude(this.runs);
    this.dip(() => this.restart());
  }

  hold(on: boolean): void {
    this.away = on;
  }

  get playing(): boolean {
    return this.phase === 'drive' && !this.paused && this.input.active;
  }

  private revive(): void {
    const { sim, stage } = this;
    this.revived = true;
    sim.revive(START_SPEED);
    this.refresh();
    stage.rig.cut(sim, 'grid');
    stage.rig.go('drive', 1.5);
    this.drive();
  }

  private double(credits: number): void {
    this.saved.career.credits += credits;
    store(this.saved);
    this.menu.bonus(credits);
  }

  private launch(): void {
    const { challenge, sim, stage: { rig, hero: { replay } } } = this;
    this.paused = false;
    this.f[1] = 0;
    if (replay) this.place(sim.track.wrap(replay.path[0]! / 100), replay.speed, replay.path[1]! / (100 * LANE) - .5);
    else if (challenge) this.place(sim.track.wrap(DISTRICTS.find((d) => d.id === challenge.district)!.start + challenge.offset), START_SPEED);
    else this.place(this.startS, START_SPEED);
    // Challenges and ghosts are raced alone.
    sim.duel.invite(challenge || replay ? 'nobody' : this.guest ?? 'locals');
    rig.cut(sim, 'grid');
    rig.go('drive', 1.5);
    this.begin();
  }

  /** The road is the player's from here. */
  private begin(): void {
    this.runs++;
    this.revived = false;
    this.runFrom = this.sim.pose.s;
    this.f[3] = 0;
    this.held = this.challenge ? this.saved.career.stars[this.challenge.id as ChallengeId] ?? 0 : 0;
    this.toBeat = this.challenge ? Infinity : this.saved.best?.score ?? Infinity;
    this.hud.reset();
    dial(LOOKS[this.stage.style.car].red);
    this.hud.setGoal(this.challenge);
    this.coach.begin(!this.saved.best && !this.saved.career.rep);
    this.drive();
  }

  private drive(): void {
    this.phase = 'drive';
    this.input.release();
    this.hud.show(true);
    this.menu.show(null);
    this.mixer.setScene('drive');
    void this.mixer.unlock();
  }

  /** Leaving a run part way counts the same as ending it: the score and the pay stand. */
  keep(): Outcome | null {
    return this.phase === 'drive' ? this.bank() : null;
  }

  /** Context lost. Leave only the reload screen in control, without resuming the drive or replay. */
  stop(): void {
    this.keep();
    this.input.release();
    this.closePhoto();
  }

  /** Dress the car on the road and fit the parts its driver has bought for it. */
  dress(style: Style): void {
    this.stage.wear(style, stagesOf(this.saved.career, style.car));
  }

  setPaused(paused: boolean): void {
    const { pending } = this;
    if (paused && pending) return this.dip(() => {
      pending();
      this.setPaused(true);
      this.stage.update(0);
    });
    if (this.phase === 'title' || (this.phase !== 'drive' && paused)) return;
    if (this.stage.rig.photo.active) {
      if (paused) return;
      this.closePhoto();
      paused = this.sheet;
      if (paused) this.stage.update(0);
    }
    this.paused = paused;
    this.input.release();
    // Out of a photograph of the replay, the clip waits on the same frame.
    if (this.replay.active) return this.menu.show('replay');
    if (!paused) this.hud.show(true);
    this.menu.show(paused ? 'pause' : null);
    if (paused) return;
    this.mixer.setScene('drive');
    void this.mixer.unlock();
  }

  /** The run so far for the pause sheet, in the units picked now. */
  standing(): Standing {
    const { challenge, saved: { metric }, sim: { pose, scoring } } = this;
    return {
      note: challenge ? `${challenge.name}. ${taskText(challenge, metric)}.` : routeDistrict(pose.s, pose.d).name,
      run: [['Score', figures(scoring.score)], ['Distance', distanceText(scoring.distance, metric)], ['Top speed', speedText(scoring.topSpeed * MPH, metric)]],
    };
  }

  setCamera(mode: CameraMode): void {
    this.stage.rig.view(mode);
    this.hud.view(mode);
    this.saved.camera = mode;
    keep(this.saved);
  }

  /** Watch the end of the run again. */
  watch(): void {
    if (this.phase !== 'wrecked' && this.phase !== 'finish') return;
    const { sim, stage, replay } = this;
    // The wreck may still be sliding. Let it come to rest behind the curtain, so there is an ending to show.
    const shown = sim.time;
    while (!sim.recording.wrapped) sim.advance(STEP * 2, autopilot(sim, CRUISE, this.auto));
    stage.movers.shift(sim.time - shown);
    sim.events.length = 0;
    stage.hero.show.value = 0;
    replay.open('close');
    this.deck.open(this.saved.metric);
    this.menu.show('replay');
  }

  /** Back from the replay to the results it was opened from. */
  private unwatch(): void {
    this.replay.close();
    this.restoreControls();
    this.stage.rig.cut(this.sim, this.phase === 'wrecked' ? 'wreck' : 'results');
    this.menu.show('results');
  }

  /** The keys and buttons of the replay, which reuse the ones on the road that mean much the same. */
  private direct(action: Exclude<Action, Preset | Move>): void {
    const { replay } = this;
    if (action === 'photo' || action === 'pause' || action === 'back' || action === 'restart' || action === 'confirm') this.deck.cancelScrub();
    switch (action) {
      case 'pause': case 'back':
        if (document.body.classList.contains('clean')) return this.restoreControls();
        return this.dip(() => this.unwatch());
      case 'confirm': return replay.play(!replay.playing);
      case 'restart':
        replay.seek(0);
        return replay.play(true);
      case 'flash':
        replay.slow = !replay.slow;
        return;
      case 'camera': return replay.look(REPLAY_VIEWS[(REPLAY_VIEWS.indexOf(replay.view!) + 1) % REPLAY_VIEWS.length]!);
      case 'photo':
        replay.play(false);
        return this.photograph();
      case 'track': return;
    }
    const _exhaustive: never = action;
    return _exhaustive;
  }

  /** Stop the world where it is and walk round it with a camera. */
  private photograph(): void {
    const { rig, shown } = this.stage;
    this.sheet = this.paused;
    this.paused = true;
    this.input.release();
    this.menu.show(null);
    this.mixer.setScene('paused');
    rig.photo.open(shown.time);
    this.restoreControls();
    document.body.classList.add('photograph');
  }

  private closePhoto(): void {
    this.stage.rig.photo.active = false;
    this.restoreControls();
    document.body.classList.remove('photograph');
  }

  act(action: Action): void {
    if (this.away || action === 'photo' && this.pending) return;
    if (this.stage.rig.photo.active) {
      if (action === 'photo' || action === 'pause' || action === 'back') this.setPaused(false);
      if (action === 'confirm') savePhoto(this.stage, (message) => this.menu.toast(message));
      if (action === 'flash') document.body.classList.toggle('clean');
      if (isPreset(action)) element(`#photo [value=${action}]`).click();
      return;
    }
    if (isPreset(action)) return;
    if (action === 'track') return void this.mixer.radio.step(1);
    if (isMove(action)) {
      if (!this.replay.active) this.menu.move(action);
      return;
    }
    if (this.menu.inSettings && action !== 'pause' && action !== 'back' && action !== 'confirm') return;
    if (this.replay.active) return this.direct(action);
    switch (action) {
      case 'photo':
        if (this.phase === 'drive') this.photograph();
        return;
      case 'camera': {
        if (this.phase !== 'drive' || this.paused) return;
        return this.setCamera(CAMERA_MODES[(CAMERA_MODES.indexOf(this.stage.rig.mode) + 1) % CAMERA_MODES.length]!);
      }
      case 'flash':
        if (this.phase === 'title') this.menu.beams();
        else if (this.phase === 'drive' && !this.paused) this.sim.flash();
        return;
      case 'restart':
        if (this.phase === 'title') this.menu.rev(true);
        else void this.retry();
        return;
      case 'pause':
        if (!this.menu.back()) this.setPaused(!this.paused);
        return;
      case 'back':
        if (!this.menu.back() && this.paused) this.setPaused(false);
        return;
      case 'confirm':
        if (this.paused || this.phase === 'title') this.menu.confirm();
        else if (this.phase !== 'drive' && this.f[2]! >= RESULTS_AFTER) this.menu.confirm();
        else if (this.phase !== 'drive') void this.retry();
        return;
    }
    const _exhaustive: never = action;
    return _exhaustive;
  }

  /** One display frame. `gap` is the time since the last one, seconds. */
  frame(gap: number): void {
    const begun = performance.now(), { stage } = this, { postData, fx } = stage.pipeline;
    this.input.poll(gap);
    if (this.pending) {
      const f = postData[6] = Math.max(0, postData[6]! - gap * 7.5);
      if (!f) {
        const change = this.pending;
        this.pending = null;
        change();
      }
    } else postData[6] = Math.min(1, postData[6]! + gap * 3.4);
    if (this.paused || this.away) {
      const { photo } = stage.rig;
      if (photo.active) {
        const right = this.input.stick(0), down = this.input.stick(1);
        if (right || down) {
          loosen();
          photo.turn(right * gap * -2, down * gap * 4);
        }
        if (!photo.freeze) photo.rainTime += gap;
        photo.glide(gap, stage.rig.calm);
        stage.update(0);
      }
      stage.render();
      this.f[0] = performance.now() - begun;
      return;
    }
    const { active } = this.replay, scrub = active ? this.input.stick(0) : 0;
    if (scrub) this.replay.seek(this.replay.at + scrub * gap * 5);
    const dt = scrub ? 0 : active ? this.replay.advance(gap) : this.live(gap);
    // A replay runs on its own clock, and everything in the picture stops with it.
    const clock = active ? dt : gap;
    if (fx[3]! > 0) {
      const next = fx[3]! * Math.exp(-clock * 3.2);
      fx[3] = next > 1e-6 ? next : 0;
    }
    if (fx[2]! > 0) {
      const next = fx[2]! * Math.exp(-clock * 5.5);
      fx[2] = next > 1e-6 ? next : 0;
    }
    const show = active ? 0 : this.phase === 'title' ? 1 : this.phase === 'finish' ? .7 : 0;
    const hd = stage.hero.heroData;
    hd[23] = hd[23]! + (show - hd[23]!) * Math.min(1, gap * 2.4);
    stage.update(dt, Math.min(clock, .1));
    stage.render();
    this.teach(gap);
    if (this.phase === 'drive') this.hud.update(this.sim, gap, stage.rig.seated, stage.hero.lead);
    if (active) {
      this.deck.update();
      this.mixer.setScene(this.replay.playing && !scrub ? 'drive' : 'paused');
    }
    this.listen(gap);
    this.f[0] = performance.now() - begun;
  }

  /** Move the live world on by one display frame. Returns how much time passed in it. */
  private live(gap: number): number {
    const { sim, f } = this;
    const over = this.phase === 'wrecked' || this.phase === 'finish';
    if (this.phase === 'wrecked') {
      const { hit, hold, slow, back } = CRUNCH, since = f[2]!;
      f[5] = since < hold ? hit : since < back ? slow : Math.min(1, slow + (since - back) * 1.6);
    }
    const dt = Math.min(gap, 0.1) * f[5]!;
    // The elapsed interval belongs to the previous frame. A collision
    // detected below starts its results delay at this frame's timestamp.
    if (over) {
      const before = f[2]!;
      const after = f[2] = before + gap;
      if (before < RESULTS_AFTER && after >= RESULTS_AFTER) {
        this.menu.results(this.outcome!);
        this.ads?.offer(this.runs, this.deals);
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
      const jt = f[3]! + gap;
      if (finished || jt >= JUDGE_EVERY) {
        f[3] = 0;
        this.referee(this.challenge);
      } else f[3] = jt;
    }
    // What put the score over the top is called out first.
    if (this.phase === 'drive' && sim.scoring.score > this.toBeat && !this.hud.shouting) {
      this.toBeat = Infinity;
      this.hud.shout('New best', 0, 'needle');
      this.mixer.ui('star');
    }
    return dt;
  }

  private place(s: number, v: number, lane = districtAt(s).id === 'wacker' ? 1 : START_LANE): void {
    const { sim, stage, challenge, saved } = this, quick = !challenge && !this.guest && !stage.hero.replay;
    this.dress(saved);
    // The weather and traffic picked on the hub are for quick runs. A challenge brings its own, and a rival or a ghost is raced through the fronts in regular traffic.
    sim.traffic.crowd = quick ? saved.crowd : challenge?.crowd ?? 1;
    sim.reset(s, lane, v, quick ? saved.rain : challenge?.storm);
    stage.movers.resetFlights();
    this.refresh();
  }

  private refresh(): void {
    this.mixer.resetThrottle();
    this.stage.resetPicture();
    this.stage.pipeline.fade.value = 0;
    this.f[5] = 1;
    this.f[2] = 0;
  }

  private controls(gap: number): Controls {
    const { sim, auto, manual, f } = this;
    if (this.driver) {
      this.driver(manual);
      return manual;
    }
    if (this.phase === 'title' || this.phase === 'finish') return autopilot(sim, CRUISE, auto);
    this.input.read(manual);
    if (this.coach.busy) {
      if (Math.abs(manual.steer) > .3) this.coach.did('steer');
      if (manual.throttle > .3) this.coach.did('gas');
    }
    if (f[1]! > 0) {
      // Ease from autopilot to player over the sweep, or at once when they grab the wheel.
      const handing = f[1] = Math.max(0, f[1]! - gap / (this.input.active ? 0.35 : 2.6));
      autopilot(sim, CRUISE + 6, auto);
      manual.steer += (auto.steer - manual.steer) * handing;
      // A driver on either pedal takes both pedals immediately.
      if (!manual.throttle && !manual.brake) {
        manual.throttle = auto.throttle * handing;
        manual.brake = auto.brake * handing;
      }
    }
    return manual;
  }

  private teach(gap: number): void {
    const { coach, hud, input, phase, sim: { player } } = this, driving = phase === 'drive';
    if (driving && coach.busy) {
      if (player.boosting) coach.did('boost');
      coach.tick(gap);
    }
    hud.coach(driving ? coach.cue(input.device) : null);
  }

  private drainEvents(): void {
    const { sim, stage, hud, mixer } = this, { events } = sim;
    for (let i = 0; i < events.length; i++) {
      const e = events[i]!;
      // Behind the menus the road goes on, but nobody is keeping score.
      if (this.phase !== 'drive' && !afterFinish(e)) continue;
      switch (e.kind) {
        case 'near-miss': case 'needle': case 'slipstream': case 'tier': case 'flyover': case 'route':
        case 'overtake': case 'beaten': case 'challenge': case 'duel': case 'lost': case 'clear-lane': case 'trap':
          hud.event(e);
          if (e.kind === 'near-miss') this.coach.did('weave');
          break;
        case 'wreck':
          this.over('wrecked', null);
          stage.rig.go('wreck', 1.6);
          mixer.setScene('wreck');
      }
      stage.picture(e);
      this.feel(e);
    }
    events.length = 0;
  }

  /** What an event does to the ear, and to a lens that is carried by the car. */
  private feel(e: SimEvent): void {
    const { rig, pipeline: { impact, shock } } = this.stage;
    this.mixer.event(e);
    if (rig.trackside) return;
    switch (e.kind) {
      case 'near-miss':
        rig.shake(.05 + .15 * CLOSE[e.grade]);
        rig.kick(KICK[e.grade]);
        // The air packed between the two cars shoulders this one over.
        return rig.knock(-e.side, .045 * CLOSE[e.grade] ** 2);
      case 'needle':
        rig.shake(.21);
        return rig.kick(3.4);
      case 'bump':
        rig.shake(0.22 + e.force * 0.4);
        rig.knock(-e.side, .05 + .12 * e.force);
        if (!rig.calm) impact.value.set(-e.side, e.side ? 0 : -1, .35 + .65 * e.force);
        return;
      case 'barrel': return rig.shake(0.35);
      case 'wreck':
        rig.shake(1);
        rig.kick(-4);
        if (rig.calm) return;
        impact.value.set(-e.side, e.side ? 0 : -1, 1);
        shock.value = 1;
        return;
      case 'crunch': return rig.shake(.2 + .5 * e.force);
      case 'flash': return rig.kick(1.4);
      case 'trap': return rig.kick(2.4);
      case 'duel': return rig.kick(3);
      case 'beaten': return rig.kick(3.6);
    }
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
    this.mixer.setScene('results');
  }

  private over(phase: 'wrecked' | 'finish', verdict: Verdict | null): void {
    this.sim.recording.wrap();
    const { saved, revived } = this, before = this.ads && { career: structuredClone(saved.career), best: saved.best };
    this.outcome = this.bank(phase === 'wrecked', verdict);
    const { credits } = this.outcome.settlement, paid = saved.career;
    this.deals = {
      double: credits ? () => this.double(credits) : undefined,
      revive: before && phase === 'wrecked' && !revived ? () => this.dip(() => {
        if (saved.career === paid) Object.assign(saved, before);
        this.revive();
      }) : undefined,
    };
    this.phase = phase;
    this.f[2] = 0;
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
    const settlement = settle(saved.career, reading, this.runFrom, attempt, this.sim.duel.beaten, scoring.clocked, dayOf(new Date()));
    store(saved);
    return { run, best, record, wrecked, looped: scoring.distance >= this.sim.track.length, settlement, attempt };
  }

  /** Point the microphones: where trains and jets are relative to the camera, and what is overhead. */
  private listen(gap: number): void {
    const { stage, mix, mixer } = this, { shown: sim, rig, movers, hero } = stage, { player } = sim, pf = sim.pose.f, plf = player.f, mf = mix.f;
    const poseS = pf[Po.S]!, poseD = pf[Po.D]!, poseV = pf[Po.V]!;
    mf[MI.Speed] = poseV;
    const show = stage.showCar.f, rev = mf[MI.Rev] = show[Sc.Rev]!;
    mf[MI.Rpm] = show[Sc.Rpm]!;
    mf[MI.Throttle] = plf[Pl.ShiftT]! > 0 && !rev ? .1 : show[Sc.Throttle]!;
    mf[MI.Slide] = plf[Pl.Slide]!;
    mix.boosting = player.boosting;
    mix.scraping = player.contact.side !== 0 && poseV > 4;
    mf[MI.Cabin] = rig.cabin;
    const upper = poseS > DECK.from && poseS < DECK.to && poseD > DECK.divider && poseD < 21;
    mf[MI.Open] = upper ? 1 : stage.field.open(poseS, poseD);
    mf[MI.Crossing] = stage.field.crossing(poseS);
    let tunnel = 0;
    if (!upper && poseS > TUNNEL.from && poseS < TUNNEL.to) {
      const a = poseS - TUNNEL.from, b = TUNNEL.to - poseS, u = (a < b ? a : b) / 30;
      tunnel = u < 1 ? u : 1;
    }
    mf[MI.Tunnel] = tunnel;
    mf[MI.Rain] = sim.storm.f[St.Intensity]!;
    mf[MI.Draft] = plf[Pl.Draft]!;
    mf[MI.Presence] = this.phase === 'drive' || this.replay.active ? 1 : .35 + .65 * rev;
    this.train[0] = movers.train.distance;
    this.train[1] = movers.train.pan(hero.body.right);
    this.jet[0] = movers.jet.distance;
    this.jet[1] = movers.jet.pan(hero.body.right);
    mixer.update(mix, this.train, this.jet, stage.style.car, sim.windshield, gap);
  }

  /** Clock for requestAnimationFrame. */
  tick(now: number): number {
    const last = this.f[4]!, gap = last ? (now - last) / 1000 : 1 / 60;
    this.f[4] = now;
    return gap;
  }
}
