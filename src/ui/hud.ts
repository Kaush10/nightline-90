import { BOOST_READY, MPH, Pl } from '../sim/player';
import { COMBO_TIME, Sc, type ScoreEvent, TIERS } from '../sim/scoring';
import { CLEAR, type Duel, type DuelEvent, RIVALS, SECTOR } from '../sim/rivals';
import { Po, type Sim, type SimEvent } from '../sim/sim';
import type { Challenge, Verdict } from '../career/challenges';
import { CAMERA_MODES, CAMERA_NAMES, type CameraMode } from '../render/cameraRig';
import type { District } from '../world/corridor';
import { DECK, KENNEDY_SPLIT, routeDistrict, ROUTES, type Split, splitAt } from '../world/fork';
import { clears, TRAPS, trapAhead } from '../world/traps';
import { COUNTS, goalText } from './careerScreen';
import { GLOWS } from '../career/shop';
import type { Cue } from './lesson';
import { clockText, element, h, icon, Readout, speedFigure, speedText, starRow } from './dom';
import type { Saved } from './settings';

const CALLS = 3;
/** The fork is announced this far ahead of its nose, and a speed trap this far ahead of its gantry, metres. */
const FORK_NOTICE = 1150, TRAP_NOTICE = 640;
const MILE = 1609.344;
const metres = Array.from({ length: Math.ceil(FORK_NOTICE / 100) + 1 }, (_, i) => `${i * 100} m`);
const feet = Array.from({ length: Math.ceil(5280 / 4 / 100) + 1 }, (_, i) => `${i * 100} ft`);
const miles = Array.from({ length: Math.ceil(FORK_NOTICE / MILE * 10) + 1 }, (_, i) => `${i / 10} mi`);
/** Rounded the way road signs are, so it changes a few times on the way in and not every frame. */
const roadText = (away: number, metric: boolean): string => metric ? metres[Math.ceil(away / 100)]!
  : away > MILE / 4 ? miles[Math.ceil(away / MILE * 10)]! : feet[Math.ceil(away * 3.281 / 100)]!;
/** How close, in the units a driver would brag in. A near miss is under 1.72 m. */
const inches = Array.from({ length: 69 }, (_, i) => `${i} in`), centimetres = Array.from({ length: 173 }, (_, i) => `${i} cm`);
const GRADE = { near: 'Near miss', close: 'Close call', razor: 'Razor close' } as const;

function formatInt(value: number): string {
  const s = String(value);
  if (s.length <= 3) return s;
  let out = '';
  for (let i = s.length; i > 0; i -= 3) out = i > 3 ? `,${s.slice(i - 3, i)}${out}` : `${s.slice(0, i)}${out}`;
  return out;
}

const scales = Array.from({ length: 501 }, (_, i) => `scaleX(${i / 500})`);
const slides = Array.from({ length: 501 }, (_, i) => `translateX(${(i - 250) * 4 / 10}%)`);

const BARS = 36, LIMITER = 9;
let redline = 0;
/** Draw the rev counter: slanted bars that climb towards the limiter and turn red where this car's engine runs out. */
export function dial(red: number): void {
  if (red === redline) return;
  redline = red;
  const marks = [];
  for (let i = 0; i < BARS; i++) {
    const ratio = i / (BARS - 1), x = 12 + 280 * ratio, tall = 9 + 30 * ratio ** 1.7;
    marks.push(`<path d="M${x.toFixed(1)} 43l${(tall * .23).toFixed(1)} ${(-tall).toFixed(1)}" stroke="${ratio >= red ? 'var(--ruby)' : 'currentColor'}" stroke-width="${i % (BARS / LIMITER) ? 4 : 5.4}"/>`);
  }
  for (const face of document.querySelectorAll('.ticks')) face.innerHTML = marks.join('');
}

class Bar {
  private last = -1;
  private readonly node: HTMLElement;
  constructor(selector: string) { this.node = element(selector); }
  set(index: number): void {
    if (index !== this.last) {
      this.last = index;
      this.node.style.transform = scales[index]!;
    }
  }
}
class Slide {
  private last = -1;
  private readonly node: HTMLElement;
  constructor(selector: string) { this.node = element(selector); }
  set(index: number): void {
    if (index !== this.last) {
      this.last = index;
      this.node.style.transform = slides[index]!;
    }
  }
}
class Flag {
  private last = false;
  private readonly node: HTMLElement;
  constructor(selector: string, private readonly name = 'on') { this.node = element(selector); }
  set(on: boolean): void {
    if (on !== this.last) this.node.classList.toggle(this.name, this.last = on);
  }
}

/** The in-race display: speed, revs, boost, score, chain, route and short call-outs. */
export class Hud {
  metric = false;
  private readonly root = element('#hud');
  private readonly seated = new Flag('#hud', 'seated');
  private readonly speed = new Readout(element('#speed'));
  private readonly unit = new Readout(element('#unit'));
  private readonly gear = new Readout(element('#gear'));
  private readonly score = new Readout(element('#score'), formatInt);
  private readonly multiplier = new Readout(element('#multiplier'), (factor) => `×${factor}`);
  private readonly chain = new Readout(element('#chain'), (n) => `${n} in a row`);
  private readonly comboBox = element('#combo');
  private readonly chained = new Flag('#combo');
  private readonly comboTime = new Bar('#combo-time');
  /** A window slides over the lit copy of the scale while the scale inside stays put. */
  private readonly revs0 = new Slide('#revs');
  private readonly revs1 = new Slide('#revs svg');
  private readonly redlining = new Flag('.figures', 'red');
  private readonly boost = new Bar('#boost-fill');
  private readonly pedal = new Bar('#touch-boost-fill');
  private readonly primed = new Flag('#touch-boost', 'ready');
  private readonly viewName = new Readout(element('#touch-camera span'));
  private readonly boosting = new Flag('#hud', 'burning');
  private readonly spent = new Flag('.boost', 'low');
  private readonly draft = new Flag('#draft');
  private readonly wake = new Bar('#draft-fill');
  private readonly wash = new Flag('#wash');
  private readonly damage = new Bar('#damage-fill');
  private readonly hurt = new Flag('.damage', 'low');
  private readonly mending = new Flag('.damage', 'mend');
  private readonly struck = element('.damage');
  private readonly sign = element('#district');
  private readonly signName = new Readout(element('#district-name'));
  private readonly signDetail = new Readout(element('#district-detail'));
  private readonly board = element('#lesson');
  private cue: Cue | null = null;
  private readonly fork = element('#fork');
  private readonly choosing = new Flag('#fork');
  private readonly rightward = new Flag('#fork', 'right');
  private readonly forkSides = this.fork.querySelectorAll('div');
  private readonly yours0 = new Flag('#fork > :first-child', 'yours');
  private readonly yours1 = new Flag('#fork > :nth-child(2)', 'yours');
  private upcoming?: Split;
  private readonly forkDistance = new Readout(element('#fork-distance'));
  private readonly watched = new Flag('#trap-cue');
  private readonly fast = new Flag('#trap-cue', 'hot');
  private readonly trapDistance = new Readout(element('#trap-distance'));
  private readonly trapAim = new Readout(element('#trap-aim'));
  private readonly trapSpeed = new Readout(element('#trap-speed'));
  private readonly trapUnit = new Readout(element('#trap-unit'));
  /** The trap being announced, by its place in TRAPS, or -1. */
  private trap = -1;
  private readonly duel = element('#duel');
  private readonly dueling = new Flag('#duel');
  private readonly leading = new Flag('#duel', 'ahead');
  private readonly rivalName = new Readout(element('#duel-name'));
  private readonly rivalGap = new Readout(element('#duel-gap'));
  private readonly duelLead = new Bar('#duel-lead');
  private readonly duelTrail = new Bar('#duel-trail');
  private readonly duelRoad = new Bar('#duel-road');
  private dueled = false;
  private opponent = -1;
  private lastDuelKey = NaN;
  private lastGhostKey: number | null = null;
  private readonly gap = new Readout(element('#ghost-gap'));
  private readonly behind = new Flag('#ghost-gap', 'behind');
  private readonly goalBox = new Flag('#goal');
  private readonly goalTask = new Readout(element('#goal-task'));
  private readonly goalValue = new Readout(element('#goal-value'));
  private readonly goalClock = new Readout(element('#goal-clock'));
  private readonly hurry = new Flag('#goal-clock', 'hurry');
  private readonly goalFill = new Bar('#goal-fill');
  private readonly goalNext = new Readout(element('#goal-next'));
  private readonly ahead = new Flag('#goal-value', 'ahead');
  private readonly late = new Flag('#goal-value', 'late');
  private readonly goalStars = element('#goal-stars');
  private won = 0;
  private reach = 0;
  private challenge: Challenge | null = null;
  /** Two big callouts take turns, so a new one never waits for the last to leave. */
  private readonly shouts: { readonly node: HTMLElement; readonly label: Readout; readonly points: Readout; readonly room: Readout }[] = [];
  private nextShout = 0;
  private readonly calls: { node: HTMLElement; label: Readout; points: Readout }[] = [];
  private nextCall = 0;
  /** Unboxed timers and smoothed values: 0=shown, 1=scoreTime, 2=gaugeTime, 3=chassis, 4=mendT, 5=resultT, 6=gapT. */
  private readonly f = new Float64Array([0, Infinity, Infinity, 1, 0, 0, 0]);
  private readonly coarse = matchMedia('(pointer: coarse)');
  private district: District | null = null;
  private combo = 0;

  constructor(private readonly saved: Saved) {
    for (let i = 0; i < 2; i++) {
      const node = h('div'), label = h('em'), points = h('span'), room = h('i');
      node.addEventListener('animationend', (event) => {
        if (event.target === node) node.className = '';
      });
      node.append(h('b', {}, label), points, room);
      element('#callouts').append(node);
      this.shouts.push({ node, label: new Readout(label), points: new Readout(points), room: new Readout(room) });
    }
    const list = element('#calls');
    for (let i = 0; i < CALLS; i++) {
      const node = document.createElement('div');
      node.className = 'call';
      node.addEventListener('animationend', (event) => {
        if (event.animationName === 'announce') node.classList.remove('on');
      });
      const label = document.createElement('span'), points = document.createElement('b');
      node.append(label, points);
      list.append(node);
      this.calls.push({ node, label: new Readout(label), points: new Readout(points) });
    }
  }

  show(on: boolean): void {
    this.root.classList.toggle('on', on);
    if (on) this.f[1] = this.f[2] = Infinity;
    else {
      this.boosting.set(false);
      this.clearSigns();
    }
  }

  private clearSigns(): void {
    this.district = null;
    this.trap = -1;
    this.watched.set(false);
    this.fast.set(false);
  }

  reset(): void {
    this.combo = 0;
    this.f[0] = this.f[4] = this.f[5] = this.f[6] = 0;
    this.f[1] = this.f[2] = Infinity;
    this.f[3] = 1;
    this.lastDuelKey = NaN;
    this.score.set(0);
    for (let i = 0; i < this.calls.length; i++) this.calls[i]!.node.className = 'call';
    for (let i = 0; i < this.shouts.length; i++) this.shouts[i]!.node.className = '';
    this.clearSigns();
    this.boosting.set(false);
    this.dueling.set(false);
    this.clearGhost();
  }

  coach(cue: Cue | null): void {
    if (cue === this.cue) return;
    this.cue = cue;
    this.board.classList.toggle('on', !!cue);
    if (!cue) return;
    this.board.replaceChildren(...cue.keys.map((key) => h('kbd', { text: key })), h('b', { text: cue.text }));
    replay(this.board, 'on');
  }

  /** Light the camera in use. */
  view(mode: CameraMode): void {
    const at = CAMERA_MODES.indexOf(mode), box = element('#views');
    box.style.setProperty('--at', String(at));
    [...box.querySelectorAll('button')].forEach((button, i) => { button.ariaPressed = String(i === at); });
    this.viewName.set(CAMERA_NAMES[mode]);
  }

  /** Put a challenge's goal where the score usually leads, or take it away. */
  setGoal(challenge: Challenge | null): void {
    this.challenge = challenge;
    this.goalBox.set(!!challenge);
    this.root.classList.toggle('trial', !!challenge);
    if (!challenge) return;
    this.goalTask.set(COUNTS[challenge.goal.measure]);
    this.goalStars.replaceChildren(...starRow(0));
    this.won = this.reach = 0;
    this.ahead.set(false);
    this.late.set(false);
  }

  /** Where the challenge stands. True when another star has just been won. */
  judge({ value, stars, clock, progress, target, reach, split, over }: Verdict): boolean {
    const challenge = this.challenge!, sprint = challenge.goal.measure === 'sprint';
    // A sprint counts its own clock up and leads with the gap to the star's pace, the way a split board does.
    if (sprint) {
      const gap = Math.round(split * 10) / 10;
      this.goalValue.set(target === null ? 'Too late' : `${gap > 0 ? '+' : '−'}${Math.abs(gap).toFixed(1)}`);
      this.ahead.set(target !== null && gap <= 0);
      this.late.set(target === null || gap > 0);
      // The stars start in hand and go out as the clock runs past each one.
      if (reach !== this.reach) [...this.goalStars.children].forEach((star, i) => star.classList.toggle('held', i < reach));
      this.reach = reach;
    } else this.goalValue.set(goalText(challenge, Math.floor(value), this.metric));
    this.goalNext.set(target === null ? '' : goalText(challenge, target, this.metric));
    this.goalClock.set(clockText(clock));
    this.hurry.set(!sprint && clock < 10);
    this.goalFill.set(Math.round(progress * 500));
    if (sprint ? !over : stars <= this.won) return false;
    this.won = stars;
    this.goalStars.replaceChildren(...starRow(stars));
    return stars > 0;
  }

  /** `lead` is how far ahead of the ghost the car runs, metres. */
  update(sim: Sim, dt: number, seated: boolean, lead: number | null = null): void {
    const { player, scoring } = sim, pf = sim.pose.f, plf = player.f, scf = scoring.f, f = this.f;
    const poseS = pf[Po.S]!, poseD = pf[Po.D]!, poseV = pf[Po.V]!;
    this.seated.set(seated);
    const shown = f[0] = f[0]! + (scf[Sc.Score]! - f[0]!) * (dt * 9 < 1 ? dt * 9 : 1);
    // Let the digits settle between readings while the gauge continues at display rate.
    const scoreT = f[1]! + dt;
    const reading = scoreT >= 1 / 12;
    if (reading) {
      f[1] = scoreT < 1 ? scoreT % (1 / 12) : 0;
      this.score.set(Math.round(shown));
      this.speed.set(Math.round(poseV * (this.metric ? 3.6 : MPH)));
      this.unit.set(this.metric ? 'km/h' : 'mph');
      this.gear.set(player.tune.gears.length > 1 ? player.gear : 'D');
    } else f[1] = scoreT;
    const dmg = plf[Pl.Damage]!, chassis = 1 - (dmg < 1 ? dmg : 1), prevChassis = f[3]!;
    // Flash on a knock, glow for a moment on a repair.
    if (chassis < prevChassis - .02) replay(this.struck, 'struck');
    if (chassis > prevChassis + .005) f[4] = .7;
    const mendT = f[4] = f[4]! - dt;
    f[3] = chassis;
    const { combo } = scoring;
    if (combo > this.combo) replay(this.comboBox, 'bump');
    this.combo = combo;
    // Cap continuous DOM gauge writes to 60 Hz so uncapped 200-300 fps rendering does not churn Blink style recalculations.
    const gaugeT = f[2]! + dt;
    if (gaugeT >= 1 / 60) {
      f[2] = gaugeT < 1 ? gaugeT % (1 / 60) : 0;
      const rawRpm = plf[Pl.Rpm]!, rpm = rawRpm < 1 ? rawRpm : 1, shift = Math.round(rpm * 250);
      this.revs0.set(shift);
      this.revs1.set(500 - shift);
      this.redlining.set(rpm >= redline);
      const boost = plf[Pl.Boost]!, boostIdx = Math.round(boost * 500);
      this.boost.set(boostIdx);
      if (this.coarse.matches) {
        this.pedal.set(boostIdx);
        this.primed.set(player.boosting || boost >= BOOST_READY);
      }
      this.boosting.set(player.boosting);
      this.spent.set(!player.boosting && boost < BOOST_READY);
      this.damage.set(Math.round(chassis * 500));
      this.hurt.set(chassis < .35);
      this.mending.set(mendT > 0);
      const draft = scf[Sc.Draft]!, drafting = draft > .18;
      this.draft.set(drafting);
      if (drafting) this.wake.set(Math.round(draft * 500));
      this.wash.set(plf[Pl.Standing]! > .7);
      this.chained.set(combo > 0);
      if (combo > 0) {
        this.multiplier.set(TIERS[scoring.tier]!.factor * scoring.multiplier);
        this.chain.set(combo);
        const ct = scf[Sc.ComboT]! / COMBO_TIME;
        this.comboTime.set(Math.round((ct < 1 ? ct : 1) * 500));
      }
    } else f[2] = gaugeT;
    if (this.dueled || sim.duel.phase === 'race' || sim.duel.phase === 'challenge' || f[5]! > 0) this.race(sim.duel, dt, reading);
    this.preview(poseS, poseD);
    this.approach(sim, reading);
    if (lead !== null) this.follow(poseV, dt, lead);
    else if (this.lastGhostKey !== null) this.clearGhost();
    const district = routeDistrict(poseS, poseD);
    if (district !== this.district) {
      this.district = district;
      this.sign.dataset.district = district.id;
      this.signName.set(district.name);
      this.signDetail.set(district.detail);
      replay(this.sign, 'show');
    }
  }

  /** The gantry over the next fork. The lit panel is the road the car will take from this lane. */
  private preview(s: number, d: number): void {
    const split = s > KENNEDY_SPLIT.from - FORK_NOTICE && s < DECK.to ? splitAt(s, FORK_NOTICE) : undefined;
    const toFork = split ? split.from - s : 0, choosing = toFork > 0;
    this.choosing.set(choosing);
    const taken = choosing || this.dueled, covered = taken || !!this.cue;
    if (this.board.hidden !== taken) this.board.hidden = taken;
    if (this.sign.hidden !== covered) this.sign.hidden = covered;
    if (!choosing || !split) return;
    if (split !== this.upcoming) {
      this.upcoming = split;
      for (let i = 0; i < 2; i++) {
        const node = this.forkSides[i]!, route = ROUTES[i ? split.right : split.left];
        node.querySelector('b')!.textContent = route.name;
        node.querySelector('span')!.textContent = route.detail;
      }
    }
    const right = d > split.divider;
    this.rightward.set(right);
    this.yours0.set(!right);
    this.yours1.set(right);
    this.forkDistance.set(roadText(toFork, this.metric));
  }

  /** The next speed trap: how far, the speed to beat there, and whether the car is doing it. */
  private approach({ track, player, pose, scoring }: Sim, reading: boolean): void {
    // From the car itself and not the picture of it, which is a step behind: the trap has gone off by then.
    const s = player.f[Pl.S]!, next = trapAhead(track, s, TRAP_NOTICE), opened = next !== this.trap;
    this.watched.set((this.trap = next) >= 0);
    // It is held against the speed on the display, so it takes its readings when that does.
    if (next < 0 || !reading && !opened) return;
    const { metric } = this, trap = TRAPS[next]!, { district } = trap;
    // On a second lap the pass to beat may be from the first, which is not in the career yet.
    const best = Math.max(this.saved.career.traps?.[district] ?? 0, scoring.clocked[district] ?? 0);
    this.trapDistance.set(roadText(track.wrap(trap.s - s), metric));
    this.trapAim.set(best ? 'PB' : 'Beat');
    this.trapSpeed.set(speedFigure(best || trap.mph, metric));
    this.trapUnit.set(metric ? 'km/h' : 'mph');
    this.fast.set(clears(trap, best, pose.f[Po.V]! * MPH));
  }

  /** The race with a rival: who, how far apart, and how much road is left to settle it. The player sits at the middle of the bar. */
  private race(duel: Duel, dt: number, reading: boolean): void {
    const resultT = this.f[5] = this.f[5]! - dt;
    const racing = duel.phase === 'race', on = racing || duel.phase === 'challenge' || resultT > 0, opened = on && !this.dueled;
    this.dueling.set(this.dueled = on);
    // The gap moves slowly enough that the bars need no more readings than the figure.
    if (!on || !reading && !opened || !racing && resultT > 0) return;
    const share = duel.gap / CLEAR, ahead = duel.gap > 0;
    if (duel.rival !== this.opponent) {
      const { id, name } = RIVALS[this.opponent = duel.rival]!;
      this.duel.style.setProperty('--rival', GLOWS[id].css);
      this.rivalName.set(name);
    }
    if (racing) {
      const shown = Math.round(this.metric ? duel.gap : duel.gap * 3.281);
      const key = shown * 4 + (ahead ? 2 : 0) + (this.metric ? 1 : 0);
      if (key !== this.lastDuelKey) {
        this.lastDuelKey = key;
        this.rivalGap.set(`${ahead ? '+' : '−'}${Math.abs(shown)} ${this.metric ? 'm' : 'ft'}`);
      }
    } else if (this.lastDuelKey !== Infinity) {
      this.lastDuelKey = Infinity;
      this.rivalGap.set('Challenge');
    }
    this.leading.set(ahead);
    this.duelLead.set(Math.round(500 * Math.min(1, Math.max(0, share))));
    this.duelTrail.set(Math.round(500 * Math.min(1, Math.max(0, -share))));
    this.duelRoad.set(Math.round(500 * Math.min(1, duel.raced / SECTOR)));
  }

  /** Leave how it ended on the display for a moment. */
  private settled(text: string, won: boolean): void {
    this.f[5] = 2.8;
    this.lastDuelKey = NaN;
    this.rivalGap.set(text);
    this.leading.set(won);
  }

  private clearGhost(): void {
    this.lastGhostKey = null;
    this.gap.set('');
    this.behind.set(false);
  }

  /** The gap to the ghost. */
  private follow(speed: number, dt: number, lead: number): void {
    // Four readings a second are as many as anyone can use.
    const t = this.f[6]! + dt;
    if (t < .25) {
      this.f[6] = t;
      return;
    }
    this.f[6] = 0;
    const seconds = lead / Math.max(20, speed);
    this.behind.set(seconds < 0);
    const tenths = Math.round(Math.abs(seconds) * 10), key = seconds < 0 ? -tenths - 1 : tenths;
    if (key !== this.lastGhostKey) {
      this.lastGhostKey = key;
      this.gap.set(`Best run ${seconds < 0 ? '+' : '−'}${(tenths / 10).toFixed(1)} s`);
    }
  }

  event(e: ScoreEvent | DuelEvent | Extract<SimEvent, { kind: 'route' }>): void {
    switch (e.kind) {
      case 'near-miss': return this.shout(GRADE[e.grade], e.points, `${e.grade} ${e.side < 0 ? 'left' : 'right'}`, this.metric ? centimetres[Math.ceil(e.room * 100)] : inches[Math.ceil(e.room * 39.37)]);
      case 'needle': return this.shout('Thread the needle!', e.points, 'needle');
      case 'clear-lane': return this.shout('Clear lane', e.points, 'clear');
      case 'trap': return this.shout('Speed trap', e.points, 'trap', speedText(e.mph, this.metric));
      case 'slipstream': return this.call('Slipstream', e.points, '');
      case 'flyover': return this.shout('Flyover clear', e.points, 'needle');
      case 'route': return this.call(ROUTES[e.branch].name, 0, 'tier');
      // The panel drops in by itself.
      case 'challenge': return;
      case 'duel': return this.shout('Race!', 0, 'needle');
      case 'overtake': return this.call('Overtake', e.points, '');
      case 'beaten':
        this.settled('Beaten', true);
        return this.shout(e.clear ? 'Left standing' : 'First to the line', e.points, 'needle');
      case 'lost': return this.settled('Got away', false);
      case 'tier': return this.call(TIERS[e.tier]!.name, 0, 'tier');
    }
    const _exhaustive: never = e;
    return _exhaustive;
  }

  /** Is something being called out in the middle of the road? */
  get shouting(): boolean {
    return Boolean(this.shouts[0]!.node.className || this.shouts[1]!.node.className);
  }

  /** Big, brief and in the middle of the road, thrown in from the side it happened on. */
  shout(label: string, points: number, tone: string, room = ''): void {
    const last = this.shouts[this.nextShout]!;
    this.nextShout ^= 1;
    const slot = this.shouts[this.nextShout]!;
    last.node.className = '';
    slot.label.set(label);
    slot.points.set(points ? `+${formatInt(points)}` : '');
    slot.room.set(room);
    slot.node.className = tone;
    replay(slot.node, 'on');
  }

  private call(label: string, points: number, tone: string): void {
    const slot = this.calls[this.nextCall]!;
    this.nextCall = (this.nextCall + 1) % CALLS;
    slot.label.set(label);
    slot.points.set(points ? `+${formatInt(points)}` : '');
    slot.node.className = `call ${tone}`;
    slot.node.parentElement!.append(slot.node);
    replay(slot.node, 'on');
  }
}

/** Restart a CSS animation without forcing a layout: the Web Animations API rewinds it directly. */
function replay(node: HTMLElement, name: string): void {
  node.classList.add(name);
  for (const animation of node.getAnimations()) {
    animation.cancel();
    animation.play();
  }
}

/** The camera switch on the driving display. A click goes straight to a view. */
export function bindViews(pick: (mode: CameraMode) => void): void {
  element('#views').replaceChildren(icon('view-icon'), h('div', {}, ...CAMERA_MODES.map((mode) => {
    const button = h('button', { text: CAMERA_NAMES[mode], data: { view: mode }, onclick: () => pick(mode) });
    // Leave the keyboard with the car.
    button.tabIndex = -1;
    button.addEventListener('pointerdown', (e) => e.preventDefault());
    return button;
  })), h('kbd', { text: 'C' }));
}
