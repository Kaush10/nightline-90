import { expect, it } from 'vitest';
import { LOOKS } from '../src/render/garage';
import { Sc, ShowCar } from '../src/render/showCar';
import { CARS } from '../src/sim/cars';
import { Pl, Player } from '../src/sim/player';
import { Track } from '../src/world/track';

const FRAME = 1 / 60, RED = .85;

/** A car cruising at the revs and throttle of the hub, with somebody in the seat. */
function parked() {
  const car = new ShowCar(), player = new Player(new Track());
  player.f[Pl.Rpm] = .42;
  player.f[Pl.Throttle] = .3;
  const run = (seconds: number, calm = false) => {
    const revs = [];
    for (let t = 0; t < seconds; t += FRAME) {
      car.step(FRAME, player, RED, calm);
      revs.push(car.f[Sc.Rpm]!);
    }
    return revs;
  };
  return { car, run, shown: () => [car.f[Sc.Rpm], car.f[Sc.Throttle], car.f[Sc.Rev]] };
}

it('shows and sounds exactly what the road does until somebody revs it', () => {
  const { run, shown } = parked();
  run(1);
  expect(shown()).toEqual([.42, .3, 0]);
});

it('climbs past the red line while the gas is held, falls slower than it rose, and ends where it started', () => {
  const { car, run, shown } = parked();
  car.press();
  const up = run(1);
  for (let i = 1; i < up.length; i++) {
    expect(up[i]).toBeGreaterThan(up[i - 1]!);
    expect(up[i]! - up[i - 1]!).toBeLessThan(.07);
  }
  expect(up.at(-1)).toBeGreaterThan(RED);
  expect(car.f[Sc.Throttle]).toBe(1);
  car.lift();
  const down = run(3), middle = .66;
  expect(down.findIndex((rpm) => rpm < middle)).toBeGreaterThan(up.findIndex((rpm) => rpm > middle));
  expect(shown()).toEqual([.42, .3, 0]);
});

it('blips on a tap too short for a frame to see', () => {
  const { car, run, shown } = parked();
  car.press();
  car.lift();
  expect(Math.max(...run(.5))).toBeGreaterThan(.65);
  run(3);
  expect(shown()).toEqual([.42, .3, 0]);
});

it('stops short of the flashing shift lights when motion is reduced', () => {
  for (const { id } of CARS) {
    const car = new ShowCar(), player = new Player(new Track()), { red } = LOOKS[id];
    car.press();
    for (let t = 0; t < 2; t += FRAME) car.step(FRAME, player, red, true);
    expect(car.f[Sc.Rpm], id).toBeLessThan(red);
  }
});

it('is quiet on the next frame after the car is changed, with the gas still down', () => {
  const { car, run, shown } = parked();
  car.press();
  run(1);
  car.still();
  run(FRAME / 2);
  expect(shown()).toEqual([.42, .3, 0]);
});
