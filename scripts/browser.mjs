/** Headless Chromium on the real GPU, one slot of the shared gate, and a page that reports every problem it hits. */
import { chromium } from 'playwright';

const FLAGS = ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu', '--mute-audio', '--autoplay-policy=no-user-gesture-required'];

export async function openGame(url, { width = 1920, height = 1080, scale = 1, touch = false, uncapped = false, query = 'qa', prepare = async () => {} } = {}) {
  const browser = await chromium.launch({
    channel: 'chromium', headless: true, args: uncapped ? [...FLAGS, '--disable-gpu-vsync', '--disable-frame-rate-limit'] : FLAGS,
  });
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, hasTouch: touch, isMobile: touch });
  const page = await context.newPage(), problems = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`console ${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`page: ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`request: ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => {
    if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`);
  });
  await prepare(page);
  await page.goto(`${url}?${query}`);
  await page.waitForFunction(() => window.qa || document.querySelector('#failure.on'), null, { timeout: 60_000 });
  return { browser, page, problems };
}
