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
export const speedText = (mph: number, metric: boolean): string => metric ? `${Math.round(mph * KM_PER_MILE)} km/h` : `${Math.round(mph)} mph`;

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
