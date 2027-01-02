import { type Attempt, type Settlement, levelOf, repFor } from '../career/career';
import { coatOf, type Shelf, SHELVES, type Ware } from '../career/shop';
import { DISTRICTS } from '../world/corridor';
import { goalText } from './careerScreen';
import { dailyRows } from './dailies';
import { countUp, distanceText, element, figures, h, icon, speedText, starRow } from './dom';
import type { BestRun, Saved } from './settings';

/** How a run ended. `best` is the one to beat before it. */
export interface Outcome {
  readonly run: BestRun;
  readonly best: BestRun | null;
  readonly record: boolean;
  readonly looped: boolean;
  readonly wrecked: boolean;
  readonly settlement: Settlement;
  readonly attempt?: Attempt;
}

/** What a new level puts on sale, dearest first. */
function opened(from: number, to: number): string[] {
  const wares: Ware[] = [];
  for (const shelf of Object.keys(SHELVES) as Shelf[]) for (const ware of Object.values(SHELVES[shelf]) as Ware[]) if (!ware.prize && ware.level > from && ware.level <= to) wares.push(ware);
  return wares.sort((a, b) => b.price - a.price).map((w) => w.name);
}

/** Fill in the tally. Lines arrive one after another, then the pay, then the climb to the next level. */
export function showResults({ run, best, record, looped, wrecked, settlement, attempt }: Outcome, { metric }: Saved, sound: (name: 'star' | 'level' | 'press') => void): void {
  const { lines, credits, rep, before, level, dailies } = settlement, after = before.rep + rep;
  element('#result-head').textContent = attempt ? attempt.challenge.name : looped ? 'Full loop' : wrecked ? 'Wrecked' : 'Run over';

  const stars = element('#result-stars');
  stars.hidden = !attempt;
  stars.replaceChildren(...starRow(attempt?.verdict.stars ?? 0));
  const figure = element('#result-score output'), note = element('#result-score span');
  element('#result-score').classList.toggle('record', record && !attempt);
  if (attempt) {
    const { challenge, verdict } = attempt, next = challenge.stars[verdict.stars], { mark, beaten } = settlement;
    figure.textContent = challenge.goal.measure === 'sprint' && !verdict.over ? 'Not finished' : goalText(challenge, verdict.value, metric);
    // Where this leaves the driver's own best, then what is still out there.
    note.replaceChildren(...mark === undefined ? [] : [h('b', { class: beaten ? 'beaten' : '', text: beaten ? 'New best' : `Best ${goalText(challenge, mark, metric)}` })],
      next === undefined ? 'Nothing left to prove' : `${goalText(challenge, next, metric)} for ${verdict.stars ? 'the next star' : 'a star'}`);
  } else {
    countUp(figure, run.score);
    note.textContent = record ? 'New best' : best ? `Best ${figures(best.score)}` : '';
  }

  element('#result-lines').replaceChildren(...lines.map(({ label, count, unit, pay, passes = [] }, i) =>
    h('li', { style: `--i:${i}` }, h('span', { text: label }), h('b', {
      text: !count ? '' : unit === 'metres' ? distanceText(count, metric) : unit === 'mph' ? speedText(count, metric) : String(count),
    }), h('output', { text: `+${figures(pay)}` }), ...passes.map(({ district, mph, best, record }) =>
      h('small', { class: record ? 'new' : '' }, h('em', { text: DISTRICTS.find((d) => d.id === district)!.short }), h('em', { text: speedText(mph, metric) }),
        h('em', { text: record ? 'New best' : `Best ${speedText(best, metric)}` }))))));
  countUp(element('#result-pay output'), credits, 250 + lines.length * 70);

  element('#result-daily').replaceChildren(...dailyRows(dailies, metric));

  const box = element('#result-rep'), floor = repFor(level), share = (n: number) => Math.max(0, Math.min(1, (n - floor) / (repFor(level + 1) - floor)));
  box.querySelector('b')!.textContent = String(level);
  const bar = box.querySelector<HTMLElement>('.bar i')!;
  bar.style.transition = 'none';
  bar.style.transform = `scaleX(${level > before.level ? 0 : share(before.rep)})`;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    bar.style.transition = '';
    bar.style.transform = `scaleX(${share(after)})`;
  }));
  box.classList.toggle('up', level > before.level);
  box.querySelector('span')!.textContent = level > before.level ? `Level ${level}` : `${figures(repFor(levelOf(after) + 1) - after)} rep to level ${level + 1}`;

  const news = element('#result-news'), names = [
    ...settlement.newRivals.map((id) => `${coatOf(id).name} paint and glow`), ...level > before.level ? opened(before.level, level) : [],
  ];
  news.hidden = !names.length;
  news.replaceChildren(icon('garage-icon'), h('span', { text: `New in the garage: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}` }));
  if (settlement.newStars || settlement.newRivals.length || dailies.some(({ fresh }) => fresh)) sound('star');
  if (level > before.level) setTimeout(() => sound('level'), 700);
}
