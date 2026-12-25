/** How a player car drives. Everything the driving model reads that differs from car to car. */
export interface Tune {
  /** Engine output over mass, m2/s3, and the hardest launch the tyres will take, m/s2. */
  readonly power: number;
  readonly traction: number;
  readonly drag: number;
  /** Dry brake limit in m/s² and fractional loss of rubber contact on a wet road. */
  readonly brakes: number;
  readonly wetLoss: number;
  /** Cornering force before the tyres let go, m/s2. */
  readonly grip: number;
  /** How sharply slip builds side force. Low lets the tail drift, high keeps it planted. */
  readonly bite: number;
  /** How quickly the nose answers the wheel, 1/s. */
  readonly turnIn: number;
  /** Extra shove of overdrive, m/s2, and how long a full tank of it burns, s. */
  readonly overdrive: number;
  readonly tank: number;
  /** Share of the drag a full slipstream takes away. */
  readonly tow: number;
}

export interface Car {
  readonly id: string;
  readonly name: string;
  readonly line: string;
  /** Night Credits, and the driver level the dealer asks for. */
  readonly price: number;
  readonly level: number;
  readonly tune: Tune;
}

const stock = { tank: 5.5, tow: .42 };
export const CARS = [
  {
    id: 'gt90', name: 'GT-90 Fastback', line: 'Balanced and honest. It goes where you point it.', price: 0, level: 1,
    tune: { ...stock, power: 520, traction: 9.5, drag: 6.7e-4, brakes: 12.5, wetLoss: .21, grip: 16.2, bite: 7.2, turnIn: 19, overdrive: 3.4 },
  },
  {
    id: 'halsted', name: 'Halsted Hot Hatch', line: 'Darts between lanes. Runs out of road speed first.', price: 2500, level: 2,
    tune: { ...stock, power: 455, traction: 11.4, drag: 7.7e-4, brakes: 13.6, wetLoss: .165, grip: 18.2, bite: 9.8, turnIn: 25.5, overdrive: 3.7 },
  },
  {
    id: 'kspec', name: 'K-Spec Aero Saloon', line: 'Quick off the line with the most grip in rain.', price: 6000, level: 4,
    tune: { ...stock, power: 500, traction: 11.2, drag: 7.8e-4, brakes: 13.35, wetLoss: .15, grip: 18.6, bite: 9.6, turnIn: 23, overdrive: 3.2 },
  },
  {
    id: 'stateline', name: 'Stateline V8', line: 'All engine. Steer it with the throttle.', price: 9500, level: 6,
    tune: { ...stock, power: 640, traction: 9, drag: 7.4e-4, brakes: 11.7, wetLoss: .26, grip: 14.6, bite: 5.7, turnIn: 16, overdrive: 4.3 },
  },
  {
    id: 'interceptor', name: 'Wangan Midwest Interceptor', line: 'Long legs and a strong boost, with a loose rear end.', price: 15000, level: 8,
    tune: { ...stock, power: 610, traction: 8.6, drag: 5.8e-4, brakes: 12.1, wetLoss: .25, grip: 15, bite: 5.8, turnIn: 17, overdrive: 4.1 },
  },
  {
    id: 'meridian', name: 'Meridian Wedge', line: 'Knee high and nearly 230. Planted when it is dry.', price: 26000, level: 11,
    tune: { ...stock, power: 700, traction: 10.4, drag: 6.2e-4, brakes: 13.6, wetLoss: .22, grip: 17.8, bite: 8.2, turnIn: 21.5, overdrive: 3.9 },
  },
  {
    id: 'zephyr', name: 'Zephyr LM', line: 'An endurance prototype with plates on it.', price: 48000, level: 15,
    tune: { ...stock, power: 790, traction: 11.8, drag: 6.3e-4, brakes: 14.8, wetLoss: .17, grip: 20, bite: 9.6, turnIn: 24, overdrive: 4.4 },
  },
] as const satisfies readonly Car[];
/** Tyres and bearings, m/s2. The same on every car. */
export const ROLLING = 0.35;

export type CarId = (typeof CARS)[number]['id'];
export const carOf = (id: CarId) => CARS.find((c) => c.id === id)!;

/** What the workshop fits. Each has three stages, and each stage is as big a step as the last. */
export const PARTS = [
  { id: 'turbo', name: 'Turbo', line: 'More power, and a harder shove from boost' },
  { id: 'tyres', name: 'Wet tires', line: 'Clears standing water and holds on in corners' },
  { id: 'brakes', name: 'Brakes', line: 'Stops shorter' },
  { id: 'aero', name: 'Aero', line: 'Less drag, and a stronger tow in a slipstream' },
  { id: 'tank', name: 'Boost tank', line: 'Boost burns for longer' },
] as const;
export type PartId = (typeof PARTS)[number]['id'];
export type Stages = Readonly<Record<PartId, number>>;
export const STAGES = 3;
export const STOCK: Stages = { turbo: 0, tyres: 0, brakes: 0, aero: 0, tank: 0 };

/** A car with its workshop parts on. */
export const fitted = (t: Tune, { turbo, tyres, brakes, aero, tank }: Stages): Tune => ({
  ...t,
  power: t.power * (1 + .05 * turbo), overdrive: t.overdrive + .4 * turbo,
  wetLoss: t.wetLoss * (1 - .17 * tyres), grip: t.grip * (1 + .025 * tyres),
  brakes: t.brakes * (1 + .06 * brakes),
  drag: t.drag * (1 - .035 * aero), tow: t.tow + .07 * aero,
  tank: t.tank + 1.3 * tank,
});

/** Where the engine and the air balance on a level road, m/s. */
export function topSpeed({ power, drag }: Tune): number {
  let v = 60;
  for (let i = 0; i < 24; i++) v = Math.sqrt(Math.max(1, (power / v - ROLLING) / drag)) * 0.3 + v * 0.7;
  return v;
}
