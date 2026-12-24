import { BOOST_READY, MPH } from '../sim/player';
import { COMBO_TIME, type ScoreEvent, TIERS } from '../sim/scoring';
import type { Sim } from '../sim/sim';
import { districtAt, type DistrictId } from '../world/corridor';
import type { Input } from './input';

const element = <T extends Element>(selector: string): T => document.querySelector<T>(selector)!;
const CALLS = 4;
const GRADE = { near: 'Near miss', close: 'Close call', razor: 'Razor' } as const;

/** Writes text only when it changes, so a still HUD costs nothing. */
class Readout {
  private last: string | number = '';
  constructor(private readonly node: Element, private readonly format: (value: number) => string = String) {}
  set(value: string | number): void {
    if (value === this.last) return;
    this.last = value;
    this.node.textContent = typeof value === 'number' ? this.format(value) : value;
  }
}

const scales = Array.from({ length: 1001 }, (_, i) => `scaleX(${i / 1000})`);

function fill(bar: HTMLElement, amount: number): void {
  const transform = scales[Math.round(amount * 1000)]!;
  if (bar.style.transform !== transform) bar.style.transform = transform;
}

/** The in-race display: speed, boost, score, chain and short call-outs. */
export class Hud {
  metric = false;
  private readonly root = element<HTMLElement>('#hud');
  private readonly speed = new Readout(element('#speed'));
  private readonly unit = new Readout(element('#unit'));
  private readonly gear = new Readout(element('#gear'));
  private readonly score = new Readout(element('#score'), new Intl.NumberFormat('en-US').format);
  private readonly multiplier = new Readout(element('#multiplier'), (factor) => `×${factor}`);
  private readonly chain = new Readout(element('#chain'), (n) => n === 1 ? '1 pass' : `${n} passes`);
  private readonly boost = element<HTMLElement>('#boost-fill');
  private readonly comboBox = element<HTMLElement>('#combo');
  private readonly comboBar = element<HTMLElement>('#combo-fill');
  private readonly draft = element<HTMLElement>('#draft');
  private readonly damage = element<HTMLElement>('#damage-fill');
  private readonly sign = element<HTMLElement>('#district');
  private readonly signName = new Readout(element('#district-name'));
  private readonly signDetail = new Readout(element('#district-detail'));
  private readonly calls: { node: HTMLElement; label: Readout; points: Readout }[] = [];
  private nextCall = 0;
  private shown = 0;
  private district: DistrictId | null = null;
  private combo = 0;

  constructor() {
    const list = element<HTMLElement>('#calls');
    for (let i = 0; i < CALLS; i++) {
      const node = document.createElement('div');
      node.className = 'call';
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
    this.district = null;
  }

  /** `seated` is the cockpit view, where the instrument cluster already shows speed and boost. */
  update(sim: Sim, dt: number, seated: boolean): void {
    const { player, scoring, pose } = sim;
    this.root.classList.toggle('seated', seated);
    this.speed.set(Math.round(pose.v * (this.metric ? 3.6 : MPH)));
    this.unit.set(this.metric ? 'km/h' : 'mph');
    this.gear.set(player.gear);
    this.shown += (scoring.score - this.shown) * Math.min(1, dt * 9);
    this.score.set(Math.round(this.shown));
    fill(this.boost, player.boost);
    this.boost.parentElement!.classList.toggle('hot', player.boosting);
    this.boost.parentElement!.classList.toggle('low', !player.boosting && player.boost < BOOST_READY);
    fill(this.damage, Math.min(1, player.damage));
    this.damage.parentElement!.classList.toggle('on', player.damage > 0.02);
    this.draft.classList.toggle('on', scoring.draft > 0.5);
    const { combo } = scoring, factor = TIERS[scoring.tier]!.factor * scoring.multiplier;
    this.comboBox.classList.toggle('on', combo > 0);
    if (combo > 0) {
      this.multiplier.set(factor);
      this.chain.set(combo);
      fill(this.comboBar, scoring.comboT / COMBO_TIME);
      if (combo > this.combo) replay(this.comboBox, 'bump');
    }
    this.combo = combo;
    const district = districtAt(pose.s);
    if (district.id !== this.district) {
      this.district = district.id;
      this.signName.set(district.name);
      this.signDetail.set(district.detail);
      replay(this.sign, 'show');
    }
  }

  event(e: ScoreEvent): void {
    switch (e.kind) {
      case 'near-miss': return this.call(GRADE[e.grade], e.points, e.grade === 'razor' ? 'razor' : e.side < 0 ? 'left' : 'right');
      case 'needle': return this.call('Threaded', e.points, 'needle');
      case 'slipstream': return this.call('Slipstream', e.points, '');
      case 'flyover': return this.call('Flyover clear', e.points, 'needle');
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
  let origin = 0;
  const move = (x: number) => {
    const reach = Math.min(90, pad.clientWidth * 0.3), t = Math.max(-1, Math.min(1, (x - origin) / reach));
    input.touch.steer = Math.sign(t) * Math.pow(Math.abs(t), 1.3);
    knob.style.transform = `translateX(${t * reach}px)`;
  };
  pad.addEventListener('pointerdown', (e) => {
    pad.setPointerCapture(e.pointerId);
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
  pad.addEventListener('pointerup', lift);
  pad.addEventListener('pointercancel', lift);
  for (const key of ['brake', 'boost'] as const) {
    const button = element<HTMLElement>(`#touch-${key}`);
    const set = (on: boolean) => {
      input.touch[key] = on;
      if (on) input.touch.used = true;
    };
    button.addEventListener('pointerdown', () => set(true));
    for (const end of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(end, () => set(false));
  }
  element<HTMLElement>('#touch-flash').addEventListener('pointerdown', onFlash);
}

