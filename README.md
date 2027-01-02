# Nightline 90

[Play Nightline 90](https://kaushrajesh.com/nightline-90/), a rainy night drive on a 40 km loop of made-up Chicago expressway. The wipers finish their stroke and park inside Lower Wacker.

![Wipers cross the windshield at 99 mph. The upper-right label reads The Loop, Downtown Chicago.](https://raw.githubusercontent.com/Kaush10/kaush10.github.io/08e192278a3284b0932971fbfeda0d18bb0bfbf8/src/content/projects/nightline-90/loop.webp)

## What counts as a gap

Passing close to traffic refills boost and repairs the car. To thread two cars, pass one, then another on your other side within 0.9 seconds, with both gaps totaling under 3.96 meters.

Sign in to sync career progress across devices. Your settings and best-run ghost stay on this device.

![Nightline 90 chase camera following the car under the lit Lower Wacker tunnel.](https://raw.githubusercontent.com/Kaush10/kaush10.github.io/08e192278a3284b0932971fbfeda0d18bb0bfbf8/src/content/projects/nightline-90/wacker.webp)

## Pick a start

The line under **Play** has a stop for each of the eight districts. Pick one and the car behind the menu moves there, then **Play** starts the run from it. **Race your best** always starts where that best run did, so its ghost leaves the line with you.

## Look round the car

In the garage, drag the car to turn it and scroll or pinch to come closer. Let go and it coasts to a stop, then turns slowly by itself. **Cabin** puts you in the driver's seat of any car on the shelf. Drag to look round. Hold **Rev** or `R` to hear the engine and watch the dials, and press **Beams** or `H` for the high beams. With reduced motion on, the views cut and the car stays put.

## What you meet on the way

A patrol car with its lights going sees a driverless truck through town. Road crews close a lane behind flares, barrels and an arrow board. In a squall, waves come over the wall on Lake Shore Drive. Traffic is steered to leave you a way past all three.

The rain comes in fronts: drizzle, a downpour, then a squall with lightning overhead. To stay in one of them, pick it under **Play**: a quick run keeps it until you choose again. **Traffic** goes from light to rush hour the same way. Career challenges set their own weather and traffic. A race picked in **Career**, or against your ghost, runs through the fronts in regular traffic. Flash your lights and a slower driver ahead moves over when there is room. Go through the lane they leave at speed for a **Clear lane**. Each district has one speed trap on a gantry. A blue sign counts down the last 640 metres to it with the speed to beat: the trap's own, or your record there once you have one. It turns green while you are fast enough. **Career** lists your record in every district, next to your best storm run.

## Midnight rivals

Every district has a driver who thinks it is theirs. A mile or so into a quick run one pulls up beside you, or lets you catch them, and flashes their beams three times. Then it is a race: get 150 metres clear, or be the one in front after 2.8 kilometres. They weave through the same traffic, brake for the same trucks and never go faster than their own car can. Tuck in behind to use their slipstream.

The bar at the top shows the gap, with you in the middle, and the thin line under it shows the road left. Beat one for their purse, their paint and their underglow. To go looking for one, pick a stop in **Career** and press **Race**.

## Watch it again

When a run is over, **Watch replay** plays back the last 15 seconds. Buttons above the bar jump to your fastest speed trap, your longest run of razor-close passes, your best gap threaded, the rival you beat or overtook, and the wreck. The clock beside the bar shows where you are, to the tenth of a second. Pick the chase, trackside, hood or bumper camera, drop to half speed, or drag the bar to one frame and open it in Photo Mode. **Hide** clears the screen until you tap or click the picture. On a keyboard, `C` changes camera, `H` halves the speed, `R` starts the clip over and `P` takes the photo.

## Take a photo

Press `P` on the road or pick **Photo mode** from the pause menu. Drag to walk round the car, drag with two fingers or the right mouse button to move the frame, and pinch or scroll to get closer. **Hero**, **Low**, **Side** and **Chase**, or `1` to `4`, frame the car for you. The sliders set the lens, tilt, exposure and rain. `H` hides the controls and `Enter` saves a 4K PNG in the shape of your screen, named after the car and the district. When you leave, the drive or replay picks up from the same frame.

## Drive

| Action | Keyboard | Gamepad | Touch |
| --- | --- | --- | --- |
| Steer | `A` `D` or arrows | Left stick | Left thumb |
| Gas, brake | `W` `S` or arrows | Triggers | Right thumb |
| Boost | `Shift` | `A` | Slide up from Gas |
| Steady the car | `Space` | `B` | |
| Flash lights | `H` | `X` | Lights |
| Camera | `C` | `Y` | View name |
| Restart | `R` | View | Pause menu |
| Rev, high beams in the garage | `R`, `H` | View, `X` | Rev, Beams |
| Pause | `Esc` | Menu | Pause |
| Menus, back | `Tab`, `Esc` | D-pad or left stick, `B` | Tap |
| Photo Mode | `P` | | Photo |

## Run locally

```sh
npm install
npm run dev
npm run typecheck
npm test
npm run build
npm run verify
```

`npm run verify` requires `npx playwright install chromium webkit` once. Set `VERIFY_ENGINES=chromium` to leave WebKit out.

## Ship to a portal

```sh
npm run build:crazygames-basic
npm run build:crazygames
npm run build:poki
npm run build:itch
```

Each command writes `dist-portal/nightline-90-<platform>.zip`, ready to upload. The build fails if any file leads off the portal or mentions the sign-in. The only address allowed is the portal's own SDK.

| Build | Ads | Saves |
| --- | --- | --- |
| `web` (`npm run build`) | None | Browser and `kslop` account |
| `crazygames-basic`, `itch` | None | Browser |
| `crazygames` | 🎬 2× credits, 🎬 Revive after odd runs, a break after even ones | Browser and CrazyGames account |
| `poki` | 🎬 2× credits, 🎬 Revive, a break from the second run on | Browser |

With an ad blocker on, the ad buttons never appear and the game plays as usual. `npm run portal-kit` photographs the covers and films the previews, as [portal-kit](portal-kit/README.md) describes.
