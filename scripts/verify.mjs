/**
 * Plays the production build in Chromium and WebKit on the real GPU, end to end, and measures it.
 * Usage: node scripts/verify.mjs [captures folder]
 * Fails when a budget is missed, a step does not happen, or the page reports any problem.
 */
import { readFileSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { build, preview } from 'vite';
import { closeGames, ENGINES, openGame, watchShaders } from './browser.mjs';
import { withSlot } from './gate.mjs';

const BUDGET = { frameMs: 8.33, fps: 120, cpuMs: 3.5, calls: 86, distMb: 80 };
/** Where the timing run drives, and through which camera. */
const DISTRICTS = [
  ['Jane Addams', 1900, 'close'], ["O'Hare", 7000, 'cockpit'], ['Kennedy', 11000, 'far'],
  ['Jane Byrne', 14700, 'hood'], ['The Loop', 17300, 'cockpit'], ['Lower Wacker', 20400, 'close', 1],
  ['Lake Shore Drive', 24600, 'far'], ['Calumet Skyway', 32700, 'close'],
];
/** What happens on the road, where it is met, and how far off it is when the clock starts, metres. */
const EVENTS = [['patrol escort', 6400, 190], ['lane closure', 8000, 190], ['lake wave', 26200, 190], ['rival duel', 1900, 190]];
const REPLAYS = ['close', 'gantry', 'hood', 'bumper'];
const SHOWS = ['garage', 'cabin'];
/** Quick-run weather modes on Lake Shore Drive, including a live Storm.turn() ramp and rain-gated lightning. */
const WEATHERS = [
  ['Fronts', 24600, 'far', null, null, 15, 'fronts'],
  ['Drizzle', 24600, 'far', .2, null, 46.2, 'none'],
  ['Downpour', 24600, 'far', .78, null, 33.2, 'sheet'],
  ['Squall', 24600, 'far', 1, null, 46.2, 'bolt'],
  ['ramp', 24600, 'cockpit', .2, 1, 43.3, 'ramp'],
];
/** The busiest quick run, where it puts the most cars on the road. */
const BUSY = { name: 'traffic, Rush Hour', at: 39000, mode: 'close', lane: 2, crowd: 1.3 };
const MODES = ['close', 'cockpit', 'far', 'hood'];
const LOOPS = 8;

/** A driver a few runs in, with nothing bought. Kept across reloads. */
const SEED = () => {
  localStorage.nightline90 ??= JSON.stringify({ career: { credits: 8450, rep: 9000, owned: [], stages: {}, stars: {} } });
};
/** Runs in the page: set off every effect over and over, so the timings are the worst the game can do. */
const FIREWORKS = () => {
  const { stage: { effects, hero, rig }, sim } = qa;
  let side = 1;
  setInterval(() => {
    if (qa.game.paused || qa.game.replay.active) return;
    side = -side;
    effects.gust(sim, hero.body, side, 1);
    effects.impact(sim, hero.body, side, 1, 1);
    effects.break(sim, hero.body, side, 1, 18, 1);
    rig.kick(2);
    hero.flash();
  }, 220);
};

/** Runs in the page: drive on, unseen, until an event is `metres` up the road. Returns how far off it is. */
const MEET = ({ name, metres }) => {
  const { sim, stage, autopilot } = qa, { traffic, storm, player, track } = sim;
  const controls = { steer: 0, throttle: 0, brake: 0, boost: false, stabilise: false };
  if (name === 'lake wave') Object.assign(storm, { held: 1 }).f[9] = 0;
  if (name === 'patrol escort') traffic.escortT = 0;
  // Give Last Exit the same traffic to catch us through, independent of earlier scenes.
  if (name === 'rival duel') {
    traffic.reset(player, 4);
    sim.duel.invite('lastexit');
  }
  const places = {
    'patrol escort': () => traffic.s[traffic.kind.subarray(0, traffic.count).indexOf(qa.patrol)],
    'lane closure': () => qa.closures.find(({ from }) => from > player.s - 100).from,
    'lake wave': () => storm.broke < 0 ? storm.wave : undefined,
    'rival duel': () => sim.duel.phase === 'race' ? traffic.s[traffic.rivalAt()] : undefined,
  };
  let away = Infinity;
  for (let t = 0; t < 120 && away > metres; t += 1 / 60) {
    sim.advance(1 / 60, autopilot(sim, 72, controls));
    away = track.delta(player.s, places[name]() ?? player.s + 1e3);
  }
  sim.events.length = 0;
  stage.rig.cut(sim);
  return away;
};

const out = process.argv[2] ?? '.audit/qa';
mkdirSync(out, { recursive: true });
const receipts = { checks: [], failures: [] };
const check = (name, ok, detail = '') => {
  receipts.checks.push({ name, ok, detail });
  if (!ok) receipts.failures.push(name);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail === '' ? '' : `: ${detail}`}`);
};
const checks = (engine) => (name, ...rest) => check(`${engine}: ${name}`, ...rest);
const quantile = (list, q) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * q))];
const ms = (x) => Number(x.toFixed(2));
const weatherOk = (sky, w) => {
  if (!sky) return true;
  if (sky === 'fronts') return w.held === null && w.maxRain - w.minRain > .12 && w.maxJump < .06 && w.maxDrops > w.minDrops + 1000;
  if (sky === 'none') return w.held === .2 && w.minRain === .2 && w.maxRain === .2 && w.maxFlash === 0 && !w.bolt && !w.sheet && w.maxDrops === 1800 && w.phaseEnd > 47.5;
  if (sky === 'sheet') return w.held === .78 && w.minRain === .78 && w.maxRain === .78 && w.sheet && !w.bolt && w.maxFlash > .2 && w.maxDrops === 7020;
  if (sky === 'bolt') return w.held === 1 && w.minRain === 1 && w.maxRain === 1 && w.bolt && !w.sheet && w.maxFlash > .4 && w.maxDrops === 9000;
  return w.held === 1 && w.minRain <= .25 && w.maxRain >= .99 && w.maxJump < .06 && w.minDrops <= 2400 && w.maxDrops === 9000 && w.bolt;
};
const weatherText = (w) => w ? `, rain ${w.minRain.toFixed(2)}..${w.maxRain.toFixed(2)}, drops ${w.minDrops}..${w.maxDrops}, flash ${w.maxFlash.toFixed(2)} (${w.bolt ? 'bolt' : w.sheet ? 'sheet' : 'none'})` : '';

const size = (path) => (statSync(path).isDirectory() ? readdirSync(path).reduce((sum, f) => sum + size(join(path, f)), 0) : statSync(path).size);

/** Share of all cores busy between two calls, whoever is using them. */
function cpuLoad() {
  const read = () => os.cpus().reduce(([busy, all], { times }) => {
    const total = Object.values(times).reduce((x, y) => x + y, 0);
    return [busy + total - times.idle, all + total];
  }, [0, 0]);
  const from = read();
  return () => {
    const to = read();
    return Math.round((100 * (to[0] - from[0])) / (to[1] - from[1]));
  };
}

/**
 * Uncapped timings at each resolution, driving fast through every part of the loop with the camera changing.
 * Frame time is the gap between frames with no refresh limit, so it is whichever of JavaScript, driver or GPU is slowest.
 * JavaScript time is processor time on the page's main thread, which leaves out waiting for a full GPU queue.
 */
async function measure(url, sizes) {
  const { browser, page, problems } = await openGame(url, { width: 1920, height: 1080, uncapped: true });
  // Match foreground scheduling on Windows. Raising priority on Unix requires privileges.
  if (process.platform === 'win32') {
    const { processInfo } = await (await browser.newBrowserCDPSession()).send('SystemInfo.getProcessInfo');
    for (const { id } of processInfo) os.setPriority(id, os.constants.priority.PRIORITY_ABOVE_NORMAL);
  }
  await page.click('#play');
  // Sweep one-time startup and asset-load garbage before the warm-up settles V8's nursery.
  await page.requestGC();
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    const { stage, sim, game, autopilot } = qa;
    game.saved.quality = stage.manual = 0;
    dispatchEvent(new Event('resize'));
    game.driver = (c) => autopilot(sim, 72, c);
    const gl = stage.renderer.getContext();
    // GPU time of one frame in eight, read back once the driver has it.
    const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2'), render = stage.render.bind(stage), update = stage.update.bind(stage), waiting = [];
    const sky = window.sky = { on: false, minRain: 1, maxRain: 0, lastRain: -1, maxJump: 0, minDrops: 9000, maxDrops: 0, maxFlash: 0, bolt: false, sheet: false };
    stage.update = (dt, gap) => {
      update(dt, gap);
      if (!sky.on) return;
      const st = stage.shown.storm, r = st.intensity, f = st.flash, drops = stage.rain.mesh.geometry.instanceCount;
      if (r < sky.minRain) sky.minRain = r;
      if (r > sky.maxRain) sky.maxRain = r;
      if (sky.lastRain >= 0) {
        const jump = Math.abs(r - sky.lastRain);
        if (jump > sky.maxJump) sky.maxJump = jump;
      }
      sky.lastRain = r;
      if (drops < sky.minDrops) sky.minDrops = drops;
      if (drops > sky.maxDrops) sky.maxDrops = drops;
      if (f > sky.maxFlash) sky.maxFlash = f;
      if (f > .05) {
        if (st.far) sky.sheet = true;
        else sky.bolt = true;
      }
    };
    window.gpu = [];
    if (!timer) return;
    let n = 0;
    stage.render = () => {
      while (waiting.length && gl.getQueryParameter(waiting[0], gl.QUERY_RESULT_AVAILABLE)) {
        const q = waiting.shift();
        if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) window.gpu.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
        gl.deleteQuery(q);
      }
      if (n++ % 8) return render();
      const q = gl.createQuery();
      gl.beginQuery(timer.TIME_ELAPSED_EXT, q);
      render();
      gl.endQuery(timer.TIME_ELAPSED_EXT);
      waiting.push(q);
    };
  });
  await page.evaluate(FIREWORKS);
  await page.evaluate(watchShaders);
  await browser.startTracing(page, { categories: ['devtools.timeline', 'blink.user_timing', 'v8'] });
  const legs = [];
  for (const [label, width, height] of sizes) {
    // Let pending frames present before replacing the drawing buffer.
    await page.evaluate(() => qa.hold(true));
    await page.waitForTimeout(140);
    await page.setViewportSize({ width, height });
    if (legs.length) await page.requestGC();
    await page.evaluate(() => qa.hold(false));
    if (legs.length) await page.waitForTimeout(1500);
    const drives = DISTRICTS.map(([name, s, mode, lane = 2]) => ({ name, s, mode, lane }));
    const events = EVENTS.map(([name, s, metres]) => ({ name, s, mode: 'close', lane: 2, metres }));
    const weathers = WEATHERS.map(([label, s, mode, rain, turn, phase, sky]) => ({ name: `weather, ${label}`, s, mode, lane: 2, weather: { rain, turn, phase, sky } }));
    const replays = REPLAYS.map((view) => ({ name: `replay, ${view}`, mode: view, view }));
    const shows = SHOWS.map((show) => ({ name: `garage, ${show}`, mode: show, show }));
    for (const { name, s, mode, lane, metres, view, show, weather, crowd = 1 } of [...drives, { ...BUSY, s: BUSY.at }, ...events, ...weathers, ...replays, ...shows]) {
      if (view) {
        await page.evaluate(() => {
          if (!qa.game.replay.active) qa.sim.player.damage = 1;
        });
        await page.waitForFunction(() => qa.game.phase === 'wrecked', null, { timeout: 5000 });
        await page.evaluate((view) => {
          const { game } = qa, { replay } = game;
          if (!replay.active) game.watch();
          replay.look(view);
          replay.seek(0);
          replay.play(true);
        }, view);
      } else if (show) await page.evaluate((show) => {
        const { game, sim, stage } = qa;
        if (game.replay.active) game.replay.close();
        game.title(1900, 'garage');
        stage.rig.cut(sim, show);
        if (show === 'garage') stage.rig.show.f[7] = 5;
        else { stage.rig.show.turn(-80, 12); stage.rig.show.f[7] = 3.2; }
        // Flat out in the seat with the high beams on.
        stage.showCar.press();
        stage.showCar.beams = true;
      }, show);
      else await page.evaluate(({ s, mode, lane, rain, crowd }) => {
        const { sim, stage, game } = qa;
        if (game.replay.active) game.replay.close();
        if (game.phase === 'title') game.play(s);
        else if (game.phase !== 'drive') game.restart();
        stage.rig.mode = mode;
        sim.traffic.crowd = crowd;
        sim.reset(s, lane, 62, rain);
        stage.rig.cut(sim);
      }, { s, mode, lane, rain: weather ? weather.rain : null, crowd });
      if (metres) await page.evaluate(MEET, { name, metres });
      await page.waitForTimeout(500);
      const from = await page.evaluate(({ mark, weather }) => {
        qa.clear();
        window.gpu.length = 0;
        const { sim } = qa, sky = window.sky;
        if (weather) {
          const sf = sim.storm.f;
          sf[1] = 0; sf[5] = 10; sf[6] = 0; sf[4] = weather.phase;
          sim.storm.held = weather.rain;
          if (weather.turn !== null) sim.storm.turn(weather.turn);
          sky.minRain = sky.maxRain = sky.lastRain = sim.storm.intensity;
          sky.maxJump = sky.maxFlash = sky.maxDrops = 0;
          sky.minDrops = 9000;
          sky.bolt = sky.sheet = false;
          sky.on = true;
        } else sky.on = false;
        performance.mark(mark);
        return qa.stage.shown.pose.s;
      }, { mark: `from-${legs.length}`, weather: weather ?? null });
      const load = cpuLoad();
      await page.waitForTimeout(3000);
      const got = await page.evaluate(({ from, mark, show, weather }) => {
        performance.mark(mark);
        window.sky.on = false;
        const { stage, game } = qa, { shown: sim } = stage, gl = stage.renderer.getContext();
        return {
          ...qa.samples(), gpu: window.gpu, traffic: sim.traffic.count, drawn: `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`,
          metres: sim.track.delta(from, sim.pose.s),
          driving: show ? game.phase === 'title' && stage.rig.show.on && !game.paused
            : game.replay.active ? game.replay.playing : game.phase === 'drive' && !game.paused,
          weather: weather ? { ...window.sky, held: sim.storm.held, phaseEnd: sim.storm.phase } : null,
          error: gl.getError(),
        };
      }, { from, mark: `to-${legs.length}`, show: !!show, weather: !!weather });
      check(`${label} ${name}: driving and rendering at target size`,
        got.driving && got.metres > 0 && got.traffic > 0 && Math.min(...got.calls) > 0 && got.drawn === `${width}x${height}` && got.error === 0 && weatherOk(weather?.sky, got.weather),
        `${got.drawn}, ${Math.round(got.metres)} m, ${got.traffic} vehicles, GL ${got.error}${weatherText(got.weather)}`);
      const gaps = got.gaps.slice(5);
      legs.push({
        size: label, name, camera: mode, frames: gaps.length, fps: Math.round((1000 * gaps.length) / gaps.reduce((sum, gap) => sum + gap, 0)), frame50: ms(quantile(gaps, 0.5)), frame95: ms(quantile(gaps, 0.95)), frame99: ms(quantile(gaps, 0.99)), worst: ms(Math.max(...gaps)),
        gpu50: got.gpu.length ? ms(quantile(got.gpu, 0.5)) : null, gpu95: got.gpu.length ? ms(quantile(got.gpu, 0.95)) : null, calls: Math.max(...got.calls), traffic: got.traffic, drawn: got.drawn, load: load(),
      });
    }
  }
  const { links, compiles } = await page.evaluate(() => ({ links: window.links, compiles: window.compiles }));
  const { traceEvents } = JSON.parse((await browser.stopTracing()).toString());
  await browser.close();

  const { pid, tid } = traceEvents.find((e) => e.name === 'FireAnimationFrame');
  const main = traceEvents.filter((e) => e.pid === pid), at = (name) => main.find((e) => e.name === name).ts;
  const scripts = main.filter((e) => e.name === 'FireAnimationFrame' && e.tid === tid && e.tdur !== undefined);
  const collections = main.filter((e) => e.tid === tid && (e.name === 'MinorGC' || e.name === 'MajorGC') && e.tdur !== undefined);
  for (const [i, leg] of legs.entries()) {
    const from = at(`from-${i}`), to = at(`to-${i}`), times = (of) => of.filter((e) => e.ts > from && e.ts < to).map((e) => e.tdur / 1000);
    const cpu = times(scripts), pauses = times(collections);
    // The longest any frame's script stood still without running: waiting on the graphics process, or for a processor.
    const blocked = Math.max(...scripts.filter((e) => e.ts > from && e.ts < to).map((e) => (e.dur - e.tdur) / 1000));
    // Script time of each frame that collected garbage. A collection between two frames counts towards the first.
    const collecting = collections.filter((e) => e.ts > from && e.ts < to).map((e) => {
      const frame = scripts.findLast((f) => f.ts <= e.ts);
      return (frame.tdur + (e.ts < frame.ts + frame.dur ? 0 : e.tdur)) / 1000;
    });
    Object.assign(leg, { blocked: ms(blocked), js50: ms(quantile(cpu, 0.5)), js95: ms(quantile(cpu, 0.95)), js99: ms(quantile(cpu, 0.99)), gcs: pauses.length, gcWorst: ms(Math.max(0, ...pauses)), gcFrame: ms(Math.max(0, ...collecting)) });
  }
  console.table(legs);
  const worst = (k, of = legs) => Math.max(...of.map((l) => l[k]));
  for (const [label] of sizes) {
    const of = legs.filter((l) => l.size === label);
    check(`${label}: frame p95 within ${BUDGET.frameMs} ms`, worst('frame95', of) <= BUDGET.frameMs, `${worst('frame95', of)} ms, machine ${worst('load', of)}% busy`);
    const fps = Math.min(...of.map((l) => l.fps));
    check(`${label}: ${BUDGET.fps} frames a second or more, stalls included`, fps >= BUDGET.fps, `${fps} in the slowest district`);
  }
  const slowest = legs.reduce((a, b) => b.worst > a.worst ? b : a);
  console.log(`slowest frame ${slowest.worst} ms at ${slowest.size} ${slowest.name}, where the longest wait inside a script was ${slowest.blocked} ms`);
  check(`JavaScript p95 within ${BUDGET.cpuMs} ms`, worst('js95') <= BUDGET.cpuMs, `${worst('js95')} ms`);
  check(`draw calls within ${BUDGET.calls}`, worst('calls') <= BUDGET.calls, worst('calls'));
  check('no shader compiled after the start', compiles === 0 && links === 0, `${compiles} compiles, ${links} links`);
  const gcs = legs.reduce((sum, l) => sum + l.gcs, 0), frames = legs.reduce((sum, l) => sum + l.frames, 0);
  check('frames that collect garbage stay within the script budget', worst('gcFrame') < BUDGET.cpuMs, `${gcs} collections in ${frames} frames, longest pause ${worst('gcWorst')} ms, slowest such frame ${worst('gcFrame')} ms`);
  check('timing run: no page problems', problems.length === 0, problems.slice(0, 5).join(' | '));
  Object.assign(receipts, { legs, links, compiles });
}

// WebKit caps animation callbacks. Keep presentation cadence separate from completed-frame cost.
// Reading one pixel forces all work for that frame through the GPU before stopping the clock.
async function measureWebKit(url) {
  const { browser, page, problems } = await openGame(url, { engine: 'webkit' });
  await page.click('#play');
  await page.waitForFunction(() => qa.stage.rig.settled);
  await page.evaluate(() => {
    const { stage, sim, game, autopilot } = qa;
    game.saved.quality = stage.manual = 0;
    dispatchEvent(new Event('resize'));
    game.driver = (c) => autopilot(sim, 72, c);
    qa.clear();
  });
  await page.evaluate(FIREWORKS);
  await page.evaluate(watchShaders);
  await page.waitForTimeout(1200);
  const cadence = await page.evaluate(() => {
    qa.hold(true);
    return qa.samples().gaps.slice(1);
  });
  const raf = ms(1000 * cadence.length / cadence.reduce((a, b) => a + b, 0));
  console.log('WebKit animation callbacks per second', raf);
  const legs = [];
  const drives = DISTRICTS.map(([name, start, mode, lane = 2]) => ({ name, start, mode, lane }));
  const events = EVENTS.map(([name, start, metres]) => ({ name, start, mode: 'close', lane: 2, metres }));
  const weathers = WEATHERS.map(([label, start, mode, rain, turn, phase, sky]) => ({ name: `weather, ${label}`, start, mode, lane: 2, weather: { rain, turn, phase, sky } }));
  const replays = REPLAYS.map((view) => ({ name: `replay, ${view}`, mode: view, view }));
  const shows = SHOWS.map((show) => ({ name: `garage, ${show}`, mode: show, show }));
  for (const { name, start, mode, lane, metres, view, show, weather, crowd = 1 } of [...drives, { ...BUSY, start: BUSY.at }, ...events, ...weathers, ...replays, ...shows]) {
    if (view) await page.evaluate((view) => {
      const { game, sim } = qa, { replay } = game;
      if (!replay.active) {
        sim.player.damage = 1;
        for (let i = 0; i < 60 && game.phase !== 'wrecked'; i++) game.frame(1 / 60);
        game.watch();
      }
      replay.look(view);
      replay.seek(0);
      replay.play(true);
    }, view);
    else if (show) await page.evaluate((show) => {
      const { game, sim, stage } = qa;
      if (game.replay.active) game.replay.close();
      game.title(1900, 'garage');
      stage.rig.cut(sim, show);
      if (show === 'garage') stage.rig.show.f[7] = 5;
      else { stage.rig.show.turn(-80, 12); stage.rig.show.f[7] = 3.2; }
      stage.showCar.press();
      stage.showCar.beams = true;
    }, show);
    else await page.evaluate(({ start, mode, lane, rain, crowd }) => {
      const { stage, sim, game } = qa;
      if (game.replay.active) game.replay.close();
      if (game.phase === 'title') game.play(start);
      else if (game.phase !== 'drive') game.restart();
      stage.rig.mode = mode;
      sim.traffic.crowd = crowd;
      sim.reset(start, lane, 62, rain);
      stage.rig.cut(sim);
    }, { start, mode, lane, rain: weather ? weather.rain : null, crowd });
    if (metres) await page.evaluate(MEET, { name, metres });
    const { gaps, calls, drawn, error, metres: moved, driving, weather: skyGot } = await page.evaluate(({ show, weather }) => {
      const { stage, game, sim } = qa, gl = stage.renderer.getContext(), pixel = new Uint8Array(4);
      const gaps = [];
      let calls = 0, from = 0;
      const sky = weather ? { minRain: 1, maxRain: 0, lastRain: -1, maxJump: 0, minDrops: 9000, maxDrops: 0, maxFlash: 0, bolt: false, sheet: false } : null;
      for (let i = -60; i < 360; i++) {
        if (i === 0) {
          from = stage.shown.pose.s;
          if (weather) {
            const sf = sim.storm.f;
            sf[1] = 0; sf[5] = 10; sf[6] = 0; sf[4] = weather.phase;
            sim.storm.held = weather.rain;
            if (weather.turn !== null) sim.storm.turn(weather.turn);
            sky.minRain = sky.maxRain = sky.lastRain = sim.storm.intensity;
          }
        }
        const t = performance.now();
        game.frame(1 / 120);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        if (i >= 0) {
          gaps.push(performance.now() - t);
          if (sky) {
            const st = stage.shown.storm, r = st.intensity, f = st.flash, drops = stage.rain.mesh.geometry.instanceCount;
            if (r < sky.minRain) sky.minRain = r;
            if (r > sky.maxRain) sky.maxRain = r;
            const jump = Math.abs(r - sky.lastRain);
            if (jump > sky.maxJump) sky.maxJump = jump;
            sky.lastRain = r;
            if (drops < sky.minDrops) sky.minDrops = drops;
            if (drops > sky.maxDrops) sky.maxDrops = drops;
            if (f > sky.maxFlash) sky.maxFlash = f;
            if (f > .05) {
              if (st.far) sky.sheet = true;
              else sky.bolt = true;
            }
          }
        }
        calls = Math.max(calls, stage.renderer.info.render.calls);
      }
      const { shown } = stage;
      return { gaps, calls, drawn: [gl.drawingBufferWidth, gl.drawingBufferHeight], error: gl.getError(),
        metres: shown.track.delta(from, shown.pose.s),
        weather: sky ? { ...sky, held: shown.storm.held, phaseEnd: shown.storm.phase } : null,
        driving: (show ? game.phase === 'title' && stage.rig.show.on && !game.paused
          : game.replay.active ? game.replay.playing : game.phase === 'drive' && !game.paused) && shown.traffic.count > 0 };
    }, { show: !!show, weather: weather ?? null });
    const fps = ms(1000 * gaps.length / gaps.reduce((a, b) => a + b, 0)), frame95 = quantile(gaps, .95);
    legs.push({ name, mode, fps, frame95, worst: ms(Math.max(...gaps)), calls, drawn, error, metres: moved });
    check(`WebKit 1080p ${name}: completed frames`, driving && moved > 0 && drawn.join('x') === '1920x1080' && !error &&
      fps >= BUDGET.fps && frame95 <= BUDGET.frameMs && calls > 0 && calls <= BUDGET.calls && weatherOk(weather?.sky, skyGot),
      `${fps}/s, p95 ${frame95} ms, worst ${legs.at(-1).worst} ms, ${calls} calls, GL ${error}${weatherText(skyGot)}`);
  }
  const { links, compiles } = await page.evaluate(() => ({ links: window.links, compiles: window.compiles }));
  check('WebKit: no shader compilation, links or page problems', compiles === 0 && links === 0 && !problems.length, problems.slice(0, 5).join(' | '));
  receipts.webkit = { raf, legs, links, compiles };
  await browser.close();
}

/** Runs in the page: pass the nearest suitable vehicle with a set clearance, for real, and let the simulation score it. */
const PASS = async ({ clearance, heavy, stopShort }) => {
  const { sim, stage, game } = qa, { traffic, player, track } = sim;
  const { width } = player.tune, road = 3.7 * 5;
  let pick = -1, nearest = Infinity, d = 0;
  for (let i = 0; i < traffic.count; i++) {
    const rel = track.delta(player.s, traffic.s[i]);
    if (rel < 30 || rel > nearest || traffic.move[i] !== 0 || traffic.length[i] > 15 !== !!heavy) continue;
    for (const side of [1, -1]) {
      const at = traffic.d[i] + side * ((traffic.width[i] + width) / 2 + clearance);
      const taken = [...Array(traffic.count).keys()].some((j) => j !== i && Math.abs(track.delta(traffic.s[i], traffic.s[j])) < 34 && Math.abs(traffic.d[j] - at) < 3);
      if (at > 1 && at < road - 1 && !taken) [pick, nearest, d] = [i, rel, at];
    }
  }
  if (pick < 0) return false;
  const closing = heavy ? 9 : 26;
  player.s = track.wrap(traffic.s[pick] - (traffic.length[pick] / 2 + 14));
  Object.assign(player, { d, v: traffic.v[pick] + closing, psi: 0, slip: 0 });
  game.driver = (c) => Object.assign(c, { steer: Math.max(-1, Math.min(1, (d - player.d) * 0.4 - player.lateral * 0.3)), throttle: 0.4, brake: 0, boost: false, stabilise: false });
  traffic.ahead.fill(1);
  const combo = sim.scoring.combo;
  for (let t = 0; t < 4 && !sim.wrecked; t += 1 / 60) {
    game.frame(1 / 60);
    if (stopShort && track.delta(player.s, traffic.s[pick]) < stopShort) return true;
    if (sim.scoring.combo > combo) return true;
  }
  return false;
};

/** The whole game as a player meets it, with keyboard input, then a fast-forwarded lap in every camera. */
async function play({ page, problems }, engine) {
  const check = checks(engine);
  const folder = join(out, engine);
  mkdirSync(folder, { recursive: true });
  const shot = async (name) => {
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await page.waitForTimeout(450);
    await page.screenshot({ path: join(folder, `${name}.png`) });
  };
  /** Freeze the loop, put the car somewhere and let the scene settle. */
  const scene = (s, lane, mph, mode, seconds) => page.evaluate(({ s, lane, mph, mode, seconds }) => {
    const { game, stage, sim, autopilot } = qa;
    qa.hold(true);
    game.restart();
    stage.rig.mode = mode;
    sim.reset(s, lane, mph / 2.237);
    stage.knock(null);
    stage.rig.cut(sim);
    stage.pipeline.fade.value = 1;
    game.driver = (c) => autopilot(sim, mph / 2.237, c);
    qa.step(seconds, 1 / 30);
  }, { s, lane, mph, mode, seconds });
  /** Put chosen vehicles in front of the player on an empty road, then drive straight until something happens. */
  const meet = async (mode, mph, off, cars, until, linger = 0) => {
    await scene(3000, 2, mph, mode, 0);
    return page.evaluate(({ off, cars, until, linger }) => {
      const { game, sim } = qa, { traffic, player, scoring } = sim;
      player.d += off;
      player.boost = .2;
      cars.forEach(([ahead, lane, v, width = 1.85], i) => {
        const d = (lane + .5) * 3.7;
        traffic.kind[i] = 0; traffic.length[i] = 4.8; traffic.width[i] = width; traffic.seed[i] = .04 + i * .21;
        traffic.s[i] = traffic.prevS[i] = player.s + ahead; traffic.d[i] = traffic.prevD[i] = d;
        traffic.lane[i] = traffic.target[i] = lane; traffic.v[i] = traffic.cruise[i] = v; traffic.ahead[i] = 1; traffic.move[i] = 0;
      });
      game.driver = (c) => Object.assign(c, { steer: 0, throttle: .6, brake: 0, boost: false, stabilise: false });
      const go = (seconds, done) => {
        for (let t = 0; t < seconds; t += 1 / 60) {
          traffic.count = cars.length;
          game.frame(1 / 60);
          if (done?.()) return;
        }
      };
      const reached = { miss: () => scoring.nearMisses, needle: () => scoring.needles, hit: () => scoring.hits, wreck: () => sim.wrecked }[until];
      const before = { damage: player.damage, boost: player.boost };
      go(until ? 3 : 0, reached);
      const v = player.v;
      go(linger);
      return { before, v, misses: scoring.nearMisses, needles: scoring.needles, hits: scoring.hits, wrecked: sim.wrecked, damage: player.damage, boost: player.boost, chain: scoring.combo, called: document.querySelector('#callouts').textContent };
    }, { off, cars, until, linger });
  };
  const dipped = () => page.waitForFunction(() => qa.stage.pipeline.fade.value === 1);

  await page.waitForSelector('#hub.on');
  await page.evaluate(() => (qa.game.saved.quality = qa.stage.manual = 0, dispatchEvent(new Event('resize'))));
  await page.waitForTimeout(2200);
  const title = await page.evaluate(() => ({ phase: qa.game.phase, v: qa.sim.pose.v, s: qa.sim.pose.s }));
  check('the hub is live and moving', title.phase === 'title' && title.v > 30 && title.s > 40, `${title.s.toFixed(0)} m driven`);
  await shot('1-hub');
  await page.click('#hub [data-open=settings]');
  const opened = await page.evaluate(() => qa.game.menu.inSettings);
  await shot('1-settings');
  await page.keyboard.press('Escape');
  check('settings open, and Escape goes back', opened && await page.locator('#hub.on').isVisible());
  await page.click('[data-go=career]');
  await page.waitForTimeout(1500);
  await shot('1-career');
  await page.keyboard.press('Escape');
  await page.click('[data-go=garage]');
  await page.waitForTimeout(1500);
  const cars = [];
  for (const id of await page.locator('#shelf [data-ware]').evaluateAll((nodes) => nodes.map((n) => n.dataset.ware))) {
    const from = await page.evaluate(() => ({ s: qa.sim.pose.s, programs: qa.stage.renderer.info.programs.length, geometries: qa.stage.renderer.info.memory.geometries }));
    await page.click(`#shelf [data-ware=${id}]`);
    await page.waitForTimeout(300);
    cars.push(await page.evaluate((from) => {
      const { sim, stage, game } = qa, { info } = stage.renderer;
      return {
        car: stage.style.car, tune: JSON.stringify(sim.player.tune), shape: stage.hero.exterior.map(({ geometry: { index, drawRange, attributes: { position } } }) => {
          let size = 0;
          for (let i = drawRange.start; i < drawRange.start + drawRange.count; i++) size += position.getY(index.getX(i)) ** 2;
          return size.toFixed(1);
        }).join(),
        // How far the drawn body is from the box that hits things, with the mirrors left out.
        misfit: ((tune, { index, drawRange, attributes: { position } }) => {
          let wide = 0, long = 0;
          for (let i = drawRange.start; i < drawRange.start + drawRange.count; i++) {
            const at = index.getX(i);
            long = Math.max(long, Math.abs(position.getZ(at)));
            if (position.getY(at) < .7) wide = Math.max(wide, Math.abs(position.getX(at)));
          }
          return Math.max(Math.abs(long - tune.length / 2), Math.abs(wide - tune.width / 2));
        })(sim.player.tune, stage.hero.exterior[0].geometry),
        live: game.phase === 'title' && sim.pose.s > from.s && sim.pose.s < from.s + 60, resident: info.programs.length === from.programs && info.memory.geometries === from.geometries,
      };
    }, from));
    await shot(`1-garage-${id}`);
  }
  const all = (key) => new Set(cars.map((c) => c[key])).size === cars.length;
  check('twelve cars, swapped live with nothing left to load', cars.length === 12 && cars.every((c) => c.live && c.resident) && ['car', 'tune', 'shape'].every(all), cars.map((c) => c.car).join(', '));
  check('every car hits things where it is drawn', cars.every((c) => c.misfit < .06), cars.map((c) => `${c.car} ${(c.misfit * 100).toFixed(1)} cm`).join(', '));
  for (const tab of ['parts', 'paint', 'wheels', 'glow', 'accent']) {
    await page.click(`[data-tab=${tab}]`);
    await page.waitForTimeout(1500);
    if (tab !== 'parts') await page.click('#shelf [data-ware]:last-child');
    await shot(`1-garage-${tab}`);
  }
  await page.keyboard.press('Escape');
  await page.click('[data-go=radio]');
  await page.waitForTimeout(1500);
  const tuned = await page.textContent('#track-title');
  await page.keyboard.press('KeyN');
  check('N changes the track', await page.textContent('#track-title') !== tuned, `from ${tuned}`);
  await shot('1-radio');
  await page.keyboard.press('Escape');
  // Slow screenshots can carry the title car into the next district, where Play starts a fresh run.
  const before = await page.evaluate(() => {
    qa.game.title(1900);
    return qa.sim.pose.s;
  });
  await page.click('#play');
  await page.waitForFunction(() => qa.stage.rig.settled, null, { timeout: 8000 });
  const drive = await page.evaluate(() => ({ phase: qa.game.phase, s: qa.sim.pose.s, audio: qa.game.mixer.running, missing: qa.game.mixer.missing.length }));
  check('Play hands over the moving car', drive.phase === 'drive' && drive.s > before && drive.s < before + 400, `${(drive.s - before).toFixed(0)} m on, no reset`);
  // The moving title can hand over in the middle of a lane change or behind a truck.
  // Use the normal restart gap to measure steering from a straight heading.
  const ran = await page.evaluate(() => qa.sim.recording.ticks);
  await page.keyboard.press('KeyR');
  await page.waitForFunction((ran) => qa.sim.recording.ticks < ran, ran);
  const startSpeed = await page.evaluate(() => qa.sim.player.v);
  const boostingAt = await page.evaluate(() => qa.sim.time);
  await page.keyboard.down('KeyW');
  await page.keyboard.down('ShiftLeft');
  await page.waitForFunction((start) => qa.sim.time - start >= .65, boostingAt, { timeout: 5000 });
  const boosted = await page.evaluate(() => ({ boost: qa.sim.player.boosting, v: qa.sim.player.v }));
  await page.keyboard.up('ShiftLeft');
  const lateral = await page.evaluate(() => qa.sim.player.d);
  await page.keyboard.down('KeyD');
  const steering = await page.evaluate(() => qa.sim.time);
  await page.waitForFunction(start => qa.sim.time - start >= .45, steering, { timeout: 3000 });
  await page.keyboard.up('KeyD');
  const moved = await page.evaluate(() => qa.sim.player.d);
  check('keyboard steers, accelerates and boosts', boosted.boost && boosted.v > startSpeed && moved > lateral + 0.1, `${(boosted.v * 2.237).toFixed(0)} mph, ${(moved - lateral).toFixed(2)} m right`);
  await page.keyboard.press('KeyH');
  const beams = await (await page.waitForFunction(() => qa.stage.hero.beams, null, { timeout: 2000 })).jsonValue();
  check('H flashes the high beams', beams > 0.5);
  const modes = [];
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('KeyC');
    modes.push(await page.evaluate(() => qa.stage.rig.mode));
  }
  check('C cycles four cameras', new Set(modes).size === 4, modes.join(', '));
  await page.keyboard.press('Escape');
  const paused = await page.evaluate(() => [qa.game.paused, qa.sim.time]);
  await page.waitForTimeout(200);
  const still = await page.evaluate(() => qa.sim.time);
  await page.keyboard.press('Escape');
  check('Escape pauses and resumes', paused[0] && still === paused[1] && !(await page.evaluate(() => qa.game.paused)));
  await page.keyboard.press('KeyC');
  await page.keyboard.press('Escape');
  await page.click('#pause [data-open=settings]');
  await page.fill('[name=volume]', '0.7');
  const kept = await page.evaluate(() => [qa.stage.rig.mode, qa.game.saved.volume]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  check('changing the volume leaves the camera alone', kept[0] === modes[0] && kept[1] === 0.7, kept.join(', '));
  await page.keyboard.up('KeyW');
  await page.waitForFunction((LOOPS) => qa.game.mixer.running && qa.game.mixer.loops.size >= LOOPS, LOOPS, { timeout: 15_000 });
  const sound = await page.evaluate(() => ({ running: qa.game.mixer.running, missing: qa.game.mixer.missing }));
  check('every recorded sound loads and audio runs', sound.running && sound.missing.length === 0, `${sound.missing.length} stems missing`);

  await page.waitForSelector('#toast:not(.on)', { state: 'attached' });
  // Exercise the browser's standard mapping, including held buttons and disconnects.
  const pad = await page.evaluate(() => {
    const { game, sim, stage } = qa;
    qa.hold(true);
    game.restart();
    const buttons = Array.from({ length: 17 }, () => ({ value: 0 }));
    const controller = { mapping: 'standard', connected: true, axes: [.85], buttons };
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [controller] });
    dispatchEvent(new Event('gamepadconnected'));
    const original = stage.rig.mode;
    buttons[7].value = buttons[0].value = buttons[2].value = buttons[3].value = 1;
    qa.step(.1);
    const drive = sim.player.steer > .25 && sim.player.throttle === 1 && sim.player.boosting && stage.hero.beams > .5;
    const camera = stage.rig.mode;
    qa.step(.1);
    const held = camera !== original && camera === stage.rig.mode;
    controller.connected = false;
    qa.step(.2);
    const released = !sim.player.boosting && sim.player.steer === 0;
    controller.connected = true;
    dispatchEvent(new Event('gamepadconnected'));
    buttons[7].value = buttons[0].value = buttons[2].value = 0;
    buttons[6].value = .72;
    qa.step(.1);
    const reconnected = sim.player.braking === .72 && stage.rig.mode !== camera;
    delete navigator.getGamepads;
    game.setCamera(original);
    return { drive, held, released, reconnected };
  });
  check('standard gamepad drives, flashes, cycles once per press and reconnects', Object.values(pad).every(Boolean), JSON.stringify(pad));
  await page.waitForSelector('#toast:not(.on)', { state: 'attached' });
  await scene(1560, 2, 128, 'close', 2.4);
  await shot('2-addams-chase');
  await scene(3250, 2, 112, 'cockpit', 2.35);
  await shot('3-cockpit');
  await scene(7060, 2, 124, 'close', 2.6);
  await shot('4-ohare-jet');
  await scene(10900, 1, 118, 'far', 2.8);
  await shot('5-kennedy-train');

  await scene(15080, 4, 100, 'close', 1.2);
  const fork = await page.evaluate(() => ({ sign: document.querySelector('#fork.on .yours b')?.textContent, distance: document.querySelector('#fork-distance').textContent }));
  check('the fork is signed on the way in, with the road the car is lined up for', !!fork.sign && /mi|ft/.test(fork.distance), `${fork.sign}, ${fork.distance}`);
  await shot('6-byrne-fork');
  await scene(17400, 2, 100, 'cockpit', 2);
  await shot('6-loop-cockpit');
  const heard = () => page.evaluate(() => ({ echo: qa.game.mixer.levels.echo, rain: qa.game.mixer.levels.rain_outside }));
  await page.evaluate(() => qa.sim.storm.step((36 - qa.sim.storm.phase + 64) % 64, 1));
  await scene(19500, 1, 100, 'close', 1);
  const above = await heard();
  await scene(20500, 1, 100, 'close', 2);
  const below = await heard();
  check('the tunnel shuts out the rain and rings', above.echo === 0 && above.rain > 0.3 && below.echo > 0.5 && below.rain === 0, `echo ${above.echo} to ${below.echo.toFixed(2)}, rain ${above.rain.toFixed(2)} to ${below.rain}`);
  await shot('6-wacker-tunnel');

  await scene(24660, 3, 100, 'far', 1);
  await shot('9-oak-street');
  await scene(24920, 3, 100, 'far', 1);
  await shot('9-lake');
  // Advance the storm alone to compare lighting at the same spot on the causeway.
  for (const [phase, name] of [[4, 'mist'], [38, 'rain'], [47.18, 'squall']]) {
    await page.evaluate(phase => {
      const { stage } = qa;
      qa.sim.storm.step((phase - qa.sim.storm.phase + 64) % 64, 1);
      stage.update(0);
      stage.render();
    }, phase);
    await shot('9-' + name);
  }
  await scene(31850, 2, 95, 'far', 1);
  await shot('10-truss');
  await scene(32750, 2, 100, 'close', 1);
  await shot('10-cables');
  await scene(35220, 2, 95, 'far', 1);
  await shot('10-harbor');
  const length = await page.evaluate(() => qa.sim.track.length);
  await scene(length - 28, 2, 90, 'close', .6);
  await shot('11-before');
  const seam = await page.evaluate(() => {
    const { sim, stage } = qa;
    const s = sim.pose.s, eye = stage.camera.position.clone();
    qa.step(.25);
    return { from: s, to: sim.pose.s, travel: eye.distanceTo(stage.camera.position), name: document.querySelector('#district-name').textContent };
  });
  check('Skyway to Addams without a reset', seam.from > length - 12 && seam.to < 12 && seam.travel < 14 && seam.name.includes('Addams'), JSON.stringify(seam));
  await shot('11-after');

  await scene(32800, 2, 110, 'cockpit', 1);
  const time = await page.evaluate(() => qa.sim.time);
  /** What a photograph must leave as it was. */
  const world = () => page.evaluate(() => { const { sim, stage: { rig } } = qa; return JSON.stringify([sim.time, sim.pose, [...sim.storm.f], rig.mode, sim.recording.length]); });
  const untouched = await world();
  const cockpit = await page.evaluate(() => qa.stage.camera.position.toArray());
  await page.evaluate(() => document.querySelector('#view').addEventListener('pointerdown', (e) => { window.mouseId = e.pointerId; }, { once: true }));
  const captured = () => page.evaluate(() => document.querySelector('#view').hasPointerCapture(mouseId));
  await page.mouse.move(980, 600);
  await page.mouse.down();
  const drivingCapture = await captured();
  await page.mouse.up();
  await page.keyboard.press('KeyP');
  await page.evaluate(() => qa.step(.1));
  const eye = await page.evaluate(() => qa.stage.camera.position.toArray());
  await page.mouse.down();
  const photoCapture = await captured();
  await page.mouse.move(770, 690, { steps: 5 });
  await page.mouse.up();
  await page.evaluate(() => qa.step(.1));
  await shot('12-photo');
  await page.keyboard.press('KeyH');
  const frozen = await page.evaluate((eye) => qa.game.paused && qa.stage.camera.position.toArray().some((v, i) => Math.abs(v - eye[i]) > 1)
    && !document.querySelector('#hud').getClientRects().length && !document.querySelector('#photo').getClientRects().length && qa.sim.time, eye);
  check('photo orbit freezes driving and hides both overlays', frozen === time);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(850, 690);
  const pan = await page.evaluate(() => {
    document.querySelector('#view').releasePointerCapture(mouseId);
    return qa.stage.rig.photo.goal.across;
  });
  await page.mouse.move(920, 690);
  await page.mouse.up({ button: 'right' });
  check('only photo mode captures a driving click, and a right drag stops on capture loss',
    !drivingCapture && photoCapture && pan < 0 && pan === await page.evaluate(() => qa.stage.rig.photo.goal.across));
  const download = page.waitForEvent('download', { timeout: 15000 });
  await page.keyboard.press('Enter');
  const file = join(folder, '12-export.png');
  await (await download).saveAs(file);
  const png = readFileSync(file);
  check('clean 4K PNG export', png.toString('ascii', 1, 4) === 'PNG' && png.readUInt32BE(16) === 3840 && png.readUInt32BE(20) === 2160 && png.length > 100000, png.length);
  // Repeated Photo Mode 4K capture/restore cycles with Dutch tilt and rain thinning: verify exact restore and zero GPU target leaks.
  await page.keyboard.press('KeyP');
  await page.evaluate(() => qa.stage.update(0));
  await page.evaluate(() => {
    const { stage } = qa;
    window.__photoBase = {
      textures: stage.renderer.info.memory.textures,
      geometries: stage.renderer.info.memory.geometries,
      programs: stage.renderer.info.programs.length,
      rain: stage.rain.mesh.geometry.instanceCount,
      buf: [stage.renderer.domElement.width, stage.renderer.domElement.height],
      refs: [],
    };
  });
  const photoCycles = [];
  for (const [roll, rainPct] of [[-14, 20], [14, 40], [0, 100]]) {
    await page.evaluate(() => {
      const { world } = qa.stage.pipeline;
      window.__photoBase.refs.push(new WeakRef(world));
      if (world.depthTexture) window.__photoBase.refs.push(new WeakRef(world.depthTexture));
    });
    await page.keyboard.press('KeyP');
    await page.locator('#photo-roll').fill(String(roll));
    await page.locator('#photo-rain').fill(String(rainPct));
    await page.evaluate(() => qa.step(.35, 1 / 30));
    const mid = await page.evaluate((roll) => {
      const { camera, rain } = qa.stage, e1 = camera.matrixWorld.elements[1];
      return {
        tiltOk: roll ? Math.abs(e1) > .2 && Math.sign(e1) === -Math.sign(roll) : Math.abs(e1) < .001,
        rainCount: rain.mesh.geometry.instanceCount,
        rainThinned: rain.mesh.geometry.instanceCount < window.__photoBase.rain,
      };
    }, roll);
    const nextDownload = page.waitForEvent('download', { timeout: 15000 });
    await page.keyboard.press('Enter');
    const cycleFile = join(folder, `12-export-${roll}.png`);
    await (await nextDownload).saveAs(cycleFile);
    const cyclePng = readFileSync(cycleFile);
    const pngOk = cyclePng.toString('ascii', 1, 4) === 'PNG' && cyclePng.readUInt32BE(16) === 3840 && cyclePng.readUInt32BE(20) === 2160 && cyclePng.length > 100000;
    await page.keyboard.press('KeyP');
    await page.evaluate(() => qa.stage.update(0));
    await page.requestGC();
    const after = await page.evaluate((beforeCam) => {
      const { stage } = qa, { renderer, rain } = stage, base = window.__photoBase, gl = renderer.getContext();
      return {
        memOk: renderer.info.memory.textures === base.textures && renderer.info.memory.geometries === base.geometries && renderer.info.programs.length === base.programs,
        bufOk: renderer.domElement.width === base.buf[0] && renderer.domElement.height === base.buf[1],
        rainRestored: rain.mesh.geometry.instanceCount === base.rain,
        camOk: stage.camera.position.toArray().every((x, i) => Math.abs(x - beforeCam[i]) < .001),
        retained: base.refs.filter((ref) => ref.deref()).length,
        glError: gl.getError(),
      };
    }, cockpit);
    photoCycles.push({ roll, rainPct, pngOk, mid, after, stateOk: await world() === untouched });
  }
  await page.keyboard.press('KeyP');
  await page.evaluate(() => qa.step(.1));
  check('repeated 4K photo capture/restore cycles preserve Dutch tilt, rain thinning, state and GPU resources',
    photoCycles.every((c) => c.pngOk && c.mid.tiltOk && (c.rainPct < 100 ? c.mid.rainThinned : true) && c.after.memOk && c.after.bufOk && c.after.rainRestored && c.after.camOk && !c.after.retained && !c.after.glError && c.stateOk),
    photoCycles.map((c) => `${c.roll}°/${c.rainPct}% retained=${c.after.retained} GL=${c.after.glError}`).join(', '));
  const landscape = await page.evaluate(async () => {
    const { stage } = qa, { manual, renderer: { domElement: canvas } } = stage;
    stage.manual = 2;
    // At this size, rounding up puts the buffer just over the pixel budget.
    stage.resize(695, 390, 3);
    const before = [canvas.width, canvas.height, stage.rig.panel, stage.manual];
    canvas.toBlob = (send) => setTimeout(() => send(null));
    const photo = new Promise((resolve) => stage.capture(resolve));
    delete canvas.toBlob;
    const restored = [canvas.width, canvas.height, stage.rig.panel, stage.manual];
    stage.manual = manual;
    dispatchEvent(new Event('resize'));
    return await photo === null && before.every((value, i) => value === restored[i]);
  });
  check('a failed export restores the exact landscape buffer and panel before encoding finishes', landscape);
  // Out to the pause sheet's own photo mode and back, before the road starts again.
  await page.keyboard.press('KeyP');
  await page.keyboard.press('Escape');
  await page.click('#pause-photo');
  await page.evaluate(() => qa.step(.5));
  const inside = await page.evaluate(() => qa.stage.rig.photo.active);
  await page.keyboard.press('KeyP');
  const restored = await page.evaluate((before) => qa.stage.camera.position.toArray().every((x, i) => Math.abs(x - before[i]) < .001), cockpit);
  check('photo mode leaves the road, storm, camera and tape as they were, and goes back to the pause sheet', inside && restored && await page.isVisible('#pause.on') && await world() === untouched);
  await page.keyboard.press('Escape');
  check('photo mode restores the cockpit', await page.evaluate(() => (qa.step(.1), !qa.game.paused && qa.stage.rig.seated && qa.sim.time)) > time);

  await scene(1000, 1, 88, 'close', 0);
  await page.evaluate(() => {
    const { game, sim: { traffic } } = qa;
    traffic.count = 1;
    traffic.kind[0] = 0;
    traffic.length[0] = 4.9;
    traffic.width[0] = 1.86;
    traffic.s[0] = 1038;
    traffic.seed[0] = .5;
    traffic.ahead[0] = 1;
    traffic.d[0] = 1.5 * 3.7;
    traffic.lane[0] = traffic.target[0] = 1;
    traffic.move[0] = 0;
    traffic.v[0] = traffic.cruise[0] = 26;
    game.driver = (c) => Object.assign(c, { steer: 0, throttle: .2, brake: 0, boost: false, stabilise: false });
  });
  await page.keyboard.press('KeyH');
  const yielding = await page.evaluate(() => {
    qa.step(.1);
    const { traffic } = qa.sim;
    return qa.stage.hero.beams > .5 && traffic.move[0] !== 0 && traffic.target[0] === 2;
  });
  await shot('6-high-beams');
  const passed = await page.evaluate(() => {
    qa.step(3.1, 1 / 30);
    window.called = [];
    const { hud } = qa.game, shout = hud.shout.bind(hud);
    hud.shout = (label, ...rest) => (window.called.push(label), shout(label, ...rest));
    return qa.sim.traffic.lane[0] === 2 && !qa.sim.wrecked;
  });
  await shot('6-yield');
  const ahead = await page.evaluate(() => {
    qa.step(2, 1 / 30);
    return qa.sim.track.delta(qa.sim.traffic.s[0], qa.sim.player.s) > 0 && !qa.sim.wrecked;
  });
  check('the flashed driver signals, clears one lane and lets the player pass', yielding && passed && ahead, [yielding, passed, ahead].join(', '));
  check('going through the lane it opened is called out once', await page.evaluate(() => window.called.filter((label) => label === 'Clear lane').length) === 1);

  // Through the first speed trap, over its target and with the road to itself.
  await scene(1100, 1, 160, 'close', 0);
  const trap = await page.evaluate(() => {
    const { game, sim, stage } = qa, { exposure } = stage.pipeline, before = exposure.value;
    window.called = [];
    for (let t = 0; t < 4 && sim.pose.s < 1243; t += 1 / 60) {
      sim.traffic.count = 0;
      game.frame(1 / 60);
    }
    const pop = exposure.value / before, called = document.querySelector('#callouts .trap')?.textContent;
    game.keep();
    return { pop, called, record: JSON.parse(localStorage.nightline90).career.traps?.addams, times: window.called.filter((label) => label === 'Speed trap').length };
  });
  await shot('6-speed-trap');
  check('a speed trap flashes, calls the speed and keeps the record', trap.pop > 1.05 && trap.times === 1 && /mph/.test(trap.called) && Math.abs(trap.record - 160) < 6, `exposure ×${trap.pop.toFixed(2)}, "${trap.called}", ${trap.record} mph kept`);

  // Chain four passes and pull up beside a truck. Traffic is random, so start further on until one has room beside it.
  let chain, scored, truck = false;
  for (let s = 2300; !truck && s < 4500; s += 400) {
    await scene(s, 1, 120, 'close', 1.5);
    chain = 0;
    for (const clearance of [0.4, 1.0, 0.7, 0.4]) if (await page.evaluate(PASS, { clearance })) chain++;
    scored = await page.evaluate(() => ({ score: Math.round(qa.sim.scoring.score), combo: qa.sim.scoring.combo, hud: document.querySelector('#callouts').textContent }));
    truck = chain === 4 && await page.evaluate(PASS, { clearance: 0.9, heavy: true, stopShort: 15 });
  }
  check('near misses score and chain', truck && scored.combo >= 3 && scored.score > 500, `${chain} passes, chain ${scored.combo}, ${scored.score} points, "${scored.hud}"`);
  await shot('6-near-miss-semi');

  // Contact. A clip costs speed and chassis, clean driving earns them back, and only a dead-centre slam ends the run.
  const near = await meet('close', 174, -2.35, [[34, 2, 38]], 'miss', .1);
  await shot('6-near-miss');
  await meet('cockpit', 174, -2.35, [[34, 2, 38]], 'miss', .08);
  await shot('6-near-miss-cockpit');
  const needle = await meet('close', 174, 0, [[34, 1, 38, 1.86], [35, 3, 38, 1.86]], 'needle', .12);
  await shot('6-needle');
  check('a close pass and a threaded gap are called out and fill the boost', near.misses === 1 && !near.hits && needle.needles === 1 && !needle.hits && needle.boost > needle.before.boost, `"${near.called}", "${needle.called}"`);
  const clip = await meet('close', 174, -1.5, [[24, 2, 38]], 'hit', .05);
  await shot('6-bump');
  check('clipping a car at speed is a glance, not a wreck', clip.hits === 1 && !clip.wrecked && clip.damage > 0 && clip.damage < .4, `chassis ${Math.round(100 - 100 * clip.damage)}%`);
  const mended = await page.evaluate(() => {
    const { sim } = qa, hurt = sim.player.damage;
    for (let i = 0; i < 4; i++) sim.scoring.pass(.4, 30, 1, false);
    qa.step(.1);
    return [hurt, sim.player.damage];
  });
  check('chained near misses mend the chassis', mended[1] < mended[0], mended.map((x) => x.toFixed(3)).join(' to '));
  await meet('hood', 157, 0, [[16, 2, 70]], null, 1.6);
  await shot('6-draft');
  const slam = await meet('close', 188, 0, [[30, 2, 24]], 'wreck', .15);
  await shot('6-wreck');
  check('a dead-centre slam ends the run', slam.wrecked);

  // Each scene resets the weather override before meeting the next event.
  for (const [name, s, far] of EVENTS) {
    const file = `14-${name.replaceAll(' ', '-')}`;
    await scene(s, 2, 140, 'close', 0);
    // Some traffic boxes the autopilot into the lane that closes. It then waits for a gap, and gets by safely but too late to be seen here.
    if (name === 'lane closure') await page.evaluate(() => qa.sim.traffic.reset(qa.sim.player, 58));
    const met = await page.evaluate(MEET, { name, metres: far });
    await page.evaluate(() => qa.step(.6));
    await shot(`${file}-ahead`);
    const beside = await page.evaluate(({ name }) => {
      const { stage, sim } = qa, { traffic, track, player, storm } = sim, { calls } = stage.renderer.info.render;
      const near = {
        'patrol escort': () => {
          // Recycling another vehicle can move the patrol into its slot.
          const i = traffic.kind.indexOf(qa.patrol);
          return i >= 0 && i < traffic.count && track.delta(player.s, traffic.s[i]) < 26;
        },
        'lane closure': () => qa.closures.some(({ from }) => Math.abs(track.delta(player.s, from + 60)) < 6),
        'lake wave': () => storm.broke > .25,
        'rival duel': () => Math.abs(sim.duel.gap) < 60,
      }[name];
      let peak = calls;
      for (let t = 0; t < 12 && !near(); t += 1 / 60) {
        qa.step(1 / 60);
        peak = Math.max(peak, stage.renderer.info.render.calls);
      }
      return { near: near(), wrecked: sim.wrecked, peak };
    }, { name });
    await shot(`${file}-beside`);
    check(`${name}: seen from afar and driven past`, met <= far && beside.near && !beside.wrecked && beside.peak <= BUDGET.calls, `${Math.round(met)} m off at first, peak ${beside.peak} calls`);
  }

  // A challenge, from its card to the road.
  await page.evaluate(() => (qa.hold(false), qa.game.title(0, 'career')));
  await page.click('#cards article .slab');
  await page.waitForFunction(() => qa.game.phase === 'drive' && qa.stage.rig.settled);
  check('a challenge starts from its card, with its task on the display', await page.locator('#goal').isVisible(), await page.textContent('#goal-task'));
  await shot('6-challenge');
  await page.evaluate(() => qa.game.title(0));
  await page.click('#play');
  await dipped();
  await scene(2300, 1, 120, 'close', 1.5);
  for (const clearance of [0.4, 1.0, 0.7]) await page.evaluate(PASS, { clearance });

  // Wreck for real: chase down whatever is ahead and drive into the back of it.
  await page.evaluate(() => {
    const { sim, game } = qa, { traffic, player, track } = sim;
    game.saved.best = null;
    game.driver = (c) => {
      let gap = Infinity, d = player.d;
      for (let i = 0; i < traffic.count; i++) {
        const rel = track.delta(player.s, traffic.s[i]);
        if (rel > 12 && rel < gap) [gap, d] = [rel, traffic.d[i]];
      }
      const drift = Math.max(-5, Math.min(5, (d - player.d) * 1.5));
      Object.assign(c, { steer: Math.max(-1, Math.min(1, (drift - player.lateral) * 0.35)), throttle: 1, brake: 0, boost: true, stabilise: false });
    };
    qa.hold(false);
  });
  const run = await (await page.waitForFunction(() => qa.game.phase === 'wrecked' && {
    best: JSON.parse(localStorage.getItem('nightline90')).best?.score, score: Math.round(qa.sim.scoring.score), early: !document.querySelector('#results.on'),
  }, null, { timeout: 30_000 })).jsonValue();
  check('a crash saves the best run at once, before the results show', run.early && run.best > 500 && run.best === run.score, `best ${run.best}`);
  await page.waitForSelector('#results.on');
  check('the tally shows score, pay and rep', await page.evaluate(() =>
    ['#result-score output', '#result-lines li', '#result-pay output', '#result-rep span'].every(id => document.querySelector(id).textContent.length)));
  await page.waitForTimeout(1500);
  await shot('8-results');

  // The replay of that crash: every camera, half speed, any moment of it, and a photograph of one.
  const reel = () => page.evaluate(() => {
    const { game: { replay, phase }, stage } = qa, { shown, rig, camera, renderer } = stage;
    return { on: replay.active, at: replay.at, length: replay.length, playing: replay.playing, slow: replay.slow, view: replay.view, phase, v: shown.pose.v, s: shown.pose.s, wrecked: shown.wrecked, eye: camera.position.toArray(), photo: rig.photo.active, calls: renderer.info.render.calls };
  });
  const about = (a, b, within = .02) => Math.abs(a - b) < within;
  await page.click('#result-replay');
  await page.waitForFunction(() => qa.game.replay.active && qa.stage.pipeline.fade.value === 1);
  const rolling = await reel();
  check('Watch replay rolls the end of the run', rolling.playing && rolling.length > 6 && rolling.length <= 15 && !rolling.wrecked && rolling.v > 15 && await page.locator('#replay.on').isVisible(), `${rolling.length.toFixed(1)} s`);
  await page.evaluate(() => qa.hold(true));
  const lenses = [];
  for (const view of REPLAYS) {
    await page.click(`#replay-views label:has([value=${view}])`);
    await page.evaluate(() => {
      const { replay } = qa.game;
      replay.seek(replay.length - 5.2);
      replay.play(true);
      qa.step(.5);
    });
    lenses.push(await reel());
    await shot(`15-replay-${view}`);
  }
  check('replay: four cameras look at the same instant', lenses.every((l, i) => l.view === REPLAYS[i] && about(l.at, lenses[0].at) && about(l.s, lenses[0].s) && l.calls <= BUDGET.calls && lenses.every((m, j) => i === j || Math.hypot(...m.eye.map((x, k) => x - l.eye[k])) > .5)),
    `${lenses.map((l) => l.view).join(', ')}, peak ${Math.max(...lenses.map((l) => l.calls))} calls`);
  const second = async () => {
    const from = await reel();
    await page.evaluate(() => qa.step(1));
    return (await reel()).at - from.at;
  };
  await page.keyboard.press('KeyR');
  const full = await second(), top = await reel();
  await page.click('#replay-speed label:has([value=half])');
  const half = await second();
  await page.keyboard.press('KeyH');
  check('replay: half speed is half speed, and Restart goes back to the top', about(full, 1, .04) && about(half, .5, .04) && about(top.at, 1, .04) && !(await reel()).slow, `${full.toFixed(2)} s, then ${half.toFixed(2)} s, in a second`);
  await page.locator('#replay-bar').fill('5');
  await page.evaluate(() => { qa.game.replay.play(false); qa.step(.1); });
  const there = await reel();
  await page.locator('#replay-bar').fill('2');
  await page.keyboard.press('Enter');
  await page.evaluate(() => qa.step(.5));
  await page.locator('#replay-bar').fill('5');
  await page.evaluate(() => { qa.game.replay.play(false); qa.step(.1); });
  const again = await reel();
  check('replay: the bar goes to a moment, and it is the same one each time', about(again.at, 5) && there.at === again.at && there.s === again.s, `${there.at.toFixed(2)} s, then ${again.at.toFixed(2)} s`);
  await page.click('#replay-photo');
  await page.evaluate(() => qa.step(.5));
  const posed = await reel();
  await page.mouse.move(980, 600);
  await page.mouse.down();
  await page.mouse.move(700, 640, { steps: 5 });
  await page.mouse.up();
  await page.locator('#photo-mm').fill('50');
  await page.locator('#photo-ev').fill('0.5');
  await page.evaluate(() => qa.step(.5));
  await shot('15-replay-photo');
  const framed = await reel();
  await page.click('#photo-exit');
  await page.evaluate(() => qa.step(.1));
  const back = await reel();
  check('replay: photo mode opens on the very same instant, and closes on it', posed.photo && posed.at === again.at && framed.s === again.s && Math.hypot(...framed.eye.map((x, k) => x - posed.eye[k])) > 1 && !back.photo && back.on && back.at === again.at && await page.locator('#replay.on').isVisible(), `${again.at.toFixed(2)} s`);
  await page.click('#replay-moments .wreck');
  const jumped = await reel(), crash = await page.evaluate(() => qa.game.replay.notes().find(([e]) => e.kind === 'wreck')[1]);
  await page.click('#replay-hide');
  await page.locator('#replay-bar').waitFor({ state: 'hidden', timeout: 3000 });
  const hidden = !await page.locator('#replay-bar').isVisible();
  await page.keyboard.press('Escape');
  await page.locator('#replay-bar').waitFor({ state: 'visible', timeout: 3000 });
  check('replay: Wreck goes to just before the wreck, and Hide clears the picture until Escape', jumped.playing && about(crash - jumped.at, 1.2, .1) && hidden && await page.locator('#replay-bar').isVisible(), `${jumped.at.toFixed(2)} s of ${crash.toFixed(2)} s`);
  await page.keyboard.press('Escape');
  await page.evaluate(() => qa.step(.4));
  const left = await reel();
  check('replay: Escape goes back to the results', !left.on && left.phase === 'wrecked' && await page.locator('#results.on').isVisible());
  // Deterministic Replay highlights: clock a speed trap, thread a razor-close pass, and wreck, then verify Trap/Razor/Wreck jumps repeat identically.
  const highlights = await page.evaluate(() => {
    const { game, sim, stage } = qa, { traffic, player } = sim;
    qa.hold(true);
    game.restart();
    stage.rig.mode = 'close';
    sim.reset(1120, 1, 74);
    stage.rig.cut(sim);
    game.driver = (c) => Object.assign(c, { steer: 0, throttle: .4, brake: 0, boost: false, stabilise: false });
    for (let i = 0; i < 360 && !sim.scoring.clocked.addams; i++) {
      traffic.count = 0;
      game.frame(1 / 60);
    }
    // Straightaway razor-close pass (< 0.65 m clearance) recorded onto the tape.
    const half = (1.86 + player.tune.width) / 2, laneD = 2.5 * 3.7;
    player.d = laneD - (half + .28);
    player.psi = 0;
    player.slip = 0;
    traffic.count = 1;
    traffic.kind[0] = 0; traffic.length[0] = 4.9; traffic.width[0] = 1.86;
    traffic.s[0] = traffic.prevS[0] = sim.track.wrap(player.s + 14 + (4.9 + player.tune.length) / 2);
    traffic.d[0] = traffic.prevD[0] = laneD;
    traffic.lane[0] = traffic.target[0] = 2; traffic.move[0] = 0;
    traffic.v[0] = traffic.cruise[0] = 30; traffic.ahead[0] = 1; traffic.seed[0] = .19;
    for (let i = 0; i < 45 && !sim.scoring.nearMisses; i++) {
      traffic.count = 1;
      game.frame(1 / 60);
    }
    sim.player.damage = 1;
    for (let i = 0; i < 120 && game.phase !== 'wrecked'; i++) game.frame(1 / 60);
    for (let i = 0; i < 90 && !document.querySelector('#results.on'); i++) game.frame(1 / 60);
    const hasTrapLine = /Speed traps/.test(document.querySelector('#result-lines').textContent);
    game.watch();
    const notes = game.replay.notes();
    const expected = {
      trap: notes.find(([e]) => e.kind === 'trap')?.[1],
      razor: notes.find(([e]) => e.kind === 'near-miss' && e.grade === 'razor')?.[1],
      wreck: notes.find(([e]) => e.kind === 'wreck')?.[1],
    };
    const jumped = {};
    for (const kind of ['trap', 'razor', 'wreck']) {
      const button = document.querySelector(`#replay-moments .${kind}`);
      if (!button) { jumped[kind] = null; continue; }
      button.click();
      game.frame(0);
      const first = [game.replay.at, stage.shown.pose.s, stage.shown.pose.d, stage.shown.pose.v, game.replay.playing];
      game.replay.seek(0);
      game.frame(0);
      button.click();
      game.frame(0);
      const second = [game.replay.at, stage.shown.pose.s, stage.shown.pose.d, stage.shown.pose.v, game.replay.playing];
      jumped[kind] = { same: JSON.stringify(first) === JSON.stringify(second), at: first[0], playing: first[4], target: expected[kind] };
    }
    game.act('pause');
    qa.step(.4);
    return { hasTrapLine, jumped };
  });
  check('replay: Trap, Razor and Wreck highlight jumps are deterministic',
    highlights.hasTrapLine && ['trap', 'razor', 'wreck'].every((k) => highlights.jumped[k]?.same && highlights.jumped[k].playing && about(Math.max(0, highlights.jumped[k].target - 1.2), highlights.jumped[k].at, .1)),
    JSON.stringify(highlights.jumped));
  await page.evaluate(() => qa.hold(false));
  const restarted = await page.evaluate(() => {
    qa.game.driver = null;
    qa.hold(true);
    let ms = 0, frames = 0;
    dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR' }));
    for (; qa.game.phase !== 'drive' && frames < 60; frames++) {
      const t = performance.now();
      qa.game.frame(1 / 60);
      ms = Math.max(ms, performance.now() - t);
    }
    qa.hold(false);
    return { ms, frames, phase: qa.game.phase, v: qa.sim.pose.v, score: qa.sim.scoring.score, menu: !!document.querySelector('.screen.on') };
  });
  check('R drives again within a sixth of a second', restarted.frames <= 10 && restarted.v > 30 && restarted.score < 5 && !restarted.menu && restarted.ms < 100, `${restarted.frames} frames, slowest ${restarted.ms.toFixed(0)} ms`);

  await page.evaluate(() => {
    qa.hold(true);
    qa.game.saved.best = null;
    qa.stage.rig.mode = 'close';
    qa.game.restart();
    qa.game.driver = (c) => Object.assign(c, { throttle: 1, steer: 0, brake: 0, boost: true, stabilise: false });
    qa.step(2.4, 1 / 30);
    qa.game.title(0);
    qa.game.driver = null;
  });
  await page.reload();
  await page.waitForFunction(() => window.qa && document.querySelector('#hub.on'));
  await page.evaluate(() => qa.hold(true));
  await page.evaluate(watchShaders);
  await page.click('#race');
  await page.keyboard.down('KeyS');
  const racing = await page.evaluate(() => {
    qa.step(.3);
    qa.stage.rig.mode = 'far';
    qa.step(1.6, 1 / 30);
    const { game, stage } = qa, saved = JSON.parse(localStorage.getItem('nightline90'));
    return game.phase === 'drive' && stage.hero.ghost[0].visible && saved.best.replay.path.length > 30;
  });
  await page.keyboard.up('KeyS');
  check('a recorded best run returns as a visible ghost after reload', racing);
  await shot('13-ghost');

  // A full lap at speed, fast-forwarded, changing camera on the way.
  await page.evaluate(() => {
    const { stage, sim, game, autopilot } = qa;
    qa.hold(true);
    game.title(0);
    game.play(0);
    game.restart();
    stage.manual = 4;
    stage.resize(innerWidth, innerHeight, 1);
    sim.reset(0, 2, 60);
    game.driver = (c) => autopilot(sim, 78, c);
    window.soak = { metres: 0, wrecks: 0, calls: 0, seconds: 0, districts: new Set(), programs: stage.renderer.info.programs.length };
  });
  let soak;
  do {
    soak = await page.evaluate((modes) => {
      const STEP = 1 / 20;
      const { stage, sim, game } = qa, s = window.soak;
      for (let i = 0; i < 100; i++) {
        const from = sim.pose.s;
        stage.rig.mode = modes[Math.floor(s.seconds / 8) % 4];
        game.frame(STEP);
        s.metres += sim.track.delta(from, sim.pose.s);
        s.seconds += STEP;
        s.calls = Math.max(s.calls, stage.renderer.info.render.calls);
        s.districts.add(document.querySelector('#district').dataset.district);
        if (sim.wrecked) {
          s.wrecks++;
          const at = sim.pose.s;
          game.restart();
          sim.reset(at, 2, 60);
        }
      }
      return { ...s, districts: [...s.districts].filter(Boolean), every: qa.districts, length: sim.track.length, now: stage.renderer.info.programs.length, textures: stage.renderer.info.memory.textures, geometries: stage.renderer.info.memory.geometries };
    }, MODES);
  } while (soak.metres < soak.length * 1.02 && soak.seconds < 1200);
  check('soak: a whole loop through every district', !soak.wrecks && soak.metres > soak.length && soak.districts.length === soak.every, `${(soak.metres / 1000).toFixed(1)} km in ${soak.seconds.toFixed(0)} s of game time, ${soak.wrecks} wrecks`);
  check('soak: draw calls within budget everywhere', soak.calls <= BUDGET.calls, `peak ${soak.calls}`);
  const compiled = await page.evaluate(() => window.compiles + window.links);
  check('ghost and soak: shader programs unchanged', !compiled && soak.now === soak.programs, `${soak.now} programs, ${compiled} compiles or links`);
  const gl = await page.evaluate(() => qa.stage.renderer.getContext().getError());
  check('desktop run: no page or graphics problems', gl === 0 && problems.length === 0, problems.slice(0, 5).join(' | '));
  receipts[engine + 'Soak'] = soak;

  await page.evaluate(() => (qa.hold(false), qa.stage.renderer.getContext().getExtension('WEBGL_lose_context').loseContext()));
  await page.waitForSelector('#failure.on');
  const stopped = await page.evaluate(() => qa.sim.time);
  for (const key of ['Escape', 'KeyR']) await page.keyboard.press(key);
  await page.waitForTimeout(300);
  const lost = await page.evaluate(() => ({ time: qa.sim.time, message: !!document.querySelector('#failure.on'), sound: qa.game.mixer.running }));
  check('a lost graphics context stops the game behind its message', lost.time === stopped && lost.message && !lost.sound);
}

/** The same game on a phone: tap to start, drive with two thumbs. One sound is withheld to prove the stand-in works. */
async function phone({ page, problems }) {
  await page.waitForTimeout(1600);
  await page.screenshot({ path: join(out, '7-phone-hub.png') });
  for (const screen of ['career', 'garage', 'radio']) {
    await page.tap(`[data-go=${screen}]`);
    await page.waitForTimeout(1700);
    await page.screenshot({ path: join(out, `7-phone-${screen}.png`) });
    await page.tap(`#${screen} .back`);
  }
  await page.tap('#play');
  await page.waitForFunction(() => qa.stage.rig.settled, null, { timeout: 8000 });
  // The moving title can hand over in the middle of a lane change or behind a truck.
  // Use the normal restart gap to measure steering from a straight heading.
  const ran = await page.evaluate(() => qa.sim.recording.ticks);
  await page.tap('#touch-pause');
  await page.tap('#pause [data-restart]');
  await page.waitForFunction((ran) => qa.sim.recording.ticks < ran, ran);
  const pad = await page.locator('#steer-pad').boundingBox(), from = await page.evaluate(() => qa.sim.player.d);
  const x = pad.x + pad.width / 2, y = pad.y + pad.height / 2;
  const foot = await page.locator('#touch-gas').boundingBox(), gas = { x: foot.x + foot.width / 2, y: foot.y + foot.height / 2, id: 2 };
  const touch = await page.context().newCDPSession(page);
  const throttle = () => page.evaluate(() => qa.sim.player.throttle);
  const steeringAt = await page.evaluate(() => qa.sim.time);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 40, y, id: 1 }] });
  await page.waitForFunction((start) => qa.sim.time - start >= .45, steeringAt, { timeout: 5000 });
  const steered = await page.evaluate(() => qa.sim.player.d), pull = [await throttle()];
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + 40, y, id: 1 }, gas] });
  await page.waitForFunction(() => qa.sim.player.throttle === 1, null, { timeout: 3000 });
  pull.push(await throttle());
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForFunction(() => qa.sim.player.throttle === 0, null, { timeout: 3000 });
  pull.push(await throttle());
  check('phone: one thumb steers and the car pulls only while the other holds the gas', steered > from + 0.1 && pull.join() === '0,1,0', `${(steered - from).toFixed(2)} m right, throttle ${pull.join(', ')}`);
  await page.waitForFunction((LOOPS) => qa.game.mixer.loops.size >= LOOPS, LOOPS, { timeout: 15_000 });
  const missing = await page.evaluate(() => qa.game.mixer.missing);
  check('phone: a missing sound is synthesised instead', missing.length === 1 && missing[0] === 'wiper', missing.join());
  await page.evaluate(() => {
    const { game, stage, sim, autopilot } = qa;
    qa.hold(true);
    stage.rig.mode = 'close';
    sim.reset(1560, 2, 55);
    stage.rig.cut(sim);
    game.driver = (c) => autopilot(sim, 58, c);
    qa.step(2.2);
  });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(out, '7-phone-drive.png') });
  const pedal = async id => {
    const box = await page.locator('#touch-' + id).boundingBox();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
    const state = await page.evaluate(() => {
      qa.step(.1);
      return { brake: qa.sim.player.braking, boost: qa.sim.player.boosting, flash: qa.stage.hero.beams };
    });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    return state[id];
  };
  await page.evaluate(() => { qa.game.driver = null; });
  const pedals = [await pedal('brake'), await pedal('boost'), await pedal('flash')];
  const camera = await page.evaluate(() => qa.stage.rig.mode);
  await page.tap('#touch-camera');
  await page.tap('#touch-pause');
  check('phone: brake, boost, flash, camera and pause', pedals.every(Boolean) &&
    await page.evaluate(previous => qa.game.paused && qa.stage.rig.mode !== previous, camera), pedals.join(', '));
  await page.tap('#pause [data-title]');
  await page.evaluate(() => qa.step(.3));
  await page.tap('#play');
  await page.evaluate(() => {
    qa.hold(true);
    qa.step(1);
    qa.sim.player.damage = 1;
    qa.step(3);
  });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(out, '7-phone-results.png') });
  check('phone: no page problems', problems.length === 0, problems.slice(0, 5).join(' | '));
}

const started = performance.now();
await build({ logLevel: 'warn' });
const distMb = size('dist') / 1e6;
check(`dist within ${BUDGET.distMb} MB`, distMb <= BUDGET.distMb, `${distMb.toFixed(1)} MB`);
receipts.distMb = ms(distMb);
const server = await preview({ preview: { port: 4390 }, logLevel: 'warn' });
const url = server.resolvedUrls.local[0];
try {
  const sizes = [['1080p', 1920, 1080]];
  if (!process.env.VERIFY_1080_ONLY) sizes.push(['4K', 3840, 2160]);
  await withSlot(() => measure(url, sizes));
  if (ENGINES.includes('webkit')) await withSlot(() => measureWebKit(url));
  // Nothing past here is timed, so the rest share the machine.
  const run = (test, options) => withSlot(async () => {
    const game = await openGame(url, options);
    try { await test(game, options.engine); } finally { await game.browser.close(); }
  });
  const desktop = ENGINES.map(engine => run(play, { engine, width: 1920, height: 1080, scale: 2, prepare: page => page.addInitScript(SEED) }));
  const mobile = run(phone, { width: 390, height: 844, scale: 2, touch: true, prepare: async (page) => {
    await page.addInitScript(SEED);
    await page.route('**/audio/wiper.mp3', (r) => r.fulfill({ status: 204 }));
  } });
  const results = await Promise.allSettled([...desktop, mobile]);
  for (const result of results) if (result.status === 'rejected') check('the run completed', false, result.reason.message);
} catch (error) {
  check('the run completed', false, error.message);
} finally {
  await closeGames();
  await server.close();
}
writeFileSync(join(out, 'receipts.json'), JSON.stringify(receipts, null, 2));
console.log(`\n${receipts.checks.length - receipts.failures.length} of ${receipts.checks.length} checks passed in ${((performance.now() - started) / 1000).toFixed(0)} s`);
process.exit(receipts.failures.length ? 1 : 0);
