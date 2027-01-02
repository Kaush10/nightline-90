/** Two uninterrupted laps at Ultra. Each rendered frame advances twelve fixed physics ticks. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build, preview } from 'vite';
import { closeGames, openGame, watchShaders } from './browser.mjs';
import { withSlot } from './gate.mjs';

const folder = process.argv[2] ?? '.audit/endurance';
const engines = ['chromium', 'webkit'];
const selected = process.argv[3];
if (selected && !engines.includes(selected)) throw Error('Choose chromium or webkit');
mkdirSync(folder, { recursive: true });

async function start() {
  const { game, stage, sim, autopilot } = qa;
  await Promise.all(qa.cars.map((id) => stage.cars.load(id)));
  game.saved.quality = stage.manual = 0;
  dispatchEvent(new Event('resize'));
  sim.reset(0, 2, 60);
  sim.duel.invite('locals');
  stage.rig.cut(sim);
  game.driver = c => autopilot(sim, 78, c);
  const renderer = stage.renderer;
  window.run = {
    metres: 0, frames: 0, calls: 0, cycles: 0, switches: 0, cuts: 0, old: [], raced: new Set(),
    districts: [new Set(), new Set()], pixel: new Uint8Array(4),
    programs: renderer.info.programs.length, geometry: renderer.info.memory.geometries,
    cars: qa.cars, cameras: ['close', 'far', 'cockpit', 'hood'],
  };
}

/** Chromium presents uncapped. WebKit caps callbacks, so finish each frame with a pixel read. */
function drive({ sync, count, width, height }) {
  const { sim, stage, game } = qa, { renderer } = stage, gl = renderer.getContext();
  if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) throw Error('Drawing buffer size mismatch');
  const gaps = new Float32Array(count), district = document.querySelector('#district');
  let i = 0, last;
  function frame() {
    const from = sim.pose.s, phase = sim.storm.phase;
    if (run.frames % 600 === 0) game.dress({ ...stage.style, car: run.cars[run.switches++ % run.cars.length], glow: 'spectrum' });
    if (run.frames % 80 === 0) stage.rig.mode = run.cameras[run.cuts++ % run.cameras.length];
    game.frame(.1);
    if (sync) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, run.pixel);
    if (sim.wrecked || game.paused || !sim.traffic.count || !renderer.info.render.calls) throw Error('Drive interrupted at ' + from);
    run.districts[Math.floor(run.metres / sim.track.length)].add(district.dataset.district);
    run.metres += sim.track.delta(from, sim.pose.s);
    run.frames++;
    run.calls = Math.max(run.calls, renderer.info.render.calls);
    if (sim.storm.phase < phase) run.cycles++;
    if (sim.duel.phase === 'race') run.raced.add(sim.duel.rival);
  }
  const done = () => i >= count || run.metres >= sim.track.length * 2;
  const sample = () => ({
    metres: run.metres, length: sim.track.length, frames: run.frames, calls: run.calls,
    cycles: run.cycles, cuts: run.cuts, switches: run.switches, cars: run.cars.length, rivals: run.raced.size, districts: run.districts.map(set => [...set]),
    error: gl.getError(), compiles, links, ...renderer.info.memory, programs: renderer.info.programs.length,
    times: [...gaps.subarray(0, i)],
  });
  if (sync) {
    while (!done()) {
      const t = performance.now();
      frame();
      gaps[i++] = performance.now() - t;
    }
    return sample();
  }
  return new Promise((resolve, reject) => {
    function tick(now) {
      if (last !== undefined) gaps[i++] = now - last;
      if (done()) return resolve(sample());
      last = now;
      try { frame(); } catch (error) { return reject(error); }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
}

function timing(gaps) {
  const frames1080 = gaps.length;
  const fps = 1000 * frames1080 / gaps.reduce((a, b) => a + b);
  gaps.sort((a, b) => a - b);
  return { frames1080, fps, p95: gaps[Math.floor(frames1080 * .95)], p99: gaps[Math.floor(frames1080 * .99)] };
}

async function endurance(url, engine) {
  const sync = engine === 'webkit';
  const { browser, page, problems } = await openGame(url, { engine, uncapped: true, held: true });
  await page.click('#play');
  await page.waitForFunction(() => qa.game.mixer.loops.size >= 8);
  await page.evaluate(start);
  await page.evaluate(watchShaders);
  const cdp = sync ? null : await page.context().newCDPSession(page);
  const times = [], samples = [];
  let measured = 0;
  const inspect = async () => {
    // Draw the windscreen's passes before taking the census, even in a chase segment.
    const textures = await page.evaluate(() => {
      const { stage } = qa, previous = stage.rig.mode;
      stage.rig.mode = 'cockpit';
      stage.update(0);
      stage.render();
      stage.rig.mode = previous;
      return stage.renderer.info.memory.textures;
    });
    await page.requestGC();
    const heap = cdp && await cdp.send('Runtime.getHeapUsage');
    const retained = await page.evaluate(() => run.old.filter(ref => ref.deref()).length);
    const interval = timing(times.slice(measured));
    measured = times.length;
    return { textures, heapBytes: heap?.usedSize ?? null, retained, interval };
  };
  const initial = await page.evaluate(() => ({ programs: run.programs, geometries: run.geometry, districts: qa.districts }));
  const step = async (count, width = 1920, height = 1080) => {
    const { times: gaps, ...state } = await page.evaluate(drive, { sync, count, width, height });
    if (width === 1920) times.push(...gaps);
    if (state.error) throw Error('WebGL error ' + state.error);
    return state;
  };
  const resize = async (width, height) => {
    await page.evaluate(() => {
      const { world } = qa.stage.pipeline;
      run.old.push(new WeakRef(world), new WeakRef(world.depthTexture));
    });
    await page.setViewportSize({ width, height });
    await page.waitForFunction(w => qa.stage.renderer.getContext().drawingBufferWidth === w, width);
  };
  let state, next = 0;
  do {
    state = await step(240);
    if (state.metres >= next && state.metres < state.length * 1.95) {
      await resize(390, 844);
      await step(24, 390, 844);
      await resize(1920, 1080);
      state = await step(40);
      samples.push({ ...state, ...await inspect() });
      const { heapBytes, retained, interval } = samples.at(-1);
      console.log(engine, Math.round(state.metres), 'm, p95', interval.p95, 'ms, heap', heapBytes, 'retained targets', retained);
      next += state.length / 4;
    }
  } while (state.metres < state.length * 2 && state.frames < 30000);
  samples.push({ ...state, ...await inspect() });
  const totals = timing(times);
  const stable = samples.every(s => !s.compiles && !s.links && s.programs === initial.programs &&
    s.geometries === initial.geometries && s.textures === samples[0].textures && !s.retained);
  // Allow the first quarter for caches to warm. Keep the first census in the report.
  const growth = cdp ? samples.at(-1).heapBytes - samples[1].heapBytes : null;
  const ok = stable && (growth === null || growth < 1024 ** 2) && state.calls <= 86 && state.rivals >= 4 && state.metres >= state.length * 2 &&
    state.districts.every(d => d.length === initial.districts) && state.cycles >= 2 && state.switches >= state.cars && state.cuts >= 4 &&
    totals.fps >= 120 && totals.p95 <= 8.33 && !problems.length;
  const result = { engine, ok, ...totals, stable, growth, initial, samples, problems };
  writeFileSync(join(folder, engine + '.json'), JSON.stringify(result, null, 2));
  console.log({ engine, ok, ...totals, stable, growth, ...state, problems });
  await browser.close();
  if (!ok) process.exitCode = 1;
}

await build({ logLevel: 'warn' });
const server = await preview({ logLevel: 'warn' });
try {
  for (const engine of selected ? [selected] : engines) await withSlot(() => endurance(server.resolvedUrls.local[0], engine));
} finally {
  await closeGames();
  await server.close();
}
