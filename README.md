# Nightline 90

A night drive on I-90 into Chicago. Weave through traffic on a continuous 40 km loop.
Pass close, chain the passes, and spend what you earn in the garage.

Start on the Jane Addams Tollway, pass under landing jets at O’Hare and race the trains in the
Kennedy median. Pick a route through the Jane Byrne Interchange, thread the towers of the Loop
and take the tunnel or the open deck at Wacker. Follow Lake Shore Drive through the Oak Street S-curve, climb the
Calumet Skyway above the shipping channel and return to Schaumburg. Squalls travel against you. Watch for
crosswinds in heavy rain and listen for thunder a few seconds after a flash. The tunnel shelters
the car from the wind and rain, and the wipers finish their stroke and park.

**Play:** https://kaushrajesh.com/nightline-90/

## Career

**Play** starts a Quick Run from the district shown under the button. It ends when the car does, or when you do.

**Career** has two timed challenges in each of the eight districts, with up to three stars each. Stars open the
districts further down the line and pay a prize the first time you win them.

Every run pays Night Credits and driver rep for distance, near misses, threaded gaps, your longest chain, top
speed and each new district you reach. Rep raises your driver level, which opens better stock in the garage.
Credits buy it. Leaving a run part way still pays. Progress is saved in the browser.

Sign in on the title screen to carry your career, your cars and your best score to another device. If two devices
have both moved on, the game asks which one to keep. Settings and the ghost of your best run stay on each device.
Guests, and drivers with no connection, play as before, and the account badge stays hidden until the service answers.

| Car | Level | Credits | Top speed | Character |
| --- | --- | --- | --- | --- |
| GT-90 Fastback | 1 | Yours | 201 mph | Balanced, digital cockpit |
| Halsted Hot Hatch | 2 | 2,500 | 184 mph | First across a lane, tucks in when you lift |
| Tesla Cybertruck | 3 | 4,000 | 184 mph | Two motors, one gear, three tons. Gone before the V8s find second |
| K-Spec Aero Saloon | 4 | 6,000 | 189 mph | Eight quick gears, most grip in rain |
| Calumet 454 | 5 | 7,500 | 195 mph | A 1970s big block with four long gears, squats and slides |
| Stateline V8 | 6 | 9,500 | 209 mph | Five long gears, steers with the throttle, leans |
| Kinzie R9 | 7 | 12,000 | 198 mph | A 1990s coupe that revs to 9,000 and turns in at once |
| Wangan Midwest Interceptor | 8 | 15,000 | 223 mph | Waits for its turbo, then runs, with a loose tail |
| Cicero | 9 | 20,000 | 221 mph | The 1980s wedge off the poster, low, loud and tail-happy |
| Meridian Wedge | 11 | 26,000 | 229 mph | Low, stiff and mid-engined, speed on the glass |
| Sheridan RS | 13 | 36,000 | 228 mph | Wings that press it into the road, G-force on the glass |
| Zephyr LM | 15 | 48,000 | 237 mph | An endurance prototype that grips harder the faster it goes |

Each car takes three stages of turbo, wet tires, brakes, aero and boost tank. Paint, wheels, underglow and the
neon round the cabin fit any car, and you can try anything on before you buy it.

## Controls

| | Keyboard | Gamepad | Touch |
| --- | --- | --- | --- |
| Steer | A D or arrows | Left stick | Slide the left thumb |
| Gas, brake | W S or arrows | Triggers | Hold Gas or Brake with the right thumb |
| Boost | Shift | A | Slide up from Gas, or tap Boost |
| Steady the car | Space | B | |
| Flash slower cars aside | H | X | Lights |
| Camera | C, or click a view | Y | The view's name |
| Restart | R | View | In the pause menu |
| Pause | Esc | Menu | Pause |
| Photo Mode | P | | Photo |
| Next track | N | RB | Skip |

The bar at the top right switches between the four views: chase, far, cockpit and hood. On a phone the button named after
the view goes round them. The steering rail starts wherever your thumb lands. Lift off the gas and the car coasts. The
gas stays down while you boost, so one thumb does both. If you would rather only steer, brake and boost, turn on
**Auto-gas** in Settings.

In Photo Mode, drag to orbit and scroll to move the camera. Adjust exposure from −2 to +2 EV
and focal length from 16 to 90 mm. Turn off **Freeze rain** to let the rain move while the cars
stay still. H hides the controls. Enter saves a 3840 × 2160 PNG without the HUD or grid, even
on a smaller screen. P or Esc returns to the drive.

**Race your best** on the title screen puts you against the ghost of your highest score, from its starting point.
The ghost keeps the recorded car’s shape, even when you race it in a different one.
The browser saves up to the first hour of that drive. The score and distance keep counting after that.

A near miss is under 1.72 m, a close call under 1.15 m and a razor under 0.65 m. The closest gap counts
once your whole car clears the other vehicle. Pass on opposite sides within 0.9 seconds with less than two car
widths to spare in total to thread the needle. For a slipstream, match traffic above 54 mph and stay 2–26 m
behind the vehicle ahead. Every three links in a chain raise the multiplier, and so does each speed tier from 120 mph.

Clipping a car or a wall costs speed, half the chain and some of the chassis, and nothing else can hurt you for the
next 1.2 seconds. The heavier your car, the less a clip slows it. A run ends when the chassis is gone, or on a square hit at high speed. Near misses put boost back
in the tank and mend the chassis, more with every link in the chain.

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
The chassis and boost bars sit opposite. Against a ghost, the score also shows the gap in seconds.
Before a split, a gantry shows both roads and lights the one your lane leads to. In the cockpit, the car's own
dials or windshield display take over from the speed and rev readouts.

## Radio

The station is `public/audio/radio/manifest.json`. To add songs, put the files in that folder and list them:

```json
{ "id": "night-shift", "title": "Night Shift", "artist": "Someone", "file": "night-shift.mp3" }
```

Tracks load one at a time as they are played and crossfade into each other. `loops` is how many times a track plays
before the next one, and a file plays once unless it says otherwise. A file that will not load is skipped. To turn
down a louder recording, set `trimDb` to a negative number. For example, `-3` lowers that track by 3 dB.

An entry with `synth` in place of `file` is composed in the browser from a score in `src/audio/scores.ts`. There are
six: outrun, noir bass, hardwave, darkwave, darksynth and late house, each about a minute round and levelled to
-15 LUFS. A score is patterns of sixteen steps, so a new one is a page of text and needs no recording.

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
executable) and `npm run audio` with a sound generation key. After changing a player car, run `npm run build` and
`npm run portraits` to photograph the cars for the garage again.

## Layout

| Folder | Holds |
| --- | --- |
| `src/world` | The route as data, and what derives from it: road spline, lanes, closures, scenery, signs |
| `src/sim` | Driving, traffic and scoring at a fixed 120 steps per second. No rendering, no browser |
| `src/career` | What the garage sells, the challenges, and how a run is paid. No rendering, no browser |
| `src/render` | WebGL 2 renderer, shaders, cameras, automatic quality |
| `src/audio` | Mixer, radio, sound loading, and synthesised stand-ins for any sound that fails to load |
| `src/ui` | Driving display, menus, typefaces, keyboard, gamepad and touch input, saved settings |
| `src/kslop` | A built copy of the kslop SDK, for sign-in and cloud saves. Do not edit it here. `src/cloud.ts` connects it |
| `assets` | Blender scripts for every model, the shared material table, and the script that cuts the typefaces |

The legs, elevations and lane widths in `src/world/corridor.ts` define the closed route.
Scenery and signs follow the road in `src/world/layout.ts`, `src/world/downtown.ts` and
`src/world/shore.ts`. The lakeside bridges, trusses, pylons and port structures are built in
`src/render/shoreKit.ts`. Weather advances in `src/sim/storm.ts` and lighting follows it in `src/render/atmosphere.ts`.
That table also sets each district's lamp colour: LED on the tollway, at O'Hare and in the Loop, sodium elsewhere.

The wet road mirrors the previous frame. `mirror.frag.glsl` traces it from the road plane at quarter size, and the
road falls back to a cube of the district around the car for whatever is off screen.

Names, figures and buttons are set in Big Shoulders, the City of Chicago's own typeface, leaned to match the wordmark and
given figures of one width. Reading text and road signs are in Overpass, the lettering of the interstates. Both are under
the SIL Open Font License and come with the game, 59 kB in all. `assets/fonts/build.py` cuts them from the originals.

Downtown and the three newest traffic vehicles are built in code, in `src/render/cityKit.ts` and
`src/render/fleetKit.ts`. A model of the same name in one of the `.glb` kits replaces the built one.

Each player car has its own body and cabin in `public/models/player.glb`. `src/render/garage.ts` adds its wheels and
colours, `src/render/dash.ts` its instruments, `src/sim/cars.ts` its handling and `ENGINES` in `src/audio/levels.ts`
its engine. Only the car on show is held on the graphics card.
