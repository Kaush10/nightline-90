import { nextStage, offer, stagesOf, stagesWith } from '../career/career';
import { ACCENTS, GLOWS, PAINTS, type Shelf, SHELVES, type Style, wareOf, WHEELS } from '../career/shop';
import type { Shot } from '../render/cameraRig';
import type { ShowCar } from '../render/showCar';
import type { ShowRig } from '../render/showRig';
import { LOOKS, type RimId } from '../render/garage';
import { type RivalId, RIVALS } from '../sim/rivals';
import { type CarId, carOf, fitted, type PartId, PARTS, STAGES, topSpeed, type Tune } from '../sim/cars';
import { MPH } from '../sim/player';
import { DISTRICTS } from '../world/corridor';
import { element, figures, h, icon, portrait, price } from './dom';
import { bindDrag } from './drag';
import type { Saved } from './settings';
import { seal, sealButtons } from './touch';

type Tab = Shelf | 'parts';
const TABS: readonly { readonly id: Tab; readonly name: string; readonly shot: Shot }[] = [
  { id: 'car', name: 'Cars', shot: 'garage' }, { id: 'parts', name: 'Upgrades', shot: 'tail' }, { id: 'paint', name: 'Paint', shot: 'garage' },
  { id: 'wheels', name: 'Wheels', shot: 'wheels' }, { id: 'glow', name: 'Glow', shot: 'sills' }, { id: 'accent', name: 'Dash', shot: 'cabin' },
];

export interface GarageActions {
  /** The gas and the light stalk of the car on show. */
  showCar(): ShowCar;
  frame(shot: Shot): void;
  /** The click under anything picked up or put down. */
  press(): void;
  /** Dress the car on the road for a look, without buying anything. */
  preview(style: Style): void;
  buy<S extends Shelf>(shelf: S, id: Style[S]): boolean;
  upgrade(car: CarId, part: PartId): boolean;
  /** Keep what is on the car. */
  wear(style: Style): void;
}

const road = (rival: RivalId) => DISTRICTS.find((d) => d.id === RIVALS.find((r) => r.id === rival)!.district)!.name;

/** Spokes of a wheel seen face on: how many, how thick, and whether they fork at the rim. */
const SPOKES: Record<RimId, readonly [n: number, width: number, fork: number]> = {
  split: [5, 3.2, .17], sixer: [6, 5, 0], turbine: [14, 2, .12], mesh: [10, 1.5, .31], disc: [3, 17, 0], halo: [8, 2, 0],
};
function rim(id: RimId): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), [n, width, fork] = SPOKES[id];
  svg.setAttribute('viewBox', '-26 -26 52 52');
  svg.setAttribute('class', 'rim');
  let spokes = '';
  for (let i = 0; i < n; i++) for (const lean of fork ? [-fork, fork] : [0]) {
    const a = i / n * Math.PI * 2, b = a + lean;
    spokes += `M${(5 * Math.sin(a)).toFixed(1)} ${(-5 * Math.cos(a)).toFixed(1)}L${(18.5 * Math.sin(b)).toFixed(1)} ${(-18.5 * Math.cos(b)).toFixed(1)}`;
  }
  svg.innerHTML = `<circle r="23" fill="#0c0e11" stroke="#2b3036" stroke-width="3"/><circle r="19" fill="none" stroke="${id === 'halo' ? 'var(--accent)' : 'currentColor'}" stroke-width="2.4"/><path d="${spokes}" stroke="currentColor" stroke-width="${width}" fill="none"/><circle r="5" fill="currentColor"/>`;
  return svg;
}

interface Unit { readonly text: string; readonly digits: number; readonly times: number }
const G: Unit = { text: 'g', digits: 2, times: 1 / 9.81 }, SHARE: Unit = { text: '%', digits: 0, times: 100 };
const weight = (kg: number, metric: boolean) => metric ? `${figures(kg)} kg` : `${figures(Math.round(kg * .22046) * 10)} lb`;
const pace = (metric: boolean): Unit => metric ? { text: 'km/h', digits: 0, times: 3.6 } : { text: 'mph', digits: 0, times: MPH };
/** What to say about a car, as figures and as a share of the best on sale. */
const SPECS: readonly { readonly name: string; read(t: Tune): number; readonly from: number; readonly to: number; unit(metric: boolean): Unit }[] = [
  { name: 'Top speed', read: topSpeed, from: 70, to: 115, unit: pace },
  { name: 'Launch', read: (t) => t.traction, from: 6.5, to: 13, unit: () => G },
  { name: 'Grip at speed', read: (t) => t.grip * (1 + t.downforce), from: 10, to: 27.5, unit: () => G },
  { name: 'In the wet', read: (t) => 1 - t.wetLoss, from: .6, to: .93, unit: () => SHARE },
  { name: 'Brakes', read: (t) => t.brakes, from: 8.5, to: 17.5, unit: () => G },
  { name: 'Boost', read: (t) => t.overdrive * t.tank, from: 8, to: 53, unit: pace },
];

/** Let the driver take hold of the car on the road behind the garage, everywhere the garage leaves clear. */
export function bindShow(show: ShowRig, signal: AbortSignal): () => void {
  const garage = element('#garage'), menus = '.panel, button, label';
  seal([garage], menus, signal);
  return bindDrag(garage, {
    grab: ({ target }) => !(target as Element).closest(menus),
    drag: (right, down) => show.turn(right, down),
    pinch: (scale) => show.dolly(scale),
    hold: (fingers) => { show.held = fingers > 0; },
  }, signal);
}

/** The garage: six shelves down the left, the car itself on the road beside them wearing whatever is picked. */
export class GarageScreen {
  private tab: Tab = 'car';
  /** What is being tried on. */
  private style: Style;
  private trying = false;
  /** A deliberate hover can temporarily take over from keyboard focus. */
  private hovered?: PartId;
  private focused?: PartId;
  private readonly shelf = element('#shelf');
  private deal = element<HTMLButtonElement>('#deal');
  private readonly seats = document.querySelectorAll<HTMLInputElement>('[name=seen-from]');
  private readonly gas = element('#rev');
  private readonly stalk = element('#beams');
  private readonly holding = new Set<number | 'key'>();

  constructor(private readonly saved: Saved, private readonly actions: GarageActions) {
    this.style = saved;
    for (const { id, name } of TABS) {
      const button = h('button', { text: name, data: { tab: id }, onclick: () => {
        actions.press();
        this.turn(id);
      } });
      button.role = 'tab';
      element('#shelves').append(button);
    }
    for (const seat of this.seats) seat.addEventListener('change', () => {
      actions.press();
      const { shot } = TABS.find((t) => t.id === this.tab)!;
      actions.frame(seat.value === 'inside' ? 'cabin' : shot === 'cabin' ? 'garage' : shot);
    });
    const { shelf, gas, stalk } = this;
    const part = ({ target }: Event) => (target as Element).closest<HTMLElement>('[data-part]')?.dataset.part as PartId | undefined;
    const point = (e: PointerEvent) => { if (e.pointerType !== 'touch') this.eye(part(e), this.focused); };
    // Scroll can move an existing hover. Replacing cards also sends Chromium a crossing from the shelf to itself.
    shelf.addEventListener('pointerover', (e) => { if (this.hovered && e.target !== e.relatedTarget) point(e); });
    // Tab can scroll cards under a resting mouse. Only real movement or a press takes back the preview.
    shelf.addEventListener('pointermove', (e) => { if (e.movementX || e.movementY) point(e); });
    shelf.addEventListener('pointerdown', point);
    shelf.addEventListener('pointerleave', () => this.eye(undefined, this.focused));
    shelf.addEventListener('focusin', (e) => { if ((e.target as Element).matches(':focus-visible')) this.eye(undefined, part(e)); });
    shelf.addEventListener('focusout', () => this.eye(this.hovered));
    seal([gas]);
    gas.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      // The pointer stays with the pedal wherever it slides to.
      gas.setPointerCapture(e.pointerId);
      this.rev(true, e.pointerId);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      gas.addEventListener(type, (e) => this.rev(false, e.pointerId));
    }
    // Safari can lose a finger's pointer ending to a system gesture.
    for (const type of ['touchend', 'touchcancel'] as const) gas.addEventListener(type, (e) => {
      if (!e.targetTouches.length) for (const id of this.holding) if (id !== 'key') this.rev(false, id);
    });
    // Pressed from the keyboard, it is a blip.
    gas.addEventListener('click', (e) => {
      if (e.detail || this.holding.size) return;
      this.rev(true);
      this.rev(false);
    });
    sealButtons(stalk);
    stalk.addEventListener('click', () => this.beams());
    // A key left down on the button would strobe the lamps.
    stalk.addEventListener('keydown', (e) => { if (e.repeat) e.preventDefault(); });
  }

  /** A foot on the gas of the car on show, for as long as it is `down`. */
  rev(down: boolean, source: number | 'key' = 'key'): void {
    if (down) this.holding.add(source);
    else if (!this.holding.delete(source) || this.holding.size) return;
    const car = this.actions.showCar();
    if (down) car.press(); else car.lift();
    this.gas.classList.toggle('held', down);
  }

  /** High beams on, or off again. */
  beams(): void {
    this.actions.press();
    this.light(!this.actions.showCar().beams);
  }

  private light(on: boolean): void {
    this.actions.showCar().beams = on;
    this.stalk.ariaPressed = String(on);
  }

  /** Nobody in the seat: off the gas, with the engine back down. */
  still(): void {
    this.holding.clear();
    this.gas.classList.remove('held');
    this.actions.showCar().still();
  }

  open(tab: Tab = 'car'): void {
    this.turn(tab);
  }

  refresh(): void {
    const { tab, style, trying } = this;
    this.try(trying && tab !== 'parts' ? { ...this.worn, [tab]: style[tab] } : this.worn);
  }

  /** Put back what the driver owns, on the way out, with the car as quiet and as dark as it was. */
  close(): void {
    this.eye();
    this.still();
    this.light(false);
    this.actions.preview(this.saved);
  }

  private get worn(): Style {
    const { car, paint, wheels, glow, accent } = this.saved;
    return { car, paint, wheels, glow, accent };
  }

  private get eyed(): PartId | undefined {
    return this.hovered ?? this.focused;
  }

  /** Show what the next stage of a part would do, or with none in sight, the car as it is. */
  private eye(hovered?: PartId, focused?: PartId): void {
    const previous = this.eyed;
    this.hovered = hovered;
    this.focused = focused;
    if (this.eyed !== previous) this.describe();
  }

  private turn(tab: Tab): void {
    this.tab = tab;
    this.hovered = this.focused = undefined;
    // Anything tried on another shelf and not bought comes off again.
    this.try(this.worn);
    // Each shelf opens on the view that shows what it sells.
    const { shot } = TABS.find((t) => t.id === tab)!;
    for (const seat of this.seats) seat.checked = (seat.value === 'inside') === (shot === 'cabin');
    this.actions.frame(shot);
    for (const node of element('#shelves').children) node.ariaSelected = String((node as HTMLElement).dataset.tab === tab);
    const selected = this.shelf.querySelector<HTMLElement>('[aria-pressed=true]');
    this.shelf.scrollTo(selected ? selected.offsetLeft - (this.shelf.clientWidth - selected.offsetWidth) / 2 : 0, selected ? selected.offsetTop - (this.shelf.clientHeight - selected.offsetHeight) / 2 : 0);
  }

  private try(style: Style): void {
    // The next car has not been revved.
    if (style.car !== this.style.car) this.still();
    this.style = style;
    this.actions.preview(style);
    this.draw();
  }

  private draw(): void {
    const { tab, shelf, style, saved } = this, active = document.activeElement as HTMLElement | null;
    const ware = active?.dataset.ware, onDeal = active === this.deal;
    this.trying = tab !== 'parts' && style[tab] !== saved[tab];
    shelf.className = tab === 'car' ? 'cars' : tab === 'parts' ? 'parts' : tab === 'wheels' ? 'chips' : 'swatches';
    if (tab === 'parts') shelf.replaceChildren(...PARTS.map((part) => this.part(part)));
    else shelf.replaceChildren(...this.wares(tab));
    this.describe();
    if (ware || onDeal) {
      const button = onDeal ? this.deal : shelf.querySelector<HTMLButtonElement>(`[data-ware="${ware}"]`);
      (button && !button.disabled && !button.hidden ? button : element(`#shelves [data-tab=${tab}]`)).focus({ preventScroll: true });
    }
  }

  private wares(shelf: Shelf): HTMLElement[] {
    const { career } = this.saved;
    return Object.keys(SHELVES[shelf]).map((id) => {
      const key = id as Style[typeof shelf], { name, level } = wareOf(shelf, key), state = offer(career, shelf, key);
      const on = this.style[shelf] === id, worn = this.saved[shelf] === id;
      const tag = worn ? h('span', { class: 'tag', text: shelf === 'car' ? 'Driving' : 'On' }) : state === 'owned' ? h('span', { class: 'tag quiet', text: 'Owned' })
        : state === 'rival' ? h('span', { class: 'tag quiet' }, icon('lock'), 'Rival')
        : state === 'level' ? h('span', { class: 'tag quiet' }, icon('lock'), `Level ${level}`) : price(wareOf(shelf, key).price);
      const node = h('button', { class: 'card', data: { ware: id }, onclick: () => {
        this.actions.press();
        this.try({ ...this.style, [shelf]: id });
        this.shelf.querySelector('[aria-pressed=true]')!.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      } }, ...this.face(shelf, id), h('b', { text: name }), ...shelf === 'car' ? [h('small', { text: carOf(id as CarId).make })] : [], tag);
      node.ariaPressed = String(on);
      node.classList.toggle('locked', state === 'level' || state === 'rival');
      return node;
    });
  }

  private face(shelf: Shelf, id: string): Node[] {
    if (shelf === 'car') return [Object.assign(h('img'), { src: portrait(id), alt: '' })];
    if (shelf === 'wheels') return [rim(id === 'factory' ? LOOKS[this.style.car].rim : id as keyof typeof WHEELS & RimId)];
    const css = shelf === 'paint' ? (id === 'factory' ? LOOKS[this.style.car].body.css : PAINTS[id as keyof typeof PAINTS].css)
      : shelf === 'glow' ? GLOWS[id as keyof typeof GLOWS].css : ACCENTS[id as keyof typeof ACCENTS].css;
    if (shelf === 'paint' && 'livery' in PAINTS[id as keyof typeof PAINTS]) return [h('i', { class: 'swatch wrap', style: `--c:${css}` })];
    const finish = shelf === 'paint' ? PAINTS[id as keyof typeof PAINTS].finish : 'light';
    return [h('i', { class: `swatch ${finish}`, style: `--c:${css || 'transparent'}` })];
  }

  private part({ id, name, line }: (typeof PARTS)[number]): HTMLElement {
    const { career, car } = this.saved, at = stagesOf(career, car)[id], cost = nextStage(career, car, id);
    const pips = h('i', { class: 'pips', label: `Stage ${at} of ${STAGES}` }, ...Array.from({ length: STAGES }, (_, i) => h('i', { class: i < at ? 'lit' : '' })));
    const button = cost === null ? h('span', { class: 'tag', text: 'Best there is' })
      : h('button', { data: { ware: id }, label: `Fit ${name} stage ${at + 1}`, onclick: () => {
        if (!this.actions.upgrade(car, id)) return;
        this.draw();
        // Only the stage just fitted lights up.
        this.shelf.children[PARTS.findIndex((p) => p.id === id)]!.querySelector(`.pips :nth-child(${at + 1})`)!.classList.add('fresh');
      } }, price(cost));
    // Still in reach of the keyboard, which can look at a stage the driver cannot pay for yet.
    if (cost !== null) button.ariaDisabled = String(career.credits < cost);
    return h('div', { class: 'card', data: { part: id } }, h('b', { text: name }), h('small', { text: line }), pips, button);
  }

  /** The strip under the shelf: what is picked, what it does and what it costs to keep. */
  private describe(): void {
    const { tab, style, saved, eyed } = this, { career } = saved;
    const car = carOf(style.car), stages = eyed ? stagesWith(career, style.car, eyed) : stagesOf(career, style.car);
    element('#offer').classList.toggle('brief', tab !== 'car' && tab !== 'parts');
    element('#ware').textContent = car.name;
    element('#ware-make').textContent = tab === 'car' ? `${car.make}, ${weight(car.tune.mass, saved.metric)}` : '';
    element('#ware-line').textContent = tab === 'parts' ? 'Parts stay with the car they are fitted to.' : car.line;
    const now = fitted(carOf(saved.car).tune, stagesOf(career, saved.car)), then = fitted(car.tune, stages);
    element('#specs').replaceChildren(...SPECS.map(({ name, read, from, to, unit }) => {
      const share = (t: Tune) => Math.max(.04, Math.min(1, (read(t) - from) / (to - from)));
      const { text, digits, times } = unit(saved.metric), figure = (t: Tune) => (read(t) * times).toFixed(digits);
      // Against the car on the road, in the last digit shown.
      const gain = Number(figure(then)) - Number(figure(now));
      return h('div', {}, h('span', { text: name }), h('output', {}, h('b', { text: figure(then) }), text),
        h('em', { class: gain > 0 ? 'up' : 'down', text: gain ? `${gain > 0 ? '+' : '−'}${Math.abs(gain).toFixed(digits)}` : '' }),
        h('i', { class: 'bar', style: `--now:${share(now)};--then:${share(then)}` }));
    }));
    this.deal.hidden = tab === 'parts';
    if (tab === 'parts') return;
    const id = style[tab], ware = wareOf(tab, id), state = offer(career, tab, id), worn = saved[tab] === id;
    if (tab !== 'car') {
      element('#ware').textContent = ware.name;
      element('#ware-line').textContent = state === 'rival' ? `Not for sale. The race is on ${road(ware.prize!)}.` : '';
    }
    const action = `${tab}:${id}:${worn ? 'worn' : state}`;
    if (this.deal.value !== action) {
      const next = this.deal.cloneNode(false) as HTMLButtonElement;
      next.value = action;
      next.ontouchend = (e) => { if (e.cancelable && !next.isConnected) e.preventDefault(); };
      next.onclick = () => this.agree();
      this.deal.replaceWith(next);
      this.deal = next;
    }
    const { deal } = this;
    deal.disabled = worn || state === 'level' || state === 'credits' || state === 'rival';
    deal.replaceChildren(h('span', {}, ...worn ? [tab === 'car' ? 'Your car' : 'On the car']
      : state === 'owned' ? [tab === 'car' ? 'Drive this car' : 'Put it on']
      : state === 'level' ? [`Opens at level ${ware.level}`]
      : state === 'rival' ? [`Beat ${ware.name}`]
      : state === 'credits' ? [`${figures(ware.price - career.credits)} credits short`]
      : ['Buy for ', price(ware.price)]));
  }

  private agree(): void {
    const { tab, style, saved } = this;
    if (tab === 'parts') return;
    if (offer(saved.career, tab, style[tab]) === 'owned') this.actions.press();
    else if (!this.actions.buy(tab, style[tab])) return;
    this.actions.wear(style);
    this.draw();
  }
}
