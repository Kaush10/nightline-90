/** Headless, silent browsers on the real GPU, and a page that reports every problem it hits. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { chromium, webkit } from 'playwright';
import { withSlot } from './gate.mjs';
import { connect } from './cloud.mjs';

/** VERIFY_ENGINES=chromium leaves out WebKit, on a machine whose copy of it cannot play sound. */
export const ENGINES = (process.env.VERIFY_ENGINES ?? 'chromium,webkit').split(',');
const groups = new AsyncLocalStorage(), shared = new Set();

export async function closeGames() {
  for (const browser of groups.getStore() ?? shared) await browser.close();
}

export function withBrowserSlot(run) {
  return withSlot(() => groups.run(new Set(), async () => {
    try { return await run(); } finally { await closeGames(); }
  }));
}

const FLAGS = ['--ignore-gpu-blocklist', '--enable-gpu', '--mute-audio', '--autoplay-policy=no-user-gesture-required'];

if (process.platform === 'win32') FLAGS.push('--use-angle=d3d11');
if (process.platform === 'darwin') FLAGS.push('--use-angle=metal');

/** WebKit has no flag to mute it, so its sound stops one step short of the speakers. The whole mix still runs. */
function hush() {
  if (typeof AudioContext === 'undefined') return;
  const speakers = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'destination').get, ends = new WeakMap();
  Object.defineProperty(AudioContext.prototype, 'destination', { get() {
    if (!ends.has(this)) {
      const end = new GainNode(this, { gain: 0 });
      end.connect(speakers.call(this));
      ends.set(this, end);
    }
    return ends.get(this);
  } });
}

export async function openGame(url, { engine = 'chromium', width = 1920, height = 1080, scale = 1, touch = false, uncapped = false, held = false, api, prepare = async () => {} } = {}) {
  const browser = engine === 'webkit' ? await webkit.launch() : await chromium.launch({
    channel: 'chromium', executablePath: process.env.CHROMIUM_EXECUTABLE_PATH, headless: true,
    args: uncapped ? [...FLAGS, '--disable-gpu-vsync', '--disable-frame-rate-limit'] : FLAGS,
  });
  const browsers = groups.getStore() ?? shared;
  browsers.add(browser);
  browser.on('disconnected', () => browsers.delete(browser));
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, hasTouch: touch, isMobile: touch });
  const page = await context.newPage(), problems = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`console ${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`page: ${e.message}`));
  page.on('requestfailed', (r) => {
    const { errorText } = r.failure();
    // Skipping a radio track or switching garage cards cancels downloads still in flight.
    if ((r.url().includes('/audio/radio/') || r.url().includes('/cars/')) && ['net::ERR_ABORTED', 'cancelled'].includes(errorText)) return;
    problems.push(`request: ${r.url()} ${errorText}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`);
  });
  if (engine === 'webkit') await page.addInitScript(hush);
  await connect(page, api);
  await prepare(page);
  await page.goto(`${url}?qa${held ? "=held" : ""}`);
  await page.waitForFunction(() => window.qa || document.querySelector('#failure.on'), null, { timeout: 60_000 });
  return { browser, page, problems };
}

/** Install after the initial warm-up. Count shader compilation even when a program never links. */
export function watchShaders() {
  const gl = qa.stage.renderer.getContext();
  const compile = gl.compileShader.bind(gl), link = gl.linkProgram.bind(gl);
  window.compiles = window.links = 0;
  gl.compileShader = (shader) => (window.compiles++, compile(shader));
  gl.linkProgram = (program) => (window.links++, link(program));
}
