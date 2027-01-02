import { expect, it } from 'vitest';
import { Coach } from '../src/ui/lesson';

const begin = (newcomer = true) => {
  const coach = new Coach();
  coach.begin(newcomer);
  return coach;
};

it('teaches one thing at a time and moves on as soon as it is done', () => {
  const coach = begin(), heard = [coach.cue('keys')!.text];
  for (const lesson of ['steer', 'gas', 'boost'] as const) {
    coach.did(lesson);
    heard.push(coach.cue('keys')!.text);
  }
  expect(heard).toEqual(['Steer', 'Gas', 'Boost ready', 'Pass close to refill boost']);
  coach.did('weave');
  expect([coach.cue('keys'), coach.busy]).toEqual([null, false]);
});

it('skips what the driver has already found out', () => {
  const coach = begin();
  coach.did('gas');
  coach.did('boost');
  coach.did('steer');
  expect(coach.cue('pad')!.text).toBe('Pass close to refill boost');
});

it('speaks for the controls in hand', () => {
  const coach = begin();
  expect((['keys', 'pad', 'touch'] as const).map((device) => coach.cue(device))).toEqual([
    { keys: ['A', 'D'], text: 'Steer' }, { keys: ['Left stick'], text: 'Steer' }, { keys: [], text: 'Slide left thumb to steer' },
  ]);
});

it('is gone within twenty seconds, whatever the driver does', () => {
  const coach = begin();
  let seconds = 0;
  for (; coach.busy; seconds += .1) coach.tick(.1);
  expect(seconds).toBeLessThan(20.6);
});

it('says nothing to anyone who has driven before', () => {
  expect(begin(false).cue('keys')).toBeNull();
});
