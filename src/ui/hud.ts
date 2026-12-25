import { BOOST_READY, MPH } from '../sim/player';
import { COMBO_TIME, type ScoreEvent, TIERS } from '../sim/scoring';
import type { Sim, SimEvent } from '../sim/sim';
import { type District, DISTRICTS, districtAt, LOOP_LENGTH } from '../world/corridor';
import { routeDistrict, ROUTES, type Split, splitAt } from '../world/fork';
import type { Input } from './input';

const element = <T extends Element>(selector: string): T => document.querySelector<T>(selector)!;
const CALLS = 4;
/** The fork is announced this far ahead of its nose, metres. */
const FORK_NOTICE = 1150;
const MILE = 1609.344;
const metres = Array.from({ length: Math.ceil(FORK_NOTICE / 100) + 1 }, (_, i) => `${i * 100} m`);
const feet = Array.from({ length: Math.ceil(5280 / 4 / 100) + 1 }, (_, i) => `${i * 100} ft`);
const miles = Array.from({ length: Math.ceil(FORK_NOTICE / MILE * 10) + 1 }, (_, i) => `${i / 10} mi`);
const GRADE = { near: 'Near miss', close: 'Close call', razor: 'Razor' } as const;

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

// Group scores by thousands without formatting a new string each frame.
const numbers = Array.from({ length: 1000 }, (_, i) => String(i));
const groups = numbers.map(s => ',' + s.padStart(3, '0'));

class Score {
  private readonly millions: Readout;
  private readonly thousands: Readout;
  private readonly ones: Readout;

  constructor(node: Element) {
    const a = document.createElement('span'), b = document.createElement('span'), c = document.createElement('span');
    node.replaceChildren(a, b, c);
    this.millions = new Readout(a);
    this.thousands = new Readout(b);
    this.ones = new Readout(c);
  }

  set(value: number): void {
    const high = Math.floor(value / 1000000), mid = Math.floor(value / 1000) % 1000;
    this.millions.set(high || '');
    this.thousands.set(high ? groups[mid]! : mid ? numbers[mid]! : '');
    this.ones.set((high || mid ? groups : numbers)[value % 1000]!);
  }
}

const scales = Array.from({ length: 1001 }, (_, i) => `scaleX(${i / 1000})`);
/** From one width to the left to one width to the right. */
const slides = Array.from({ length: 2001 }, (_, i) => `translateX(${i / 10 - 100}%)`);

const TICKS = 64, LIMITER = 8;
let redline = 0;
/** Draw the rev counter. Ticks grow towards the limiter and turn red where this car's engine runs out. */
export function dial(red: number): void {
  if (red === redline) return;
  redline = red;
  const marks = [];
  for (let i = 0; i <= TICKS; i++) {
    const ratio = i / TICKS, x = 2 + 296 * ratio, major = i % (TICKS / LIMITER) === 0;
    marks.push(`<path d="M${x} 27v${-(8 + 15 * ratio * ratio + (major ? 4 : 0))}" stroke="${ratio >= red ? 'var(--ruby)' : 'currentColor'}" stroke-width="${major ? 2.6 : 1.7}"/>`);
    if (major && i) marks.push(`<text x="${Math.min(x, 296)}" y="39">${i / TICKS * LIMITER}</text>`);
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
  return (value: number) => set(scales[Math.round(value * 1000)]!);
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
  private readonly root = element<HTMLElement>('#hud');
  private readonly seated = flag('#hud', 'seated');
  private readonly speed = new Readout(element('#speed'));
  private readonly unit = new Readout(element('#unit'));
  private readonly gear = new Readout(element('#gear'));
  private readonly score = new Score(element('#score'));
  private readonly multiplier = new Readout(element('#multiplier'), (factor) => `×${factor}`);
  private readonly chain = new Readout(element('#chain'), (n) => `Chain ${n}`);
  private readonly comboBox = element<HTMLElement>('#combo');
  private readonly chained = flag('#combo');
  private readonly comboTime = bar('#combo-time');
  /** A window slides over the lit copy of the scale while the scale inside stays put. */
  private readonly revs = [motion(element('#revs')), motion(element('#revs svg'))] as const;
  private readonly redlining = flag('.figures', 'red');
  private readonly charge = new Readout(element('#charge'), (n) => `${n}%`);
  private readonly boost = bar('#boost-fill');
  private readonly boosting = flag('.boost', 'hot');
  private readonly spent = flag('.boost', 'low');
  private readonly draft = flag('#draft');
  private readonly wake = bar('#draft-fill');
  private readonly wash = flag('#wash');
  private readonly damage = bar('#damage-fill');
  private readonly damaged = flag('.damage');
  private readonly sign = element<HTMLElement>('#district');
  private readonly signName = new Readout(element('#district-name'));
  private readonly signDetail = new Readout(element('#district-detail'));
  private readonly fork = element<HTMLElement>('#fork');
  private readonly choosing = flag('#fork');
  private readonly rightward = flag('#fork', 'right');
  private readonly forkSides = this.fork.querySelectorAll('div');
  private readonly yours = [flag('#fork > :first-child', 'yours'), flag('#fork > :nth-child(2)', 'yours')] as const;
  private upcoming?: Split;
  private readonly forkDistance = new Readout(element('#fork-distance'));
  private readonly legs = DISTRICTS.map(({ start }, i) => {
    const leg = document.createElement('i');
    leg.style.flexGrow = String((DISTRICTS[i + 1]?.start ?? LOOP_LENGTH) - start);
    return leg;
  });
  private readonly here = motion(element('#route-here'));
  private readonly routeName = new Readout(element('#route-name'));
  private readonly routeNext = new Readout(element('#route-next'));
  private readonly runTime = new Readout(element('#run-time'), (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
  private readonly gap = new Readout(element('#ghost-gap'));
  private readonly behind = flag('#ghost-gap', 'behind');
  private gapT = 0;
  private leg = -1;
  private tenths = -1;
  private readonly calls: { node: HTMLElement; label: Readout; points: Readout }[] = [];
  private nextCall = 0;
  private shown = 0;
  private district: District | null = null;
  private combo = 0;

  constructor() {
    const list = element<HTMLElement>('#calls');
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
    element('.strip').prepend(...this.legs);
  }

  show(on: boolean): void {
    this.root.classList.toggle('on', on);
    if (!on) this.district = null;
  }

  reset(): void {
    this.shown = this.combo = this.gapT = 0;
    for (const { node } of this.calls) node.className = 'call';
    this.district = null;
    this.gap.set('');
  }

  /** `lead` is how far ahead of the ghost the car runs, metres. */
  update(sim: Sim, dt: number, seated: boolean, lead: number | null = null): void {
    const { player, scoring, pose } = sim;
    this.seated(seated);
    this.speed.set(numbers[Math.round(pose.v * (this.metric ? 3.6 : MPH))]!);
    this.unit.set(this.metric ? 'km/h' : 'mph');
    this.gear.set(numbers[player.gear]!);
    const rpm = Math.min(1, player.rpm), shift = Math.round(rpm * 250) * 4;
    this.revs[0](slides[shift]!);
    this.revs[1](slides[2000 - shift]!);
    this.redlining(rpm >= redline);
    this.charge.set(Math.round(player.boost * 100));
    this.boost(player.boost);
    this.boosting(player.boosting);
    this.spent(!player.boosting && player.boost < BOOST_READY);
    this.shown += (scoring.score - this.shown) * Math.min(1, dt * 9);
    this.score.set(Math.round(this.shown));
    if (player.damage > .02) this.damage(1 - Math.min(1, player.damage));
    this.damaged(player.damage > .02);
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
    this.follow(sim, dt, lead);
    const district = routeDistrict(pose.s, pose.d);
    if (district !== this.district) {
      this.district = district;
      this.sign.dataset.district = district.id;
      this.signName.set(district.name);
      this.signDetail.set(district.detail);
      this.routeName.set(district.name);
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

  /** Position on the loop, distance to the next district, run time and the gap to the ghost. */
  private follow({ pose, recording }: Sim, dt: number, lead: number | null): void {
    this.here(slides[1000 + Math.round(pose.s / LOOP_LENGTH * 1000)]!);
    this.runTime.set(Math.floor(recording.ticks / 120));
    const leg = DISTRICTS.indexOf(districtAt(pose.s)), next = DISTRICTS[(leg + 1) % DISTRICTS.length]!;
    if (leg !== this.leg) {
      this.legs[this.leg]?.classList.remove('on');
      this.legs[leg]!.classList.add('on');
    }
    const tenths = Math.ceil(((next.start || LOOP_LENGTH) - pose.s) / (this.metric ? 100 : MILE / 10));
    if (leg !== this.leg || tenths !== this.tenths) this.routeNext.set(`${(tenths / 10).toFixed(1)} ${this.metric ? 'km' : 'mi'} to ${next.short}`);
    this.leg = leg;
    this.tenths = tenths;
    // Four readings a second are as many as anyone can use.
    if (lead === null || (this.gapT += dt) < .25) return;
    this.gapT = 0;
    const seconds = lead / Math.max(20, pose.v);
    this.behind(seconds < 0);
    this.gap.set(`Best run ${seconds < 0 ? '+' : '−'}${Math.abs(seconds).toFixed(1)} s`);
  }

  event(e: ScoreEvent | Extract<SimEvent, { kind: 'route' }>): void {
    switch (e.kind) {
      case 'near-miss': return this.call(GRADE[e.grade], e.points, e.grade === 'razor' ? 'razor' : '');
      case 'needle': return this.call('Thread the needle', e.points, 'needle');
      case 'slipstream': return this.call('Slipstream', e.points, '');
      case 'flyover': return this.call('Flyover clear', e.points, 'needle');
      case 'route': return this.call(ROUTES[e.branch].name, 0, 'tier');
      case 'tier': return this.call(TIERS[e.tier]!.name, 0, 'tier');
    }
    const _exhaustive: never = e;
    return _exhaustive;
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

/** Thumb steering on the left, brake and boost on the right. The throttle is always open. */
export function bindTouch(input: Input, onFlash: () => void): void {
  const pad = element<HTMLElement>('#steer-pad'), knob = element<HTMLElement>('#steer-knob');
  let origin = 0, reach = 0;
  const move = (x: number) => {
    const t = Math.max(-1, Math.min(1, (x - origin) / reach));
    input.touch.steer = Math.sign(t) * Math.pow(Math.abs(t), 1.3);
    knob.style.transform = `translateX(${t * reach}px)`;
  };
  pad.addEventListener('pointerdown', (e) => {
    pad.setPointerCapture(e.pointerId);
    reach = Math.min(90, pad.clientWidth * 0.3);
    origin = e.clientX;
    input.touch.used = true;
    move(e.clientX);
  });
  pad.addEventListener('pointermove', (e) => {
    if (pad.hasPointerCapture(e.pointerId)) move(e.clientX);
  });
  const lift = () => {
    input.touch.steer = 0;
    knob.style.transform = '';
  };
  pad.addEventListener('lostpointercapture', lift);
  for (const key of ['brake', 'boost'] as const) {
    const button = element<HTMLElement>(`#touch-${key}`);
    const set = (on: boolean) => {
      input.touch[key] = on;
      if (on) input.touch.used = true;
    };
    button.addEventListener('pointerdown', (e) => {
      button.setPointerCapture(e.pointerId);
      set(true);
    });
    button.addEventListener('lostpointercapture', () => set(false));
  }
  element<HTMLElement>('#touch-flash').addEventListener('pointerdown', onFlash);
}

