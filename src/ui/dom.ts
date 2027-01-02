export const element = <T extends HTMLElement = HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;

type Props = Partial<Record<'class' | 'id' | 'text' | 'label' | 'style', string>> & { readonly onclick?: () => void; readonly data?: Record<string, string>; readonly disabled?: boolean };

/** Build a node: its attributes, then what goes inside. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.id) node.id = props.id;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.label) node.ariaLabel = props.label;
  if (props.style) node.style.cssText = props.style;
  if (props.onclick) node.addEventListener('click', props.onclick);
  if (props.disabled) node.toggleAttribute('disabled', true);
  Object.assign(node.dataset, props.data);
  node.append(...children);
  return node;
}

export function choice(group: string, name: string, value: string, text: string): HTMLInputElement {
  const input = Object.assign(h('input'), { type: 'radio', name, value });
  element(group).append(h('label', {}, input, text));
  return input;
}

export function level(input: HTMLInputElement): void {
  const percent = `${Math.round(input.valueAsNumber * 100)}%`;
  input.style.setProperty('--level', percent);
  input.setAttribute('aria-valuetext', percent);
  if (input.nextElementSibling) input.nextElementSibling.textContent = percent;
}

const SVG = 'http://www.w3.org/2000/svg';
export function icon(id: string): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg'), use = document.createElementNS(SVG, 'use');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', `#${id}`);
  svg.append(use);
  return svg;
}

const number = new Intl.NumberFormat('en-US');
export const figures = (n: number): string => number.format(Math.round(n));

/** Three stars with the first `n` lit. */
export const starRow = (n: number): SVGSVGElement[] => [0, 1, 2].map((i) => {
  const star = icon('star');
  star.classList.toggle('lit', i < n);
  return star;
});

/** Where the photograph of a car is. */
export const portrait = (car: string): string => `${import.meta.env.BASE_URL}cars/${car}.webp`;

export const price = (credits: number): HTMLElement => h('span', { class: 'price' }, icon('coin'), figures(credits));

const KM_PER_MILE = 1.609344;
export const distanceText = (metres: number, metric: boolean): string =>
  metric ? `${(metres / 1000).toFixed(1)} km` : `${(metres / 1609.344).toFixed(1)} mi`;
export const speedFigure = (mph: number, metric: boolean): number => Math.round(metric ? mph * KM_PER_MILE : mph);
export const speedText = (mph: number, metric: boolean): string => `${speedFigure(mph, metric)} ${metric ? 'km/h' : 'mph'}`;
/** Minutes, seconds and tenths, the way a stopwatch shows them: a tenth counts once it is over. */
export function clockText(seconds: number): string {
  const tenths = Math.floor(seconds * 10) / 10;
  return `${Math.floor(tenths / 60)}:${(tenths % 60).toFixed(1).padStart(4, '0')}`;
}

/** Writes text only when it changes, so a still display costs nothing. */
export class Readout {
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

/** Count a figure up to its value over half a second or so. */
export function countUp(node: HTMLElement, to: number, delay = 0): void {
  const from = performance.now() + delay, span = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 750;
  node.textContent = figures(0);
  const frame = (now: number) => {
    const t = Math.max(0, Math.min(1, (now - from) / span));
    node.textContent = figures(to * (1 - (1 - t) ** 3));
    if (t < 1 && node.isConnected) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
