import type { MixScene, UiSound } from '../audio/mixer';
import type { Radio } from '../audio/radio';
import { buy, levelOf, offer, repFor, starsOf, upgrade } from '../career/career';
import { type Carrot, carrotOf, upgradeReady } from '../career/carrot';
import { type Challenge, gateOf } from '../career/challenges';
import { dayOf, standings } from '../career/daily';
import { ACCENTS, type Style } from '../career/shop';
import type { Shot } from '../render/cameraRig';
import type { ShowCar } from '../render/showCar';
import { carOf, CARS } from '../sim/cars';
import { RIVALS } from '../sim/rivals';
import { WEATHERS } from '../sim/storm';
import { CROWDS } from '../sim/traffic';
import { DISTRICTS } from '../world/corridor';
import { routeDistrict } from '../world/fork';
import { CareerScreen, held, nextUp, starCount } from './careerScreen';
import { dailyRows } from './dailies';
import { choice, countUp, element, figures, h, icon, level, portrait } from './dom';
import { GarageScreen } from './garageScreen';
import type { Move } from './input';
import { RadioScreen } from './radioScreen';
import { type Outcome, showResults } from './results';
import { keep, type Saved, store } from './settings';
import { SettingsScreen } from './settingsScreen';
import { nextFocus } from './focus';

const SCREENS = ['loading', 'hub', 'career', 'garage', 'radio', 'pause', 'results', 'replay', 'settings', 'failure'] as const;
export type Screen = (typeof SCREENS)[number];
/** Where the camera goes for each screen, and for a drawer opened over one. The rest leave it alone. */
const FRAMES: Partial<Record<Screen, Shot>> = { hub: 'hub', career: 'career', garage: 'garage', radio: 'radio' };
const DRAWN: Partial<Record<Screen, Shot>> = { hub: 'drawer' };
const SCENES: Partial<Record<Screen, MixScene>> = {
  hub: 'menu', career: 'career', garage: 'garage', radio: 'radio', settings: 'settings', pause: 'paused', results: 'results',
};
const NUDGE = .05;

function carrotText(carrot: Carrot): (Node | string)[] {
  const { kind, name } = carrot;
  if (kind === 'rival') return ['Next rival: ', h('b', { text: name })];
  const { short } = carrot;
  return kind === 'credits' ? [h('b', { text: `${figures(short)} CR` }), ` to ${name}`] : [h('b', { text: `${short} ${short === 1 ? 'star' : 'stars'}` }), ` to unlock ${name}`];
}

/** Where a paused run stands: what is being driven, then its figures by name. */
export interface Standing { readonly note: string; readonly run: readonly (readonly [name: string, figure: string])[] }

export interface MenuActions {
  /** Drive from the district at `startS`. */
  play(startS: number): void;
  challenge(challenge: Challenge): void;
  /** Meet a rival on their own road. */
  duel(rival: (typeof RIVALS)[number]): void;
  raceBest(): void;
  resume(): void;
  standing(): Standing;
  restart(): void;
  /** Watch the end of the run again. */
  replay(): void;
  /** Off the road and onto a screen, cruising through a district. */
  title(startS: number, screen: Screen): void;
  /** Cancel a pending district change when the driver leaves the hub. */
  leaveHub(): void;
  /** Traffic currently on the road behind the menus. */
  crowd(): number;
  /** Turn the weather on the road to the one picked for quick runs. */
  weather(): void;
  /** Something in the settings changed. */
  settings(): void;
  dress(style: Style): void;
  /** Light the car up for a moment, to mark something new on it. */
  flare(): void;
  frame(shot: Shot): void;
  /** The gas and the light stalk of the car in the garage. */
  showCar(): ShowCar;
  sound(name: UiSound): void;
  scene(scene: MixScene): void;
}

/** Every screen: the hub and what opens off it, the pause and settings drawers, and the results. Plain HTML over the live picture. */
export class Menu {
  private readonly screens = new Map<Screen, HTMLElement>(SCREENS.map((name) => [name, element(`#${name}`)]));
  private readonly toastNode = element('#toast');
  private toastTimer = 0;
  private current: Screen | null = 'loading';
  /** Drawers opened over a screen, newest last, with what opened each. */
  private readonly under: { readonly screen: Screen; readonly opener: HTMLElement }[] = [];
  /** Where the next quick run starts. */
  private start = DISTRICTS[0]!.start;
  private attempt: Outcome['attempt'];
  private earned = 0;
  private between = false;
  private shopping = false;
  /** Where the results send the driver from here. */
  private next?: Challenge;
  private readonly career: CareerScreen;
  private readonly garage: GarageScreen;
  private readonly jukebox: RadioScreen;
  private readonly settings: SettingsScreen;

  constructor(private readonly saved: Saved, private readonly actions: MenuActions, radio: Radio) {
    const on = (selector: string, act: () => void) => {
      for (const node of document.querySelectorAll<HTMLElement>(selector)) node.addEventListener('click', () => {
        actions.sound('press');
        act();
      });
    };
    on('#play', () => actions.play(this.start));
    on('#race', () => actions.raceBest());
    on('#resume', () => actions.resume());
    on('[data-restart]', () => actions.restart());
    on('#result-next', () => actions.challenge(this.next!));
    on('#result-replay', () => actions.replay());
    on('[data-title]', () => actions.title(this.start, this.current === 'results' && this.attempt ? 'career' : 'hub'));
    on('[data-hub]', () => this.back());
    on('[data-back]', () => this.back());
    on('[data-skip]', () => void radio.step(1));
    for (const node of document.querySelectorAll<HTMLElement>('[data-go]')) node.addEventListener('click', () => {
      actions.sound('press');
      this.visit(node.dataset.go as Screen, !!node.querySelector('#results .ready'));
    });
    for (const node of document.querySelectorAll<HTMLElement>('[data-open]')) node.addEventListener('click', () => {
      actions.sound('press');
      this.under.push({ screen: this.current!, opener: node });
      this.show(node.dataset.open as Screen);
    });

    const click = () => actions.sound('press');
    this.career = new CareerScreen(saved, (challenge) => {
      click();
      actions.challenge(challenge);
    }, (rival) => {
      click();
      actions.duel(rival);
    }, click);
    this.garage = new GarageScreen(saved, {
      frame: actions.frame, showCar: actions.showCar, preview: actions.dress, press: click,
      buy: (shelf, id) => this.pay(buy(saved.career, shelf, id)),
      upgrade: (car, part) => this.pay(upgrade(saved.career, car, part)),
      wear: ({ car, paint, wheels, glow, accent }) => {
        Object.assign(saved, { car, paint, wheels, glow, accent });
        store(saved);
        actions.dress(saved);
      },
    });
    const still = () => { if (this.current === 'garage') this.garage.still(); };
    window.addEventListener('blur', still);
    document.addEventListener('visibilitychange', still);
    this.jukebox = new RadioScreen(radio, click, (track) => {
      saved.track = track;
      keep(saved);
    });
    const volume = element<HTMLInputElement>('#radio-volume');
    volume.addEventListener('input', () => {
      saved.music = volume.valueAsNumber;
      level(volume);
      keep(saved);
      actions.settings();
    });
    this.settings = new SettingsScreen(saved, actions.settings, actions.sound);
    this.fillStops();
    this.fillRoad();
  }

  show(screen: Screen | null): void {
    if (screen === this.current) return;
    if (this.current === 'hub') this.actions.leaveHub();
    if (this.current === 'garage') this.garage.close();
    this.current = screen;
    // Hiding the page pauses from inside a drawer, and what that one was opened over is then behind nobody.
    if (!this.inSettings) this.under.length = 0;
    this.toastNode.classList.remove('on');
    for (const [name, node] of this.screens) node.classList.toggle('on', name === screen);
    document.body.classList.toggle('driving', screen === null);
    if (screen === null) {
      (document.activeElement as HTMLElement | null)?.blur();
      return;
    }
    const scene = SCENES[screen];
    if (scene) this.actions.scene(scene);
    const over = this.under[0], frame = FRAMES[screen] ?? (over && DRAWN[over.screen]);
    if (frame) this.actions.frame(frame);
    this.refresh(true);
    if (screen === 'settings') this.settings.open();
    if (screen === 'radio') {
      const volume = element<HTMLInputElement>('#radio-volume');
      volume.value = String(this.saved.music);
      level(volume);
      this.jukebox.reveal();
    }
    // The main button takes the keyboard, so Enter works the moment a screen opens.
    const sheet = this.screens.get(screen)!;
    (sheet.querySelector<HTMLElement>('article .slab') ?? sheet.querySelector<HTMLElement>('.slab:enabled') ?? sheet.querySelector<HTMLElement>('.back'))?.focus({ preventScroll: true });
  }

  /** Show the driver's progress as it stands, to someone just `arriving` at the screen or in the middle of it. */
  refresh(arriving = false): void {
    if (!this.current) return;
    this.wallet();
    if (this.current === 'hub') this.showHub();
    if (this.current === 'career') {
      if (arriving) this.career.open();
      else this.career.refresh();
    }
    if (this.current === 'garage') {
      if (arriving) this.garage.open(this.shopping ? upgradeReady(this.saved.career, this.saved.car) : undefined);
      else this.garage.refresh();
    }
    if (this.current === 'pause') this.showStanding();
    if (this.current === 'results') this.resultButtons();
  }

  /** Open one of the screens off the hub, from the hub or from the results. */
  private visit(screen: Screen, shopping: boolean): void {
    this.shopping = shopping;
    this.between = this.current === 'results';
    if (this.between) this.actions.title(this.start, screen);
    else this.show(screen);
  }

  get inSettings(): boolean {
    return this.current === 'settings';
  }

  /** One step back: out of a drawer to whatever it was opened over, or from a screen to the hub. True if there was somewhere to go. */
  back(): boolean {
    const last = this.under.pop();
    if (last) {
      this.show(last.screen);
      last.opener.focus({ preventScroll: true });
      return true;
    }
    if (this.current !== 'career' && this.current !== 'garage' && this.current !== 'radio') return false;
    const from = this.current;
    this.show('hub');
    element(this.between ? '#play' : `[data-go=${from}]`).focus({ preventScroll: true });
    return true;
  }

  confirm(): void {
    const { activeElement } = document;
    if (activeElement instanceof HTMLButtonElement) activeElement.click();
    else if (this.current === 'hub') this.actions.play(this.start);
    else if (this.current === 'pause') this.actions.resume();
  }

  move(way: Move): void {
    const sheet = this.current && this.screens.get(this.current), { activeElement: from } = document;
    if (!sheet) return;
    if (from instanceof HTMLInputElement && from.type === 'range' && (way === 'left' || way === 'right')) {
      from.valueAsNumber += way === 'left' ? -NUDGE : NUDGE;
      from.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const to = nextFocus(sheet, from, way);
    if (!to) return sheet.querySelector('.leaf')?.scrollBy({ top: way === 'down' ? 120 : way === 'up' ? -120 : 0, behavior: 'smooth' });
    to.focus();
    if (to instanceof HTMLInputElement && from instanceof HTMLInputElement && to.type === 'radio' && to.name === from.name) to.click();
  }

  /** The restart and lights controls, which work the car in the garage. */
  rev(down: boolean): void {
    if (this.current === 'garage') this.garage.rev(down);
  }

  beams(): void {
    if (this.current === 'garage') this.garage.beams();
  }

  toast(text: string): void {
    this.toastNode.textContent = text;
    this.toastNode.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastNode.classList.remove('on'), 1300);
  }

  results(outcome: Outcome): void {
    this.attempt = outcome.attempt;
    this.earned = outcome.settlement.credits;
    element('#result-back').textContent = this.attempt ? 'Career' : 'Hub';
    showResults(outcome, this.saved, (name) => this.actions.sound(name));
    this.show('results');
  }

  bonus(credits: number): void {
    this.earned += credits;
    countUp(element('#result-pay output'), this.earned);
    this.actions.sound('buy');
    this.refresh();
  }

  private resultButtons(): void {
    // With every star won here, the lit button moves the career on. Until then it runs this again.
    const again = element('#result-again'), onward = element('#result-next'), up = nextUp(this.saved.career);
    this.next = up === this.attempt?.challenge ? undefined : up;
    const lead = this.next && this.attempt?.verdict.stars === 3 ? onward : again;
    const moveFocus = !this.next && document.activeElement === onward;
    onward.hidden = !this.next;
    onward.firstElementChild!.textContent = this.next ? `Next: ${this.next.name}` : '';
    for (const button of [again, onward]) {
      button.classList.toggle('slab', button === lead);
      button.classList.toggle('card', button !== lead);
    }
    const rest = element('#results .rest');
    if (lead.parentElement === rest) {
      rest.prepend(lead === again ? onward : again);
      rest.before(lead);
    }
    if (moveFocus) lead.focus({ preventScroll: true });
    const carrot = carrotOf(this.saved.career, this.saved.car, this.earned), line = element('#result-carrot');
    line.hidden = !carrot;
    line.replaceChildren(...carrot ? carrotText(carrot) : []);
  }

  private showStanding(): void {
    const { note, run } = this.actions.standing();
    element('#pause-note').textContent = note;
    element('#pause-run').replaceChildren(...run.map(([name, figure]) => h('div', {}, h('dt', { text: name }), h('dd', { text: figure }))));
  }

  fail(head: string, text: string): void {
    element('#failure-head').textContent = head;
    element('#failure-text').textContent = text;
    this.show('failure');
  }

  private pay(done: boolean): boolean {
    this.actions.sound(done ? 'buy' : 'deny');
    if (done) {
      store(this.saved);
      this.wallet();
      this.actions.dress(this.saved);
      this.actions.flare();
    }
    return done;
  }

  /** Level and credits, in the corner of every screen off the road. */
  private wallet(): void {
    const { credits, rep } = this.saved.career, level = levelOf(rep), share = (rep - repFor(level)) / (repFor(level + 1) - repFor(level));
    for (const node of document.querySelectorAll('.wallet')) {
      node.replaceChildren(
        h('i', { class: 'shield', label: `Driver level ${level}` }, icon('shield'), h('b', { text: String(level) })),
        h('i', { class: 'bar rep' }, h('i', { style: `transform:scaleX(${share})` })),
        h('span', { class: 'price', label: `${figures(credits)} Night Credits` }, icon('coin'), figures(credits)));
    }
    element('#results .ready').hidden = !upgradeReady(this.saved.career, this.saved.car);
  }

  private showHub(): void {
    // Leaving before the fade cancelled the preview, but the choice still stands.
    if (this.actions.crowd() !== this.saved.crowd) this.actions.title(this.start, 'hub');
    const { career, best, car, accent } = this.saved, next = nextUp(career);
    element('#career-status').textContent = starsOf(career) && next ? `${starCount(career)}${career.rivals ? ` · ${career.rivals.length} of ${RIVALS.length} rivals` : ''}` : next ? `Start with ${next.name}` : 'Every star won';
    // Point at the nearest car the driver could be saving for.
    const wanted = CARS.find(({ id }) => offer(career, 'car', id) !== 'owned'), ready = !!upgradeReady(career, car), garage = element('#garage-status');
    garage.textContent = ready ? 'Upgrade ready' : wanted ? `Next: ${wanted.name}` : 'Every car is yours';
    garage.classList.toggle('ready', ready);
    element('#hub-daily').replaceChildren(...dailyRows(standings(career.daily, dayOf(new Date())), this.saved.metric));
    element('#career-legs').replaceChildren(...DISTRICTS.map(({ id }) => h('i', { class: starsOf(career) >= gateOf(id) ? 'open' : '', style: `--won:${held(career, id) / 6}` })));
    element<HTMLImageElement>('#garage-car').src = portrait(wanted?.id ?? car);
    element('#plate-car').textContent = carOf(car).name;
    element('#plate-make').textContent = carOf(car).make;
    const path = best?.replay?.path;
    const from = path ? routeDistrict(path[0]! / 100, path[1]! / 100).name : '';
    element('#plate-best').textContent = best ? `Best run ${figures(best.score)}${from ? `, from ${from}` : ''}` : '';
    element('#race').hidden = !best?.replay;
    document.documentElement.style.setProperty('--accent', ACCENTS[accent].css);
  }

  /** One stop on the line for each district a quick run can start from. The hub moves to the one that is picked. */
  private fillStops(): void {
    const name = element('#from output');
    name.textContent = DISTRICTS[0]!.name;
    element('#from-stops').append(...DISTRICTS.map((district) => {
      const input = Object.assign(h('input', { label: district.name }), { type: 'radio', name: 'from', checked: district.start === this.start });
      input.addEventListener('change', () => {
        this.start = district.start;
        name.textContent = district.name;
        this.actions.sound('press');
        this.actions.title(this.start, 'hub');
      });
      return Object.assign(h('label', {}, input, h('i')), { title: district.name });
    }));
  }

  /** The weather and the traffic of a quick run. The car on the hub drives on into the one, and starts the district again in the other. */
  private fillRoad(): void {
    const { saved, actions } = this;
    const pick = (kind: 'weather' | 'traffic', name: string, checked: boolean, act: () => void) => {
      const input = Object.assign(choice(`#${kind}-options`, kind, name, name), { checked });
      input.addEventListener('change', () => {
        act();
        keep(saved);
        actions.sound('press');
      });
    };
    for (const { name, rain } of WEATHERS) pick('weather', name, rain === saved.rain, () => {
      saved.rain = rain;
      actions.weather();
    });
    for (const { name, crowd } of CROWDS) pick('traffic', name, crowd === saved.crowd, () => {
      saved.crowd = crowd;
      actions.title(this.start, 'hub');
    });
  }
}
