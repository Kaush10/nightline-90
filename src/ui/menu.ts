import { CAMERA_MODES, CAMERA_NAMES } from '../render/cameraRig';
import { LEVELS } from '../render/quality';
import { LOOKS } from '../render/garage';
import { ACCENTS, PAINTS } from '../render/stage';
import { CARS, carOf, topSpeed } from '../sim/cars';
import { MPH } from '../sim/player';
import { DISTRICTS } from '../world/corridor';
import { type BestRun, type Saved, store } from './settings';

const KM_PER_MILE = 1.609344;
const SCREENS = ['loading', 'title', 'pause', 'results', 'settings', 'failure'] as const;
export type Screen = (typeof SCREENS)[number];

export interface MenuActions {
  play(): void;
  raceBest(): void;
  resume(): void;
  restart(): void;
  title(startS: number): void;
  settings(): void;
}

/** How a run ended. `best` is the one to beat before it. */
export interface Outcome {
  readonly run: BestRun;
  readonly best: BestRun | null;
  readonly record: boolean;
  readonly looped: boolean;
  readonly seconds: number;
  readonly misses: number;
}

const element = <T extends HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
const words = (name: string) => name[0]!.toUpperCase() + name.slice(1);

/** Title, pause, results and settings screens. Plain HTML over the live picture. */
export class Menu {
  private readonly screens = new Map<Screen, HTMLElement>(SCREENS.map((name) => [name, element(`#${name}`)]));
  private readonly form = element<HTMLFormElement>('#settings form');
  private readonly toastNode = element('#toast');
  private toastTimer = 0;
  private current: Screen | null = 'loading';
  private under: Screen = 'title';
  private startS = 0;

  constructor(private readonly saved: Saved, private readonly actions: MenuActions) {
    element('#race').addEventListener('click', () => actions.raceBest());
    element('#play').addEventListener('click', () => actions.play());
    element('#resume').addEventListener('click', () => actions.resume());
    for (const node of document.querySelectorAll('[data-restart]')) node.addEventListener('click', () => actions.restart());
    for (const node of document.querySelectorAll('[data-title]')) node.addEventListener('click', () => actions.title(this.startS));
    for (const node of document.querySelectorAll('[data-open=settings]')) node.addEventListener('click', () => {
      this.under = this.current!;
      this.showSaved();
      this.show('settings');
    });
    element('[data-back]').addEventListener('click', () => this.closeSettings());

    const pick = (list: string, name: string, checked: boolean, choose: () => void) => {
      const label = document.createElement('label'), input = document.createElement('input');
      Object.assign(input, { type: 'radio', name: list, checked });
      input.addEventListener('change', choose);
      label.append(input, name);
      element(`#${list}`).append(label);
    };
    DISTRICTS.forEach(({ name, start }, i) => pick('route', name, i === 0, () => {
      this.startS = start;
      actions.title(start);
    }));
    // A car comes in its own colours. Settings can repaint it afterwards.
    for (const { id, name } of CARS) pick('cars', name, id === saved.car, () => {
      Object.assign(saved, { car: id, paint: LOOKS[id].paint, accent: LOOKS[id].accent });
      store(saved);
      this.showCar();
      actions.settings();
    });
    this.fillForm();
  }

  show(screen: Screen | null): void {
    this.current = screen;
    for (const [name, node] of this.screens) node.classList.toggle('on', name === screen);
    document.body.classList.toggle('driving', screen === null);
    if (screen === 'title') {
      this.showBest();
      this.showCar();
    }
    if (screen === null) (document.activeElement as HTMLElement | null)?.blur();
    else this.screens.get(screen)!.querySelector<HTMLElement>('.go')?.focus({ preventScroll: true });
  }

  get inSettings(): boolean {
    return this.current === 'settings';
  }

  /** Back to whichever screen settings was opened from. */
  closeSettings(): void {
    this.show(this.under);
  }

  /** Enter, or the gamepad's main button, on the title screen. */
  confirm(): void {
    if (this.current === 'title') this.actions.play();
  }

  toast(text: string): void {
    this.toastNode.textContent = text;
    this.toastNode.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastNode.classList.remove('on'), 1100);
  }

  results({ run, best, record, looped, seconds, misses }: Outcome): void {
    element('#result-head').textContent = looped ? 'You made it a full loop' : 'End of the line';
    element('#result-score output').textContent = run.score.toLocaleString('en-US');
    element('#result-score span').textContent = record ? 'New best' : best ? `Best ${best.score.toLocaleString('en-US')}` : '';
    element('#result-chain').textContent = `${run.combo} ${run.combo === 1 ? 'pass' : 'passes'}`;
    element('#result-speed').textContent = this.speed(run.topMph);
    element('#result-distance').textContent = this.saved.metric ? `${(run.miles * KM_PER_MILE).toFixed(1)} km` : `${run.miles.toFixed(1)} mi`;
    element('#result-time').textContent = `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
    element('#result-mean').textContent = this.speed(seconds ? Math.round(run.miles * 3600 / seconds) : 0);
    element('#result-misses').textContent = String(misses);
    this.show('results');
  }

  fail(head: string, text: string): void {
    element('#failure-head').textContent = head;
    element('#failure-text').textContent = text;
    this.show('failure');
  }

  private speed(mph: number): string {
    return this.saved.metric ? `${Math.round(mph * KM_PER_MILE)} km/h` : `${mph} mph`;
  }

  private showBest(): void {
    const { best } = this.saved;
    element('#race').hidden = !best?.replay;
    element('#title-best').textContent = best ? `Best run ${best.score.toLocaleString('en-US')}, ${best.combo} in a chain, ${this.speed(best.topMph)}` : '';
  }

  /** What the chosen car can do, against the best of the three. */
  private showCar(): void {
    const { line, tune } = carOf(this.saved.car), rows = document.querySelectorAll('#specs div');
    const best = (of: (t: typeof tune) => number) => of(tune) / Math.max(...CARS.map((c) => of(c.tune)));
    const g = (a: number) => `${(a / 9.81).toFixed(1)} g`;
    [
      [this.speed(Math.round(topSpeed(tune) * MPH)), best(topSpeed)],
      [g(tune.traction), best((t) => t.traction)],
      [g(tune.grip), best((t) => t.grip)],
    ].forEach(([text, share], i) => {
      rows[i]!.querySelector('dd')!.textContent = String(text);
      // Start the bars at 60 percent of the best, where the three cars tell apart.
      rows[i]!.querySelector('i')!.style.setProperty('--share', String((Number(share) - 0.6) / 0.4));
    });
    element('#car-line').textContent = line;
  }

  private field(name: string): HTMLInputElement | HTMLSelectElement | RadioNodeList {
    return this.form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | RadioNodeList;
  }

  /** Put the saved choices in the form. The camera and the car can change outside it, so this runs on every opening. */
  private showSaved(): void {
    const { saved } = this;
    this.field('quality').value = saved.quality === null ? 'auto' : String(saved.quality);
    this.field('camera').value = saved.camera;
    this.field('paint').value = saved.paint;
    this.field('accent').value = saved.accent;
    this.field('units').value = saved.metric ? 'kmh' : 'mph';
    this.field('volume').value = String(saved.volume);
    this.field('music').value = String(saved.music);
  }

  private fillForm(): void {
    const { form, saved } = this;
    const options = (name: string, list: readonly (readonly [string, string])[]) => (this.field(name) as HTMLSelectElement).append(...list.map(([value, text]) => new Option(text, value)));
    options('quality', [['auto', 'Auto, 120 Hz'], ...LEVELS.map((l, i) => [String(i), l.name] as const)]);
    options('camera', CAMERA_MODES.map((m) => [m, CAMERA_NAMES[m]]));
    const swatches = <K extends string>(id: string, name: string, table: Readonly<Record<K, { readonly css: string }>>, chosen: K) => {
      for (const key of Object.keys(table) as K[]) {
        const label = document.createElement('label'), input = document.createElement('input');
        Object.assign(input, { type: 'radio', name, value: key, checked: key === chosen, ariaLabel: words(key) });
        label.style.setProperty('--c', table[key].css);
        label.append(input);
        element(id).append(label);
      }
    };
    swatches('#paints', 'paint', PAINTS, saved.paint);
    swatches('#accents', 'accent', ACCENTS, saved.accent);
    form.addEventListener('submit', (e) => e.preventDefault());
    form.addEventListener('input', () => {
      const data = new FormData(form), quality = String(data.get('quality'));
      saved.quality = quality === 'auto' ? null : Number(quality);
      saved.camera = CAMERA_MODES.find((m) => m === data.get('camera'))!;
      saved.paint = data.get('paint') as Saved['paint'];
      saved.accent = data.get('accent') as Saved['accent'];
      saved.metric = data.get('units') === 'kmh';
      saved.volume = Number(data.get('volume'));
      saved.music = Number(data.get('music'));
      store(saved);
      this.actions.settings();
    });
  }
}
