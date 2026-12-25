import { BOOST_READY, MPH } from '../sim/player';
import { COMBO_TIME, type ScoreEvent, TIERS } from '../sim/scoring';
import type { Sim, SimEvent } from '../sim/sim';
import type { District } from '../world/corridor';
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
const rotations = Array.from({ length: 361 }, (_, i) => `rotate(${i - 180}deg)`);

// The simulation supplies engine speed as a fraction of the limiter.
const SWEEP = 250;
export function dial(redline: number): void {
  const face = element<SVGSVGElement>('.ticks');
  if (face.dataset.redline === String(redline)) return;
  face.dataset.redline = String(redline);
  const marks = [];
  for (let i = 0; i <= 50; i++) {
    const ratio = i / 50, angle = SWEEP * (ratio - .5), rad = angle * Math.PI / 180;
    const major = i % 5 === 0;
    const ink = ratio >= redline ? 'var(--ruby)' : ratio >= redline - .14 ? 'var(--amber)' : 'currentColor';
    marks.push(`<path transform="rotate(${angle})" d="M0 -111v${major ? 14 : 7}" stroke="${ink}" stroke-width="${major ? 3 : 1.4}"/>`);
    if (i % 10 === 0) marks.push(`<text x="${83 * Math.sin(rad)}" y="${4 - 83 * Math.cos(rad)}">${i * 2}${i === 50 ? '%' : ''}</text>`);
  }
  face.innerHTML = marks.join('');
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
const pointer = (node: HTMLElement) => {
  const set = motion(node);
  return (degrees: number) => set(rotations[degrees + 180]!);
};

/** The in-race display: speed, boost, score, chain and short call-outs. */
export class Hud {
  metric = false;
  private readonly root = element<HTMLElement>('#hud');
  private readonly speed = new Readout(element('#speed'));
  private readonly unit = new Readout(element('#unit'));
  private readonly gear = new Readout(element('#gear'));
  private readonly score = new Score(element('#score'));
  private readonly multiplier = new Readout(element('#multiplier'), (factor) => `×${factor}`);
  private readonly chain = new Readout(element('#chain'), (n) => `Chain ${n}`);
  private readonly compact = matchMedia('(min-width: 761px) and (pointer: fine)');
  private readonly needle = pointer(element('#needle'));
  private readonly charge = new Readout(element('#charge'), (n) => `${n}%`);
  private readonly boost = bar('#boost-fill');
  private readonly tank = element('.boost');
  private readonly comboBox = element<HTMLElement>('#combo');
  private readonly arcs = Array.from(document.querySelectorAll<HTMLElement>('.ring i'), pointer);
  private readonly draft = element<HTMLElement>('#draft');
  private readonly wake = bar('#draft i');
  private readonly damage = bar('#damage-fill');
  private readonly chassis = element<HTMLElement>('.damage');
  private readonly sign = element<HTMLElement>('#district');
  private readonly signName = new Readout(element('#district-name'));
  private readonly signDetail = new Readout(element('#district-detail'));
  private readonly fork = element<HTMLElement>('#fork');
  private readonly forkSides = this.fork.querySelectorAll('div');
  private upcoming?: Split;
  private readonly forkDistance = new Readout(element('#fork-distance'));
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
  }

  show(on: boolean): void {
    this.root.classList.toggle('on', on);
    if (!on) this.district = null;
  }

  reset(): void {
    this.shown = this.combo = 0;
    for (const { node } of this.calls) node.className = 'call';
    this.district = null;
  }

  /** Keep a small repeater in the cockpit when the wheel crosses the instruments. */
  update(sim: Sim, dt: number, seated: boolean): void {
    const { player, scoring, pose } = sim;
    this.root.classList.toggle('seated', seated);
    this.speed.set(numbers[Math.round(pose.v * (this.metric ? 3.6 : MPH))]!);
    this.unit.set(this.metric ? 'km/h' : 'mph');
    this.gear.set(numbers[player.gear]!);
    if (!seated || !this.compact.matches) {
      this.charge.set(Math.round(player.boost * 100));
      this.needle(Math.round((Math.min(1, player.rpm) - .5) * SWEEP));
      this.boost(player.boost);
      this.tank.classList.toggle('hot', player.boosting);
      this.tank.classList.toggle('low', !player.boosting && player.boost < BOOST_READY);
    }
    this.shown += (scoring.score - this.shown) * Math.min(1, dt * 9);
    this.score.set(Math.round(this.shown));
    if (player.damage > .02) this.damage(1 - Math.min(1, player.damage));
    this.chassis.classList.toggle('on', player.damage > 0.02);
    this.draft.classList.toggle('on', scoring.draft > .18);
    if (scoring.draft > .18) this.wake(scoring.draft);
    const { combo } = scoring;
    this.comboBox.classList.toggle('on', combo > 0);
    if (combo > 0) {
      this.multiplier.set(TIERS[scoring.tier]!.factor * scoring.multiplier);
      this.chain.set(combo);
      // Two masked semicircles drain clockwise without repainting a gradient.
      const angle = Math.round(scoring.comboT / COMBO_TIME * 360);
      this.arcs[0]!(Math.min(180, angle) - 180);
      this.arcs[1]!(Math.max(180, angle) - 360);
      if (combo > this.combo) replay(this.comboBox, 'bump');
    }
    this.combo = combo;
    const split = splitAt(pose.s, FORK_NOTICE);
    const toFork = split ? split.from - pose.s : 0, choosing = toFork > 0;
    this.fork.classList.toggle('on', choosing);
    if (this.sign.hidden !== choosing) this.sign.hidden = choosing;
    if (choosing && split) {
      if (split !== this.upcoming) {
        this.upcoming = split;
        for (let i = 0; i < 2; i++) {
          const node = this.forkSides[i]!, route = ROUTES[i ? split.right : split.left];
          node.querySelector('b')!.textContent = route.name;
          node.querySelector('span')!.textContent = route.detail;
        }
      }
      const right = pose.d > split.divider;
      this.forkSides[0]!.classList.toggle('yours', !right);
      this.forkSides[1]!.classList.toggle('yours', right);
      // Rounded the way road signs are, so it changes a few times on the way in and not every frame.
      this.forkDistance.set(this.metric ? metres[Math.ceil(toFork / 100)]!
        : toFork > MILE / 4 ? miles[Math.ceil(toFork / MILE * 10)]! : feet[Math.ceil(toFork * 3.281 / 100)]!);
    }
    const district = routeDistrict(pose.s, pose.d);
    if (district !== this.district) {
      this.district = district;
      this.sign.dataset.district = district.id;
      this.signName.set(district.name);
      this.signDetail.set(district.detail);
      replay(this.sign, 'show');
    }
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

