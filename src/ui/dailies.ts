import type { DailyState } from '../career/daily';
import { COUNTS, measureText } from './careerScreen';
import { h, icon } from './dom';

function figure({ measure, target, value, done }: DailyState, metric: boolean): string {
  const text = measureText(measure, target, metric), goal = parseFloat(text), step = Number.isInteger(goal) ? 1 : 10;
  return done ? text : `${Math.floor(value / target * goal * step + 1e-6) / step}/${measure === 'mph' ? goal : text}`;
}

export function dailyRows(dailies: readonly (DailyState & { readonly fresh?: boolean })[], metric: boolean): HTMLElement[] {
  return [
    h('p', {}, h('b', { text: 'Daily' }), h('span', { text: `${dailies.filter(({ done }) => done).length} of ${dailies.length}` })),
    h('ol', {}, ...dailies.map((daily, i) => h('li', { class: `${daily.done ? 'done' : ''} ${daily.fresh ? 'fresh' : ''}`, style: `--i:${i}` },
      h('span', { text: COUNTS[daily.measure] }), h('b', {}, ...daily.done ? [icon('check')] : [], figure(daily, metric)),
      h('i', { class: 'bar' }, h('i', { style: `transform:scaleX(${daily.value / daily.target})` }))))),
  ];
}
