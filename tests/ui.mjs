/** Run with node tests/ui.mjs after building. Exercise the shipped controls in both engines. */
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { closeGames, openGame } from '../scripts/browser.mjs';
import { withSlot } from '../scripts/gate.mjs';

/** A driver a few runs in: money to spend, level 6, nothing bought and no stars. */
const seed = () => {
  localStorage.nightline90 ??= JSON.stringify({ career: { credits: 3400, rep: 9000, owned: [], stages: {}, stars: {} } });
};

/** In the page: show each car in the garage and report any corner of it that the panel covers or the screen cuts off. */
const clearOfPanel = () => {
  const { stage, step, cars } = qa, panel = document.querySelector('#garage .panel').getBoundingClientRect(), lost = [];
  for (const id of cars) {
    document.querySelector(`[data-ware=${id}]`).click();
    step(1.6, 1 / 30);
    const { length, width } = qa.sim.player.tune, { position, right, fwd, up } = stage.hero.body;
    for (const [side, end] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const point = position.clone().addScaledVector(right, side * width / 2).addScaledVector(fwd, end * length / 2).addScaledVector(up, .3).project(stage.camera);
      const x = (point.x + 1) / 2 * innerWidth, y = (1 - point.y) / 2 * innerHeight;
      if (x < 0 || x > innerWidth || y < 0 || (x > panel.left && x < panel.right && y > panel.top && y < panel.bottom)) lost.push(`${id} at ${x.toFixed()}, ${y.toFixed()}`);
    }
  }
  document.querySelector('[data-ware=halsted]').click();
  return lost;
};

async function checkUI(url, engine) {
  const { browser, page, problems } = await openGame(url, { engine, width: 390, height: 844, touch: true, scale: 2, prepare: (page) => page.addInitScript(seed) });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('#hub.on');
  await page.evaluate(() => qa.hold(true));

  const fits = async (selector) => {
    const boxes = await page.locator(selector).evaluateAll(nodes => nodes.filter(node => node.getClientRects().length).map(node => node.getBoundingClientRect().toJSON()));
    const { width, height } = page.viewportSize();
    assert.ok(boxes.length, selector);
    for (const box of boxes) {
      assert.ok(box.width && box.height && box.left >= 0 && box.top >= 0 && box.right <= width && box.bottom <= height,
        `${selector} outside ${width}×${height}: ${JSON.stringify(box)}`);
    }
  };
  /** Nothing a thumb or an eye goes for sits on top of anything else. */
  const apart = async (selector) => {
    const clash = await page.locator(selector).evaluateAll(nodes => {
      const seen = nodes.filter(node => node.getClientRects().length).map(node => [node.id || node.className, node.getBoundingClientRect()]);
      return seen.flatMap(([a, p], i) => seen.slice(i + 1).filter(([, q]) => p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom).map(([b]) => `${a} on ${b}`));
    });
    assert.deepEqual(clash, [], `Overlap at ${page.viewportSize().width}×${page.viewportSize().height}`);
  };
  const tap = (selector) => page.tap(selector);
  const key = (name) => page.keyboard.press(name);
  const text = (selector) => page.textContent(selector);
  const shown = async (selector) => assert.ok(await page.isVisible(selector), selector);
  /** Changes of scene happen behind a short dip to black. */
  const dip = () => page.evaluate(() => qa.step(.3));
  const saved = () => page.evaluate(() => JSON.parse(localStorage.nightline90));

  // Garage: trying on is free, buying is not, and what is out of reach says so.
  await fits('#hub button, #hub .wallet');
  assert.match(await text('#hub .wallet'), /6.*3,400/);
  await tap('[data-go=garage]');
  await shown('#garage');
  await fits('#shelves button, #deal, #specs');
  assert.equal(await page.locator('#shelf [data-ware]').count(), 12);
  await tap('[data-ware=zephyr]');
  assert.equal(await page.evaluate(() => qa.stage.style.car), 'zephyr', 'A locked car can still be looked at');
  assert.match(await text('#deal'), /Opens at level 15/);
  assert.ok(await page.isDisabled('#deal'));
  await tap('[data-ware=kspec]');
  assert.match(await text('#deal'), /2,600 credits short/);
  await tap('[data-ware=halsted]');
  await tap('#deal');
  assert.match(await text('#garage .wallet'), /900/);
  assert.equal((await saved()).car, 'halsted');
  await tap('[data-tab=parts]');
  const loss = () => page.evaluate(() => qa.sim.player.tune.wetLoss), stock = await loss();
  await tap('#shelf [data-ware=tyres]');
  assert.ok(await loss() < stock, 'New tyres are on the car at once');
  await tap('[data-tab=paint]');
  await tap('[data-ware=ember]');
  await tap('#garage .back');
  assert.deepEqual(await page.evaluate(() => [qa.stage.style.car, qa.stage.style.paint]), ['halsted', 'factory'], 'Paint that was only tried on comes off at the door');
  assert.deepEqual((await saved()).career, { credits: 400, rep: 9000, owned: ['car:halsted'], stages: { halsted: { turbo: 0, tyres: 1, brakes: 0, aero: 0, tank: 0 } }, stars: {}, marks: {} });

  // Career: the line shows what is open, and a stop that is not says what it takes.
  await tap('[data-go=career]');
  await fits('#cards .slab');
  assert.equal(await page.locator('#line [role=tab]').count(), 8);
  await page.focus('#line [aria-selected=true]');
  for (let i = 0; i < 4; i++) await key('ArrowRight');
  assert.match(await text('#cards'), /Loop Canyon Speed Trap.*Win 6 more stars to open/);
  assert.equal(await page.locator('#cards .slab').count(), 0);
  await key('Escape');
  await shown('#hub');

  // Radio: the list, the keys and the switch all move the same station.
  await tap('[data-go=radio]');
  const tracks = await page.locator('#tracks button').count();
  assert.ok(tracks >= 4);
  await tap('#tracks li:nth-child(2) button');
  const second = await text('#track-title');
  assert.equal(second, await text('#tracks [aria-current] b'));
  await key('n');
  assert.notEqual(await text('#track-title'), second);
  await tap('#track-power');
  assert.equal(await text('#track-artist'), 'Off');
  await tap('#track-power');
  await key('Escape');

  await tap('#hub [data-open=settings]');
  await page.focus('#units input:checked');
  await key('ArrowRight');
  await page.focus('[name=volume]');
  await key('ArrowLeft');
  await tap('#settings [data-open=controls]');
  await shown('#controls .touch-help');
  await tap('#controls [value=pad]');
  await shown('#controls .gamepad');
  await tap('#controls [value=keys]');
  await shown('#controls .keyboard');
  await key('Escape');
  await shown('#settings');
  await key('Escape');
  await shown('#hub');
  const { volume, metric } = await saved();
  assert.deepEqual([volume, metric], [.79, true]);
  assert.equal(await page.evaluate(() => localStorage.length), 1);

  for (const [width, height] of [[390, 844], [844, 390], [375, 667], [667, 375], [820, 1180]]) {
    await page.setViewportSize({ width, height });
    await fits('#hub button, #hub .wallet');
    for (const screen of ['career', 'garage', 'radio']) {
      await tap(`[data-go=${screen}]`);
      await fits(`#${screen} .back, #${screen} .wallet, #cards .slab, #deal, .transport button`);
      if (screen === 'garage') {
        assert.deepEqual(await page.evaluate(clearOfPanel), [], `The car stays in view at ${width}×${height}`);
        for (const tab of ['paint', 'wheels']) {
          await tap(`[data-tab=${tab}]`);
          const clipped = await page.locator('#shelf button').evaluateAll(items =>
            items.filter(item => item.lastElementChild.getBoundingClientRect().bottom > item.getBoundingClientRect().bottom + 1)
              .map(item => item.dataset.ware));
          assert.deepEqual(clipped, [], 'Each price or lock stays inside its own swatch');
        }
        await tap('[data-tab=accent]');
        await tap('[data-ware=emerald]');
        await page.evaluate(() => qa.step(1.6, 1 / 30));
        assert.equal(await page.evaluate(() => qa.stage.rig.seated), true, 'Cabin lighting is previewed from the seat');
      }
      await tap(`#${screen} .back`);
    }
    // Let the camera swing out of the cabin first.
    await page.evaluate(() => qa.step(1.6, 1 / 30));
    // Back from Jane Addams is Calumet Skyway, then Lake Shore Drive.
    while (await text('#from output') !== 'Lake Shore Drive') {
      await tap('#from button:first-child');
      await dip();
    }
    await tap('#play');
    await page.evaluate(() => qa.step(.1));
    assert.equal(await page.textContent('#district-name'), 'Lake Shore Drive');
    assert.equal(await page.textContent('#unit'), 'km/h');
    await fits('#touch button, .corner button, #steer-pad, .drive, .gauge, #pill');
    await apart('#touch button, .corner button, #steer-pad, .drive, .gauge, #score');
    assert.equal(await page.evaluate(() => {
      const box = document.querySelector('.figures');
      return box.scrollWidth <= box.clientWidth;
    }), true, 'The speed fits its corner');
    const pad = await page.locator('#steer-pad').boundingBox();
    const x = pad.x + pad.width / 2, y = pad.y + pad.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y);
    await page.evaluate(() => qa.step(.2));
    assert.ok(await page.evaluate(() => qa.sim.player.steer > 0 && qa.sim.player.throttle > 0));
    await page.mouse.up();
    // One tap a view, round all four, with the car's own dials showing from the seat.
    const views = [];
    for (let i = 0; i < 4; i++) {
      await tap('#touch-camera');
      await page.evaluate(() => qa.step(.1));
      views.push(`${await text('#touch-camera span')} ${await page.evaluate(() => qa.stage.rig.mode)}`);
    }
    assert.deepEqual(views, ['Far far', 'Cockpit cockpit', 'Hood hood', 'Chase close']);
    const song = await text('#pill b');
    await tap('#touch-skip');
    assert.notEqual(await text('#pill b'), song);
    const roll = await page.evaluate(() => {
      qa.stage.rig.mode = 'close';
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
    const readings = await page.evaluate(() => {
      const { sim, game } = qa, original = sim.scoring.score;
      const score = document.querySelector('#score'), controls = document.querySelector('.corner');
      const result = [999, 1000, 999999, 1000000, 4010002, 0].map(points => {
        sim.scoring.score = points;
        game.hud.update(sim, .2, false);
        if (score.getBoundingClientRect().right >= controls.getBoundingClientRect().left) throw Error('Score covers touch controls');
        return score.textContent;
      });
      sim.scoring.score = original;
      game.hud.update(sim, .2, false);
      return result;
    });
    assert.deepEqual(readings, ['999', '1,000', '999,999', '1,000,000', '4,010,002', '0']);
    assert.equal(await page.isVisible('#district'), false, 'The fork gets the full sign area');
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
    // With a gas pedal the car only goes when it is held.
    await tap('#pause [data-open=settings]');
    await tap('#gas [value=pedal]');
    await key('Escape');
    await tap('#resume');
    await fits('#touch button, #steer-pad, .drive, .gauge');
    await apart('#touch button, .corner button, #steer-pad, .drive, .gauge, #score');
    const gas = await page.locator('#touch-gas').boundingBox();
    await page.evaluate(() => qa.step(.2));
    assert.equal(await page.evaluate(() => qa.sim.player.throttle), 0);
    await page.mouse.move(gas.x + gas.width / 2, gas.y + gas.height / 2);
    await page.mouse.down();
    await page.evaluate(() => qa.step(.2));
    assert.ok(await page.evaluate(() => qa.sim.player.throttle > 0));
    await page.mouse.up();
    await tap('#touch-pause');
    await tap('#pause [data-open=settings]');
    await tap('#gas [value=auto]');
    await key('Escape');
    await tap('#pause [data-title]');
    await dip();
    await shown('#hub');
  }

  await tap('#play');
  const impact = await page.evaluate(() => {
    qa.step(.5);
    qa.game.saved.best = null;
    qa.sim.player.damage = 1;
    // A slow frame before impact must not consume the crash sequence.
    qa.game.frame(1.4);
    return {
      score: Math.round(qa.sim.scoring.score),
      saved: JSON.parse(localStorage.getItem('nightline90')).best.score,
      results: !!document.querySelector('#results.on'),
    };
  });
  assert.equal(impact.saved, impact.score);
  assert.equal(impact.results, false);
  await page.evaluate(() => qa.step(1.3));
  await shown('#results');
  await fits('#result-score, #result-pay, #results button');
  assert.match(await text('#result-lines'), / km/);
  await tap('#results [data-restart]');
  await dip();
  assert.equal(await page.evaluate(() => qa.game.phase), 'drive', 'One tap drives again');
  await key('Escape');
  await tap('#pause [data-title]');
  await dip();

  // A challenge from its card to its stars.
  await tap('[data-go=career]');
  await tap('[data-challenge=first-shift]');
  await dip();
  await shown('#goal');
  assert.equal(await text('#goal-task'), 'Near misses');
  const before = (await saved()).career;
  await page.evaluate(() => {
    for (let i = 0; i < 11; i++) qa.sim.scoring.pass(.4, 30, 1, false);
    qa.step(.1);
  });
  assert.equal(await page.locator('#goal-stars .lit').count(), 2);
  assert.deepEqual([await text('#goal-value'), await text('#goal-next')], ['11', '16'], 'The count so far and what the next star takes');
  await fits('#goal, #goal > :not(:empty)');
  await shown('#callouts .on');
  await page.evaluate(() => {
    for (let i = 0; i < 6; i++) qa.sim.scoring.pass(.4, 30, 1, false);
    qa.step(1.6);
  });
  await shown('#results');
  await fits('#result-score, #result-pay, #results button');
  assert.equal(await page.locator('#result-stars .lit').count(), 3);
  const after = (await saved()).career;
  assert.ok(after.stars['first-shift'] === 3 && after.credits > before.credits + 2000 && after.rep > before.rep);
  assert.equal(after.marks['first-shift'], 17);
  // With every star won, the lit button goes straight into the next challenge.
  assert.equal(await text('#result-next'), 'Next: Free Ride');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'result-next');
  const held = page.viewportSize();
  for (const { width, height } of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, held]) {
    await page.setViewportSize({ width, height });
    assert.ok(await page.evaluate(() => {
      const sheet = document.querySelector('#results');
      document.querySelector('#result-next span').textContent = 'Next: Lake Shore Storm Survival';
      return sheet.scrollWidth <= sheet.clientWidth;
    }), `The longest challenge name leaves room for every button at ${width}×${height}`);
  }
  await tap('#result-next');
  await dip();
  assert.equal(await text('#goal-task'), 'In a slipstream');
  // A run banked from pause keeps the stars already earned.
  await page.evaluate(() => {
    qa.sim.scoring.drafted = 7;
    qa.step(.1);
  });
  await key('Escape');
  await tap('#pause [data-title]');
  await dip();
  const banked = (await saved()).career;
  assert.equal(banked.stars['toll-tow'], 2);
  assert.ok(banked.credits >= after.credits + 900);
  await page.reload();
  await page.waitForSelector('#hub.on');
  await page.evaluate(() => qa.hold(true));
  assert.deepEqual((await saved()).career, banked);
  assert.equal(await page.evaluate(() => qa.stage.style.car), 'halsted', 'The car comes back as it was left');
  assert.match(await text('#career-status'), /5 of 48 stars/);

  // Crossing the line on the last qualifying tick still counts on a slow frame.
  await tap('[data-go=career]');
  await tap('#line button:nth-child(1)');
  assert.match(await text('#line'), /5\/6/);
  assert.match(await text('#cards'), /Best 17/);
  await tap('#line button:nth-child(3)');
  await tap('[data-challenge=express-lanes]');
  await dip();
  // Half way in twenty seconds is eleven up on the pace for the first star.
  await page.evaluate(() => {
    qa.sim.recording.ticks = 20 * 120;
    qa.sim.scoring.distance = 1500;
    qa.step(.1);
  });
  assert.match(await text('#goal-value'), /^−1[01]\.\d$/);
  await shown('#goal-value.ahead');
  assert.deepEqual([await text('#goal-next'), await page.locator('#goal-stars .held').count()], ['62 s', 3]);
  await page.evaluate(() => {
    qa.sim.recording.ticks = 46 * 120 - 1;
    qa.sim.scoring.distance = 2999.9;
    qa.game.frame(.1);
  });
  assert.equal((await saved()).career.stars['express-lanes'], 3);
  await page.evaluate(() => qa.step(1.5, 1 / 30));
  await tap('#result-back');
  await dip();
  await tap('#career .back');

  await tap('#race');
  await dip();
  assert.equal(await page.evaluate(() => qa.game.phase === 'drive' && !!qa.stage.hero.replay), true);
  await page.evaluate(() => {
    qa.sim.scoring.score = qa.game.saved.best.score + 50;
    qa.step(.1);
  });
  assert.equal(await text('#callouts .on b'), 'New best');
  // At 2× density these viewports exercise UHD and native 1080p in one session.
  await key('Escape');
  await tap('#pause [data-open=settings]');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await tap('#quality [value="0"]');
  await shown('#render-size');
  const resolution = () => page.evaluate(() => {
    const { pipeline, renderer } = qa.stage, gl = renderer.getContext();
    qa.step(.02);
    return [pipeline.width, pipeline.height, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.getError()];
  });
  assert.match(await page.textContent('#source-size'), /1920 × 1080 source · 3840 × 2160 output/);
  assert.deepEqual(await resolution(), [1920, 1080, 3840, 2160, 0]);
  await tap('#render-size [value=native]');
  assert.deepEqual(await resolution(), [3840, 2160, 3840, 2160, 0]);
  await tap('#render-size [value=reconstructed]');
  assert.deepEqual(await resolution(), [1920, 1080, 3840, 2160, 0]);
  await page.setViewportSize({ width: 960, height: 540 });
  await page.waitForSelector('#output', { state: 'hidden' });
  assert.deepEqual(await resolution(), [1920, 1080, 1920, 1080, 0]);
  assert.deepEqual(problems, []);
  await browser.close();
  await checkViews(url, engine);
  console.log(engine, 'passed garage, career, radio, settings, touch, cameras, photo, pause, results, challenge, reload and ghost');
}

/** The camera switch under a mouse: straight to any view, and round them all with C. */
async function checkViews(url, engine) {
  const { browser, page, problems } = await openGame(url, { engine, width: 1440, height: 900 });
  await page.waitForSelector('#hub.on');
  await page.evaluate(() => qa.hold(true));
  await page.click('#play');
  const lit = () => page.evaluate(() => {
    qa.step(.1);
    return [qa.stage.rig.mode, ...[...document.querySelectorAll('#views [aria-pressed=true]')].map((node) => node.textContent)];
  });
  assert.deepEqual(await lit(), ['close', 'Chase']);
  await page.click('[data-view=cockpit]');
  assert.deepEqual(await lit(), ['cockpit', 'Cockpit']);
  await page.keyboard.press('c');
  assert.deepEqual(await lit(), ['hood', 'Hood']);
  await page.keyboard.press('Space');
  assert.deepEqual(await lit(), ['hood', 'Hood'], 'The keyboard stays with the car after a click');
  await page.click('[data-view=close]');
  assert.deepEqual(await lit(), ['close', 'Chase']);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.nightline90).camera), 'close');
  for (const [width, height] of [[1440, 900], [1920, 1080], [1100, 700], [1024, 768]]) {
    await page.setViewportSize({ width, height });
    const clash = await page.evaluate(() => {
      qa.sim.reset(15080, 4, 49);
      qa.stage.rig.cut(qa.sim);
      qa.step(.1);
      const box = (selector) => document.querySelector(selector).getBoundingClientRect(), views = box('#views');
      return ['#fork', '#pill', '#score', '.drive'].filter((selector) => {
        const b = box(selector);
        return !b.width || (views.left < b.right && b.left < views.right && views.top < b.bottom && b.top < views.bottom);
      });
    });
    assert.deepEqual(clash, [], `The camera switch has its own space at ${width}×${height}`);
  }
  assert.deepEqual(problems, []);
  await browser.close();
}

const server = await preview({ logLevel: 'warn' });
try {
  await Promise.all(['chromium', 'webkit'].map((engine) => withSlot(() => checkUI(server.resolvedUrls.local[0], engine))));
} finally {
  await closeGames();
  await server.close();
}
