/** Run with node tests/ui.mjs after building. Exercise the shipped controls in both engines. */
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { closeGames, openGame } from '../scripts/browser.mjs';
import { withSlot } from '../scripts/gate.mjs';

async function checkUI(url, engine) {
  const { browser, page, problems } = await openGame(url, { engine, width: 390, height: 844, touch: true, scale: 2 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('#title.on');
  await page.evaluate(() => qa.hold(true));

  const fits = async (selector) => {
    const boxes = await page.locator(selector).evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
    const { width, height } = page.viewportSize();
    assert.ok(boxes.length);
    for (const box of boxes) {
      assert.ok(box.width && box.height && box.left >= 0 && box.top >= 0 && box.right <= width && box.bottom <= height,
        `${selector} outside ${width}×${height}: ${JSON.stringify(box)}`);
    }
  };
  const tap = (selector) => page.tap(selector);
  const key = (name) => page.keyboard.press(name);
  const shown = async (selector) => assert.ok(await page.isVisible(selector), selector);

  const redZone = () => page.locator('.ticks path[stroke="var(--ruby)"]').count();
  const fastback = await redZone();
  await tap('#cars label:last-child');
  assert.equal(await page.textContent('#model-name'), 'Wangan Midwest Interceptor');
  assert.ok(await redZone() > fastback, 'The Interceptor reaches its red sector sooner');
  await fits('#model-name, #cars label');
  await tap('#cars label:first-child');
  assert.equal(await redZone(), fastback);

  await tap('#title [data-open=controls]');
  await shown('#controls .touch-help');
  await tap('#controls [value=pad]');
  await shown('#controls .gamepad');
  await tap('#controls [value=keys]');
  await shown('#controls .keyboard');
  await key('Escape');
  await shown('#title');
  await tap('#title [data-open=settings]');
  await page.focus('#units input:checked');
  await key('ArrowRight');
  await page.focus('[name=volume]');
  await key('ArrowLeft');
  await tap('#paints label:last-child');
  await tap('#accents label:nth-child(2)');
  await key('Escape');
  assert.match(await page.textContent('#specs'), /km\/h/);
  const choices = await page.evaluate(() => {
    const { volume, paint, accent, metric } = JSON.parse(localStorage.getItem('nightline90'));
    return { volume, paint, accent, metric };
  });
  assert.deepEqual(choices, { volume: .79, paint: 'pearl', accent: 'cyan', metric: true });

  for (const [width, height] of [[390, 844], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await fits('#cars label, #specs, #play, #race');
    if (width > height) {
      await fits('#cars label span');
      assert.equal(await page.innerText('#cars label:last-child span'), 'Wangan Midwest Interceptor');
    }
    await tap('#route label:last-child');
    await fits('#route label:last-child');
    await page.focus('#route input:checked');
    await key('ArrowLeft');
    await tap('#play');
    await page.evaluate(() => qa.step(.1));
    assert.equal(await page.textContent('#district-name'), 'Lake Shore Drive');
    assert.equal(await page.textContent('#unit'), 'km/h');
    await fits('#touch button, .corner button, #steer-pad, .drive');
    const pad = await page.locator('#steer-pad').boundingBox();
    const x = pad.x + pad.width / 2, y = pad.y + pad.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y);
    await page.evaluate(() => qa.step(.2));
    assert.ok(await page.evaluate(() => qa.sim.player.steer > 0 && qa.sim.player.throttle > 0));
    await page.mouse.up();
    const roll = await page.evaluate(() => {
      qa.sim.reset(25500, 2, 49);
      qa.stage.rig.cut(qa.sim);
      qa.step(.1);
      // World vertical component of the camera's horizontal axis.
      return qa.stage.camera.matrixWorld.elements[1];
    });
    assert.ok(Math.abs(roll) < .001, 'The lake horizon stays level through the Oak Street bend');
    await page.evaluate(() => {
      qa.sim.reset(15080, 4, 49);
      qa.stage.rig.cut(qa.sim);
      qa.step(.1);
    });
    await shown('#fork');
    assert.match(await page.textContent('#fork-distance'), /^\d+ m$/);
    assert.equal(await page.textContent('#gear'), String(await page.evaluate(() => qa.sim.player.gear)));
    await fits('#fork .sign, #fork-distance');
    assert.equal(await page.isVisible('#district'), false, 'The fork gets the full sign area');
    await tap('#touch-camera');
    await tap('#touch-photo');
    await fits('#photo input, #photo button');
    await tap('#photo-mm');
    await tap('#photo-ev');
    const frozen = await page.evaluate(() => qa.stage.rig.photo.rainTime);
    await tap('#photo-freeze');
    await page.evaluate(() => qa.step(.2));
    const moving = await page.evaluate(() => qa.stage.rig.photo.rainTime);
    assert.ok(moving > frozen);
    await tap('#photo-freeze');
    await page.evaluate(() => qa.step(.2));
    assert.equal(await page.evaluate(() => qa.stage.rig.photo.rainTime), moving);
    await tap('#photo-grid');
    await shown('#thirds');
    await tap('#photo-hide');
    assert.equal(await page.isVisible('#thirds'), false);
    await tap('#view');
    await shown('#thirds');
    await tap('#photo-grid');
    assert.equal(await page.isVisible('#thirds'), false);
    await tap('#photo-exit');
    await tap('#touch-pause');
    await tap('#pause [data-open=settings]');
    await fits('#settings [data-back]');
    await key('Escape');
    await shown('#pause');
    await tap('#pause [data-title]');
  }

  await tap('#play');
  await page.evaluate(() => {
    qa.step(.5);
    qa.sim.player.damage = 1;
    qa.step(1.3);
  });
  await fits('#results .stats, #results button');
  await tap('#result-race');
  assert.equal(await page.evaluate(() => qa.game.phase === 'drive' && !!qa.stage.hero.replay), true);
  assert.deepEqual(problems, []);
  await browser.close();
  console.log(engine, 'passed showroom, settings, touch, photo, pause, results and ghost');
}

const server = await preview({ logLevel: 'warn' });
try {
  for (const engine of ['chromium', 'webkit']) await withSlot(() => checkUI(server.resolvedUrls.local[0], engine));
} finally {
  await closeGames();
  await server.close();
}
