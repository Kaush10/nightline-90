import { describe, expect, it } from 'vitest';
import { CARS, type CarId, carOf, fitted, type PartId, STAGES, STOCK, topSpeed, type Tune } from '../src/sim/cars';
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
  it('starts everyone in the fastback, then asks more for each car after it', () => {
    expect(CARS.length).toBeGreaterThanOrEqual(6);
    expect(CARS[0]).toMatchObject({ id: 'gt90', price: 0, level: 1 });
    for (let i = 1; i < CARS.length; i++) {
      expect(CARS[i]!.price).toBeGreaterThan(CARS[i - 1]!.price);
      expect(CARS[i]!.level).toBeGreaterThan(CARS[i - 1]!.level);
    }
  });

  it('gives the interceptor the top end and the saloon the launch', () => {
    expect(top('interceptor')).toBeGreaterThan(top('gt90') + 8);
    expect(top('gt90')).toBeGreaterThan(top('kspec') + 4);
    expect(launch('kspec')).toBeGreaterThan(launch('gt90'));
    expect(launch('gt90')).toBeGreaterThan(launch('interceptor'));
    for (const { id } of CARS) expect(top(id)).toBeGreaterThan(180);
  });

  it('puts the dearest car ahead on the road and the hatch ahead away from the lights', () => {
    for (const { id } of CARS) if (id !== 'zephyr') expect(top('zephyr'), id).toBeGreaterThan(top(id));
    expect(launch('halsted')).toBeGreaterThan(launch('gt90'));
    expect(top('halsted')).toBeLessThan(top('gt90'));
  });

  it('lets the interceptor slide where the saloon holds on', () => {
    expect(drive('interceptor', 62, 1.4, 1).slide).toBeGreaterThan(drive('kspec', 62, 1.4, 1).slide + 0.05);
  });
});

describe('workshop parts', () => {
  const stock = carOf('gt90').tune;
  const full = (part: PartId) => fitted(stock, { ...STOCK, [part]: STAGES });
  /** What the car does over `seconds` from `from` m/s, in the wet, straight ahead. */
  const run = (tune: Tune, from: number, seconds: number, set: (c: ReturnType<typeof makeControls>, car: Player) => void) => {
    const car = new Player(track), c = makeControls();
    car.tune = tune;
    car.reset(250, 9.25, from);
    for (let t = 0; t < seconds; t += STEP) {
      c.steer = Math.max(-1, Math.min(1, (9.25 - car.d) * 0.3 - car.lateral * 0.35));
      set(c, car);
      car.step(STEP, c);
    }
    return car;
  };
  const flatOut = (c: { throttle: number }) => { c.throttle = 1; };

  it('leaves the car alone until something is fitted', () => {
    expect(fitted(stock, STOCK)).toEqual(stock);
  });

  it('makes each one felt where it is meant to be', () => {
    expect(run(full('turbo'), 70, 6, flatOut).v).toBeGreaterThan(run(stock, 70, 6, flatOut).v + 1.5);
    expect(topSpeed(full('aero')) * MPH).toBeGreaterThan(topSpeed(stock) * MPH + 5);
    const stop = (tune: Tune) => track.delta(250, run(tune, 50, 6, (c) => { c.brake = 1; }).s);
    expect(stop(full('brakes'))).toBeLessThan(stop(stock) - 4);
    expect(stop(full('tyres'))).toBeLessThan(stop(stock) - 4);
    const burn = (tune: Tune) => run(tune, 60, 6, (c) => { c.throttle = 1; c.boost = true; }).boost;
    expect(burn(stock)).toBeLessThan(0.05);
    expect(burn(full('tank'))).toBeGreaterThan(0.25);
    const tow = (tune: Tune) => run(tune, 80, 2, (c, car) => { flatOut(c); car.draft = 1; }).v - run(tune, 80, 2, flatOut).v;
    expect(tow(full('aero'))).toBeGreaterThan(tow(stock) * 1.2);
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
