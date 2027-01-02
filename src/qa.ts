import type { Game } from './game';
import type { Stage } from './render/stage';
import { CARS } from './sim/cars';
import { PATROL } from './sim/fleet';
import { RIVALS } from './sim/rivals';
import { autopilot } from './sim/sim';
import { CLOSURES, DISTRICTS } from './world/corridor';

const RING = 7200;

/** Hooks for scripts/verify.mjs. Loaded only when the address has ?qa, so players never download it. */
export function attach(game: Game, stage: Stage, frame: (now: number) => void) {
  const cpu = new Float32Array(RING), gaps = new Float32Array(RING), calls = new Uint16Array(RING);
  let n = 0, last = 0, held = new URLSearchParams(location.search).get('qa') === 'held';
  const run = (now: number) => {
    if (held) return;
    frame(now);
    cpu[n % RING] = game.cpu;
    gaps[n % RING] = now - last;
    calls[n % RING] = stage.renderer.info.render.calls;
    last = now;
    n++;
  };
  Object.assign(window, {
    qa: {
      game, stage, sim: game.sim, autopilot, districts: DISTRICTS.length, cars: CARS.map(({ id }) => id), closures: CLOSURES, patrol: PATROL, rivals: RIVALS,
      /** Freeze the loop so frames can be stepped by hand. */
      hold: (on: boolean) => (held = on),
      step: (seconds: number, dt = 1 / 60) => {
        for (let t = 0; t < seconds; t += dt) game.frame(dt);
      },
      samples: () => {
        const count = Math.min(n, RING);
        const c = new Array<number>(count), g = new Array<number>(count), l = new Array<number>(count);
        for (let i = 0; i < count; i++) {
          c[i] = cpu[i]!;
          g[i] = gaps[i]!;
          l[i] = calls[i]!;
        }
        return { cpu: c, gaps: g, calls: l };
      },
      clear: () => (n = 0),
    },
  });
  return run;
}
