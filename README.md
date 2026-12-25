# Nightline 90

A night drive on I-90 into Chicago. Weave through traffic on a continuous 40 km loop.
Pass close, chain the passes, and do not hit anything.

Start on the Jane Addams Tollway, pass under landing jets at O’Hare and race the trains in the
Kennedy median. Pick a route through the Jane Byrne Interchange, thread the towers of the Loop
and take the tunnel or the open deck at Wacker. Follow Lake Shore Drive through the Oak Street S-curve, climb the
Calumet Skyway above the shipping channel and return to Schaumburg. Squalls travel against you. Watch for
crosswinds in heavy rain and listen for thunder a few seconds after a flash. The tunnel shelters
the car from the wind and rain, and the wipers finish their stroke and park.

**Play:** https://kaushrajesh.com/nightline-90/

## Cars

Pick one on the title screen while it drives. The swap is live, and Drive carries on from the same spot.

| Car | Top speed | Character |
| --- | --- | --- |
| GT-90 Fastback | 201 mph | Balanced |
| K-Spec Aero Saloon | 189 mph | Hardest launch, most grip, quickest to turn in |
| Wangan Midwest Interceptor | 219 mph | Strongest boost, and a tail that slides if you rush it |

## Controls

| | Keyboard | Gamepad | Touch |
| --- | --- | --- | --- |
| Steer | A D or arrows | Left stick | Left thumb |
| Gas, brake | W S or arrows | Triggers | Automatic gas, Brake |
| Boost | Shift | A | Boost |
| Steady the car | Space | B | |
| Flash slower cars aside | H | X | Flash |
| Camera | C | Y | Camera |
| Restart | R | View | In the pause menu |
| Pause | Esc | Menu | Pause |
| Photo Mode | P | | |

In Photo Mode, drag to orbit and scroll to move the camera. Adjust exposure from −2 to +2 EV
and focal length from 16 to 90 mm. Turn off **Freeze rain** to let the rain move while the cars
stay still. H hides the controls. Enter saves a 3840 × 2160 PNG without the HUD or grid, even
on a smaller screen. P or Esc returns to the drive.

The results show elapsed time, average and top speed, distance, near misses and longest chain.
Choose **Race best** to drive against the ghost of your highest score from its starting point.
The ghost keeps the recorded car’s shape, even when you race it in a different model.
The browser saves up to the first hour of that drive. The score and distance keep counting after that.

Scoring rewards clearance and speed. A near miss is under 1.5 m, a close call under 0.95 m and a razor under
0.5 m. Passing between two vehicles is a needle. Tucking in behind one is a slipstream. Every three links in a
chain raise the multiplier, and so does each speed tier from 120 mph.

Follow the overhead arrows and choose a side before the divider. The bonus on the left multiplies
both speed and pass points until the roads rejoin.

| Split | Left | Right |
| --- | --- | --- |
| Kennedy | Express · ×1.5 | Local · extra passing lane |
| Jane Byrne | Loop expressway · ×1.25 | Skyline Flyover · bonus and half a tank of boost on exit |
| Wacker | Lower Wacker tunnel · ×1.5 | Upper Wacker · open deck |

A driver you flash signals and moves over once the next lane is clear. The slipstream bar
shows how much drag you save behind another car. The faster you go, the more grip standing
water takes away. When **Hydroplaning** lights up, ease off and let the wheel unwind to settle the car.

## Display

The rev scale turns red where the chosen car's engine runs out, and the gear turns red with it.
Bottom left is the loop drawn to scale: the district you are in, the run time and the distance to
the next district. Against a ghost it also shows the gap in seconds. Before a split, a gantry shows
both roads and lights the one your lane leads to. In the cockpit, the car's own cluster takes over
from the speed and rev readouts.

## Resolution

At 1920 × 1080, Ultra renders the scene at native resolution. At 3840 × 2160, Ultra defaults
to **Reconstructed** driving. It renders the scene at 1920 × 1080, restores edge detail in
the final 4K pass, and draws the HUD at display resolution. On displays with at least six
million output pixels, Settings shows the source and output sizes and offers **Native**.
Scenes up to 1080p, reconstructed 4K included, get 4× multisampling. 1440p gets 2×, and native 4K
none. Photo exports always render at 3840 × 2160 with 4× multisampling.

## Develop

```sh
npm install
npm run dev          # http://localhost:5173/
npm run typecheck
npm test
npm run build        # static site in dist/, for any folder of any host
npm run verify       # plays and measures the build in Chromium and WebKit
npm run endurance    # two continuous laps per browser at Ultra
```

`npm run verify` needs `npx playwright install chromium webkit` once. It writes captures and `receipts.json` to
`.audit/qa`, and fails if a frame, script or draw call budget is missed or the page reports any problem.
Set `VERIFY_1080_ONLY=1` to skip the additional Chromium 4K timing pass. WebKit reports animation callback
frequency separately from throughput, measured with a synchronous pixel read after each 1080p frame.

The endurance run starts from a fixed traffic sequence. Each display frame advances twelve
physics ticks. It times 1080p frames, switches cars and cameras, and resizes to portrait and
back every quarter lap. Both browsers check that retired render targets are collected and
resource counts stay flat. Chromium also reports heap use after collection. Results go in
`.audit/endurance`. To repeat a single browser, use `npm run endurance -- .audit/repeat webkit`
or substitute `chromium`.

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

The legs, elevations and lane widths in `src/world/corridor.ts` define the closed route.
Scenery and signs follow the road in `src/world/layout.ts`, `src/world/downtown.ts` and
`src/world/shore.ts`. The lakeside bridges, trusses, pylons and port structures are built in
`src/render/shoreKit.ts`. Weather advances in `src/sim/storm.ts` and lighting follows it in `src/render/atmosphere.ts`.
That table also sets each district's lamp colour: LED on the tollway, at O'Hare and in the Loop, sodium elsewhere.

The wet road mirrors the previous frame. `mirror.frag.glsl` traces it from the road plane at quarter size, and the
road falls back to a cube of the district around the car for whatever is off screen.

Menus and instruments are set in Archivo, whose width and weight carry the hierarchy. Overpass is kept for road signs.

Downtown and the three newest traffic vehicles are built in code, in `src/render/cityKit.ts` and
`src/render/fleetKit.ts`. A model of the same name in one of the `.glb` kits replaces the built one. The second and
third player cars are reshaped from the first at load, in `src/render/garage.ts`; their handling is in
`src/sim/cars.ts`.
