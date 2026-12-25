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
  /** Extra shove of overdrive, m/s2. */
  readonly overdrive: number;
}

export interface Car {
  readonly id: string;
  readonly name: string;
  readonly line: string;
  readonly tune: Tune;
}

export const CARS = [
  {
    id: 'gt90', name: 'GT-90 Fastback', line: 'Progressive steering and a balanced chassis.',
    tune: { power: 520, traction: 9.5, drag: 6.7e-4, brakes: 12.5, wetLoss: .21, grip: 16.2, bite: 7.2, turnIn: 19, overdrive: 3.4 },
  },
  {
    id: 'kspec', name: 'K-Spec Aero Saloon', line: 'Quick off the line with the most grip in rain.',
    tune: { power: 500, traction: 11.2, drag: 7.8e-4, brakes: 13.35, wetLoss: .17, grip: 18.6, bite: 9.6, turnIn: 23, overdrive: 3.2 },
  },
  {
    id: 'interceptor', name: 'Wangan Midwest Interceptor', line: 'Strong overdrive with a loose rear end.',
    tune: { power: 590, traction: 8.6, drag: 5.9e-4, brakes: 11.9, wetLoss: .25, grip: 14.8, bite: 5.6, turnIn: 16.5, overdrive: 4 },
  },
] as const satisfies readonly Car[];
/** Tyres and bearings, m/s2. The same on every car. */
export const ROLLING = 0.35;

export type CarId = (typeof CARS)[number]['id'];
export const carOf = (id: CarId) => CARS.find((c) => c.id === id)!;

/** Where the engine and the air balance on a level road, m/s. */
export function topSpeed({ power, drag }: Tune): number {
  let v = 60;
  for (let i = 0; i < 24; i++) v = Math.sqrt(Math.max(1, (power / v - ROLLING) / drag)) * 0.3 + v * 0.7;
  return v;
}
