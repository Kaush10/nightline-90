/** How a player car drives. Everything the driving model reads that differs from car to car. */
export interface Tune {
  /** Bodywork without the door mirrors, metres. This is what hits things. */
  readonly length: number;
  readonly width: number;
  /** Kilograms with a driver. Decides who moves whom when two cars touch. */
  readonly mass: number;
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
  /** What the throttle does in a corner: above 0 the tail comes round, below 0 the nose washes wide. */
  readonly swing: number;
  /** Extra grip and braking from the air at 200 mph, as a share of the standing figure. */
  readonly downforce: number;
  /** Lean and dive against the fastback's. Over 1 wallows, under 1 is stiff and picks up every joint. */
  readonly soft: number;
  /** Share of full power on hand at the bottom of the revs. A big V8 has it all, a turbo waits. */
  readonly low: number;
  /** Top speed of each gear, m/s, and how long the drive goes missing on the way up, s. */
  readonly gears: readonly number[];
  readonly shift: number;
  /** What lifting off slows the car by, m/s2. An electric one puts it back in the battery. */
  readonly coast: number;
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
  /** Engine, driven wheels and gears, as the dealer lists them. */
  readonly make: string;
  /** Night Credits, and the driver level the dealer asks for. */
  readonly price: number;
  readonly level: number;
  readonly tune: Tune;
}

const stock = { tank: 5.5, tow: .42, coast: .9 };
export const CARS = [
  {
    id: 'gt90', name: 'GT-90 Fastback', line: 'Balanced and honest. It goes where you point it.', make: 'Straight six, rear drive, 7 gears', price: 0, level: 1,
    tune: { ...stock, length: 4.74, width: 1.98, mass: 1500, power: 520, traction: 9.5, drag: 6.7e-4, brakes: 12.5, wetLoss: .21, grip: 16.2, bite: 7.2, turnIn: 19, overdrive: 3.4,
      swing: 0, downforce: 0, soft: 1, low: 1, gears: [17, 29, 42, 56, 71, 88, 118], shift: .06 },
  },
  {
    id: 'halsted', name: 'Halsted Hot Hatch', line: 'Darts between lanes. Lift off and it tucks its nose in.', make: 'Turbo four, front drive, 6 gears', price: 2500, level: 2,
    tune: { ...stock, length: 4.08, width: 1.96, mass: 1350, power: 455, traction: 11.4, drag: 7.7e-4, brakes: 13.6, wetLoss: .165, grip: 18.4, bite: 10.4, turnIn: 30, overdrive: 3.7,
      swing: -.07, downforce: 0, soft: 1.12, low: .84, gears: [16, 26, 37, 50, 66, 104], shift: .08 },
  },
  {
    id: 'cybertruck', name: 'Tesla Cybertruck', line: 'Three tons of steel that leaves the lights like a sports car.', make: 'Two motors, all-wheel drive, 1 gear', price: 4000, level: 3,
    tune: { ...stock, length: 5.67, width: 2.03, mass: 3080, power: 372, traction: 12.8, drag: 6.2e-4, brakes: 11.2, wetLoss: .17, grip: 14.2, bite: 8.2, turnIn: 17, overdrive: 3.1, coast: 2.2,
      swing: 0, downforce: 0, soft: 1.22, low: 1.2, gears: [92], shift: 0 },
  },
  {
    id: 'kspec', name: 'K-Spec Aero Saloon', line: 'Quick off the line with the most grip in rain.', make: 'Twin-turbo six, all-wheel drive, 8 gears', price: 6000, level: 4,
    tune: { ...stock, length: 4.67, width: 1.99, mass: 1700, power: 500, traction: 11.2, drag: 7.8e-4, brakes: 13.35, wetLoss: .15, grip: 18.6, bite: 9.6, turnIn: 23, overdrive: 3.2,
      swing: 0, downforce: .06, soft: .82, low: .94, gears: [14, 22, 31, 42, 54, 67, 82, 112], shift: .03 },
  },
  {
    id: 'calumet', name: 'Calumet 454', line: 'Squats on its back tires and thunders. Slow it down early.', make: 'Big-block V8, rear drive, 4 gears', price: 7500, level: 5,
    tune: { ...stock, length: 5.07, width: 1.96, mass: 1820, power: 570, traction: 8.1, drag: 8.1e-4, brakes: 10.6, wetLoss: .29, grip: 13.6, bite: 5.2, turnIn: 13.5, overdrive: 4.2,
      swing: .40, downforce: 0, soft: 1.75, low: 1.30, gears: [28, 49, 74, 116], shift: .20 },
  },
  {
    id: 'stateline', name: 'Stateline V8', line: 'All engine. Steer it with the throttle.', make: 'Big-block V8, rear drive, 5 gears', price: 9500, level: 6,
    tune: { ...stock, length: 4.94, width: 1.99, mass: 1720, power: 640, traction: 9, drag: 7.4e-4, brakes: 11.7, wetLoss: .26, grip: 14.6, bite: 5.7, turnIn: 16, overdrive: 4.3,
      swing: .30, downforce: 0, soft: 1.38, low: 1.22, gears: [24, 41, 61, 84, 118], shift: .16 },
  },
  {
    id: 'kinzie', name: 'Kinzie R9', line: 'Light, sharp and happiest above 7,000. Hold it to the lamp.', make: 'Twin-turbo rotary, rear drive, 5 gears', price: 12000, level: 7,
    tune: { ...stock, length: 4.36, width: 1.89, mass: 1260, power: 520, traction: 9.4, drag: 7e-4, brakes: 13.5, wetLoss: .20, grip: 19.2, bite: 10.2, turnIn: 28, overdrive: 3.6,
      swing: .08, downforce: .03, soft: .84, low: .60, gears: [19, 32, 48, 68, 110], shift: .09 },
  },
  {
    id: 'interceptor', name: 'Wangan Midwest Interceptor', line: 'Long legs and a strong boost, with a loose rear end.', make: 'Single-turbo six, rear drive, 6 gears', price: 15000, level: 8,
    tune: { ...stock, length: 4.67, width: 1.98, mass: 1560, power: 610, traction: 8.6, drag: 5.8e-4, brakes: 12.1, wetLoss: .25, grip: 15, bite: 5.8, turnIn: 17, overdrive: 4.1,
      swing: .20, downforce: 0, soft: 1.16, low: .70, gears: [20, 34, 50, 69, 91, 124], shift: .12 },
  },
  {
    id: 'cicero', name: 'Cicero', line: 'Straight off the poster. Low, loud, and sideways if you rush it.', make: 'V12 behind your head, rear drive, 5 gears', price: 20000, level: 9,
    tune: { ...stock, length: 4.31, width: 2.06, mass: 1490, power: 660, traction: 9.1, drag: 6.5e-4, brakes: 11.9, wetLoss: .27, grip: 16.4, bite: 6.6, turnIn: 18.5, overdrive: 3.8,
      swing: .25, downforce: .04, soft: .74, low: .66, gears: [23, 39, 57, 79, 122], shift: .15 },
  },
  {
    id: 'meridian', name: 'Meridian Wedge', line: 'Knee high and nearly 230. Planted when it is dry.', make: 'Mid-mounted V12, rear drive, 6 gears', price: 26000, level: 11,
    tune: { ...stock, length: 4.70, width: 1.99, mass: 1480, power: 700, traction: 10.4, drag: 6.2e-4, brakes: 13.6, wetLoss: .22, grip: 17.8, bite: 8.2, turnIn: 21.5, overdrive: 3.9,
      swing: .10, downforce: .10, soft: .62, low: .86, gears: [21, 35, 51, 68, 88, 122], shift: .07 },
  },
  {
    id: 'sheridan', name: 'Sheridan RS', line: 'The faster it goes, the harder the air holds it down.', make: 'Rear flat six, active wings, 7 gears', price: 36000, level: 13,
    tune: { ...stock, length: 4.72, width: 2.02, mass: 1450, power: 770, traction: 11.5, drag: 6.9e-4, brakes: 14.6, wetLoss: .18, grip: 18.2, bite: 9.3, turnIn: 24.5, overdrive: 4.2,
      swing: .06, downforce: .32, soft: .46, low: .74, gears: [20, 32, 45, 60, 77, 95, 122], shift: .02 },
  },
  {
    id: 'zephyr', name: 'Zephyr LM', line: 'An endurance prototype with plates on it.', make: 'Racing V10, ground effect, 7 gears', price: 48000, level: 15,
    tune: { ...stock, length: 4.99, width: 2.07, mass: 950, power: 790, traction: 11.8, drag: 6.3e-4, brakes: 14.8, wetLoss: .17, grip: 18.8, bite: 9.6, turnIn: 24, overdrive: 4.4,
      swing: 0, downforce: .36, soft: .36, low: .78, gears: [23, 36, 49, 63, 78, 95, 124], shift: .025 },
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
