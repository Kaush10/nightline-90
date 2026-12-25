import { CAMERA_MODES, CAMERA_NAMES } from '../render/cameraRig';
import { LEVELS } from '../render/quality';
import { LOOKS } from '../render/garage';
import { ACCENTS, PAINTS } from '../render/stage';
import { CARS, carOf, topSpeed } from '../sim/cars';
import { MPH } from '../sim/player';
import { DISTRICTS, LOOP_LENGTH } from '../world/corridor';
import { profile } from './showroom';
import { dial } from './hud';
import { type BestRun, type Saved, store } from './settings';

const KM_PER_MILE = 1.609344;
const SCREENS = ['loading', 'title', 'pause', 'results', 'settings', 'controls', 'failure'] as const;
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

function choice(group: string, name: string, value: string, text: string | Node) {
  const label = document.createElement('label'), input = document.createElement('input');
  Object.assign(input, { type: 'radio', name, value });
  label.append(input, text);
  element(group).append(label);
  return { label, input };
}

/** Title, pause, results and settings screens. Plain HTML over the live picture. */
export class Menu {
  private readonly screens = new Map<Screen, HTMLElement>(SCREENS.map((name) => [name, element(`#${name}`)]));
  private readonly form = element<HTMLFormElement>('#settings form');
  private readonly toastNode = element('#toast');
  private toastTimer = 0;
  private current: Screen | null = 'loading';
  private under: Screen = 'title';
  private opener?: HTMLElement;
  private startS = 0;

  constructor(private readonly saved: Saved, private readonly actions: MenuActions) {
    element('#race').addEventListener('click', () => actions.raceBest());
    element('#result-race').addEventListener('click', () => {
      actions.title(this.startS);
      actions.raceBest();
    });
    element('#play').addEventListener('click', () => actions.play());
    element('#resume').addEventListener('click', () => actions.resume());
    for (const node of document.querySelectorAll('[data-restart]')) node.addEventListener('click', () => actions.restart());
    for (const node of document.querySelectorAll('[data-title]')) node.addEventListener('click', () => actions.title(this.startS));
    for (const screen of ['settings', 'controls'] as const) {
      for (const node of document.querySelectorAll<HTMLElement>(`[data-open=${screen}]`)) {
        node.addEventListener('click', () => {
          this.under = this.current!;
          this.opener = node;
          if (screen === 'settings') this.showSaved();
          this.show(screen);
        });
      }
    }
    for (const node of document.querySelectorAll('[data-back]')) node.addEventListener('click', () => this.closeSettings());

    DISTRICTS.forEach(({ name, short, start }, i) => {
      const { input, label } = choice('#route', 'route', String(start), short);
      // The strip is drawn to scale: each stop owns its stretch of the loop.
      label.style.setProperty('--length', String((DISTRICTS[i + 1]?.start ?? LOOP_LENGTH) - start));
      input.checked = i === 0;
      input.ariaLabel = name;
      input.addEventListener('change', () => {
        this.startS = start;
        actions.title(start);
        label.scrollIntoView({ block: 'nearest', inline: 'center' });
      });
    });
    for (const { id, name } of CARS) {
      const model = document.createElement('span');
      model.textContent = name;
      const { label, input } = choice('#cars', 'car', id, model);
      label.dataset.badge = LOOKS[id].badge;
      input.ariaLabel = name;
      label.prepend(profile(id));
      input.checked = id === saved.car;
      input.addEventListener('change', () => {
        Object.assign(saved, { car: id, paint: LOOKS[id].paint, accent: LOOKS[id].accent });
        store(saved);
        this.showCar();
        actions.settings();
      });
    }
    if (matchMedia('(pointer: coarse)').matches) element<HTMLInputElement>('[name=device][value=touch]').checked = true;
    this.fillForm();
  }

  show(screen: Screen | null): void {
    // Changing the starting district re-enters the showroom. Keep focus on its radio group.
    if (screen === this.current) return;
    this.current = screen;
    this.toastNode.classList.remove('on');
    for (const [name, node] of this.screens) node.classList.toggle('on', name === screen);
    document.body.classList.toggle('driving', screen === null);
    if (screen === 'title') {
      this.showBest();
      this.showCar();
    }
    if (screen === 'pause') element('#pause-car').textContent = carOf(this.saved.car).name;
    if (screen === null) (document.activeElement as HTMLElement | null)?.blur();
    else if (screen !== 'title') this.screens.get(screen)!.querySelector<HTMLElement>('.go')?.focus({ preventScroll: true });
  }

  get inSettings(): boolean {
    return this.current === 'settings' || this.current === 'controls';
  }

  /** Back to whichever screen settings was opened from. */
  closeSettings(): void {
    this.show(this.under);
    this.opener?.focus({ preventScroll: true });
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
    element('#result-head').textContent = looped ? 'Full loop' : 'Run results';
    element('#result-race').hidden = !this.saved.best?.replay;
    element('#result-score').classList.toggle('record', record);
    element('#result-score output').textContent = run.score.toLocaleString('en-US');
    element('#result-score span').textContent = record ? 'New best' : best ? `Best ${best.score.toLocaleString('en-US')}` : '';
    element('#result-chain').textContent = String(run.combo);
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
    const race = element<HTMLButtonElement>('#race');
    race.disabled = !best?.replay;
    race.title = best?.replay ? 'Race your best run' : 'Set a best run to unlock the ghost';
    element('#title-best').textContent = best ? `Best ${best.score.toLocaleString('en-US')}` : '';
  }

  /** What the chosen car can do, against the best of the three. */
  private showCar(): void {
    const { tune, name, line } = carOf(this.saved.car), rows = document.querySelectorAll('#specs div');
    element('#model-name').textContent = name;
    element('#handling').textContent = line;
    dial(LOOKS[this.saved.car].tach.red);
    const best = (of: (t: typeof tune) => number) => of(tune) / Math.max(...CARS.map((c) => of(c.tune)));
    const g = (a: number) => `${(a / 9.81).toFixed(1)} g`;
    [
      [this.speed(Math.round(topSpeed(tune) * MPH)), best(topSpeed)],
      [g(tune.traction), best((t) => t.traction)],
      [g(tune.grip), best((t) => t.grip)],
    ].forEach(([text, share], i) => {
      rows[i]!.querySelector('output')!.textContent = String(text);
      // Start the bars at 60 percent of the best, where the three cars tell apart.
      rows[i]!.querySelector('i')!.style.setProperty('--share', String((Number(share) - 0.6) / 0.4));
    });
    element('#temp').textContent = this.saved.metric ? '3°C' : '38°F';
  }

  private field(name: string): HTMLInputElement | RadioNodeList {
    return this.form.elements.namedItem(name) as HTMLInputElement | RadioNodeList;
  }

  /** Put the saved choices in the form. The camera and the car can change outside it, so this runs on every opening. */
  private showSaved(): void {
    const { saved } = this;
    this.field('quality').value = saved.quality === null ? 'auto' : String(saved.quality);
    this.field('renderSize').value = saved.native4K ? 'native' : 'reconstructed';
    this.field('camera').value = saved.camera;
    this.field('paint').value = saved.paint;
    this.field('accent').value = saved.accent;
    this.field('units').value = saved.metric ? 'kmh' : 'mph';
    this.field('volume').value = String(saved.volume);
    this.field('music').value = String(saved.music);
    this.updateFaders();
  }

  private updateFaders(): void {
    for (const input of this.form.querySelectorAll<HTMLInputElement>('input[type=range]')) {
      const percent = `${Math.round(input.valueAsNumber * 100)}%`;
      input.style.setProperty('--level', percent);
      input.setAttribute('aria-valuetext', percent);
      input.nextElementSibling!.textContent = percent;
    }
  }

  private fillForm(): void {
    const { form, saved } = this;
    choice('#quality', 'quality', 'auto', 'Auto');
    LEVELS.forEach(({ name }, i) => choice('#quality', 'quality', String(i), name));
    for (const mode of CAMERA_MODES) choice('#cameras', 'camera', mode, CAMERA_NAMES[mode]);
    choice('#render-size', 'renderSize', 'reconstructed', 'Reconstructed');
    choice('#render-size', 'renderSize', 'native', 'Native');
    choice('#units', 'units', 'mph', 'mph');
    choice('#units', 'units', 'kmh', 'km/h');
    for (const [name, table] of [['paint', PAINTS], ['accent', ACCENTS]] as const) {
      for (const [key, { css }] of Object.entries(table)) {
        const { label, input } = choice(`#${name}s`, name, key, '');
        input.ariaLabel = label.title = words(key);
        label.style.setProperty('--c', css);
      }
    }
    form.addEventListener('submit', (e) => e.preventDefault());
    form.addEventListener('input', () => {
      this.updateFaders();
      const data = new FormData(form), quality = String(data.get('quality'));
      saved.quality = quality === 'auto' ? null : Number(quality);
      saved.native4K = data.get('renderSize') === 'native';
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
