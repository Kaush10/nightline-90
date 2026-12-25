import { BOOST_READY, MPH } from '../sim/player';
import { COMBO_TIME, type ScoreEvent, TIERS } from '../sim/scoring';
import type { Sim, SimEvent } from '../sim/sim';
import type { Challenge, Verdict } from '../career/challenges';
import { CAMERA_MODES, CAMERA_NAMES, type CameraMode } from '../render/cameraRig';
import type { District } from '../world/corridor';
import { routeDistrict, ROUTES, type Split, splitAt } from '../world/fork';
import { COUNTS, goalText } from './careerScreen';
import { element, h, icon, starRow } from './dom';
import type { Action, Input } from './input';

const CALLS = 3;
/** The fork is announced this far ahead of its nose, metres. */
const FORK_NOTICE = 1150;
const MILE = 1609.344;
const metres = Array.from({ length: Math.ceil(FORK_NOTICE / 100) + 1 }, (_, i) => `${i * 100} m`);
const feet = Array.from({ length: Math.ceil(5280 / 4 / 100) + 1 }, (_, i) => `${i * 100} ft`);
const miles = Array.from({ length: Math.ceil(FORK_NOTICE / MILE * 10) + 1 }, (_, i) => `${i / 10} mi`);
/** How close, in the units a driver would brag in. A near miss is under 1.72 m. */
const inches = Array.from({ length: 69 }, (_, i) => `${i} in`), centimetres = Array.from({ length: 173 }, (_, i) => `${i} cm`);
const GRADE = { near: 'Near miss', close: 'Close call', razor: 'Razor close' } as const;

/** Writes text only when it changes, so a still HUD costs nothing. */
class Readout {
  private last: string | number = '';
  private readonly text: Text;
  constructor(node: Element, private readonly format: (value: number) => string = String) {
    this.text = document.createTextNode(node.textContent);
    node.replaceChildren(this.text);
  }
  set(value: string | number): void {
    if (value === this.last) return;
    this.last = value;
    this.text.data = typeof value === 'number' ? this.format(value) : value;
  }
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

function motion(node: HTMLElement) {
  let last: string;
  return (value: string) => {
    if (last !== value) node.style.transform = last = value;
  };
}
const bar = (selector: string) => {
  const set = motion(element(selector));
  return (value: number) => set(scales[Math.round(value * 500)]!);
};
const flag = (selector: string, name = 'on') => {
  const node = element(selector);
  let last = false;
  return (on: boolean) => {
    if (on !== last) node.classList.toggle(name, last = on);
  };
};

/** The in-race display: speed, revs, boost, score, chain, route and short call-outs. */
export class Hud {
  metric = false;
  private readonly root = element('#hud');
  private readonly seated = flag('#hud', 'seated');
  private readonly speed = new Readout(element('#speed'));
  private readonly unit = new Readout(element('#unit'));
  private readonly gear = new Readout(element('#gear'));
  private readonly score = new Readout(element('#score'), new Intl.NumberFormat('en-US').format);
  private readonly multiplier = new Readout(element('#multiplier'), (factor) => `×${factor}`);
  private readonly chain = new Readout(element('#chain'), (n) => `${n} in a row`);
  private readonly comboBox = element('#combo');
  private readonly chained = flag('#combo');
  private readonly comboTime = bar('#combo-time');
  /** A window slides over the lit copy of the scale while the scale inside stays put. */
  private readonly revs = [motion(element('#revs')), motion(element('#revs svg'))] as const;
  private readonly redlining = flag('.figures', 'red');
  private readonly boost = bar('#boost-fill');
  private readonly pedal = bar('#touch-boost-fill');
  private readonly primed = flag('#touch-boost', 'ready');
  private readonly viewName = new Readout(element('#touch-camera span'));
  private readonly boosting = flag('.boost', 'hot');
  private readonly spent = flag('.boost', 'low');
  private readonly draft = flag('#draft');
  private readonly wake = bar('#draft-fill');
  private readonly wash = flag('#wash');
  private readonly damage = bar('#damage-fill');
  private readonly hurt = flag('.damage', 'low');
  private readonly mending = flag('.damage', 'mend');
  private readonly struck = element('.damage');
  private chassis = 1;
  private mendT = 0;
  private readonly sign = element('#district');
  private readonly signName = new Readout(element('#district-name'));
  private readonly signDetail = new Readout(element('#district-detail'));
  private readonly fork = element('#fork');
  private readonly choosing = flag('#fork');
  private readonly rightward = flag('#fork', 'right');
  private readonly forkSides = this.fork.querySelectorAll('div');
  private readonly yours = [flag('#fork > :first-child', 'yours'), flag('#fork > :nth-child(2)', 'yours')] as const;
  private upcoming?: Split;
  private readonly forkDistance = new Readout(element('#fork-distance'));
  private readonly gap = new Readout(element('#ghost-gap'));
  private readonly behind = flag('#ghost-gap', 'behind');
  private gapT = 0;
  private readonly goalBox = flag('#goal');
  private readonly goalTask = new Readout(element('#goal-task'));
  private readonly goalValue = new Readout(element('#goal-value'));
  private readonly goalClock = new Readout(element('#goal-clock'));
  private readonly hurry = flag('#goal-clock', 'hurry');
  private readonly goalFill = bar('#goal-fill');
  private readonly goalNext = new Readout(element('#goal-next'));
  private readonly ahead = flag('#goal-value', 'ahead');
  private readonly late = flag('#goal-value', 'late');
  private readonly goalStars = element('#goal-stars');
  private won = 0;
  private reach = 0;
  private challenge: Challenge | null = null;
  /** Two big callouts take turns, so a new one never waits for the last to leave. */
  private readonly shouts: { readonly node: HTMLElement; readonly label: Readout; readonly points: Readout; readonly room: Readout }[] = [];
  private nextShout = 0;
  private readonly calls: { node: HTMLElement; label: Readout; points: Readout }[] = [];
  private nextCall = 0;
  private shown = 0;
  private scoreTime = 0;
  private district: District | null = null;
  private combo = 0;

  constructor() {
    for (let i = 0; i < 2; i++) {
      const node = document.createElement('div'), label = document.createElement('b'), points = document.createElement('span'), room = document.createElement('i');
      node.addEventListener('animationend', (event) => {
        if (event.target === node) node.className = '';
      });
      node.append(label, points, room);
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
    if (!on) this.district = null;
  }

  reset(): void {
    this.shown = this.combo = this.gapT = this.scoreTime = 0;
    this.score.set(0);
    for (const { node } of this.calls) node.className = 'call';
    for (const { node } of this.shouts) node.className = '';
    this.district = null;
    this.chassis = 1;
    this.mendT = 0;
    this.gap.set('');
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
    this.goalBox(!!challenge);
    this.root.classList.toggle('trial', !!challenge);
    if (!challenge) return;
    this.goalTask.set(COUNTS[challenge.goal.measure]);
    this.goalStars.replaceChildren(...starRow(0));
    this.won = this.reach = 0;
    this.ahead(false);
    this.late(false);
  }

  /** Where the challenge stands. True when another star has just been won. */
  judge({ value, stars, clock, progress, target, reach, split, over }: Verdict): boolean {
    const challenge = this.challenge!, sprint = challenge.goal.measure === 'sprint', tenths = Math.floor(clock * 10) / 10;
    // A sprint counts its own clock up and leads with the gap to the star's pace, the way a split board does.
    if (sprint) {
      const gap = Math.round(split * 10) / 10;
      this.goalValue.set(target === null ? 'Too late' : `${gap > 0 ? '+' : '−'}${Math.abs(gap).toFixed(1)}`);
      this.ahead(target !== null && gap <= 0);
      this.late(target === null || gap > 0);
      // The stars start in hand and go out as the clock runs past each one.
      if (reach !== this.reach) [...this.goalStars.children].forEach((star, i) => star.classList.toggle('held', i < reach));
      this.reach = reach;
    } else this.goalValue.set(goalText(challenge, Math.floor(value), this.metric));
    this.goalNext.set(target === null ? '' : goalText(challenge, target, this.metric));
    this.goalClock.set(`${Math.floor(tenths / 60)}:${(tenths % 60).toFixed(1).padStart(4, '0')}`);
    this.hurry(!sprint && clock < 10);
    this.goalFill(progress);
    if (sprint ? !over : stars <= this.won) return false;
    this.won = stars;
    this.goalStars.replaceChildren(...starRow(stars));
    return stars > 0;
  }

  /** `lead` is how far ahead of the ghost the car runs, metres. */
  update(sim: Sim, dt: number, seated: boolean, lead: number | null = null): void {
    const { player, scoring, pose } = sim;
    this.seated(seated);
    this.speed.set(Math.round(pose.v * (this.metric ? 3.6 : MPH)));
    this.unit.set(this.metric ? 'km/h' : 'mph');
    this.gear.set(player.tune.gears.length > 1 ? player.gear : 'D');
    const rpm = Math.min(1, player.rpm), shift = Math.round(rpm * 250);
    this.revs[0](slides[shift]!);
    this.revs[1](slides[500 - shift]!);
    this.redlining(rpm >= redline);
    this.boost(player.boost);
    this.pedal(player.boost);
    this.primed(player.boosting || player.boost >= BOOST_READY);
    this.boosting(player.boosting);
    this.spent(!player.boosting && player.boost < BOOST_READY);
    this.shown += (scoring.score - this.shown) * Math.min(1, dt * 9);
    // Let the digits settle between readings while the gauge continues at display rate.
    this.scoreTime += dt;
    if (this.scoreTime >= 1 / 30) {
      this.scoreTime %= 1 / 30;
      this.score.set(Math.round(this.shown));
    }
    const chassis = 1 - Math.min(1, player.damage);
    this.damage(chassis);
    this.hurt(chassis < .35);
    // Flash on a knock, glow for a moment on a repair.
    if (chassis < this.chassis - .02) replay(this.struck, 'struck');
    if (chassis > this.chassis + .005) this.mendT = .7;
    this.mendT -= dt;
    this.mending(this.mendT > 0);
    this.chassis = chassis;
    this.draft(scoring.draft > .18);
    if (scoring.draft > .18) this.wake(scoring.draft);
    this.wash(player.standing > .7);
    const { combo } = scoring;
    this.chained(combo > 0);
    if (combo > 0) {
      this.multiplier.set(TIERS[scoring.tier]!.factor * scoring.multiplier);
      this.chain.set(combo);
      this.comboTime(Math.min(1, scoring.comboT / COMBO_TIME));
      if (combo > this.combo) replay(this.comboBox, 'bump');
    }
    this.combo = combo;
    this.preview(pose.s, pose.d);
    this.follow(pose.v, dt, lead);
    const district = routeDistrict(pose.s, pose.d);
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
    const split = splitAt(s, FORK_NOTICE), toFork = split ? split.from - s : 0, choosing = toFork > 0;
    this.choosing(choosing);
    if (this.sign.hidden !== choosing) this.sign.hidden = choosing;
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
    this.rightward(right);
    this.yours[0](!right);
    this.yours[1](right);
    // Rounded the way road signs are, so it changes a few times on the way in and not every frame.
    this.forkDistance.set(this.metric ? metres[Math.ceil(toFork / 100)]!
      : toFork > MILE / 4 ? miles[Math.ceil(toFork / MILE * 10)]! : feet[Math.ceil(toFork * 3.281 / 100)]!);
  }

  /** The gap to the ghost. */
  private follow(speed: number, dt: number, lead: number | null): void {
    // Four readings a second are as many as anyone can use.
    if (lead === null || (this.gapT += dt) < .25) return;
    this.gapT = 0;
    const seconds = lead / Math.max(20, speed);
    this.behind(seconds < 0);
    this.gap.set(`Best run ${seconds < 0 ? '+' : '−'}${Math.abs(seconds).toFixed(1)} s`);
  }

  event(e: ScoreEvent | Extract<SimEvent, { kind: 'route' }>): void {
    switch (e.kind) {
      case 'near-miss': return this.shout(GRADE[e.grade], e.points, `${e.grade} ${e.side < 0 ? 'left' : 'right'}`, this.metric ? centimetres[Math.ceil(e.room * 100)] : inches[Math.ceil(e.room * 39.37)]);
      case 'needle': return this.shout('Thread the needle!', e.points, 'needle');
      case 'slipstream': return this.call('Slipstream', e.points, '');
      case 'flyover': return this.shout('Flyover clear', e.points, 'needle');
      case 'route': return this.call(ROUTES[e.branch].name, 0, 'tier');
      case 'tier': return this.call(TIERS[e.tier]!.name, 0, 'tier');
    }
    const _exhaustive: never = e;
    return _exhaustive;
  }

  /** Big, brief and in the middle of the road, thrown in from the side it happened on. */
  shout(label: string, points: number, tone: string, room = ''): void {
    const last = this.shouts[this.nextShout]!;
    this.nextShout ^= 1;
    const slot = this.shouts[this.nextShout]!;
    last.node.className = '';
    slot.label.set(label);
    slot.points.set(points ? `+${points.toLocaleString('en-US')}` : '');
    slot.room.set(room);
    slot.node.className = tone;
    replay(slot.node, 'on');
  }

  private call(label: string, points: number, tone: string): void {
    const slot = this.calls[this.nextCall]!;
    this.nextCall = (this.nextCall + 1) % CALLS;
    slot.label.set(label);
    slot.points.set(points ? `+${points.toLocaleString('en-US')}` : '');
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

/** Widest a thumb slides from where it lands to full lock, and the clear space round the knob, px. */
const SLIDE = 74, KNOB = 36;

/** Thumb steering on the left, pedals and switches under the right thumb. */
export function bindTouch(input: Input, act: (action: Action) => void): void {
  const pad = element('#steer-pad'), rail = element('#steer-rail'), knob = element('#steer-knob');
  let left = 0, origin = 0, reach = 0;
  const move = (x: number) => {
    const t = Math.max(-1, Math.min(1, (x - origin) / reach));
    input.touch.steer = Math.sign(t) * Math.pow(Math.abs(t), 1.3);
    knob.style.transform = `translateX(${t * reach}px)`;
  };
  pad.addEventListener('pointerdown', (e) => {
    pad.setPointerCapture(e.pointerId);
    const width = pad.clientWidth;
    left = pad.getBoundingClientRect().left;
    reach = Math.min(SLIDE, width / 2 - KNOB);
    // The rail comes to the thumb, so nobody has to look for it.
    origin = Math.max(left + reach + KNOB, Math.min(left + width - reach - KNOB, e.clientX));
    rail.style.transform = `translateX(${origin - left - width / 2}px)`;
    pad.classList.add('held');
    input.touch.used = true;
    move(e.clientX);
  });
  pad.addEventListener('pointermove', (e) => {
    if (pad.hasPointerCapture(e.pointerId)) move(e.clientX);
  });
  pad.addEventListener('lostpointercapture', () => {
    input.touch.steer = 0;
    pad.classList.remove('held');
    knob.style.transform = rail.style.transform = '';
  });
  for (const key of ['brake', 'boost', 'gas'] as const) {
    const button = element(`#touch-${key}`);
    const set = (on: boolean) => {
      input.touch[key] = on;
      button.classList.toggle('held', on);
      if (on) input.touch.used = true;
    };
    button.addEventListener('pointerdown', (e) => {
      button.setPointerCapture(e.pointerId);
      set(true);
    });
    button.addEventListener('lostpointercapture', () => set(false));
  }
  // Switches answer the thumb landing. The two that stop the game wait for it to lift, so a brush does nothing.
  element('#touch-flash').addEventListener('pointerdown', () => act('flash'));
  element('#touch-camera').addEventListener('pointerdown', () => act('camera'));
  element('#touch-skip').addEventListener('click', () => act('track'));
  element('#touch-pause').addEventListener('click', () => act('pause'));
}
