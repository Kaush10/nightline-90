# Nightline 90

A night drive on I-90 into Chicago, in the rain, at speeds you should not try. Runs in the browser at
120 frames per second on a gaming desktop.

Weave through traffic on a 25.5 km loop. The Jane Addams Tollway runs past Schaumburg, the road curves by O'Hare
under landing jets, and the Kennedy drops into its trench with trains in the median. Then the Jane Byrne stacks
its flyovers overhead and splits the road, the Loop closes in on both sides, and Lower Wacker takes you under it
all. Pass close, chain the passes, and do not hit anything.

**Play:** https://kaushrajesh.com/nightline-90/

## Cars

Pick one on the title screen while it drives. The swap is live, and Drive carries on from the same spot.

| Car | Top speed | Character |
| --- | --- | --- |
| GT-90 Fastback | 201 mph | Balanced |
| K-Spec Aero Saloon | 189 mph | Hardest launch, most grip, quickest to turn in |
| Wangan Midwest Interceptor | 219 mph | Strongest overdrive, and a tail that slides if you rush it |

## Controls

| | Keyboard | Gamepad | Touch |
| --- | --- | --- | --- |
| Steer | A D or arrows | Left stick | Left thumb |
| Gas, brake | W S or arrows | Triggers | Automatic gas, Brake |
| Overdrive | Shift | A | Boost |
| Steady the car | Space | B | |
| Flash slower cars aside | H | X | Flash |
| Camera | C | Y | Camera |
| Restart | R | View | In the pause menu |
| Pause | Esc or P | Menu | Pause |

Scoring rewards clearance and speed. A near miss is under 1.5 m, a close call under 0.95 m and a razor under
0.5 m. Passing between two vehicles is a needle. Tucking in behind one is a slipstream. Every three links in a
chain raise the multiplier, and so does each speed tier from 120 mph.

At the Jane Byrne, the left three lanes stay on the expressway and the right two climb the Skyline Flyover, which
pays a bonus and half a tank of overdrive at the far end. Drive into the nose between them and the run is over.

A driver you flash signals right and moves over once the next lane is clear.

## Develop

```sh
npm install
npm run dev          # http://localhost:5173/nightline-90/
npm run typecheck
npm test
npm run build        # static site in dist/
npm run verify       # plays and measures the build in Chromium and WebKit
```

`npm run verify` needs `npx playwright install chromium webkit` once. It writes captures and `receipts.json` to
`.audit/qa`, and fails if a frame, script or draw call budget is missed or the page reports any problem.
Set `VERIFY_1080_ONLY=1` to skip the additional Chromium 4K timing pass. WebKit reports animation callback
frequency separately from throughput, measured with a synchronous pixel read after each 1080p frame.

Models and sounds are committed. To rebuild them, use `npm run models` with Blender 5.3 (`BLENDER` names the
executable) and `npm run audio` with a sound generation key.

## Layout

| Folder | Holds |
| --- | --- |
| `src/world` | The route as data, and what derives from it: road spline, lanes, closures, scenery, signs |
| `src/sim` | Driving, traffic and scoring at a fixed 120 steps per second. No rendering, no browser |
| `src/render` | WebGL 2 renderer, shaders, cameras, automatic quality |
| `src/audio` | Mixer, sound loading, and synthesised stand-ins for any sound that fails to load |
| `src/ui` | Driving display, menus, keyboard, gamepad and touch input, saved settings |
| `assets` | Blender scripts for every model, and the shared material table |

To add a district, put its legs before `RETURN` in `src/world/corridor.ts` and reshape `RETURN` so the loop
closes. Add its elevation, cross-section and closures there, its scenery and signs in `src/world/layout.ts` or
`src/world/downtown.ts`, and its weather in `src/render/atmosphere.ts`. Traffic, collision and streaming follow
from the tables.

Downtown and the three newest traffic vehicles are built in code, in `src/render/cityKit.ts` and
`src/render/fleetKit.ts`. A model of the same name in one of the `.glb` kits replaces the built one. The second and
third player cars are reshaped from the first at load, in `src/render/garage.ts`; their handling is in
`src/sim/cars.ts`.
