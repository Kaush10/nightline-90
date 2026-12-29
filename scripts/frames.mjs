/** Compare production builds. Run with node scripts/frames.mjs dist-a dist-b > frames.jsonl */
import { loadavg } from 'node:os';
import { preview } from 'vite';
import { closeGames, openGame, watchShaders } from './browser.mjs';
import { withSlot } from './gate.mjs';

const runs = Number(process.env.RUNS ?? 6);
if (!Number.isSafeInteger(runs) || runs < 1) throw Error('RUNS must be a positive integer');

const displays = {
  '1080p': { width: 1920, height: 1080 },
  '4K': { width: 3840, height: 2160 },
  tablet: { engine: 'webkit', touch: true, width: 1194, height: 834, scale: 2 },
  phone: { engine: 'webkit', touch: true, width: 844, height: 390, scale: 3 },
};

async function drive({ sync, width, height }) {
  const { stage, game, sim, autopilot } = qa, { renderer } = stage, gl = renderer.getContext();
  game.saved.quality = stage.manual = 0;
  dispatchEvent(new Event('resize'));
  game.driver = c => autopilot(sim, 72, c);
  if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) throw Error('Unexpected drawing buffer');
  const source = [stage.pipeline.width, stage.pipeline.height], pixel = new Uint8Array(4);
  const shots = [], gaps = [], calls = [], triangles = [];
  let metres = 0;
  for (const [s, mode] of [[17300, 'cockpit'], [24600, 'far'], [39000, 'close']]) {
    stage.rig.mode = mode;
    sim.traffic.crowd = s === 39000 ? 1.3 : 1;
    sim.reset(s, 2, 62, 1);
    stage.rig.cut(sim);
    let from, last = sync ? 0 : await new Promise(requestAnimationFrame);
    for (let i = -60; i < 180; i++) {
      if (i === 0) from = sim.pose.s;
      const t = sync ? performance.now() : last;
      game.frame(1 / 120);
      if (sync) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      last = sync ? performance.now() : await new Promise(requestAnimationFrame);
      if (i >= 0) {
        gaps.push(last - t);
        calls.push(renderer.info.render.calls);
        triangles.push(renderer.info.render.triangles);
      }
    }
    const moved = sim.track.delta(from, sim.pose.s);
    if (game.phase !== 'drive' || game.paused || !sim.traffic.count || !(moved > 0)) throw Error('Drive interrupted');
    metres += moved;
    // Presentation clears the buffer. Capture the next moving frame before it presents.
    game.frame(1 / 120);
    const rgba = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    if (!rgba.some((v, i) => i % 4 !== 3 && v > 80)) throw Error('Empty image');
    shots.push([...new Uint8Array(await crypto.subtle.digest('SHA-256', rgba))].map(v => v.toString(16).padStart(2, '0')).join(''));
  }
  if (Math.min(...calls) <= 0 || gl.getError() || gl.isContextLost()) throw Error('Frame failed');
  gaps.sort((a, b) => a - b);
  const q = p => +gaps[Math.floor(gaps.length * p)].toFixed(3);
  return { width, height, source, frames: gaps.length, metres: Math.round(metres), p50: q(.5), p95: q(.95), p99: q(.99),
    calls: Math.max(...calls), triangles: Math.round(triangles.reduce((a, b) => a + b) / gaps.length), shots, compiles, links };
}

// Count calls separately so the instrumentation cannot affect frame times.
function transfers() {
  const { game, stage } = qa, gl = stage.renderer.getContext();
  let bytes = 0, writes = 0, binds = 0, switches = 0;
  const { bufferSubData, bindTexture, useProgram } = gl;
  gl.bufferSubData = (target, offset, src, start = 0, length) => {
    bytes += length ? length * src.BYTES_PER_ELEMENT : src.byteLength - start * src.BYTES_PER_ELEMENT;
    writes++;
    bufferSubData.call(gl, target, offset, src, start, length);
  };
  gl.bindTexture = (...args) => { binds++; bindTexture.call(gl, ...args); };
  gl.useProgram = program => { switches++; useProgram.call(gl, program); };
  for (let i = 0; i < 120; i++) game.frame(1 / 120);
  Object.assign(gl, { bufferSubData, bindTexture, useProgram });
  if (gl.getError() || !writes || game.paused) throw Error('No uploads or GL error');
  return { bytes: Math.round(bytes / 120), writes, binds, switches };
}

async function compare(servers, display) {
  const options = displays[display], { width, height, scale = 1, engine } = options;
  const games = [];
  for (const { build, server } of servers) {
    const game = await openGame(server.resolvedUrls.local[0], { ...options, held: true, uncapped: true });
    await game.page.click('#play');
    await game.page.waitForFunction(() => typeof AudioContext === 'undefined' || qa.game.mixer.loops.size >= 8);
    await game.page.evaluate(watchShaders);
    games.push({ build, ...game });
  }
  for (let run = 1; run <= runs; run++) {
    let reference;
    for (const { build, browser, page, problems } of games) {
      const load1m = loadavg()[0];
      const frame = await page.evaluate(drive, { sync: engine === 'webkit', width: width * scale, height: height * scale });
      const traffic = await page.evaluate(transfers);
      if (problems.length) throw Error(problems.join('\n'));
      reference ??= frame.shots;
      const differences = frame.shots.filter((hash, i) => hash !== reference[i]).length;
      console.log(JSON.stringify({ display, run, build, engine: browser.version(), load1m, ...frame, ...traffic, differences, errors: problems.length }));
      if (differences || frame.compiles || frame.links) process.exitCode = 1;
    }
    // Give each build a turn going first on a warm GPU.
    games.push(games.shift());
  }
  await closeGames();
}

const servers = [];
try {
  for (const outDir of process.argv.slice(2)) {
    const server = await preview({ build: { outDir }, logLevel: 'error' });
    servers.push({ build: outDir, server });
  }
  if (!servers.length) throw Error('Pass the directories containing the production builds');
  for (const display of process.env.DISPLAYS?.split(',') ?? Object.keys(displays)) {
    await withSlot(() => compare(servers, display));
  }
} finally {
  await closeGames();
  for (const { server } of servers) await server.close();
}
