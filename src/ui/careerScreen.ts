import { type Career, hasBeaten, isOpen, MOST_STARS, starPay, starsOf } from '../career/career';
import { type Challenge, CHALLENGES, type ChallengeId, gateOf } from '../career/challenges';
import { dayOf, standings } from '../career/daily';
import { coatOf } from '../career/shop';
import { carOf } from '../sim/cars';
import { rivalOf } from '../sim/rivals';
import { type District, DISTRICTS } from '../world/corridor';
import { TRAPS } from '../world/traps';
import { dailyRows } from './dailies';
import { distanceText, element, h, icon, price, speedText, starRow } from './dom';
import type { Saved } from './settings';

/** A target in the words of its challenge. */
export const goalText = ({ goal }: Challenge, value: number, metric: boolean): string => measureText(goal.measure, value, metric);

export function measureText(measure: Challenge['goal']['measure'], value: number, metric: boolean): string {
  switch (measure) {
    case 'sprint': case 'drafted': return `${value.toFixed(value % 1 ? 1 : 0)} s`;
    case 'mph': return speedText(value, metric);
    case 'metres': return distanceText(value, metric);
    case 'score': return Math.round(value).toLocaleString('en-US');
    case 'misses': case 'needles': case 'chain': return String(value);
  }
  const _exhaustive: never = measure;
  return _exhaustive;
}

/** What a challenge counts, short enough for the corner of the windshield. */
export const COUNTS: Record<Challenge['goal']['measure'], string> = {
  misses: 'Near misses', needles: 'Gaps threaded', chain: 'Best chain', drafted: 'In a slipstream', score: 'Points', mph: 'Top speed', metres: 'Distance', sprint: 'Sprint',
};

export const taskText = ({ goal, task }: Challenge, metric: boolean): string =>
  goal.measure === 'sprint' ? `Sprint ${distanceText(goal.metres, metric)}. ${task}` : task;

const pair = (id: District['id']) => CHALLENGES.filter((c) => c.district === id);
export const held = (career: Career, id: District['id']) => pair(id).reduce((sum, c) => sum + (career.stars[c.id] ?? 0), 0);

/** The next challenge worth sending someone to: open, with stars left on it. */
export const nextUp = (career: Career): Challenge | undefined =>
  CHALLENGES.find((c) => isOpen(career, c) && !career.stars[c.id]) ?? CHALLENGES.find((c) => isOpen(career, c) && (career.stars[c.id] ?? 0) < 3);

/** Eight stops on one line, drawn the way the maps over the train doors are, with two challenges at each. */
export class CareerScreen {
  private at = 0;
  private readonly line = element('#line');
  private readonly cards = element('#cards');

  constructor(private readonly saved: Saved, private readonly start: (challenge: Challenge) => void, private readonly race: (rival: ReturnType<typeof rivalOf>) => void, private readonly press: () => void) {
    DISTRICTS.forEach((district, i) => {
      const stop = h('button', { onclick: () => this.pick(i) }, h('i'), h('b', { text: district.short }), h('span'));
      stop.role = 'tab';
      this.line.append(stop);
    });
    this.line.addEventListener('keydown', (e) => {
      const way = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!way) return;
      this.pick(Math.max(0, Math.min(DISTRICTS.length - 1, this.at + way)));
      (this.line.children[this.at] as HTMLElement).focus();
    });
  }

  /** Arrive at the stop with the next thing to do. */
  open(): void {
    const next = nextUp(this.saved.career);
    this.visit(next ? DISTRICTS.findIndex((d) => d.id === next.district) : 0);
  }

  /** The save has changed under a driver who is looking at a stop. Show it as it now stands, and leave them where they were on it. */
  refresh(): void {
    const { cards } = this, { scrollTop } = cards, buttons = () => [...cards.querySelectorAll('button')];
    const focused = buttons().findIndex((button) => button === document.activeElement);
    this.draw();
    cards.scrollTop = scrollTop;
    if (focused >= 0) (buttons()[focused] ?? this.line.children[this.at] as HTMLElement).focus({ preventScroll: true });
  }

  private pick(i: number): void {
    if (i !== this.at) this.press();
    this.visit(i);
  }

  private visit(i: number): void {
    this.at = i;
    this.draw();
    const stop = this.line.children[i] as HTMLElement;
    this.line.scrollTo({ left: stop.offsetLeft - (this.line.clientWidth - stop.offsetWidth) / 2, behavior: 'smooth' });
    this.cards.scrollTop = 0;
  }

  private draw(): void {
    const { career } = this.saved, total = starsOf(career);
    DISTRICTS.forEach(({ id }, k) => {
      const stop = this.line.children[k] as HTMLElement, gate = gateOf(id), open = total >= gate;
      stop.ariaSelected = String(k === this.at);
      stop.tabIndex = k === this.at ? 0 : -1;
      stop.classList.toggle('shut', !open);
      stop.classList.toggle('done', held(career, id) === 6);
      stop.lastElementChild!.replaceChildren(icon(open ? 'star' : 'lock'), open ? `${held(career, id)}/6` : `${gate} ${gate === 1 ? 'star' : 'stars'}`);
    });
    this.line.style.setProperty('--reached', String(DISTRICTS.reduce((last, d, k) => total >= gateOf(d.id) ? k : last, 0) / (DISTRICTS.length - 1)));
    const { id, name, detail } = DISTRICTS[this.at]!;
    this.cards.replaceChildren(h('div', { class: 'sign', data: { district: id } }, h('b', { text: name }), h('span', { text: detail })), this.trap(id), this.rival(id, total >= gateOf(id)), ...pair(id).map((c) => this.card(c, total)),
      h('section', { class: 'card daily', label: 'Daily objectives' }, ...dailyRows(standings(career.daily, dayOf(new Date())), this.saved.metric)), this.records());
  }

  /** The district's speed trap: the driver's record there, or the speed it takes to set it off. */
  private trap(district: District['id']): HTMLElement {
    const { career, metric } = this.saved, record = career.traps?.[district];
    return h('p', { class: `radar ${record ? 'done' : ''}` }, icon('camera'), h('span', { text: 'Speed trap' }),
      h('b', { text: record ? speedText(record, metric) : `Beat ${speedText(TRAPS.find((t) => t.district === district)!.mph, metric)}` }));
  }

  /** Every trap's record, and how far the driver has got through the storm against its three distances. */
  private records(): HTMLElement {
    const { career: { traps = {}, marks, stars }, metric } = this.saved, storm = CHALLENGES.find((c) => c.id === 'storm-survival')!, mark = marks[storm.id], won = stars[storm.id] ?? 0;
    const list = (name: string, note: string, items: readonly { readonly done: boolean; readonly name: Node | string; readonly figure: string }[]) =>
      h('div', {}, h('h3', { text: name }), h('span', { text: note }),
        h('ol', {}, ...items.map(({ done, name, figure }) => h('li', { class: done ? 'done' : '' }, h('span', {}, name), h('b', { text: figure })))));
    return h('section', { class: 'card records', label: 'Records' },
      list('Speed traps', `${Object.keys(traps).length} of ${DISTRICTS.length}`, DISTRICTS.map(({ id, short }) => {
        const mph = traps[id];
        return { done: mph !== undefined, name: short, figure: mph === undefined ? '–' : speedText(mph, metric) };
      })),
      list('Storm survival', mark === undefined ? 'Not run yet' : `Best ${distanceText(mark, metric)}`, storm.stars.map((target, k) =>
        ({ done: k < won, name: h('i', { class: 'stars', label: `${k + 1} ${k ? 'stars' : 'star'}` }, ...Array.from({ length: k + 1 }, () => icon('star'))), figure: distanceText(target, metric) }))));
  }

  /** Whoever owns this stretch, and what there is to win off them. */
  private rival(district: District['id'], open: boolean): HTMLElement {
    const rival = rivalOf(district), { id, name, car, line, purse } = rival, beaten = hasBeaten(this.saved.career, id);
    return h('div', { class: `card rival ${open ? '' : 'shut'} ${beaten ? 'done' : ''}`, data: { rival: id } },
      h('i', { class: 'swatch wrap', style: `--c:${coatOf(id).css}` }),
      h('h3', { text: name }), beaten ? h('span', { class: 'tag' }, icon('check'), 'Beaten') : price(purse),
      h('p', { text: `${carOf(car).name}. ${line}` }),
      ...open ? [h('button', { class: 'slab small', label: `Race ${name}`, onclick: () => this.race(rival) }, h('span', { text: 'Race' }))] : []);
  }

  private card(challenge: Challenge & { readonly id: ChallengeId }, total: number): HTMLElement {
    const { career, metric } = this.saved, stars = career.stars[challenge.id] ?? 0, mark = career.marks[challenge.id], open = isOpen(career, challenge), missing = gateOf(challenge.district) - total;
    const { goal, stars: targets } = challenge, sprint = goal.measure === 'sprint', best = targets[2];
    // Three stars is the end of the scale. A sprint is won by a smaller figure, so its scale runs the other way.
    const along = (value: number) => `${Math.min(100, 100 * (sprint ? best / value : value / best)).toFixed(1)}%`;
    const tiers = targets.map((target, k) => h('li', { class: k < stars ? 'won' : k === stars && open ? 'next' : '', style: `--at:${along(target)}` },
      h('i', { class: 'stars', label: `${k + 1} ${k ? 'stars' : 'star'}` }, ...Array.from({ length: k + 1 }, () => icon('star'))),
      h('b', { text: goalText(challenge, target, metric) }),
      k < stars ? h('span', { class: 'tag' }, icon('check'), 'Won') : price(starPay(challenge, k + 1))));
    return h('article', { class: `card ${open ? '' : 'shut'} ${stars === 3 ? 'done' : ''}` },
      h('header', {}, h('h3', { text: challenge.name }), h('i', { class: 'stars', label: `${stars} of 3 stars won` }, ...starRow(stars))),
      h('p', { text: `${taskText(challenge, metric)}.` }),
      h('div', { class: 'meter', style: `--mark:${mark === undefined ? '0%' : along(mark)}` }, h('i'), ...targets.map((target) => h('i', { style: `--at:${along(target)}` }))),
      h('ul', {}, ...tiers),
      open ? h('footer', {}, h('button', { class: 'slab small', data: { challenge: challenge.id }, onclick: () => this.start(challenge) }, h('span', { text: stars === 3 ? 'Run it again' : 'Start' })),
        h('span', { text: mark === undefined ? 'Not run yet' : `Best ${goalText(challenge, mark, metric)}` }))
        : h('p', { class: 'gate' }, icon('lock'), `Win ${missing} more ${missing === 1 ? 'star' : 'stars'} to open`));
  }
}

export const starCount = (career: Career): string => `${starsOf(career)} of ${MOST_STARS} stars`;
