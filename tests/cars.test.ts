import { describe, expect, it } from 'vitest';
import { CARS, type CarId, carOf } from '../src/sim/cars';
import { makeControls, MPH, Player } from '../src/sim/player';
import { STEP } from '../src/sim/sim';
import { Track } from '../src/world/track';

const track = new Track();

/** Hold the pedal down from `from` m/s for `seconds`, keeping the lane, or with the wheel turned for the first 0.9 s. */
function drive(id: CarId, from: number, seconds: number, steer = 0) {
  const car = new Player(track), c = makeControls();
  car.tune = carOf(id).tune;
  car.reset(200, 9, from);
  car.boost = 0;
  c.throttle = 1;
  let slide = 0, best = 0;
  for (let t = 0; t < seconds; t += STEP) {
    c.steer = steer && t < 0.9 ? steer : Math.max(-1, Math.min(1, (9 - car.d) * 0.3 - car.lateral * 0.35));
    car.step(STEP, c);
    slide = Math.max(slide, car.slide);
    best = Math.max(best, car.v);
  }
  return { mph: best * MPH, slide };
}
const launch = (id: CarId) => drive(id, 0, 3).mph, top = (id: CarId) => drive(id, 80, 60).mph;

describe('player cars', () => {
  it('offers three, starting with the fastback', () => {
    expect(CARS.map((c) => c.id)).toEqual(['gt90', 'kspec', 'interceptor']);
  });

  it('gives the interceptor the top end and the saloon the launch', () => {
    expect(top('interceptor')).toBeGreaterThan(top('gt90') + 8);
    expect(top('gt90')).toBeGreaterThan(top('kspec') + 4);
    expect(launch('kspec')).toBeGreaterThan(launch('gt90'));
    expect(launch('gt90')).toBeGreaterThan(launch('interceptor'));
    for (const { id } of CARS) expect(top(id)).toBeGreaterThan(180);
  });

  it('lets the interceptor slide where the saloon holds on', () => {
    expect(drive('interceptor', 62, 1.4, 1).slide).toBeGreaterThan(drive('kspec', 62, 1.4, 1).slide + 0.05);
  });
});

it.each(CARS)('$name takes progressively longer to stop on wet pavement and in standing water', ({ tune }) => {
  const stop = (rain: number) => {
    const car = new Player(track), pedal = makeControls();
    car.tune = tune;
    car.reset(250, 9.25, 109 / MPH);
    pedal.brake = 1;
    for (let tick = 0; tick < 8 / STEP && car.v > 0; tick++) car.step(STEP, pedal, rain);
    expect(car.v).toBe(0);
    return track.delta(250, car.s);
  };
  const dry = stop(0), wet = stop(.5), flooded = stop(1);
  expect(wet).toBeGreaterThan(dry * 1.06);
  expect(flooded).toBeGreaterThan(wet * 1.1);
});
