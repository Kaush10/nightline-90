/** Run with node tests/ui.mjs after building. Exercise the shipped controls in both engines. UI_SHOTS names a folder for pictures of the replay. */
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preview } from 'vite';
import { ENGINES, openGame, watchShaders, withBrowserSlot } from '../scripts/browser.mjs';
import { account, store } from '../scripts/cloud.mjs';
import { buildPortal, PORTALS } from '../scripts/portals.mjs';

// https://sdk.poki.com/new-requirements.html
const FIRST_LOAD = 8e6;

/** A driver a few runs in: money to spend, level 6, nothing bought and no stars. */
const seed = () => {
  localStorage.nightline90 ??= JSON.stringify({ career: { credits: 3400, rep: 9000, owned: [], stages: {}, stars: {} } });
};

/** In the page: report any corner of the car, or of each car in the garage, that `by` covers or the screen cuts off. */
const covered = (by) => {
  const { stage, step, cars } = qa, lost = [], shelf = by.startsWith('#garage');
  for (const id of shelf ? cars : [stage.style.car]) {
    if (shelf) document.querySelector(`[data-ware=${id}]`).click();
    step(1.6, 1 / 30);
    const panels = [...document.querySelectorAll(by)].map((node) => node.getBoundingClientRect());
    const { length, width } = qa.sim.player.tune, { position, right, fwd, up } = stage.hero.body;
    for (const [side, end] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const point = position.clone().addScaledVector(right, side * width / 2).addScaledVector(fwd, end * length / 2).addScaledVector(up, .3).project(stage.camera);
      const x = (point.x + 1) / 2 * innerWidth, y = (1 - point.y) / 2 * innerHeight;
      if (x < 0 || x > innerWidth || y < 0 || panels.some((panel) => x > panel.left && x < panel.right && y > panel.top && y < panel.bottom)) lost.push(`${id} at ${x.toFixed()}, ${y.toFixed()}, driving at ${qa.sim.pose.s.toFixed()} m, ${qa.sim.pose.d.toFixed(1)} m across`);
    }
  }
  if (shelf) document.querySelector('[data-ware=halsted]').click();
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
  /** Every choice stays between the walls of its switch, and the room its lean takes up is left free at both ends. */
  const housed = async () => assert.deepEqual(await page.locator('.segments, .tabs').evaluateAll(nodes => nodes.filter(node => node.getClientRects().length).flatMap(node => {
    const slot = node.getBoundingClientRect(), room = parseFloat(getComputedStyle(node).paddingLeft) - .6;
    return [...node.children].filter(item => { const { left, right } = item.getBoundingClientRect(); return left < slot.left + room || right > slot.right - room; }).map(item => `${node.id} ${item.textContent}`);
  })), [], `Out of its switch at ${page.viewportSize().width}×${page.viewportSize().height}`);
  const tap = (selector) => page.tap(selector);
  const key = (name) => page.keyboard.press(name);
  const text = (selector) => page.textContent(selector);
  const shown = async (selector) => assert.ok(await page.isVisible(selector), selector);
  /** Changes of scene happen behind a short dip to black. */
  const dip = () => page.evaluate(() => qa.step(.3));
  const saved = () => page.evaluate(() => JSON.parse(localStorage.nightline90));

  // The Home Screen gets the game's name and icons that fill their tiles.
  assert.deepEqual(await page.evaluate(async () => {
    const { href } = document.querySelector('link[rel=manifest]'), { name, start_url, scope, display, icons } = await (await fetch(href)).json();
    const home = new URL('.', location).href, drawn = await Promise.all(icons.map(async ({ src, sizes, purpose = 'any' }) => {
      const image = Object.assign(new Image(), { src: new URL(src, href).href }), pen = document.createElement('canvas').getContext('2d');
      await image.decode();
      pen.drawImage(image, 0, 0);
      return `${purpose} ${sizes === `${image.width}x${image.height}` ? sizes : 'the wrong size'} ${pen.getImageData(0, 0, 1, 1).data[3]}`;
    }));
    return [name, new URL(start_url, href).href === home, new URL(scope, href).href === home, display, ...drawn];
  }), ['Nightline 90', true, true, 'standalone', 'any 192x192 255', 'any 512x512 255', 'maskable 512x512 255']);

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
  await page.focus('[name=volume]');
  await key('ArrowLeft');
  await page.focus('[name=effects]');
  await key('ArrowLeft');
  await tap('#sections [value=display]');
  await page.focus('#units input:checked');
  await key('ArrowRight');
  await tap('#sections [value=controls]');
  await shown('#settings .touch-help');
  await tap('#device [value=pad]');
  await shown('#settings .gamepad');
  await tap('#device [value=keys]');
  await shown('#settings .bindings.keyboard');
  await key('Escape');
  await shown('#hub');
  const { volume, effects, metric } = await saved();
  assert.deepEqual([volume, effects, metric], [.79, .99, true]);
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).sort()), ['kslop.sync.nightline90', 'nightline90']);

  // The narrowest phones, either way up, where a switch has the least room.
  for (const [width, height] of [[320, 568], [344, 882], [360, 780], [568, 320], [740, 360]]) {
    await page.setViewportSize({ width, height });
    await fits('#hub button, #hub .wallet');
    await housed();
    await tap('[data-go=garage]');
    await housed();
    // The narrowest phone on its side is too short of room beside the car's own buttons. Its tabs are only as tall as a thumb.
    if (width !== 568) assert.deepEqual(await page.locator('#shelves button, #seen-from label').evaluateAll((choices) => choices.filter((choice) => choice.getBoundingClientRect().width < 44).map((choice) => choice.textContent)), [], `Room for a thumb on every tab at ${width}×${height}`);
    await tap('#garage .back');
    await tap('#hub [data-open=settings]');
    for (const section of ['display', 'controls', 'audio']) {
      await tap(`#sections [value=${section}]`);
      await housed();
      await apart('#settings h2, #sections, #settings .leaf');
    }
    await tap('#settings .back');
  }
  // In either direction, the shelf ends part way through a car, so it is plain there are more.
  await page.setViewportSize({ width: 390, height: 664 });
  await tap('[data-go=garage]');
  for (const [width, height] of [[844, 390], [844, 340], [932, 430], [667, 375], [568, 320], [1024, 768], [1112, 834], [1180, 820], [390, 664], [320, 568], [820, 1180]]) {
    await page.setViewportSize({ width, height });
    assert.ok(await page.evaluate(() => {
      const shelf = document.querySelector('#shelf'), [start, end] = innerWidth > innerHeight ? ['top', 'bottom'] : ['left', 'right'];
      shelf.scrollTop = shelf.scrollLeft = 0;
      const edge = shelf.getBoundingClientRect()[end];
      if (shelf.scrollTop || shelf.scrollLeft) return false;
      return [...shelf.children].some((car) => { const box = car.getBoundingClientRect(); return box[start] < edge - 14 && box[end] > edge + 2; });
    }), `A car is cut off by the edge of the list at ${width}×${height}`);
  }
  await tap('#garage .back');
  for (const [width, height] of [[390, 844], [844, 390], [390, 664], [844, 340], [375, 667], [667, 375], [820, 1180], [744, 1133], [1180, 820]]) {
    await page.setViewportSize({ width, height });
    const tablet = width > 743 && height > 560, upright = tablet && height > width;
    await fits('#hub button, #hub .wallet');
    await housed();
    await tap('#hub [data-open=settings]');
    for (const section of ['audio', 'display', 'controls']) {
      await tap(`#sections [value=${section}]`);
      await housed();
      await apart('#settings h2, #sections, #settings .leaf');
      if (tablet) assert.deepEqual(await page.evaluate(covered, '#settings .bar-top, #sections, #settings .leaf'), [], `The car stands clear of the ${section} settings at ${width}×${height}`);
    }
    await tap('#device [value=touch]');
    assert.ok(await page.locator('#settings .leaf').evaluate((leaf) => {
      leaf.scrollTop = leaf.scrollHeight;
      return leaf.querySelector('.touch-help :last-child').getBoundingClientRect().bottom < leaf.getBoundingClientRect().bottom - parseFloat(getComputedStyle(leaf).paddingBottom) + 1;
    }), `The last of the controls comes out of the fade at ${width}×${height}`);
    await tap('#settings .back');
    for (const screen of ['career', 'garage', 'radio']) {
      await tap(`[data-go=${screen}]`);
      await housed();
      await fits(`#${screen} .back, #${screen} .wallet, #cards .slab, #deal, .transport button`);
      if (screen === 'garage') {
        await fits('#showcase button, #showcase label');
        await apart('#garage .bar-top, #seen-from, #rev, #beams, #shelves, #shelf, #deal');
        assert.deepEqual(await page.evaluate(covered, '#garage .panel'), [], `The car stays in view at ${width}×${height}`);
        assert.deepEqual(await page.locator('.cars small').evaluateAll((lines) => lines.filter((line) => line.scrollWidth > line.clientWidth).map((line) => line.textContent)), [], 'Each car has room for its own line');
        if (upright) {
          await tap('[data-tab=parts]');
          assert.ok(await page.evaluate(() => {
            const { bottom } = document.querySelector('#shelf').getBoundingClientRect(), parts = document.querySelectorAll('.parts > div');
            return parts[3].getBoundingClientRect().bottom < bottom - 20 && parts[4].getBoundingClientRect().top < bottom - 20;
          }), `Two rows of parts and the start of the third at ${width}×${height}`);
        }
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
    await fits('#from-stops label, #weather label, #traffic label');
    await apart('#hub .bar-top, #play, #from, #weather, #traffic, #hub nav, .plate');
    await tap('#from-stops [title="Lake Shore Drive"]');
    assert.equal(await text('#from output'), 'Lake Shore Drive');
    await dip();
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
    // Long enough for the autopilot of the title screen to hand over.
    await page.evaluate(() => qa.step(.6));
    assert.deepEqual(await page.evaluate(() => [qa.sim.player.steer > 0, qa.sim.player.throttle]), [true, 0], 'Steering leaves the gas alone');
    await page.mouse.up();
    // One tap a view, round all four, with the car's own dials showing from the seat.
    const views = [];
    for (let i = 0; i < 4; i++) {
      await tap('#touch-camera');
      await page.evaluate(() => qa.step(.1));
      views.push(`${await text('#touch-camera span')} ${await page.evaluate(() => qa.stage.rig.mode)}`);
    }
    assert.deepEqual(views, ['Far far', 'Cockpit cockpit', 'Hood hood', 'Chase close']);
    for (let skip = 0; skip < 2; skip++) {
      const song = await text('#pill b');
      await tap('#touch-skip');
      assert.notEqual(await text('#pill b'), song);
      assert.deepEqual(await page.evaluate(() => {
        const pill = document.querySelector('#pill'), [announcement] = pill.getAnimations();
        const restarted = announcement.currentTime < announcement.effect.getTiming().duration;
        announcement.currentTime = 1000;
        const visible = getComputedStyle(pill).opacity;
        announcement.finish();
        return [restarted, visible, getComputedStyle(pill).opacity];
      }), [true, '1', '0'], 'Each track is announced and leaves the road clear with motion reduced');
    }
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
    await fits('#pause button');
    const eye = () => page.evaluate(() => (qa.step(.5), qa.stage.camera.matrixWorld.elements.join())), stood = await eye();
    await tap('#pause [data-open=settings]');
    await fits('#settings [data-back]');
    assert.equal(await eye(), stood, 'Settings over a paused drive leave the view alone');
    await key('Escape');
    await shown('#pause');
    // Leaving the app from in there comes back to the pause sheet, and one step from that is the road.
    await tap('#pause [data-open=settings]');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
    });
    await shown('#pause');
    await key('Escape');
    assert.equal(await page.evaluate(() => qa.game.paused), false, 'Nothing is left behind the pause sheet');
    await tap('#touch-pause');
    // The keyboard that opened this has its ring. A finger does not need one.
    assert.deepEqual(await page.evaluate(() => [false, true].map((remote) => {
      document.body.classList.toggle('remote', remote);
      document.querySelector('#resume').focus();
      const { outlineStyle } = getComputedStyle(document.querySelector('#resume'), '::before');
      document.body.classList.remove('remote');
      return outlineStyle;
    })), ['none', 'solid']);
    // The car holds its own gas for anyone who asks, and the brake takes the room the pedal leaves.
    await tap('#pause [data-open=settings]');
    await tap('#sections [value=controls]');
    assert.equal(await page.isChecked('#auto-gas [value=off]'), true, 'The gas pedal is the way it comes');
    await tap('#auto-gas [value=on]');
    await key('Escape');
    await tap('#resume');
    await page.evaluate(() => qa.step(.2));
    assert.equal(await page.isVisible('#touch-gas'), false);
    assert.equal(await page.evaluate(() => qa.sim.player.throttle), 1);
    await fits('#touch button, #steer-pad, .drive, .gauge');
    await apart('#touch button, .corner button, #steer-pad, .drive, .gauge, #score');
    await tap('#touch-pause');
    if (upright) assert.deepEqual(await page.evaluate(covered, '#pause .menu'), [], `The car stands clear of the pause menu at ${width}×${height}`);
    await tap('#pause [data-open=settings]');
    await tap('#auto-gas [value=off]');
    assert.equal((await saved()).autoGas, false);
    await key('Escape');
    await tap('#pause [data-restart]');
    await page.evaluate(() => {
      qa.step(1 / 60);
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
    });
    await dip();
    assert.deepEqual(await page.evaluate(() => [qa.game.phase, qa.game.paused, qa.sim.recording.ticks]), ['drive', true, 0], 'Leaving as a restart fades out comes back to the new run, paused');
    await shown('#pause');
    assert.equal(await page.evaluate(() => {
      const { stage } = qa, lens = () => stage.camera.matrixWorld.elements.join(), drawn = lens();
      stage.update(0);
      return lens() === drawn;
    }), true, 'The pause sheet is over the start of the new run');
    await tap('#pause [data-title]');
    await dip();
    await shown('#hub');
  }

  await tap('#play');
  const impact = await page.evaluate(() => {
    qa.step(.2);
    qa.sim.scoring.trap('loop', 144.46);
    qa.sim.player.boost = 1;
    qa.game.input.touch.gas = qa.game.input.touch.boost = true;
    qa.step(.3);
    const hud = document.querySelector('#hud'), burning = hud.classList.contains('burning');
    qa.game.saved.best = null;
    qa.sim.player.damage = 1;
    // A slow frame before impact must not consume the crash sequence.
    qa.game.frame(1.4);
    return {
      boost: [burning, hud.classList.contains('burning')],
      score: Math.round(qa.sim.scoring.score),
      saved: JSON.parse(localStorage.getItem('nightline90')).best.score,
      results: !!document.querySelector('#results.on'),
    };
  });
  assert.equal(impact.saved, impact.score);
  assert.equal(impact.results, false);
  assert.deepEqual(impact.boost, [true, false], 'A wreck ends the boost display');
  await page.evaluate(() => qa.step(1.3));
  await shown('#results');
  await fits('#result-score, #result-pay, #results button');
  assert.match(await text('#result-lines'), / km/);
  // Six lines with a trap among them, which is a good run, leave every button on the glass of the smallest phone.
  await page.evaluate(() => {
    const list = document.querySelector('#result-lines');
    while (list.children.length < 6) list.prepend(list.firstElementChild.cloneNode(true));
  });
  const phone = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 568 });
  await fits('.ledger, #results button');
  await page.setViewportSize(phone);
  await tap('#result-replay');
  await dip();
  assert.equal(await text('#replay-moments .trap'), 'Trap 233 km/h');
  // A button and its shortcut can both arrive between frames.
  await tap('#replay-speed label:has([value=half])');
  await key('KeyH');
  await page.evaluate(() => qa.step(.02));
  assert.equal(await page.isChecked('#replay-speed [value=full]'), true);

  // Opening photo mode can cause a late change event or swallow the release.
  const bar = page.locator('#replay-bar'), box = await bar.boundingBox();
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  assert.ok(await page.locator('#replay-marks i').evaluateAll((marks, thumb) => marks.length && marks.every((mark) => mark.getBoundingClientRect().bottom <= thumb), middle.y - 13), 'The thumb passes under every mark on the bar');
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  const picked = await page.evaluate(() => qa.game.replay.at);
  await key('KeyP');
  await page.mouse.up();
  await key('KeyP');
  await page.evaluate(() => qa.step(.2));
  assert.deepEqual(await page.evaluate(() => [qa.game.replay.playing, qa.game.replay.at]), [false, picked]);

  if (engine === 'chromium') {
    const finger = await fingers(page, engine);
    await finger.land(1, { x: middle.x + box.width * .2, y: middle.y });
    await finger.slide(1, { x: middle.x + box.width * .1, y: middle.y });
    await page.waitForFunction(from => qa.game.replay.at > from + .1, picked);
    await finger.cancel();
  }
  // Play without moving focus. A blur or restart would clear the drag on its own.
  const stopped = await page.evaluate(() => qa.game.replay.at);
  await page.evaluate(() => {
    qa.game.replay.play(true);
    qa.step(.4);
  });
  assert.ok(await bar.evaluate((b, from) => b.valueAsNumber > from + .3 && Math.abs(b.valueAsNumber - qa.game.replay.at) < .04, stopped), 'The thumb follows playback after interruption');
  if (engine === 'chromium') {
    const finger = await fingers(page, engine);
    const scrub = async (playing, press) => {
      await page.evaluate((playing) => {
        qa.game.replay.play(playing);
        document.querySelector('#replay-play').focus();
      }, playing);
      await finger.land(1, { x: middle.x, y: middle.y });
      await finger.slide(1, { x: middle.x + box.width * .1, y: middle.y });
      await press();
      await finger.lift(1);
      return page.evaluate(() => qa.game.replay.playing);
    };
    const nudge = () => finger.slide(1, { x: middle.x + box.width * .12, y: middle.y });
    assert.equal(await scrub(true, () => {}), true, 'A clip runs on after a scrub');
    assert.equal(await scrub(false, () => {}), false, 'A stopped clip stays stopped after a scrub');
    assert.equal(await scrub(false, async () => { await key('Enter'); await nudge(); }), true, 'Play pressed during a scrub counts once the finger lifts');
    assert.equal(await scrub(true, async () => { await key('Enter'); await key('Enter'); }), false, 'Pause pressed during a scrub counts once the finger lifts');
    assert.equal(await scrub(false, async () => {
      await page.evaluate(() => document.querySelector('#replay-moments .trap').click());
      await nudge();
    }), true, 'A moment picked during a scrub plays once the finger lifts');
    await page.evaluate(() => qa.game.replay.play(false));
  }
  await tap('#replay-moments .trap');
  assert.equal(await page.evaluate(() => qa.game.replay.at), 0);
  await tap('#replay-hide');
  await key('KeyP');
  await tap('#photo-exit');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.id, qa.game.replay.playing, qa.game.replay.at]), ['replay-play', false, 0]);
  await key('Escape');
  await key('KeyP');
  await dip();
  await shown('#results');
  assert.equal(await page.evaluate(() => qa.game.paused), false);
  await tap('#results [data-restart]');
  await dip();
  assert.equal(await page.evaluate(() => qa.game.phase), 'drive', 'One tap drives again');
  // A short run can still open the next level, with little tally to separate the news from Drive again.
  await page.evaluate(() => {
    qa.game.saved.career.rep = 10799;
    qa.step(.4);
    qa.sim.player.damage = 1;
    qa.step(2.5);
  });
  await shown('#result-news');
  const held = page.viewportSize();
  const landscape = [[844, 390], [932, 430], [1024, 768], [1112, 834]];
  for (const [width, height] of landscape) {
    await page.setViewportSize({ width, height });
    await apart('.ledger, #results button');
    await fits('.ledger, #results button');
    assert.deepEqual(await page.evaluate(covered, '.ledger, #result-news'), [], `The wreck clears the tally at ${width}×${height}`);
  }
  await page.setViewportSize(held);
  await tap('#result-back');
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
    // Put one of each highlight on the tape while the driver still has the wheel.
    qa.step(1.4);
    for (const e of [{ kind: 'trap', district: 'skyway', mph: 188, points: 500 }, { kind: 'needle', points: 600 }, { kind: 'beaten', points: 2000, clear: true }, { kind: 'wreck', side: 1, along: 0 }]) qa.sim.recording.note(e);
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
  for (const [width, height] of [[568, 320], [1280, 720], [390, 844], ...landscape, [held.width, held.height]]) {
    await page.setViewportSize({ width, height });
    assert.ok(await page.evaluate(() => {
      const sheet = document.querySelector('#results');
      document.querySelector('#result-next span').textContent = 'Next: Lake Shore Storm Survival';
      return sheet.scrollWidth <= sheet.clientWidth;
    }), `The longest challenge name leaves room for every button at ${width}×${height}`);
  }
  // The end of the run again, by thumb, on every screen. A photograph of it comes back to the same instant.
  const reel = () => page.evaluate(() => { const { at, playing, slow, view, active } = qa.game.replay; return { at, playing, slow, view, active, phase: qa.game.phase }; });
  const width = (selector) => page.evaluate((selector) => document.querySelector(selector).getBoundingClientRect().width, selector);
  for (const [width, height] of [[390, 844], [844, 390], [390, 664], [844, 340], [375, 667], [667, 375], [320, 568], [820, 1180], [744, 1133], [1180, 820], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    await fits('#results button');
    await apart('#results button');
    if (width > 743 && height > width) assert.deepEqual(await page.evaluate(covered, '#results .ledger, #results .row'), [], `The car stands clear of the tally at ${width}×${height}`);
    if (width === 844) assert.deepEqual(await page.evaluate(covered, '#results .ledger'), [], `The tally leaves the car in sight at ${width}×${height}`);
    if (width > 1000) assert.equal(await page.locator('#results .rest button').evaluateAll((nodes) => new Set(nodes.map((node) => node.getBoundingClientRect().top)).size), 1, `No button is left on a line of its own at ${width}×${height}`);
    assert.ok(await page.locator('#results .row .card').evaluateAll((nodes) => nodes.every((node) => node.scrollWidth <= node.clientWidth + 1)), `Each button holds its words at ${width}×${height}`);
    await tap('#result-replay');
    await dip();
    await shown('#replay');
    assert.deepEqual(await page.locator('#replay-moments button').allTextContents(), ['Razor ×17', 'Trap 303 km/h', 'Needle', 'Rival beaten', 'Wreck']);
    await fits('#replay button, #replay-bar, #replay-time, #replay .segments label');
    await apart('#replay button, #replay-bar, #replay-time, #replay .segments label, #replay-head');
    assert.ok(await page.locator('#replay-moments, #replay > .row, #replay > .segments').evaluateAll((rows) => {
      const middles = Object.values(Object.groupBy(rows.flatMap((row) => [...row.children]).map((item) => item.getBoundingClientRect()), ({ top, bottom }) => Math.round((top + bottom) / 8)))
        .map((row) => Math.min(...row.map(({ left }) => left)) + Math.max(...row.map(({ right }) => right)));
      return getComputedStyle(rows[0].parentElement).justifyContent !== 'center' || Math.max(...middles) - Math.min(...middles) < 12;
    }), `The best of the run is centred like the buttons under it at ${width}×${height}`);
    assert.deepEqual(await page.locator('#replay-marks').evaluate((marks) => [...marks.children].filter((mark) => mark.offsetWidth > 5).map((mark) => mark.className)), [], 'A mark on the bar is a thin one');
    const small = await page.locator('#replay button, #replay .segments label').evaluateAll((nodes) => nodes.filter((node) => {
      // The words, not the slab under them, which leans out past its own box.
      const words = document.createRange();
      words.selectNodeContents(node);
      const { width, height } = node.getBoundingClientRect();
      return width < 44 || height < 40 || (!node.matches('.slab') && words.getBoundingClientRect().width > node.clientWidth + 1);
    }).map((node) => node.textContent));
    if (width < 1000) assert.deepEqual(small, [], `Too small for a thumb at ${width}×${height}`);
    else assert.equal(await page.locator('#replay > .row, #replay > .segments').evaluateAll((nodes) => new Set(nodes.map((node) => { const { top, bottom } = node.getBoundingClientRect(); return Math.round(top + bottom); })).size), 1, `One row of buttons at ${width}×${height}`);
    for (const view of ['gantry', 'hood', 'bumper', 'close']) {
      await tap(`#replay-views label:has([value=${view}])`);
      assert.equal((await reel()).view, view);
    }
    await tap('#replay-speed label:has([value=half])');
    await tap('#replay-play');
    await page.locator('#replay-bar').fill('1');
    const { at, playing, slow, phase } = await reel();
    assert.deepEqual([at, playing, slow, phase], [1, false, true, 'finish']);
    await page.evaluate(() => qa.step(.02));
    assert.equal(await text('#replay-at'), '0:01.0');
    await tap('#replay-photo');
    await page.evaluate(() => qa.step(.2));
    await fits('#photo input, #photo button');
    await apart('#photo input, #photo button');
    await tap('#photo-exit');
    assert.equal((await reel()).at, 1);
    await tap('#replay-restart');
    assert.deepEqual(await reel().then(({ at, playing }) => [at, playing]), [0, true]);
    await page.evaluate(() => qa.step(.5));
    assert.equal(await text('#replay-at'), '0:00.2', 'Half a second at half speed');
    if (process.env.UI_SHOTS && engine === 'chromium') {
      await page.evaluate(() => qa.step(.6));
      await page.screenshot({ path: `${process.env.UI_SHOTS}/replay-${width}x${height}.png` });
    }
    await tap('#replay-back');
    await dip();
    await shown('#results');
    if (process.env.UI_SHOTS && engine === 'chromium') await page.screenshot({ path: `${process.env.UI_SHOTS}/results-${width}x${height}.png` });
  }
  await page.setViewportSize(held);
  // The clock beside the bar follows every way of moving the clip, ends on the length it gives, and never changes width.
  await tap('#result-replay');
  await dip();
  const clock = async () => Number((await text('#replay-at')).replace('0:', '')), wide = await width('#replay-time');
  await tap('#replay-moments .needle');
  await page.evaluate(() => { qa.game.replay.play(false); qa.step(.02); });
  const { at: found } = await reel(), needle = await page.evaluate(() => qa.game.replay.notes().find(([e]) => e.kind === 'needle')[1]);
  assert.ok(Math.abs(needle - 1.2 - found) < .001 && found - await clock() < .1 && found >= await clock(), `${await clock()} s on the clock at ${found} s, for a needle at ${needle} s`);
  assert.equal(await width('#replay-time'), wide);
  // The last two frames can land in the same thirtieth on the bar.
  await page.evaluate(() => {
    const { game } = qa;
    game.replay.seek(game.replay.length - .01);
    game.frame(0);
    game.replay.play(true);
    qa.step(.04);
  });
  assert.equal((await reel()).playing, false);
  assert.equal(await text('#replay-at'), await text('#replay-length'));
  assert.ok(await bar.evaluate(b => Math.abs(b.valueAsNumber - Number(b.max)) < 1e-6 && b.style.getPropertyValue('--level') === '100%'), 'Both the thumb and the fill reach the end');
  assert.equal(await width('#replay-time'), wide);
  const session = engine === 'chromium' && await page.context().newCDPSession(page);
  for (const [width, height, side = 0] of [[568, 320], [568, 320, 47], [768, 600]]) {
    if (side && !session) continue;
    await page.setViewportSize({ width, height });
    if (session) await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, right: side, bottom: side ? 21 : 0, left: side } });
    await fits('#replay button, #replay-bar, #replay-time, #replay .segments label');
    await apart('#replay button, #replay-bar, #replay-time, #replay .segments label, #replay-head');
  }
  await page.setViewportSize(held);
  await tap('#replay-back');
  await dip();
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
  // Units picked over the pause sheet are on it when the settings close, in the length of the sprint and in the run so far.
  await key('Escape');
  const sheet = () => page.locator('#pause-note, #pause-run dd').allTextContents();
  const run = await sheet();
  assert.match(run.join(' | '), /Sprint 3\.0 km.* \| 1\.5 km \| \d+ km\/h$/);
  await tap('#pause [data-open=settings]');
  await tap('#sections [value=display]');
  await tap('#units [value=mph]');
  await tap('#settings .back');
  assert.match((await sheet()).join(' | '), /Sprint 1\.9 mi.* \| 0\.9 mi \| \d+ mph$/, 'The pause sheet follows the units');
  await tap('#pause [data-open=settings]');
  await tap('#units [value=kmh]');
  await tap('#settings .back');
  assert.deepEqual(await sheet(), run);
  await key('Escape');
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

  // A short ghost runs out of road while the driver keeps going.
  await page.evaluate(() => { qa.game.saved.best.replay.path.length = 15; });
  await tap('#race');
  await dip();
  assert.equal(await page.evaluate(() => qa.game.phase === 'drive' && !!qa.stage.hero.replay), true);
  await page.evaluate(() => {
    qa.sim.scoring.score = qa.game.saved.best.score + 50;
    qa.step(.1);
  });
  assert.equal(await text('#callouts .on b'), 'New best');
  await page.evaluate(() => qa.step(.05));
  assert.match(await text('#ghost-gap'), /Best run/);
  await page.evaluate(() => qa.step(.4));
  assert.equal(await text('#ghost-gap'), '');
  // At the grid the cars overlap, so the ghost is hidden even though it has a lead.
  assert.equal(await page.evaluate(() => {
    const { game, stage: { hero } } = qa;
    game.restart();
    qa.step(.02);
    const overlapping = hero.lead !== null && !hero.ghost[0].visible;
    game.title(0);
    qa.step(.02);
    game.play(0);
    return overlapping && hero.lead === null;
  }), true);
  // At 2× density these viewports exercise UHD and native 1080p in one session.
  await key('Escape');
  await tap('#pause [data-open=settings]');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await tap('#sections [value=display]');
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
  if (session) {
    // A phone on its side, with its camera at one end and the home bar below.
    const inside = async (selector, separate = '') => {
      for (const [width, height, side] of [[568, 320, 47], [667, 375, 47], [932, 430, 59], [844, 390, 47]]) {
        await page.setViewportSize({ width, height });
        await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, right: side, bottom: 21, left: side } });
        assert.deepEqual(await page.locator(selector).evaluateAll((nodes, side) => nodes.filter(node => node.getClientRects().length).flatMap(node => {
          const { left, right, bottom } = node.getBoundingClientRect();
          return left < side || right > innerWidth - side || (!node.closest('.sheet') && bottom > innerHeight - 21)
            ? [node.id || node.className || node.textContent] : [];
        }), side), [], `Clear of the camera and home bar at ${width}×${height}`);
        if (separate) await apart(separate);
      }
    };
    await inside('#settings .back');
    await key('Escape');
    await inside('#pause button');
    await tap('#resume');
    await dip();
    const controls = '#touch button, .corner button, #steer-pad, .drive, .gauge, #score';
    await inside(controls, controls);
    await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, right: 0, bottom: 0, left: 0 } });
    for (const width of [400, 416]) {
      await page.setViewportSize({ width, height: 320 });
      await apart(controls);
      assert.ok(await page.locator('#steer-rail').evaluate(rail => rail.clientWidth >= 64), 'Room for the steering knob');
    }
    await page.setViewportSize({ width: 844, height: 390 });
    await tap('#touch-photo');
    await inside('#photo button, #photo label');
    await tap('#photo-exit');
    await tap('#touch-pause');
    await page.evaluate(() => {
      const { saved } = qa.game;
      saved.car = 'interceptor';
      saved.best.replay.path[0] = 0;
    });
    await tap('#pause [data-title]');
    await dip();
    await shown('#race');
    await inside('#hub button, #traffic label', '#play, #from, #weather, #traffic, #hub nav, .plate');
    await page.evaluate(() => { qa.game.saved.car = 'halsted'; });
    for (const screen of ['career', 'garage', 'radio']) {
      await tap(`[data-go=${screen}]`);
      await inside(`#${screen} .bar-top :is(button, .wallet), #line button, #showcase button, #deal, .transport button`, '#seen-from, #rev, #beams, #shelves');
      if (screen === 'radio') {
        await page.setViewportSize({ width: 568, height: 320 });
        assert.ok(await page.locator('#tracks').evaluate(list => {
          const box = list.getBoundingClientRect();
          return [...list.querySelectorAll('b, span')].every(node => {
            const range = document.createRange();
            range.selectNodeContents(node);
            const { left, right } = range.getBoundingClientRect();
            return left >= box.left && right <= box.right;
          });
        }), 'Track names and artists fit the radio list');
      }
      await tap(`#${screen} .back`);
    }
    await tap('#play');
    await page.evaluate(() => { qa.step(.5); qa.sim.player.damage = 1; qa.step(2.5); });
    await shown('#results');
    await inside('#results button');
    await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, right: 0, bottom: 0, left: 0 } });
  }
  // The longest name used to push the tabs up over the car at the tunnel exit.
  await page.setViewportSize({ width: 390, height: 664 });
  await page.evaluate(() => qa.game.title(22338));
  await tap('[data-go=garage]');
  await tap('[data-ware=interceptor]');
  assert.deepEqual(await page.evaluate(covered, '#shelves'), [], 'Room for the Interceptor at the tunnel exit');
  for (const [width, height] of [[320, 568], [390, 640], [390, 710], [430, 740]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => qa.game.title(22404));
    await tap('[data-go=garage]');
    assert.deepEqual(await page.evaluate(covered, '#garage .panel, #showcase'), [], `Room for each car at ${width}×${height}`);
  }
  assert.deepEqual(problems, []);
  await browser.close();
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
  // Twenty metres beyond the Kennedy merge, cross the strip that used to hold the divider.
  const edges = await page.evaluate(() => {
    const { sim, stage: { dash } } = qa;
    return [7.3, 7.5].map(d => {
      Object.assign(sim.pose, { s: 12600, d });
      dash.reflect(sim);
      const u = dash.uniforms.uDash.value;
      return [Math.sign(u[11]), +Math.abs(u[11]).toFixed(2), u[15]];
    });
  });
  assert.deepEqual(edges, [[1, 6.85, -20], [-1, 7.95, -20]], 'The barrier bounds the correct side of the reflected carriageway');
  await page.keyboard.press('c');
  assert.deepEqual(await lit(), ['hood', 'Hood']);
  await page.keyboard.press('Space');
  assert.deepEqual(await lit(), ['hood', 'Hood'], 'The keyboard stays with the car after a click');
  await page.click('[data-view=close]');
  assert.deepEqual(await lit(), ['close', 'Chase']);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.nightline90).camera), 'close');
  for (const [width, height] of [[744, 1133], [820, 1180], [1440, 900], [1920, 1080], [1100, 700], [1024, 768]]) {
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
  // Look up at the dining hall on approach, then at the two rows of slots directly overhead.
  const [hall, slots, arrows] = await page.evaluate(() => {
    const { stage: { scenery: { probe }, renderer, camera, hero }, sim } = qa, gl = renderer.getContext();
    const look = (s) => {
      const f = sim.track.sample(s, hero.frame), origin = camera.position.clone().set(f.px + 5.55 * f.rx, f.py + 1.15 + 5.55 * f.ry, f.pz + 5.55 * f.rz);
      probe.capture(renderer, s, origin, hero.body.fwd, 0);
    };
    const column = (s, face) => {
      look(s);
      const pixels = new Float32Array(128 * 8);
      renderer.setRenderTarget(probe.current, face);
      gl.readPixels(63, 0, 2, 128, gl.RGBA, gl.FLOAT, pixels);
      renderer.setRenderTarget(null);
      return Array.from({ length: 128 }, (_, i) => Math.max(pixels[8 * i], pixels[8 * i + 4]));
    };
    const glass = column(4340, 5), keel = column(4390, 2);
    /** Pixels of the whole reflection in the green of an open lane. */
    const open = (s) => {
      look(s);
      const pixels = new Float32Array(128 * 128 * 4);
      let green = 0;
      for (let face = 0; face < 6; face++) {
        renderer.setRenderTarget(probe.current, face);
        gl.readPixels(0, 0, 128, 128, gl.RGBA, gl.FLOAT, pixels);
        for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 1] > 1 && pixels[i] + pixels[i + 2] < .5 * pixels[i + 1]) green++;
      }
      renderer.setRenderTarget(null);
      return green;
    };
    return [Math.min(...glass.slice(48, 54)), [Math.max(...keel.slice(15, 40)), keel[64], Math.max(...keel.slice(88, 113))], [open(1220), open(1250)]];
  });
  assert.ok(hall > .3, `Unbroken light behind the Oasis glass (${hall})`);
  assert.ok(slots[0] > slots[1] + 1 && slots[2] > slots[1] + 1, `Both rows reflected over the car (${slots})`);
  assert.ok(arrows[0] > 0 && arrows[1] === 0, `Lane arrows are reflected on the way up to them, and their backs are dark (${arrows})`);
  assert.deepEqual(problems, []);
  await browser.close();
  console.log(engine, 'passed the camera switch, and the Oasis and the lane arrows in reflections');
}

/** The car in the garage under a mouse and under fingers: turned, brought nearer, sat in, looked round, and left to turn by itself. */
async function checkShowroom(url, engine) {
  for (const [width, height, touch] of [[1440, 900, false], [390, 844, true]]) {
    const { browser, page, problems } = await openGame(url, { engine, width, height, touch, held: true, prepare: (page) => page.addInitScript(seed) });
    await page.evaluate(() => qa.step(.5));
    // Show the full price beside each specification, including the Cicero's.
    await page.evaluate(() => { qa.game.saved.career.rep = 88000; });
    await page.click('#hub [data-go=garage]');
    await page.waitForSelector('#garage.on');
    assert.deepEqual(await page.locator('.cars small').evaluateAll(lines => lines.filter(line => line.scrollWidth > line.clientWidth).map(line => line.textContent)), []);
    await page.evaluate(() => qa.step(2));
    await page.evaluate(watchShaders);
    const step = (seconds) => page.evaluate((seconds) => qa.step(seconds), seconds);
    /** Where the lens stands from the car, radians and metres, and which way it looks from the bonnet. */
    const lens = () => page.evaluate(() => {
      qa.step(1 / 60);
      const { stage: { camera, hero: { body }, rig } } = qa, away = camera.position.clone().sub(body.position), gaze = away.clone();
      camera.getWorldDirection(gaze);
      return { round: Math.atan2(away.dot(body.right), away.dot(body.fwd)), up: away.dot(body.up), far: away.length(), look: Math.atan2(gaze.dot(body.right), gaze.dot(body.fwd)), seated: rig.seated, zoom: visualViewport.scale };
    });
    /** How far the lens has gone to its own right, which takes the near side of the car to the left. */
    const turned = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
    const from = { x: width * .72, y: touch ? 190 : 420 }, glass = touch && engine === 'chromium' ? await fingers(page, engine) : null;
    const press = () => glass ? glass.land(1, from) : page.mouse.move(from.x, from.y).then(() => page.mouse.down());
    const move = (right, down) => glass ? glass.slide(1, { x: from.x + right, y: from.y + down }) : page.mouse.move(from.x + right, from.y + down);
    const lift = () => glass ? glass.lift(1) : page.mouse.up();
    const drag = async (right, down) => {
      await press();
      for (let i = 1; i <= 8; i++) {
        await move(right * i / 8, down * i / 8);
        await step(1 / 60);
      }
    };

    // The car follows the hand, coasts when it is let go, and comes to rest.
    const still = await lens();
    await drag(-120, 60);
    const held = await lens();
    assert.ok(turned(still.round, held.round) > .5, `A drag turns the car at ${width}: ${JSON.stringify([still, held])}`);
    assert.ok(held.up > still.up + .4, 'and lifts the lens');
    await lift();
    await step(.4);
    const coasting = await lens();
    assert.ok(turned(held.round, coasting.round) > .05, 'It coasts');
    await step(2.2);
    const [rest, after] = [await lens(), (await step(.4), await lens())];
    assert.ok(Math.abs(turned(rest.round, after.round)) < .03, 'It comes to rest');
    await step(6);
    const idle = await lens();
    await step(1);
    assert.ok(Math.abs(turned(idle.round, (await lens()).round)) > .06, 'Left alone, it turns by itself');

    // Nearer and further, with the page itself never zoomed.
    if (glass) {
      await glass.land(1, { x: 150, y: 190 });
      await glass.land(2, { x: 210, y: 190 });
      await glass.slide(2, { x: 330, y: 190 });
      await step(1);
      await glass.lift(2);
      await glass.lift(1);
    } else if (!touch) {
      for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -200);
      await page.waitForTimeout(100);
    }
    await step(.6);
    const near = await lens();
    if (glass || !touch) assert.ok(near.far < idle.far - .8, `It comes nearer at ${width}: ${idle.far} to ${near.far}`);
    assert.ok(near.far > 3.5, 'but stays clear of the car');
    assert.equal(near.zoom, 1);

    if (glass) {
      await press();
      await glass.land(2, { x: 110, y: 190 });
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      assert.equal(await page.evaluate(() => qa.stage.rig.show.held), false, 'A hidden page lets go of both fingers');
      await glass.cancel();
    }

    // A drag that starts on the panel belongs to the panel.
    await step(4);
    const { x, y } = await page.locator('#garage .panel').boundingBox(), before = await page.evaluate(() => qa.stage.rig.show.f[0]);
    if (!touch) {
      await page.mouse.move(x + 60, y + 200);
      await page.mouse.down();
      await page.mouse.move(x + 260, y + 200);
      await page.mouse.up();
      assert.equal(await page.evaluate(() => qa.stage.rig.show.f[0]), before);
    }

    // Into the seat without a cut, round the cabin, on to another car, and out again.
    await page.click('#seen-from label:last-child');
    await step(.3);
    assert.equal((await lens()).seated, false, 'The lens is on its way');
    await step(1.4);
    const seat = await lens();
    assert.deepEqual([seat.seated, await page.isChecked('[name=seen-from][value=inside]')], [true, true]);
    await drag(-150, 0);
    await step(.5);
    assert.ok((await lens()).look > seat.look + .3, 'The driver looks round');
    await lift();
    await page.click('[data-ware=halsted]');
    await step(.4);
    assert.deepEqual([(await lens()).seated, await page.evaluate(() => qa.stage.style.car)], [true, 'halsted'], 'Another car is seen from the same seat');
    await step(8);
    assert.ok(Math.abs((await lens()).look - seat.look) < .05, 'Then back at the road');
    await page.click('#seen-from label:first-child');
    await step(1.6);
    assert.equal((await lens()).seated, false);
    // The shelf for the cabin opens in the cabin, and the switch says so.
    await page.click('[data-tab=accent]');
    await step(1.6);
    assert.deepEqual([(await lens()).seated, await page.isChecked('[name=seen-from][value=inside]')], [true, true]);

    // Asked for less motion, it cuts, and nothing moves that is not being moved.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.click('#seen-from label:first-child');
    const cut = await lens();
    assert.equal(cut.seated, false);
    await step(15);
    // The lens lags a little as the car changes lanes. The turntable would have gone well over a radian.
    assert.ok(Math.abs(turned(cut.round, (await lens()).round)) < .4);

    if (!touch) {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.waitForFunction(() => !qa.stage.rig.calm);
      await press();
      await page.evaluate(() => document.querySelector('[value=inside]').click());
      await move(-120, 0);
      await lift();
      await step(.4);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.waitForFunction(() => qa.stage.rig.calm);
      const inside = await lens();
      assert.ok(inside.seated && Math.abs(inside.look) < .05, 'The swing cuts to the seat without carrying the exterior drag inside');

      await press();
      await page.keyboard.press('Escape');
      await move(-120, 0);
      assert.equal(await page.evaluate(() => qa.stage.rig.show.held), false, 'The hub releases the garage drag');
      await lift();
      await page.click('#play');
      await step(.5);
      await page.keyboard.press('p');
      await page.keyboard.press('h');
      await press();
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      const orbit = () => page.evaluate(() => qa.stage.rig.photo.goal.orbit);
      const beforeBlur = await orbit();
      await move(-120, 0);
      await lift();
      assert.equal(await orbit(), beforeBlur);
      assert.equal(await page.isVisible('#photo'), false);
      await page.mouse.click(from.x, from.y);
      assert.equal(await page.isVisible('#photo'), true, 'A fresh tap restores the controls');
    }

    assert.deepEqual(await page.evaluate(() => {
      const node = document.querySelector('#garage'), { userSelect, webkitUserSelect, touchAction } = getComputedStyle(node);
      const open = ['touchstart', 'touchmove', 'gesturestart', 'contextmenu', 'selectstart'].filter((type) => node.dispatchEvent(new (type.startsWith('touch') ? TouchEvent : Event)(type, { bubbles: true, cancelable: true })));
      return [userSelect ?? webkitUserSelect, touchAction, matchMedia('(pointer: coarse)').matches ? open : []];
    }), ['none', 'none', []], 'No loupe, no callout, no scroll and no page zoom on the car');
    assert.deepEqual(await page.evaluate(() => [compiles, links]), [0, 0], 'No shader waits for the garage');
    assert.deepEqual(problems, []);
    await browser.close();
  }
  console.log(engine, 'passed the garage: orbit, coasting, turntable, zoom, cabin, calm motion and sealed touch');
}

/** Every stop a quick run can start from: the right road, weather and sound, room to drive, and a best run raced from the same place. */
async function checkStarts(url, engine) {
  const { browser, page, problems } = await openGame(url, { engine, width: 1440, height: 900, held: true, prepare: (page) => page.addInitScript(() => {
    // A saved run from before the district selector, on the deck above Lower Wacker.
    localStorage.nightline90 = JSON.stringify({ best: { score: 9800, combo: 3, topMph: 110, miles: 1,
      replay: { car: 'gt90', speed: 44, path: [2040000, 925, 0, 2040440, 925, 0, 2040880, 925, 0] } } });
  }) });
  await page.evaluate(() => qa.step(.5));
  await page.evaluate(watchShaders);
  const names = await page.locator('#from-stops label').evaluateAll((labels) => labels.map((label) => label.title));
  assert.equal(names.length, 8);
  const launched = () => page.evaluate(() => {
    const { game, sim, sim: { player, traffic, track } } = qa;
    let near = Infinity;
    for (let i = 0; i < traffic.count; i++) if (Math.abs(traffic.d[i] - player.d) < 2.4) near = Math.min(near, Math.abs(track.delta(player.s, traffic.s[i])));
    qa.step(.1);
    const state = { phase: game.phase, name: document.querySelector('#district-name').textContent, near, s: player.s };
    game.driver = (out) => qa.autopilot(sim, 44, out);
    qa.step(8, 1 / 30);
    game.driver = null;
    return { ...state, wrecked: sim.wrecked, damage: player.damage, further: track.delta(state.s, player.s), score: sim.scoring.score };
  });
  const home = async () => {
    await page.keyboard.press('Escape');
    await page.click('#pause [data-title]');
    await page.evaluate(() => qa.step(.4));
    await page.waitForSelector('#hub.on');
  };
  assert.match(await page.textContent('#plate-best'), /from Upper Wacker Drive$/);
  await page.evaluate(() => { qa.game.title(20400); qa.game.frame(1 / 60); });
  assert.equal(await page.evaluate(() => qa.stage.upper.visible), false);
  const tubes = () => page.evaluate(() => {
    const { lights: { data, start } } = qa.stage;
    let count = 0;
    for (let i = 0; i < start * 12; i += 12) if (data[i + 7] === Math.fround(.9) && data[i + 3] === Math.fround(.34)) count++;
    return count;
  });
  const below = await tubes();
  assert.ok(below > 150 && below <= 212, `Nearby tubes only, including the view behind the car (${below})`);
  const bank = await page.evaluate(() => {
    const { stage: { lights: { tunnel }, hero }, sim } = qa;
    let error = 0, live = 0, dim = 0, green = 0;
    for (let i = 0; i < tunnel.count; i++) {
      const d = tunnel.data, j = i * tunnel.stride, s = tunnel.keys[i];
      if (d[j + 7] !== Math.fround(.9)) continue;
      const f = sim.track.sampleAt(s + 6, 0, hero.frame);
      error = Math.max(error, Math.hypot(d[j] - d[j + 8] - 4.9 * f.ux, d[j + 1] - d[j + 9] - .02 - 4.9 * f.uy, d[j + 2] - d[j + 10] - 4.9 * f.uz));
      live++;
      if (Math.max(d[j + 4], d[j + 5]) < 3) dim++;
      if (d[j + 5] > d[j + 4]) green++;
    }
    return { error, live, dim, green };
  });
  assert.ok(bank.error < .06, `The glows stand above their reflections along the banked road normal (${bank.error} m)`);
  assert.deepEqual([bank.live, bank.dim, bank.green], [828, 80, 108]);
  await page.click('#race');
  await page.evaluate(() => qa.step(.3));
  assert.equal(await page.textContent('#district-name'), 'Upper Wacker Drive');
  assert.equal(await page.evaluate(() => qa.stage.upper.visible), true, 'The ghost starts above the tunnel at the same distance');
  assert.equal(await page.evaluate(() => qa.game.runFrom), 20400);
  assert.equal(await tubes(), 0, 'No Lower Wacker reflections on the upper road');
  assert.ok(await page.evaluate(() => {
    const { field, scenery } = qa.stage;
    const atPost = Math.fround(field.at(20420, 18.1, 2, true));
    return scenery.layers.some(({ ribbon }) => {
      const i = ribbon.keys.indexOf(20420);
      return i >= 0 && ribbon.data[i * ribbon.stride + 11] === atPost;
    });
  }), 'The post on Upper Wacker is lit by its own deck');
  await home();

  await page.click('#from-stops label:nth-child(6)');
  await page.click('#hub [data-go=garage]');
  await page.evaluate(() => qa.step(.5));
  assert.ok(await page.isVisible('#garage'), 'A pending district change cannot take back the screen');
  await page.keyboard.press('Escape');
  for (const [i, name] of names.entries()) {
    await page.click(`#from-stops label:nth-child(${i + 1})`);
    assert.equal(await page.textContent('#from output'), name);
    // Behind the menu the car drives on. Half the time it is left there until it has gone into another district.
    await page.evaluate((away) => {
      qa.step(.4);
      if (!away) return;
      qa.sim.reset((qa.sim.player.s + 6000) % qa.sim.track.length, 2, 41);
      qa.step(.1);
    }, i % 2);
    await page.click('#play');
    await page.evaluate(() => qa.step(.4));
    const run = await launched(), start = await page.evaluate((i) => {
      const input = document.querySelectorAll('#from-stops input')[i];
      return [input.checked, qa.game.runFrom];
    }, i);
    assert.deepEqual([run.phase, run.name, run.wrecked, run.damage, start[0]], ['drive', name, false, 0, true], JSON.stringify(run));
    assert.ok(run.near > 15 && run.further > 200, `${name}: ${JSON.stringify(run)}`);
    await home();
  }
  assert.deepEqual(await page.evaluate(() => [compiles, links]), [0, 0], 'No shader waits for a district');

  // The arrow keys go along the line, and Enter on it drives.
  await page.focus('#from-stops input:checked');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.textContent('#from output'), 'Lake Shore Drive');
  // Play straight after a pick starts there too, with no dip still to come that would take the run away.
  await page.keyboard.press('Enter');
  await page.evaluate(() => qa.step(1));
  assert.deepEqual(await page.evaluate(() => [qa.game.phase, document.querySelector('#district-name').textContent]), ['drive', 'Lake Shore Drive']);

  // A best run from here is raced from here, whatever stop is picked, and its ghost leaves from under the car.
  await page.evaluate(() => { qa.sim.scoring.score = 9e6; });
  await page.evaluate(() => {
    const { game, sim } = qa;
    game.driver = (out) => qa.autopilot(sim, 44, out);
    qa.step(3);
    game.driver = null;
  });
  await home();
  assert.match(await page.textContent('#plate-best'), /^Best run [\d,]+, from Lake Shore Drive$/);
  await page.click('#from-stops label:first-child');
  await page.evaluate(() => qa.step(.4));
  await page.click('#race');
  const chase = await page.evaluate(() => {
    const { game, sim, stage: { hero } } = qa, path = game.saved.best.replay.path, leads = [];
    for (let i = 0; i < 90; i++) {
      qa.step(1 / 60);
      if (game.phase === 'drive' && hero.lead !== null) leads.push(hero.lead);
    }
    return { off: Math.abs(sim.track.delta(path[0] / 100, game.runFrom)), name: document.querySelector('#district-name').textContent, first: leads[0], jump: Math.max(...leads.slice(1).map((lead, i) => Math.abs(lead - leads[i]))) };
  });
  assert.equal(chase.name, 'Lake Shore Drive');
  assert.ok(chase.off < 2 && Math.abs(chase.first) < 1 && chase.jump < 1, JSON.stringify(chase));
  const airfield = await page.evaluate(() => {
    const { game, sim, stage: { lights: { street }, hero, movers } } = qa;
    // The two verges run level from the outer shoulders as the road drops from an 8 m viaduct to grade.
    const heights = [];
    street.keys.forEach((s, i) => {
      const j = i * street.stride;
      const right = s === 5674;
      if (right ? street.data[j + 7] !== Math.fround(1.3) : (s !== 5510 && s !== 5990) || street.data[j + 7] !== 1.5) return;
      const f = sim.track.sample(s, hero.frame);
      heights.push(street.data[j + 1] - (f.py + (right ? 22.1 : -32.2) * f.ry - (s === 5990 ? 0 : 8)));
    });
    game.duel('redeye', 'ohare');
    qa.step(.1);
    const first = movers.jet.distance;
    qa.step(1);
    game.restart();
    qa.step(.1);
    return { first, again: movers.jet.distance, count: heights.length, low: Math.min(...heights), high: Math.max(...heights) };
  });
  assert.ok(airfield.count === 5 && airfield.low > .58 && airfield.high < .62, JSON.stringify(airfield));
  assert.ok(airfield.first < 2200 && Math.abs(airfield.first - airfield.again) < 1, JSON.stringify(airfield));
  assert.ok(await page.evaluate(() => qa.stage.scenery.layers.some(({ ribbon }) =>
    ribbon.count === 17 && ribbon.keys[0] === 7348 && ribbon.keys.every((s, i) =>
      Math.floor(ribbon.data[i * ribbon.stride + 7]) === -1 - (s - 7348) / 8)
  )), 'Each runway strobe keeps its place in the chase across the gap over the road');
  const flight = await page.evaluate(() => {
    const { movers, camera } = qa.stage, lights = new Float32Array(2400 * 12);
    // Stay on the approach until the pass is over, then seek back across its end.
    const draw = (dt) => movers.update(4656, 0, camera.position, dt, lights, 0, true);
    qa.game.title(4656);
    draw(0);
    const end = draw(12) * 12, jet = movers.jets.buffer.array;
    const cones = lights.subarray(0, end).filter((x, i) => i % 12 === 7 && x < 0).length;
    const tail = movers.jets.emitters.at(-1);
    const error = lights[end - 11] - (jet[1] + tail.fwd * (jet[5] - jet[1]) + tail.up / Math.hypot(1, jet[5] - jet[1]));
    const facing = Math.cos(lights[end - 1] - lights[end - 13]);
    draw(20);
    const live = movers.jet.distance;
    draw(6);
    movers.shift(-6);
    draw(0);
    return { live, replay: movers.jet.distance, cones, facing, error };
  });
  assert.ok(Math.abs(flight.live - flight.replay) < .01, JSON.stringify(flight));
  assert.ok(flight.cones === 3 && flight.facing < -.99 && Math.abs(flight.error) < .01, JSON.stringify(flight));
  const drift = await page.evaluate(() => {
    const { game, sim, stage } = qa, { jets } = stage.movers;
    game.duel('redeye', 'ohare');
    qa.step(2, 1 / 30);
    const time = sim.time, live = jets.buffer.array.slice(0, 3);
    sim.player.damage = 1;
    game.frame(1 / 60);
    qa.step(.5, 1 / 30);
    game.watch();
    game.replay.seek(time - stage.shown.time);
    stage.update(0);
    return Math.hypot(...live.map((v, i) => v - jets.buffer.array[i]));
  });
  assert.ok(drift < 1, `Opening a replay before the wreck comes to rest moved the jet ${drift} m`);
  assert.deepEqual(problems, []);
  await browser.close();
  console.log(engine, 'passed all eight starting districts, Play after a long wait and a best run raced from its own start');
}

async function checkMirrorGrid(url, engine) {
  for (const scale of [1, 1.5, 2, 3]) {
    const { browser, page, problems } = await openGame(url, { engine, width: 640, height: 400, scale, held: true });
    await page.evaluate(() => {
      const { mirrorPass } = qa.stage.pipeline;
      mirrorPass.fragmentShader = mirrorPass.fragmentShader.replace('float z = depthAt(here);', `
        vec2 sampleAt = here * vec2(textureSize(uDepth, 0));
        float d = texelFetch(uDepth, ivec2(sampleAt), 0).r;
        outColor = vec4(floor(sampleAt), length(fract(sampleAt) - .5), float(textureLod(uDepth, here, 0.).r == d));
        outImage = vec4(0.);
        return;
        float z = depthAt(here);`);
      mirrorPass.needsUpdate = true;
    });
    for (const [width, height] of [[639, 401], [400, 640], [643, 402], [390, 604]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(() => qa.stage.width === Math.round(innerWidth * devicePixelRatio) && qa.stage.height === Math.round(innerHeight * devicePixelRatio));
      const result = await page.evaluate(() => {
        const { pipeline, renderer } = qa.stage, { mirror, width: w, height: h } = pipeline, gl = renderer.getContext();
        const { width, height } = mirror, data = new Float32Array(width * height * 4);
        qa.step(1 / 60);
        renderer.setRenderTarget(mirror);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, data);
        renderer.setRenderTarget(null);
        if (gl.getError() !== gl.NO_ERROR) return 'mirror readback failed';
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const i = 4 * (y * width + x), u = Math.floor((x + .5) * w / width), v = Math.floor((y + .5) * h / height);
          if (data[i] !== u || data[i + 1] !== v || data[i + 2] > .001 || data[i + 3] !== 1) return { x, y, u, v, got: [...data.subarray(i, i + 4)] };
        }
        return [devicePixelRatio, width, height];
      });
      assert.deepEqual(result, [scale, Math.round(width * scale) >> 2, Math.round(height * scale) >> 2], `${engine} at ${width}×${height} and ${scale}x`);
    }
    assert.deepEqual(problems, []);
    await browser.close();
  }
  console.log(engine, 'passed mirror depth sampling across pixel densities and rotations');
}

/** The wet road is lit by the last frame's picture. At speed, what it shows still has to be where this frame would put it. */
async function checkReflections(url, engine) {
  const { browser, page, problems } = await openGame(url, { engine, width: 960, height: 600, held: true });
  await page.waitForSelector('#hub.on');
  await page.click('#play');
  await page.evaluate(async () => {
    await qa.stage.cars.load(qa.rivals[0].car);
    qa.step(1);
  });
  for (const [what, s, mode, [left, top, right, bottom], rival] of [
    ['lit windows from behind the car', 1700, 'close', [800, 300, 930, 400]],
    ['lit windows from the driver\'s seat', 1700, 'cockpit', [720, 250, 930, 330]],
    ['a barrel beside the car', 1749, 'close', [70, 336, 125, 385]],
    ['our own tail lamps', 1700, 'close', [370, 550, 575, 600]],
    ['the tail lamps of a car at our speed', 1700, 'close', [280, 318, 345, 370], { ahead: 12, speed: 65 }],
    ['the tail lamps of a slower car', 1700, 'close', [300, 318, 365, 370], { ahead: 14, speed: 44 }],
  ]) {
    const { across, up, match } = await page.evaluate(({ s, mode, rival, left, top, right, bottom }) => {
      const { game, stage, sim } = qa, { traffic, player } = sim, { probe } = stage.scenery, { uMirror } = stage.ramp.material.uniforms, gl = stage.renderer.getContext(), REACH = 32;
      game.setCamera(mode);
      sim.reset(s, 2, 65, .78);
      stage.rig.cut(sim);
      game.driver = (controls) => Object.assign(controls, { steer: 0, throttle: .6, brake: 0, boost: false, stabilise: false });
      for (let i = 89; i >= 0; i--) {
        traffic.count = 0;
        if (rival && i < 9) traffic.send(0, player, rival.ahead - (rival.speed - player.v) * i / 60, rival.speed);
        game.frame(1 / 60);
      }
      const grab = () => {
        const data = new Uint8Array(960 * 600 * 4);
        gl.readPixels(0, 0, 960, 600, gl.RGBA, gl.UNSIGNED_BYTE, data);
        return data;
      };
      const again = () => { stage.update(0); stage.render(); return grab(); };
      const { capture, drawPending } = probe, mirror = uMirror.value;
      const moving = grab();
      // The road also reflects a probe that is brought up to date a face at a time. Leave it as that frame saw it.
      probe.capture = probe.drawPending = () => {};
      const still = again();
      uMirror.value = new mirror.constructor();
      const bare = again();
      uMirror.value = mirror;
      Object.assign(probe, { capture, drawPending });
      /** What the mirror adds to the road, which is all that differs between the three. */
      const shown = (data, x, y) => {
        if (x < 0 || x > 959 || y < 0 || y > 599) return 0;
        const i = ((599 - y) * 960 + x) * 4;
        return Math.abs(data[i] - bare[i]) + Math.abs(data[i + 1] - bare[i + 1]) + Math.abs(data[i + 2] - bare[i + 2]);
      };
      const best = { match: -1 };
      for (let up = -REACH; up <= REACH; up++) for (let across = -REACH; across <= REACH; across++) {
        let ab = 0, aa = 0, bb = 0;
        for (let y = top; y < bottom; y += 2) for (let x = left; x < right; x += 2) {
          const a = shown(still, x, y), b = shown(moving, x + across, y - up);
          ab += a * b; aa += a * a; bb += b * b;
        }
        const match = ab / Math.sqrt(aa * bb + 1);
        if (match > best.match) Object.assign(best, { match, across, up });
      }
      return best;
    }, { s, mode, rival, left, top, right, bottom });
    const off = Math.hypot(across, up);
    assert.ok(off <= 4 && match > .8, `The reflection of ${what} is ${off.toFixed(1)} px out at speed, and ${match.toFixed(2)} like it`);
  }
  assert.deepEqual(problems, []);
  await browser.close();
  console.log(engine, 'passed reflections in place at speed');
}

/** The weather picked on the hub: it blows in over the cruising car, a quick run keeps it, and nothing else is given it. */
async function checkWeather(url, engine) {
  for (const { width, height, touch } of [{ width: 1440, height: 900, touch: false }, { width: 390, height: 844, touch: true }]) {
    const { browser, page, problems } = await openGame(url, { engine, width, height, touch, held: true, prepare: (page) => page.addInitScript(() => {
      localStorage.nightline90 ??= JSON.stringify({ rain: 'hail', career: { credits: 0, rep: 0, owned: [], stages: {}, stars: { 'first-shift': 3, 'toll-tow': 3, runway: 3, 'final-approach': 3, 'rush-hour': 3 } },
        best: { score: 9800, combo: 3, topMph: 110, miles: 1, replay: { car: 'gt90', speed: 44, path: [2500000, 925, 0, 2500440, 925, 0, 2500880, 925, 0] } } });
    }) });
    await page.emulateMedia({ reducedMotion: touch ? 'reduce' : 'no-preference' });
    const press = (selector) => touch ? page.tap(selector) : page.click(selector);
    const step = (seconds) => page.evaluate((seconds) => qa.step(seconds), seconds);
    const sky = () => page.evaluate(() => [qa.game.phase, qa.sim.storm.held]);
    const checked = () => page.locator('#weather label:has(:checked)').textContent();
    const home = async () => {
      await page.keyboard.press('Escape');
      await press('#pause [data-title]');
      await step(.4);
      await page.waitForSelector('#hub.on');
    };
    await step(1);
    await page.evaluate(watchShaders);
    if (!touch) {
      const shore = await page.evaluate(() => {
        const { sim, stage } = qa, { street } = stage.lights;
        const lamps = new Float32Array(4 * street.stride), warm = [];
        for (const s of [31832, 34200]) {
          const count = street.copy(s, s + 1, lamps);
          for (let i = 0; i < count * street.stride; i += street.stride) {
            if (lamps[i + 7] < 0) warm.push(lamps[i + 4] > lamps[i + 6]);
          }
        }
        // The coping leans with the road. Measure across it in the same frame as the barrier.
        const f = sim.track.sample(23504, stage.hero.frame);
        street.copy(f.s, f.s + 1, lamps);
        const d = (lamps[0] - f.px) * f.rx + (lamps[1] - f.py) * f.ry + (lamps[2] - f.pz) * f.rz;
        return { warm, d };
      });
      assert.deepEqual(shore.warm, [true, true, true, true], 'Both lamps on the second panel of each span are sodium');
      assert.ok(Math.abs(shore.d - 18.35) < .085, `Glint on the banked coping at ${shore.d}`);
    }
    assert.deepEqual(await page.locator('#weather label').allTextContents(), ['Fronts', 'Drizzle', 'Downpour', 'Squall']);
    assert.deepEqual([await checked(), await sky()], ['Fronts', ['title', null]], 'Weather the game does not know falls back to the fronts');

    // Start at the lake, under open sky, once the camera has come to rest.
    await press('#from-stops [title="Lake Shore Drive"]');
    await step(2.5);
    for (const [name, rain] of [['Squall', 1], ['Drizzle', .2], ['Downpour', .78], ['Fronts', null], ['Squall', 1]]) {
      const before = await page.evaluate(() => [qa.stage.rain.mesh.geometry.instanceCount, qa.sim.pose.s]);
      await press(`#weather label:has-text("${name}")`);
      assert.deepEqual([await checked(), await sky()], [name, ['title', rain]]);
      const turn = await page.evaluate(() => {
        const { stage, sim, step } = qa, { geometry } = stage.rain.mesh, eye = stage.camera.position, { position } = stage.hero.body;
        const full = 9000 * stage.level.rain, drops = [], spots = [], lit = [], wash = [];
        for (let i = 0; i < 120; i++) {
          step(1 / 60);
          drops.push(geometry.instanceCount / full);
          spots.push(eye.distanceTo(position));
          lit.push(stage.pipeline.postData[6]);
          wash.push(stage.hero.exterior[0].material.uniforms.uLamp.value[4], stage.hero.interior[0].material.uniforms.uLamp.value[4]);
        }
        const widest = (list) => Math.max(...list.slice(1).map((x, i) => Math.abs(x - list[i])));
        return { first: drops[0], last: drops.at(-1), rain: sim.storm.intensity, gust: widest(drops), cut: widest(spots), dark: Math.min(...lit), wash: [0, 1].map((k) => Math.max(...wash.filter((_, i) => i % 2 === k))), full };
      });
      assert.ok(Math.abs(turn.first - before[0] / turn.full) < .02 && turn.gust < .02, `${name} blows in: ${JSON.stringify(turn)}`);
      assert.ok(turn.cut < .3 && turn.dark === 1, `The camera stays with the car and the picture never dips: ${JSON.stringify(turn)}`);
      assert.ok(turn.wash.every((x) => touch ? x < .001 : x > .5), `Street light washes over the body and the cabin, but not in calm motion: ${turn.wash}`);
      assert.ok(Math.abs(turn.last - turn.rain) < .001 && (rain === null || turn.rain === rain), JSON.stringify(turn));
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.nightline90).rain), rain);
    }

    // The run keeps it, however it is started again.
    await press('#play');
    await step(1);
    assert.deepEqual([await sky(), await page.textContent('#district-name')], [['drive', 1], 'Lake Shore Drive']);
    await page.keyboard.press('KeyR');
    await step(.5);
    assert.deepEqual(await sky(), ['drive', 1], 'R');
    await page.keyboard.press('Escape');
    await press('#pause [data-restart]');
    await step(.5);
    assert.deepEqual(await sky(), ['drive', 1], 'Restart on the pause sheet');
    // Switch motion preferences during a bolt. The reduced light belongs to this instant of the storm.
    const light = () => page.evaluate(() => qa.stage.rain.mesh.material.uniforms.uFlash.value);
    await page.evaluate(() => {
      qa.sim.storm.phase = 46.99;
      qa.step(1 / 60);
    });
    if (!touch) {
      assert.ok(await light() > .3);
      await page.emulateMedia({ reducedMotion: 'reduce' });
    }
    await page.waitForFunction(() => qa.stage.rig.calm);
    await step(1 / 60);
    const glow = await light();
    assert.ok(glow > 0 && glow < .1, `Low lightning after reducing motion: ${glow}`);
    await page.evaluate(() => {
      qa.sim.emit({ kind: 'wreck', side: 0 });
      qa.step(1.5);
    });
    await press('#result-replay');
    await step(.4);
    await page.evaluate(() => {
      qa.game.replay.seek(0);
      qa.step(.65);
      qa.game.replay.play(false);
    });
    const lit = await light();
    assert.ok(lit > 0 && lit < .1);
    await page.evaluate(() => {
      qa.game.replay.seek(qa.game.replay.length);
      qa.step(1 / 60);
    });
    assert.equal(await light(), 0, 'Seeking past the strike clears the light even with the replay paused');
    await press('#replay-photo');
    await step(.1);
    assert.equal(await light(), 0);
    await press('#photo-exit');
    await press('#replay-back');
    await step(.4);
    await press('#result-again');
    await step(.5);
    assert.deepEqual(await sky(), ['drive', 1], 'Again on the results');
    await home();
    assert.deepEqual([await checked(), await sky()], ['Squall', ['title', 1]]);

    // A challenge brings its own weather. A rival and the ghost are met in the fronts. The hub has the squall back after each.
    const career = async (stop, button) => {
      await press('#hub [data-go=career]');
      await press(`#line button:nth-child(${stop})`);
      await press(button);
    };
    for (const [name, start, rain] of [
      ['a challenge', () => career(1, '#cards article .slab'), null],
      ['Storm Survival', () => career(7, '#cards article:has-text("Storm Survival") .slab'), 1],
      ['a rival', () => career(1, '.rival .slab'), null],
      ['the best run', () => page.evaluate(() => document.querySelector('#race').click()), null],
    ]) {
      // From a drizzle, so that a storm can only be the challenge's own.
      const picked = rain ? ['Drizzle', .2] : ['Squall', 1];
      await press(`#weather label:has-text("${picked[0]}")`);
      await start();
      await step(.5);
      assert.deepEqual(await sky(), ['drive', rain], name);
      await page.keyboard.press('KeyR');
      await step(.5);
      assert.deepEqual(await sky(), ['drive', rain], `${name}, started again`);
      await home();
      assert.deepEqual([await checked(), await sky()], [picked[0], ['title', picked[1]]], `Back from ${name}`);
    }
    assert.deepEqual(await page.evaluate(() => [compiles, links]), [0, 0], 'No shader waits for the weather');

    // The arrow keys move along it, and the next visit opens on it.
    await page.focus('#weather input:checked');
    await page.keyboard.press('ArrowLeft');
    assert.deepEqual([await checked(), await sky()], ['Downpour', ['title', .78]]);
    await page.reload();
    await page.waitForFunction(() => window.qa);
    await step(.5);
    assert.deepEqual([await checked(), await sky()], ['Downpour', ['title', .78]]);
    if (!touch) {
      // A cold mirror has the last frame's sky. The pavement must catch the first pulse of a bolt too.
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.waitForFunction(() => !qa.stage.rig.calm);
      const [dark, strike, next] = await page.evaluate(() => {
        const { stage, sim } = qa, gl = stage.renderer.getContext(), pixels = new Uint8Array(24 * 24 * 4);
        stage.resize(960, 640, 1);
        sim.reset(24600, 2, 0, 1);
        stage.rig.mode = 'far';
        stage.rig.cut(sim, 'drive');
        const road = () => {
          stage.update(0);
          stage.render();
          gl.readPixels(840, 144, 24, 24, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          return pixels.reduce((sum, v, i) => sum + (i % 4 === 1 ? v : 0), 0) / (24 * 24);
        };
        road();
        const before = road();
        sim.storm.phase = 47 - 1 / 120;
        sim.storm.step(1 / 120, 1);
        const flash = road();
        sim.storm.step(1 / 30, 1);
        return [before, flash, road()];
      });
      assert.ok(strike - dark > (next - dark) / 2, `Lightning on the wet road: ${dark} → ${strike} → ${next}`);
      // Re-composite the same scene with the swept sectors enabled and disabled.
      const fan = await page.evaluate(() => {
        const { stage, sim } = qa, { rig, pipeline, renderer } = stage, gl = renderer.getContext();
        sim.reset(22404, 1, 52, 1);
        rig.mode = 'cockpit';
        rig.cut(sim, 'drive');
        const { windshield: glass } = sim;
        glass.reset(0);
        const pixels = () => {
          const data = new Uint8Array(960 * 640 * 4);
          gl.readPixels(0, 0, 960, 640, gl.RGBA, gl.UNSIGNED_BYTE, data);
          return data;
        };
        const contrast = () => {
          stage.update(0);
          stage.render();
          const withFan = pixels();
          pipeline.glassData[14] = pipeline.glassData[18] = 0;
          renderer.render(pipeline.postScene, pipeline.lens);
          const without = pixels();
          return withFan.some((value, i) => Math.abs(value - without[i]) > 1);
        };
        for (let i = 0; i < 6; i++) glass.step(1 / 120, 1, 52, 0);
        const parked = contrast();
        for (let i = 0; i < 42; i++) glass.step(1 / 120, 1, 52, 0);
        return [parked, contrast()];
      });
      assert.deepEqual(fan, [false, true], 'On leaving shelter the first wipe leaves a trace only after the motor starts');
      // Beacons, an arrow board, a trap's flash and lightning light the water on the glass, and the first three the rain in the air.
      const lit = await page.evaluate(() => {
        const { stage, sim } = qa, { rig, pipeline, renderer, rain: { mesh } } = stage, gl = renderer.getContext();
        const frame = stage.lights.halos.material.uniforms.uFrame.value, data = new Uint8Array(960 * 640 * 4);
        const grab = () => { gl.readPixels(0, 0, 960, 640, gl.RGBA, gl.UNSIGNED_BYTE, data); return data.slice(); };
        // A blue beacon `ahead` metres up the road, over the bonnet.
        const beacon = (ahead) => {
          const { position: p, fwd: f } = stage.hero.body;
          frame.set([p.x + f.x * ahead, p.y + 2.5, p.z + f.z * ahead, .045, .12, .44, 3.39, 1], 76);
        };
        const dark = () => frame.fill(0, 76);
        const glass = () => { renderer.render(pipeline.postScene, pipeline.lens); return grab(); };
        /** Share of the picture that got bluer. */
        const bluer = (a, b) => {
          let count = 0;
          for (let i = 2; i < a.length; i += 4) if (b[i] - a[i] > 2) count++;
          return count / (a.length / 4);
        };
        /** How many pixels stand out from all four of their neighbours. */
        const specks = (a) => {
          let count = 0;
          for (let y = 300; y < 639; y++) for (let x = 1; x < 959; x++) {
            const i = (y * 960 + x) * 4 + 1;
            const over = [i - 4, i + 4, i - 3840, i + 3840].map((j) => a[i] - a[j]);
            if (Math.min(...over) > 24 || Math.max(...over) < -24) count++;
          }
          return count;
        };
        stage.update(0);
        stage.render();
        dark();
        frame[19] = 0;
        const calm = glass();
        beacon(9);
        const blue = bluer(calm, glass());
        dark();
        frame[19] = .66;
        const bolt = bluer(calm, glass());
        frame[19] = 0;
        const after = bluer(calm, glass());
        // The same glass with no water on it.
        frame[69] = 0;
        const clear = glass();
        beacon(9);
        const dry = bluer(clear, glass());

        rig.mode = 'far';
        rig.cut(sim, 'drive');
        stage.update(0);
        // The rain alone, over the sky, where nothing else is near enough to be lit.
        const drops = (on) => {
          if (on) beacon(4); else dark();
          const sum = [true, false].map((shown) => {
            mesh.visible = shown;
            stage.render();
            stage.render();
            let blue = 0;
            for (let i = 2 + 960 * 480 * 4, a = grab(); i < a.length; i += 4) blue += a[i];
            return blue;
          });
          return (sum[0] - sum[1]) / (960 * 160);
        };
        const air = [drops(false), drops(true)];
        mesh.visible = true;
        return { blue, bolt, after, dry, air, specks: [specks(clear), specks(calm)] };
      });
      assert.ok(lit.blue > .01 && lit.blue < .2, `The beads catch a beacon, and the glass between them does not: ${lit.blue}`);
      assert.ok(lit.bolt > .01, `The glass catches a bolt: ${lit.bolt}`);
      assert.deepEqual([lit.after, lit.dry], [0, 0], 'Nothing is left behind, and dry glass shows nothing');
      assert.ok(lit.specks[1] < lit.specks[0] + 400, `Signs and paint stay in one piece behind the fine beads: ${lit.specks}`);
      assert.ok(lit.air[0] > 0 && lit.air[1] > lit.air[0] * 1.15, `Rain falls through the light of a beacon: ${lit.air}`);
    }
    assert.deepEqual(problems, []);
    await browser.close();
  }
  console.log(engine, 'passed the weather: four to pick, blown in without a cut, kept by quick runs and out of everything else');
}

/** The traffic picked on the hub: the road changes in the dark, a quick run keeps it, and nothing else is given it. */
async function checkTraffic(url, engine) {
  for (const { width, height, touch } of [{ width: 1440, height: 900, touch: false }, { width: 390, height: 844, touch: true }]) {
    const { browser, page, problems } = await openGame(url, { engine, width, height, touch, held: true, prepare: (page) => page.addInitScript(() => {
      localStorage.nightline90 ??= JSON.stringify({ rain: .2, crowd: 'packed', career: { credits: 0, rep: 0, owned: [], stages: {}, stars: { 'first-shift': 3, 'toll-tow': 3, runway: 3, 'final-approach': 3 } },
        best: { score: 9800, combo: 3, topMph: 110, miles: 1, replay: { car: 'gt90', speed: 44, path: [2500000, 925, 0, 2500440, 925, 0, 2500880, 925, 0] } } });
    }) });
    const press = (selector) => touch ? page.tap(selector) : page.click(selector);
    const step = (seconds) => page.evaluate((seconds) => qa.step(seconds), seconds);
    const road = () => page.evaluate(() => [qa.game.phase, qa.sim.traffic.crowd]);
    const checked = () => page.locator('#traffic label:has(:checked)').textContent();
    const pick = (name) => press(`#traffic label:has-text("${name}")`);
    const home = async () => {
      await page.keyboard.press('Escape');
      await press('#pause [data-title]');
      await step(.4);
      await page.waitForSelector('#hub.on');
    };
    await step(1);
    await page.evaluate(watchShaders);
    assert.deepEqual(await page.locator('#traffic label').allTextContents(), ['Light', 'Regular', 'Rush Hour']);
    assert.deepEqual([await checked(), await road()], ['Regular', ['title', 1]], 'Traffic the game does not know falls back to regular');

    // Cars come and go only while the picture is black, and the weather stays as it was.
    const counts = {};
    for (const [name, crowd] of [['Rush Hour', 1.3], ['Light', .65], ['Regular', 1], ['Rush Hour', 1.3]]) {
      await pick(name);
      const change = await page.evaluate(() => {
        const { stage, sim, step } = qa, { traffic } = sim;
        let seen = null;
        for (let i = 0; i < 60; i++) {
          const before = traffic.crowd;
          step(1 / 60);
          if (before !== traffic.crowd) seen = { light: stage.pipeline.postData[6], crowd: traffic.crowd, count: traffic.count };
        }
        return { ...seen, after: stage.pipeline.postData[6] };
      });
      if (name in counts) continue;
      counts[name] = change.count;
      assert.ok(change.crowd === crowd && change.light < .05 && change.after === 1, `${name} arrives in the dark: ${JSON.stringify(change)}`);
      assert.deepEqual([await checked(), await road(), await page.evaluate(() => [JSON.parse(localStorage.nightline90).crowd, qa.sim.storm.held])], [name, ['title', crowd], [crowd, .2]]);
    }
    assert.ok(counts.Light * 1.3 < counts.Regular && counts.Regular * 1.15 < counts['Rush Hour'], `Each pick is busier: ${JSON.stringify(counts)}`);

    // Play straight after a pick starts in it, and so does every run after.
    await pick('Light');
    await press('#play');
    await step(.6);
    assert.deepEqual(await road(), ['drive', .65]);
    await page.keyboard.press('KeyR');
    await step(.5);
    assert.deepEqual(await road(), ['drive', .65], 'R');
    await page.keyboard.press('Escape');
    await press('#pause [data-restart]');
    await step(.5);
    assert.deepEqual(await road(), ['drive', .65], 'Restart on the pause sheet');
    await page.evaluate(() => {
      qa.sim.emit({ kind: 'wreck', side: 0 });
      qa.step(1.5);
    });
    await press('#result-again');
    await step(.5);
    assert.deepEqual(await road(), ['drive', .65], 'Again on the results');
    await home();
    // A pick the driver walks away from is still the one they get.
    await pick('Rush Hour');
    await press('[data-go=garage]');
    await step(.5);
    await press('#garage .back');
    await step(.5);
    assert.deepEqual([await checked(), await road()], ['Rush Hour', ['title', 1.3]], 'The hub previews the saved pick after a cancelled transition');
    await press('#play');
    await step(.6);
    assert.deepEqual(await road(), ['drive', 1.3], 'Picked on the way to the garage');
    await home();

    const career = async (stop, button) => {
      await press('#hub [data-go=career]');
      await press(`#line button:nth-child(${stop})`);
      await press(button);
    };
    for (const [name, start, crowd] of [
      ['a challenge', () => career(1, '#cards article .slab'), 1],
      ['Kennedy Rush Hour', () => career(3, '#cards article:has-text("Kennedy Rush Hour") .slab'), 1.3],
      ['a rival', () => career(1, '.rival .slab'), 1],
      ['the best run', () => page.evaluate(() => document.querySelector('#race').click()), 1],
    ]) {
      // From light traffic, so that a busy road can only be the challenge's own.
      const [label, picked] = crowd > 1 ? ['Light', .65] : ['Rush Hour', 1.3];
      await pick(label);
      await step(.4);
      await start();
      await step(.5);
      assert.deepEqual(await road(), ['drive', crowd], name);
      await page.keyboard.press('KeyR');
      await step(.5);
      assert.deepEqual(await road(), ['drive', crowd], `${name}, started again`);
      await home();
      assert.deepEqual([await checked(), await road()], [label, ['title', picked]], `Back from ${name}`);
    }
    assert.deepEqual(await page.evaluate(() => [compiles, links]), [0, 0], 'No shader waits for the traffic');

    await page.focus('#traffic input:checked');
    await page.keyboard.press('ArrowLeft');
    await step(.4);
    assert.deepEqual([await checked(), await road()], ['Regular', ['title', 1]]);
    await page.keyboard.press('ArrowLeft');
    await page.reload();
    await page.waitForFunction(() => window.qa);
    await step(.5);
    assert.deepEqual([await checked(), await road()], ['Light', ['title', .65]], 'The next visit opens on it');
    assert.deepEqual(problems, []);
    await browser.close();
  }
  console.log(engine, 'passed the traffic: three to pick, changed in the dark, kept by quick runs and out of everything else');
}

/** Rev and Beams in the garage: the real revs, dials, sound and lamps, from a finger, a mouse and the keys, all put back on the way out. */
async function checkShowCar(url, engine) {
  for (const [width, height, touch] of [[1440, 900, false], [390, 844, true]]) {
    const { browser, page, problems } = await openGame(url, { engine, width, height, touch, held: true, prepare: (page) => page.addInitScript(seed) });
    const press = (selector) => touch ? page.tap(selector) : page.click(selector);
    const step = (seconds) => page.evaluate((seconds) => qa.step(seconds), seconds);
    /** What is seen, heard and driven, and what the buttons say. */
    const car = () => page.evaluate(() => {
      qa.step(1 / 60);
      const { stage: { showCar, hero, dash }, game: { mix }, sim } = qa, [rev, , rpm] = showCar.f;
      return { rev, rpm, heard: mix.rpm, voice: mix.presence, dial: dash.uniforms.uDash.value[9] / .94, road: sim.player.rpm, beams: +hero.beams.toFixed(2),
        held: document.querySelector('#rev').classList.contains('held'), pressed: document.querySelector('#beams').ariaPressed };
    });
    const quiet = async (why) => {
      const { rev, rpm, road, held, voice } = await car();
      assert.deepEqual([rev, rpm === road, held], [0, true, false], why);
      assert.ok(voice < .4, why);
    };
    const { x, y } = await page.evaluate(() => {
      qa.step(.5);
      document.querySelector('#hub [data-go=garage]').click();
      qa.step(2);
      const { left, top, width, height } = document.querySelector('#rev').getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    });
    await page.evaluate(watchShaders);
    await quiet('Nobody is in the seat yet');

    // The page can go to sleep before the first frame of a blip.
    await page.keyboard.down('KeyR');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.keyboard.up('KeyR');
    await quiet('Returning to the tab');

    // Held down it goes past the red line and stays there, even when the finger slides off. Let go, it settles.
    const finger = touch ? await fingers(page, engine) : null;
    const down = () => finger ? finger.land(1, { x, y }) : page.mouse.move(x, y).then(() => page.mouse.down());
    const slide = () => finger ? finger.slide(1, { x: x - 60, y: y - 90 }) : page.mouse.move(x - 60, y - 90);
    const up = () => finger ? finger.lift(1) : page.mouse.up();
    await down();
    await step(1);
    await slide();
    await step(.3);
    const flat = await car();
    assert.ok(flat.rev > .99 && flat.rpm > .85 && flat.heard === flat.rpm && flat.voice > .98 && flat.held, `Held: ${JSON.stringify(flat)}`);
    assert.ok(flat.road < .85, 'The car on the road drives as it did');
    assert.equal(await page.evaluate(() => qa.stage.rig.show.held), false, 'The pedal does not turn the car');
    await page.keyboard.press('KeyR');
    assert.equal((await car()).held, true, 'Releasing R leaves the pedal under the pointer down');
    await up();
    assert.equal((await car()).held, false);
    await step(3.5);
    await quiet('Let go');
    if (await page.evaluate(() => !!qa.game.mixer.context)) {
      await page.waitForFunction(() => {
        const { mixer } = qa.game;
        return mixer.loops.size && mixer.context.currentTime - mixer.f[3] > .6;
      });
      await page.keyboard.down('KeyR');
      await step(.8);
      const lifted = () => page.evaluate(() => qa.game.mixer.f[3]);
      const before = await lifted();
      await page.keyboard.press('Escape');
      await quiet('Closing the garage');
      assert.equal(await lifted(), before, 'Closing the garage is silent even at high road RPM');
      await page.keyboard.up('KeyR');
      await press('#hub [data-go=garage]');
      await step(2);
    }
    // A tap is a blip.
    await press('#rev');
    await step(.2);
    assert.ok((await car()).rev > .4, 'A tap blips');
    await step(3.5);
    await quiet('After the blip');

    // The keys work whatever has the focus, and the dials in the cabin go round with the engine.
    await press('#seen-from label:last-child');
    await step(2);
    await page.keyboard.down('KeyR');
    await down();
    await up();
    await step(.8);
    const seat = await car();
    assert.ok(seat.rev > .95 && seat.held && Math.abs(seat.dial - seat.rpm) < .001, `R in the cabin: ${JSON.stringify(seat)}`);
    await page.keyboard.up('KeyR');
    await step(3.5);
    await quiet('R up');
    await page.keyboard.press('KeyH');
    assert.deepEqual([(await car()).beams, (await car()).pressed], [1, 'true'], 'H puts the high beams on');
    await page.keyboard.press('KeyH');
    await step(1);
    assert.deepEqual([(await car()).beams, (await car()).pressed], [0, 'false'], 'and off');
    if (!touch) {
      await page.focus('#rev');
      await page.keyboard.press('Enter');
      await step(.2);
      assert.ok((await car()).rev > .4, 'Enter on the button blips');
      await step(3.5);
    }

    // One press, one change. The beams stay on for the next car, and it has not been revved.
    await press('#beams');
    await step(.1);
    assert.deepEqual([(await car()).beams, (await car()).pressed], [1, 'true']);
    await page.keyboard.down('KeyR');
    await step(.6);
    await page.evaluate(() => document.querySelector('[data-ware=cybertruck]').click());
    await quiet('Another car');
    assert.equal((await car()).beams, 1);
    await page.keyboard.up('KeyR');
    // The truck has motors, not an engine. They answer too, on a machine that can play sound.
    const audible = await page.evaluate(() => {
      void qa.game.mixer.unlock();
      return !!qa.game.mixer.context;
    });
    if (audible) await page.waitForFunction(() => qa.game.mixer.loops.size);
    await step(.1);
    const whine = () => page.evaluate(() => qa.game.mixer.levels.rateMotor), cruise = await whine();
    await page.keyboard.down('KeyR');
    await step(.8);
    if (audible) assert.ok(await whine() > cruise * 1.4, `The motors spin up: ${cruise} to ${await whine()}`);
    // The window losing the driver takes the foot off.
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await step(3.5);
    await quiet('Blur');
    await page.keyboard.up('KeyR');

    // A window between a phone and a desk still has the whole bar beside the panel.
    if (!touch) {
      await page.setViewportSize({ width: 768, height: 600 });
      const { left, right, panel } = await page.evaluate(() => {
        const box = (selector) => document.querySelector(selector).getBoundingClientRect();
        return { left: box('#seen-from').left, right: box('#beams').right, panel: box('#garage .panel').right };
      });
      assert.ok(left >= panel && right <= 768 - 24, `The bar runs from ${left} to ${right}, beside a panel that ends at ${panel}`);
      await page.setViewportSize({ width, height });
    }

    // With less motion the shift lights never flash.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => qa.stage.rig.calm);
    await page.keyboard.down('KeyR');
    await step(1.5);
    const calm = await page.evaluate(() => [qa.stage.showCar.f[2], qa.stage.dash.uniforms.uRed.value]);
    assert.ok(calm[0] > .6 && calm[0] < calm[1], `Calm: ${calm}`);

    // Out of the door with the gas down and the beams on: nothing follows the car onto the road.
    await page.keyboard.press('Escape');
    await page.waitForSelector('#hub.on');
    await quiet('Back on the hub');
    await step(1);
    assert.deepEqual([(await car()).beams, (await car()).pressed], [0, 'false']);
    await page.keyboard.up('KeyR');
    await press('#play');
    await step(1);
    await page.keyboard.press('KeyH');
    await page.keyboard.press('KeyR');
    assert.equal((await car()).pressed, 'false', 'On the road H flashes at the driver ahead');
    assert.equal(await page.evaluate(() => qa.stage.showCar.beams || qa.stage.showCar.f[0] > 0), false);

    assert.deepEqual(await page.evaluate(() => matchMedia('(pointer: coarse)').matches ? ['#rev', '#beams'].flatMap((id) =>
      ['touchstart', 'touchmove', 'gesturestart', 'contextmenu', 'selectstart'].filter((type) => document.querySelector(id).dispatchEvent(new (type.startsWith('touch') ? TouchEvent : Event)(type, { bubbles: true, cancelable: true })))) : []), [], 'No loupe, no callout and no scroll under a held thumb');
    assert.deepEqual(await page.evaluate(() => [compiles, links]), [0, 0], 'No shader waits for the revs or the beams');
    assert.deepEqual(problems, []);
    await browser.close();
  }
  console.log(engine, 'passed the car on show: revs held, tapped and keyed, dials, motors, beams, and nothing left on at the door');
}

/** Fingers on the glass. Chromium takes them through its own input queue. WebKit has no way in for a second finger, so its page is sent the same events. */
async function fingers(page, engine) {
  if (engine === 'chromium') {
    const queue = await page.context().newCDPSession(page), down = new Map();
    const send = (type, touchPoints) => queue.send('Input.dispatchTouchEvent', { type, touchPoints });
    return {
      land: (id, at) => send('touchStart', [...down.set(id, { ...at, id }).values()]),
      slide: (id, at) => send('touchMove', [...down.set(id, { ...at, id }).values()]),
      async lift(id) {
        const finger = down.get(id);
        down.delete(id);
        await send('touchEnd', [finger]);
      },
      async cancel() {
        down.clear();
        await send('touchCancel', []);
      },
    };
  }
  const down = await page.evaluateHandle(() => new Map());
  const send = (kind, id, at) => down.evaluate((down, [kind, id, at]) => {
    if (kind === 'down') down.set(id, document.elementFromPoint(at.x, at.y));
    const target = down.get(id), ends = kind === 'up' || kind === 'cancel';
    target.dispatchEvent(new PointerEvent(`pointer${kind}`, { bubbles: true, pointerId: id, pointerType: 'touch', clientX: at?.x, clientY: at?.y }));
    if (ends) down.delete(id);
    // A made-up touch event cannot carry a list of fingers here, so only the last to leave sends its ending.
    if (!ends || !down.size) target.dispatchEvent(new TouchEvent({ down: 'touchstart', move: 'touchmove', up: 'touchend', cancel: 'touchcancel' }[kind], { bubbles: true, cancelable: true }));
  }, [kind, id, at]);
  return {
    land: (id, at) => send('down', id, at),
    slide: (id, at) => send('move', id, at),
    lift: (id) => send('up', id),
    cancel: async () => { for (const id of await down.evaluate((down) => [...down.keys()])) await send('cancel', id); },
  };
}

/** Both thumbs at work: what each pedal does, what the browser is not allowed to do, and how it all lets go. */
async function checkThumbs(url, engine) {
  const { browser, page, problems } = await openGame(url, { engine, width: 390, height: 844, touch: true, scale: 2, prepare: (page) => page.addInitScript(seed) });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('#hub.on');
  await page.evaluate(() => qa.hold(true));
  const glass = await fingers(page, engine);
  const middle = async (selector) => {
    const { x, y, width, height } = await page.locator(selector).boundingBox();
    return { x: x + width / 2, y: y + height / 2 };
  };
  /** What the car is told and does over the next moment, from a steady 40 m/s in a clear lane. */
  const drive = () => page.evaluate(() => {
    const { sim, step } = qa, { player } = sim;
    sim.reset(250, 2, 40);
    step(.5);
    return { throttle: player.throttle, brake: player.braking > 0, boost: player.boosting, steer: Math.sign(player.steer), pull: Math.sign(player.v - 40) };
  });
  const held = () => page.locator('#touch .held').evaluateAll((nodes) => nodes.map((node) => node.id.replace(/^(touch|steer)-/, '')).sort());
  const idle = { throttle: 0, brake: false, boost: false, steer: 0, pull: -1 };
  await page.evaluate(() => {
    window.leaks = [];
    window.activePointers = new Set();
    addEventListener('pointerdown', (e) => activePointers.add(e.pointerId), true);
    for (const type of ['pointerup', 'pointercancel']) addEventListener(type, (e) => activePointers.delete(e.pointerId), true);
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'gesturestart', 'gesturechange', 'contextmenu', 'selectstart']) {
      addEventListener(type, (e) => { if (qa.game.phase === 'drive' && !qa.game.paused && e.cancelable && !e.defaultPrevented) leaks.push(`${type} on ${e.target.id}`); });
    }
  });
  await page.tap('#play');
  // Out of the autopilot's hands first.
  await page.evaluate(() => qa.step(3, 1 / 30));

  // A tablet can go into a narrow window without the driver lifting either thumb.
  await page.setViewportSize({ width: 1180, height: 820 });
  const wide = await page.locator('#steer-pad').boundingBox();
  await glass.land(1, { x: 180, y: wide.y + 50 });
  await page.setViewportSize({ width: 375, height: 667 });
  const narrow = await page.locator('#steer-pad').boundingBox();
  await glass.slide(1, { x: 180, y: narrow.y + 50 });
  assert.equal(await page.evaluate(() => qa.game.input.touch.steer), 0, 'A vertical movement stays straight after a resize');
  const rail = await page.locator('#steer-rail').boundingBox();
  await glass.slide(1, { x: 180 + rail.width / 2, y: narrow.y + 50 });
  assert.equal(await page.evaluate(() => qa.game.input.touch.steer), 1, 'Full right is still within reach after a resize');
  await glass.land(2, await middle('#touch-gas'));
  await page.evaluate(() => {
    const [pointerId] = activePointers;
    document.querySelector('#steer-pad').dispatchEvent(new PointerEvent('lostpointercapture', { pointerId, bubbles: true }));
  });
  assert.deepEqual(await held(), ['gas'], 'Losing the steering pointer leaves the other thumb on the gas');
  await glass.cancel();
  await glass.land(1, { x: 59, y: narrow.y + 50 });
  await glass.slide(1, { x: 111, y: narrow.y + 50 });
  const turned = await page.evaluate(() => qa.game.input.touch.steer);
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.waitForFunction(() => qa.stage.camera.aspect > 1);
  const near = async (steer, message) => {
    const now = await page.evaluate(() => qa.game.input.touch.steer);
    assert.ok(Math.abs(now - steer) < 1e-9, `${message}: ${now}`);
  };
  await near(turned, 'A still thumb keeps its turn as the window grows');
  await glass.slide(1, { x: 0, y: wide.y + 50 });
  await near(-1, 'Full left is still within reach after the window grows');
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.waitForFunction(() => qa.stage.camera.aspect < 1);
  await near(-1, 'A thumb at the edge of the glass stays at full left through a rotation');
  await glass.lift(1);
  await page.setViewportSize({ width: 1180, height: 820 });
  const slid = async (x) => {
    await glass.slide(1, { x, y: wide.y + 50 });
    return page.evaluate(() => qa.game.input.touch.steer);
  };
  await glass.land(1, { x: 180, y: wide.y + 50 });
  const before = await slid(240);
  await slid(210);
  for (const [width, height] of [[375, 667], [1180, 820]]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction((wide) => qa.stage.camera.aspect > 1 === wide, width > height);
  }
  assert.ok(Math.abs(await slid(240) - before) < 1e-9, 'The wheel feels the same once the window is back to its size');
  await glass.lift(1);
  if (engine === 'chromium') {
    assert.equal(await page.evaluate(() => {
      const [thumb, finger] = ['#steer-pad', '#touch-pause'].map((selector, identifier) => {
        const target = document.querySelector(selector), { x, y, width, height } = target.getBoundingClientRect();
        return new Touch({ identifier, target, clientX: x + width / 2, clientY: y + height / 2 });
      });
      for (const { target } of [thumb, finger]) target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, changedTouches: [thumb, finger] }));
      return qa.game.paused;
    }), true, 'Pause answers a finger that lifts together with a thumb');
    await page.evaluate(() => qa.game.setPaused(false));
  }

  for (const [width, height] of [[390, 844], [844, 390], [820, 1180], [744, 1133], [768, 1024], [1180, 820]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => qa.step(.1));
    const at = `at ${width}×${height}`, wheel = await middle('#steer-pad'), right = { x: wheel.x + 45, y: wheel.y };
    const [gas, boost, brake] = [await middle('#touch-gas'), await middle('#touch-boost'), await middle('#touch-brake')];

    // Nothing moves the car on but Gas.
    assert.deepEqual(await drive(), idle, `Nobody on the pedals ${at}`);
    await glass.land(1, wheel);
    await glass.slide(1, right);
    assert.deepEqual(await drive(), { ...idle, steer: 1 }, `Steering alone coasts ${at}`);
    await glass.land(3, wheel);
    await glass.lift(3);
    assert.equal((await drive()).steer, 1, 'Brushing the pad with a second finger leaves the first in control');
    await glass.land(2, gas);
    assert.deepEqual(await drive(), { throttle: 1, brake: false, boost: false, steer: 1, pull: 1 }, `Gas is only gas ${at}`);
    assert.deepEqual(await held(), ['gas', 'pad']);
    // One thumb: up from Gas into Boost and back, then across to Brake.
    await glass.slide(2, boost);
    assert.deepEqual(await drive(), { throttle: 1, brake: false, boost: true, steer: 1, pull: 1 }, `Boost comes on top of the gas ${at}`);
    assert.deepEqual(await held(), ['boost', 'gas', 'pad']);
    await glass.slide(2, gas);
    assert.equal((await drive()).boost, false);
    await glass.slide(2, brake);
    assert.deepEqual(await drive(), { throttle: 0, brake: true, boost: false, steer: 1, pull: -1 });
    await glass.lift(2);
    assert.deepEqual(await drive(), { ...idle, steer: 1 }, `The other thumb goes on steering ${at}`);
    // Boost by itself, with a tap.
    await glass.land(2, boost);
    assert.deepEqual(await drive(), { throttle: 1, brake: false, boost: true, steer: 1, pull: 1 });
    await glass.lift(2);
    await glass.lift(1);
    assert.deepEqual(await drive(), idle, `Both thumbs up ${at}`);

    // Three fingers down for longer than any long press, then taken away in each of the ways a phone can.
    const grip = async () => {
      await glass.land(1, wheel);
      await glass.slide(1, right);
      await glass.land(2, gas);
      await glass.land(3, boost);
      assert.deepEqual(await held(), ['boost', 'gas', 'pad']);
    };
    await grip();
    await page.waitForTimeout(900);
    assert.deepEqual(await drive(), { throttle: 1, brake: false, boost: true, steer: 1, pull: 1 });
    assert.equal(await page.evaluate(() => getSelection().toString()), '');
    await glass.cancel();
    assert.deepEqual([await drive(), await held()], [idle, []], `A cancelled touch lets go ${at}`);
    await grip();
    await page.evaluate(() => {
      for (const pointerId of [...activePointers]) dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId, pointerType: 'touch' }));
    });
    assert.deepEqual([await drive(), await held()], [idle, []], `A cancelled pointer lets go ${at}`);
    await glass.cancel();
    await grip();
    await page.evaluate(() => dispatchEvent(new Event('blur')));
    assert.deepEqual([await drive(), await held()], [idle, []], `Losing the window lets go ${at}`);
    await glass.cancel();
    await grip();
    await page.evaluate(() => { qa.game.setPaused(true); qa.game.setPaused(false); });
    assert.deepEqual([await drive(), await held()], [idle, []], `Pausing lets go ${at}`);
    await glass.cancel();

    // A thumb that lands wide of what is drawn still works it, and has steering left on both sides.
    const pad = await page.locator('#steer-pad').boundingBox(), tablet = Math.min(width, height) > 700;
    const lands = async (spot) => {
      await glass.land(1, spot);
      const on = await held();
      await glass.lift(1);
      return on;
    };
    assert.deepEqual(await lands({ x: gas.x, y: height - 2 }), ['gas'], `Gas works from the foot of the glass ${at}`);
    assert.deepEqual(await lands({ x: wheel.x, y: height - 2 }), ['pad'], `Steering works from the foot of the glass ${at}`);
    if (tablet) assert.deepEqual(await lands({ x: wheel.x, y: pad.y - 40 }), ['pad'], `Steering works from above the pad ${at}`);
    const lock = () => page.evaluate(() => qa.game.input.touch.steer);
    await glass.land(1, { x: Math.min(40, pad.x + 20), y: wheel.y });
    assert.ok(Math.abs(await lock()) < .7, `${await lock()} of full lock for landing at the edge ${at}`);
    await glass.slide(1, { x: 0, y: wheel.y });
    assert.equal(await lock(), -1);
    await glass.slide(1, { x: pad.x + pad.width, y: wheel.y });
    assert.equal(await lock(), 1);
    await glass.lift(1);

    // Where a hand on the side of a tablet finds them, with the speed between the two and the chassis on the pad.
    const { gauge, speed, brakeLeft } = await page.evaluate(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect().toJSON();
      return { gauge: box('.gauges'), speed: box('.drive'), brakeLeft: box('#touch-brake').left };
    });
    assert.ok(pad.y - gauge.bottom > 0 && pad.y - gauge.bottom < 16, `The chassis bar rests on the pad ${at}`);
    if (tablet) {
      assert.ok(height - gas.y > 145, `Gas is ${height - gas.y} px up ${at}`);
      assert.ok(speed.left > pad.x + pad.width && speed.right < brakeLeft && height - speed.bottom < 60, `The speed is at the foot of the picture, between the hands ${at}`);
    }

    // A key or a controller takes the pads away, and a finger brings them back.
    const driven = () => page.evaluate(() => {
      const box = (node) => node.getBoundingClientRect(), shown = [...document.querySelectorAll('.gauge, .drive, .corner button, #score')].filter((node) => node.checkVisibility());
      return {
        pads: document.querySelector('#touch').checkVisibility(), boost: document.querySelector('.gauge.boost').checkVisibility(), corner: document.querySelector('#touch-pause').checkVisibility(),
        low: ['.gauges', '.drive'].every((name) => innerHeight - box(document.querySelector(name)).bottom < 60), right: innerWidth - box(document.querySelector('.drive')).right < 60,
        fits: document.querySelector('.figures').scrollWidth <= document.querySelector('.figures').clientWidth,
        clash: shown.flatMap((a, i) => shown.slice(i + 1).filter((b) => { const p = box(a), q = box(b); return p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom; }).map((b) => `${a.id || a.className} on ${b.id || b.className}`)),
      };
    });
    await page.keyboard.press('ArrowUp');
    assert.deepEqual(await driven(), { pads: false, boost: true, corner: true, low: true, right: true, fits: true, clash: [] }, `Keys ${at}`);
    assert.deepEqual(await lands(gas), ['gas'], `The first thumb back can accelerate ${at}`);
    const { pads, boost: gauged } = await driven();
    assert.deepEqual([pads, gauged], [true, false], `A finger ${at}`);
  }

  // Boost says when it is ready, and an empty tank is only gas.
  const tank = (level) => page.evaluate((level) => {
    qa.sim.player.boost = level;
    qa.step(.05);
    return document.querySelector('#touch-boost').classList.contains('ready');
  }, level);
  assert.deepEqual([await tank(1), await tank(.02)], [true, false]);
  await glass.land(1, await middle('#touch-boost'));
  assert.equal(await tank(.02), false);
  assert.deepEqual(await page.evaluate(() => [qa.sim.player.boosting, qa.sim.player.throttle]), [false, 1]);
  await glass.lift(1);

  const gas = await middle('#touch-gas'), brake = await middle('#touch-brake'), y = page.viewportSize().height - 2;
  await glass.land(1, { x: gas.x, y });
  await glass.slide(1, { x: brake.x, y });
  const edge = await held();
  await glass.lift(1);

  if (engine === 'chromium') {
    await page.tap('#touch-photo');
    const framing = () => page.evaluate(() => qa.stage.rig.photo.goal);
    const start = await framing();
    await glass.land(1, { x: 180, y: 250 });
    await glass.land(2, { x: 340, y: 250 });
    await glass.slide(2, { x: 420, y: 250 });
    const pinch = await framing();
    assert.ok(pinch.radius < start.radius && pinch.across < start.across && pinch.orbit === start.orbit);
    await glass.land(3, { x: 280, y: 250 });
    await glass.slide(3, { x: 310, y: 250 });
    await glass.lift(3);
    assert.deepEqual(await framing(), pinch, 'A third finger cannot change the pinch pair');
    await glass.lift(2);
    await glass.slide(1, { x: 220, y: 250 });
    const turn = await framing();
    assert.ok(turn.orbit < pinch.orbit && turn.radius === pinch.radius);
    await page.keyboard.press('KeyP');
    await page.keyboard.press('KeyP');
    await glass.slide(1, { x: 270, y: 250 });
    await glass.lift(1);
    assert.deepEqual(await framing(), turn, 'An old finger cannot move a new photograph');
    await page.tap('#photo-exit');
  }
  assert.deepEqual(edge, ['brake'], 'The bottom edge of Brake also works when sliding off Gas');

  // In the cockpit the pads are over the car's own screen, whose words must not run through theirs.
  for (const pad of ['camera', 'flash', 'brake', 'gas']) {
    const { x, y, width, height } = await page.locator(`#touch-${pad}`).boundingBox(), over = [];
    for (const filter of ['brightness(0)', 'brightness(0) invert(1)']) {
      await page.evaluate((filter) => { document.querySelector('#view').style.filter = filter; }, filter);
      over.push((await page.screenshot({ clip: { x: x + 12, y: y + 12, width: width - 24, height: height - 24 } })).toString('base64'));
    }
    const through = await page.evaluate(async (over) => {
      const [dark, light] = await Promise.all(over.map(async (shot) => {
        const image = Object.assign(new Image(), { src: `data:image/png;base64,${shot}` });
        await image.decode();
        const pen = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d');
        pen.drawImage(image, 0, 0);
        return pen.getImageData(0, 0, image.width, image.height).data;
      }));
      document.querySelector('#view').style.filter = '';
      return dark.reduce((most, v, i) => Math.max(most, Math.abs(v - light[i])), 0);
    }, over);
    assert.ok(through < 10, `The picture shows through ${pad}, by ${through} of 255`);
  }

  // Every way in to the loupe, the callout, a selection or a zoom is shut, on the surfaces and on what is drawn over them.
  assert.deepEqual(await page.evaluate(() => {
    const open = [];
    for (const node of document.querySelectorAll('#view, #touch, #touch *, .corner, .corner > button, .corner > button *')) {
      const name = node.id || node.parentElement.id, { userSelect, touchAction, pointerEvents } = getComputedStyle(node);
      if (userSelect !== 'none') open.push(`${name} can be selected`);
      if (touchAction !== 'none') open.push(`${name} pans or zooms`);
      if (node.matches('button *, #steer-pad *') && pointerEvents !== 'none') open.push(`${name} has something in the thumb's way`);
      for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'gesturestart', 'gesturechange', 'contextmenu', 'selectstart']) {
        const event = new (type.startsWith('touch') ? TouchEvent : Event)(type, { bubbles: true, cancelable: true });
        // The end of a touch presses a corner button, so the taps in the other checks answer for that one.
        if (type !== 'touchend' && node.dispatchEvent(event)) open.push(`${type} on ${name}`);
      }
    }
    return [...open, ...leaks];
  }), []);

  // Menus are not shut in. A finger still moves every list that is longer than its screen.
  await page.evaluate(() => qa.game.setPaused(true));
  await page.tap('#pause [data-title]');
  await page.evaluate(() => qa.step(.3));
  // A double tap or a pinch zooms Safari from a menu too, and the zoom would come along for the drive. Only a control answers a tap.
  assert.deepEqual(await page.evaluate(() => {
    const refused = (type, selector) => !document.querySelector(selector).dispatchEvent(
      new (type === 'touchend' ? TouchEvent : Event)(type, { bubbles: true, cancelable: true }));
    return ['#hub', '#hub h1', '#cards', '#settings', '#play', '#play span', '#settings label', '#replay', '#replay-bar'].map((selector) => [selector, refused('touchend', selector), refused('gesturestart', selector)]);
  }), [['#hub', true, true], ['#hub h1', true, true], ['#cards', true, true], ['#settings', true, true],
    ['#play', false, true], ['#play span', false, true], ['#settings label', false, true], ['#replay', true, true], ['#replay-bar', false, true]]);
  const scrolls = async (selector, along = 'y') => {
    const list = page.locator(selector), box = await list.boundingBox();
    const from = { x: box.x + box.width * .6, y: box.y + box.height * .7 }, to = (t) => ({ ...from, [along]: from[along] - 90 * t });
    await list.evaluate((node) => node.scrollTo(0, 0));
    if (engine === 'chromium') {
      await glass.land(1, from);
      for (let t = .1; t <= 1; t += .1) {
        await glass.slide(1, to(t));
        await page.waitForTimeout(16);
      }
      // Pause briefly before lifting so Blink does not start a fling that swallows the next tap.
      await page.waitForTimeout(150);
      await glass.lift(1);
      assert.ok(await list.evaluate((node, along) => node[along === 'y' ? 'scrollTop' : 'scrollLeft'], along) > 40, `${selector} scrolls under a finger`);
    } else {
      // No finger here can pan, so ask each thing a pan depends on: room to move, leave to move, and no one refusing the touch.
      assert.deepEqual(await list.evaluate((node, [along, x, y]) => {
        const leaf = document.elementFromPoint(x, y), style = getComputedStyle(node), long = along === 'y';
        return [long ? node.scrollHeight > node.clientHeight : node.scrollWidth > node.clientWidth, long ? style.overflowY : style.overflowX, style.touchAction,
          node.contains(leaf), ...['touchstart', 'touchmove'].map((type) => leaf.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true })))];
      }, [along, from.x, from.y]), [true, 'auto', `pan-${along}`, true, true, true], selector);
    }
  };
  // An iPhone SE with Safari's bars showing.
  await page.setViewportSize({ width: 375, height: 553 });
  await page.tap('#hub [data-go=career]');
  await scrolls('#line', 'x');
  await scrolls('#cards');
  await page.tap('#career .back');
  await page.waitForSelector('#hub.on');
  await page.tap('#hub [data-go=garage]');
  await page.waitForSelector('#garage.on');
  await scrolls('#shelf', 'x');
  await page.tap('[data-tab=parts]');
  await scrolls('#shelf');
  await page.tap('[data-tab=paint]');
  await scrolls('#shelf');
  await page.tap('#garage .back');
  await page.waitForSelector('#hub.on');
  await page.tap('#hub [data-go=radio]');
  await scrolls('#tracks');
  await page.tap('#radio .back');
  await page.setViewportSize({ width: 320, height: 460 });
  await page.tap('#hub [data-open=settings]');
  await page.tap('#sections [value=controls]');
  await scrolls('#settings .leaf');
  assert.deepEqual(problems, []);
  await browser.close();
  console.log(engine, 'passed both thumbs, letting go, the sealed surfaces and scrolling');
}

/** On the narrowest phones every word is on the glass, whole, and inside the control or card it belongs to. */
async function checkWords(url, engine) {
  const { browser, page, problems } = await openGame(url, { engine, width: 390, height: 844, touch: true, prepare: (page) => page.addInitScript(seed) });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('#hub.on');
  await page.evaluate(() => qa.hold(true));
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [[390, 844], [390, 664], [375, 553], [360, 640], [320, 568]]) {
    await page.setViewportSize({ width, height });
    const whole = async (screen) => assert.deepEqual(await page.evaluate(() => {
      const text = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), range = document.createRange(), cut = [];
      while (text.nextNode()) {
        const { data, parentElement: home } = text.currentNode;
        // Two lists go by sideways, so words there are cut until they are reached.
        if (!data.trim() || !home.checkVisibility({ visibilityProperty: true }) || home.closest('#line, #shelf.cars, .tick')) continue;
        range.selectNodeContents(text.currentNode);
        const word = range.getBoundingClientRect(), frame = (home.closest('button, .segments label, .sign, .card') ?? document.body).getBoundingClientRect();
        if (word.left < Math.max(0, frame.left) - 1 || word.right > Math.min(innerWidth, frame.right) + 1 || home.scrollWidth > home.clientWidth + 1 && getComputedStyle(home).overflowX === 'hidden') cut.push(data.trim());
      }
      return cut;
    }), [], `${screen} at ${width}×${height}`);
    await whole('Hub');
    await page.tap('[data-go=career]');
    for (let stop = 0; stop < 8; stop++) {
      await page.evaluate((stop) => document.querySelectorAll('#line button')[stop].click(), stop);
      await whole(`Career stop ${stop + 1}`);
    }
    await page.tap('#career .back');
    await page.tap('[data-go=garage]');
    for (const tab of ['car', 'parts', 'paint', 'wheels', 'glow', 'accent']) {
      await page.tap(`[data-tab=${tab}]`);
      await whole(`Garage ${tab}`);
    }
    await page.tap('#garage .back');
    await page.tap('[data-go=radio]');
    await whole('Radio');
    await page.tap('#radio .back');
    await page.tap('#hub [data-open=settings]');
    for (const section of ['audio', 'display', 'controls']) {
      await page.tap(`#sections [value=${section}]`);
      await whole(`Settings ${section}`);
    }
    for (const device of ['keys', 'pad', 'touch']) {
      await page.tap(`#device [value=${device}]`);
      await whole(`Controls ${device}`);
    }
    await page.tap('#settings [data-back]');
    await page.tap('#play');
    await page.evaluate(() => {
      qa.step(3, 1 / 30);
      qa.sim.scoring.pass(.4, 30, 1, false);
      qa.sim.scoring.score = 1234567;
      qa.step(.1);
    });
    await whole('Driving');
    await page.evaluate(() => { qa.sim.reset(15080, 4, 49); qa.stage.rig.cut(qa.sim); qa.step(.1); });
    await whole('Fork');
    await page.tap('#touch-photo');
    await whole('Photo');
    await page.tap('#photo-exit');
    await page.tap('#touch-pause');
    await whole('Paused');
    await page.tap('#pause [data-title]');
    await page.evaluate(() => qa.step(.3));
    await page.tap('[data-go=career]');
    await page.evaluate(() => { document.querySelector('#line button').click(); document.querySelector('[data-challenge=first-shift]').click(); qa.step(.3); });
    await whole('Challenge');
    await page.evaluate(() => { for (let i = 0; i < 17; i++) qa.sim.scoring.pass(.4, 30, 1, false); qa.step(1.6, 1 / 30); });
    await page.waitForSelector('#results.on');
    await whole('Results');
    await page.tap('#result-back');
    await page.evaluate(() => qa.step(.3));
    await page.tap('#career .back');
  }
  assert.deepEqual(problems, []);
  await browser.close();
  console.log(engine, 'passed every word on every screen, down to 320 px');
}

/** What sits side by side lines up, a list that goes on shows it does, and a switch has air round every word. */
async function checkLayout(url, engine) {
  const { browser, page, problems } = await openGame(url, { engine, width: 390, height: 844, touch: true, prepare: (page) => page.addInitScript(seed) });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('#hub.on');
  await page.evaluate(() => qa.hold(true));
  await page.evaluate(() => document.fonts.ready);
  const session = engine === 'chromium' && await page.context().newCDPSession(page);
  for (const [width, height, side] of [[1440, 900], [1180, 820], [820, 1180], [744, 1133], [390, 844], [375, 812], [390, 664], [360, 640], [320, 568], [568, 320], [844, 390], [932, 430], [568, 320, 47], [844, 390, 47], [932, 430, 59]]) {
    if (side && !session) continue;
    await page.setViewportSize({ width, height });
    if (side) await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, right: side, bottom: 21, left: side } });
    const at = `at ${width}×${height}`, tablet = width > 743 && height > 560;
    /** Air on each side of the words in a switch, and room for a finger on them. */
    const roomy = async (selector, least) => assert.deepEqual(await page.locator(`${selector} .segments label`).evaluateAll((labels, least) => labels.filter((label) => label.getClientRects().length).flatMap((label) => {
      const words = document.createRange(), box = label.getBoundingClientRect();
      words.selectNode([...label.childNodes].find((node) => node.data?.trim()));
      const word = words.getBoundingClientRect(), air = Math.min(word.left - box.left, box.right - word.right);
      return air < least || box.width < 44 ? [`${label.textContent}: ${air.toFixed(1)} px of air, ${box.width.toFixed(1)} px wide`] : [];
    }), least), [], `${selector} ${at}`);
    /** Either the whole list is on the glass, or a row that can still be made out goes under the fade at its foot. */
    const goesOn = async (list, row) => assert.ok(await page.locator(list).evaluate((list, row) => {
      list.scrollTop = 0;
      const { bottom } = list.getBoundingClientRect(), clear = bottom - parseFloat(getComputedStyle(list).paddingBottom) + 10;
      const rows = [...list.querySelectorAll(row)].map((item) => item.getBoundingClientRect());
      return rows.at(-1).bottom < clear || rows.some((box) => box.top < bottom - 14 && box.bottom > clear);
    }, row), `${list} shows that it goes on ${at}`);

    await roomy('#weather', 6);
    await roomy('#traffic', 6);
    await page.tap('#hub [data-open=settings]');
    // Six words for the graphics on the narrowest.
    for (const section of ['audio', 'display', 'controls']) {
      await page.tap(`#sections [value=${section}]`);
      await roomy('#settings', 3.9);
      assert.ok(await page.locator('#settings form').evaluate(form => form.scrollWidth <= form.clientWidth), `All ${section} switches fit ${at}`);
    }
    await page.tap('#settings .back');
    await page.tap('[data-go=career]');
    assert.ok(await page.locator('#line button > span').evaluateAll((counts) => {
      const tops = counts.map((count) => count.getBoundingClientRect().top);
      return Math.max(...tops) - Math.min(...tops) < 1;
    }), `Every stop counts its stars at one height ${at}`);
    for (let stop = 0; stop < 8; stop++) {
      assert.deepEqual(await page.evaluate((stop) => {
        const select = document.querySelectorAll('#line button')[stop], bad = [];
        for (const metric of [true, false]) {
          qa.game.saved.metric = metric;
          select.click();
          for (const target of document.querySelectorAll('article li b')) {
            const range = document.createRange();
            range.selectNodeContents(target);
            if (range.getBoundingClientRect().right > target.closest('article').getBoundingClientRect().right + 1) bad.push(target.textContent);
          }
        }
        const rival = document.querySelector('.rival').getBoundingClientRect();
        for (const item of document.querySelectorAll('#career h2, #career .wallet')) {
          const box = item.getBoundingClientRect();
          if (box.right > rival.left && box.left < rival.right && box.bottom > rival.top) bad.push(item.textContent);
        }
        return bad;
      }, stop), [], `Targets and rival have their own space at stop ${stop + 1} ${at}`);
      await goesOn('#cards', ':scope > *');
      // The next district opens at its own top, and the last button in the list can take the keyboard without going under the fade.
      assert.deepEqual(await page.evaluate(async (stop) => {
        const cards = document.querySelector('#cards'), bad = [], stops = document.querySelectorAll('#line button');
        cards.scrollTop = cards.scrollHeight;
        const { bottom } = cards.lastElementChild.getBoundingClientRect(), shade = parseFloat(getComputedStyle(document.querySelector('#career'), '::after').height) || 0;
        const clear = Math.min(cards.getBoundingClientRect().bottom - parseFloat(getComputedStyle(cards).paddingBottom), shade ? innerHeight - shade : Infinity) + 1;
        if (bottom > clear) bad.push(`the last card is ${(bottom - clear).toFixed(1)} px into the fade`);
        const from = cards.scrollTop;
        stops[(stop + 1) % 8].click();
        if (cards.scrollTop) bad.push(`opened ${cards.scrollTop} px down`);
        stops[stop].click();
        // Coming up on it from above is the case the browser has to make room for.
        cards.scrollTop = 0;
        const low = [...cards.querySelectorAll('article button')].at(-1);
        low?.focus();
        // WebKit scrolls to it on the next frame.
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        if (low && from && low.getBoundingClientRect().bottom > clear) bad.push('focus goes under the fade');
        cards.scrollTop = 0;
        return bad;
      }, stop), [], `Stop ${stop + 1} of the career opens at the top and scrolls clear ${at}`);
      const last = await page.locator('.rival p').evaluateAll((lines) => lines.filter((line) => line.getClientRects().length).map((line) => {
        const words = document.createRange();
        words.selectNodeContents(line);
        return [...words.getClientRects()].at(-1).width / line.clientWidth;
      }));
      assert.ok(last.every((part) => part > .2), `No word of the rival's is left on a line of its own at stop ${stop + 1} ${at}`);
    }
    // A fade over the list would take the button with it where that is pinned beside the title, and leave its box and its taps as they were.
    await page.evaluate(() => document.querySelector('#line button').click());
    const race = (await page.locator('.rival .slab').screenshot({ animations: 'disabled' })).toString('base64');
    const pink = await page.evaluate(async (race) => {
      const image = Object.assign(new Image(), { src: `data:image/png;base64,${race}` });
      await image.decode();
      const pen = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d');
      pen.drawImage(image, 0, 0);
      const { data } = pen.getImageData(0, 0, image.width, image.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) count += data[i] > 200 && data[i + 1] < 120 ? 1 : 0;
      return count / (image.width * image.height);
    }, race);
    assert.ok(pink > .5, `The race with the rival can be seen ${at}: ${(pink * 100).toFixed()}% of the button is there`);
    await page.tap('#career .back');
    await page.tap('[data-go=radio]');
    await goesOn('#tracks', 'b');
    assert.ok(await page.evaluate(() => {
      const [deck, list] = ['#deck', '#tracks'].map((selector) => document.querySelector(selector).getBoundingClientRect());
      return list.left >= deck.left - .5 && list.right <= deck.right + .5;
    }), `The list keeps to the width of the deck over it ${at}`);
    assert.deepEqual(await page.locator('#tracks button').evaluateAll((rows) => rows.filter((row) => {
      const [title, artist] = [...row.children].map((words) => words.getBoundingClientRect());
      return artist.left - title.right < 10 || artist.right > row.getBoundingClientRect().right;
    }).map((row) => row.textContent)), [], `Every title stands clear of who plays it ${at}`);
    assert.deepEqual(await page.locator('#tracks').evaluate((list) => {
      const radio = qa.game.mixer.radio, hidden = [];
      for (let i = 0; i < list.children.length; i++) {
        radio.index = i;
        radio.changed();
        const { top, bottom } = list.getBoundingClientRect(), fade = parseFloat(getComputedStyle(list).paddingBottom);
        const row = list.querySelector('[aria-current]');
        if ([...row.children].some(child => {
          const box = child.getBoundingClientRect();
          return box.top < top - 1 || box.bottom > bottom - fade + 1;
        })) hidden.push(row.textContent);
      }
      return hidden;
    }), [], `The current song stays clear of the fade ${at}`);
    await page.tap('#radio .back');
    await page.tap('#play');
    await page.evaluate(() => qa.step(.5));
    await page.keyboard.press('Escape');
    if (side) {
      await page.locator('#pause-note').evaluate(note => { note.textContent = 'Lower Wacker Clean Sprint. Sprint 2.5 km. A knock costs 3 seconds.'; });
      assert.ok(await page.locator('#pause button').evaluateAll(buttons => buttons.every(button => button.getBoundingClientRect().bottom <= innerHeight - 21)),
        `A long challenge keeps the last pause row above the home bar ${at}`);
    }
    const rows = await page.locator('#pause .menu > *').evaluateAll((buttons) => Object.values(Object.groupBy(buttons.map((button) => button.getBoundingClientRect()), ({ top, bottom }) => Math.round((top + bottom) / 2)))
      .map((row) => [row.length, Math.round(row[0].height)]));
    const across = Math.max(...rows.map(([count]) => count));
    if (across > 1) {
      assert.deepEqual(rows.map(([count]) => count), rows.map(() => across), `No button of the pause menu is left over ${at}`);
      if (tablet) assert.equal(new Set(rows.map(([, tall]) => tall)).size, 1, `Its rows are one height ${at}: ${rows.map(([, tall]) => tall)}`);
    }
    await page.tap('#pause [data-title]');
    await page.evaluate(() => qa.step(.4));
    await page.waitForSelector('#hub.on');
  }
  assert.deepEqual(problems, []);
  await browser.close();
  console.log(engine, 'passed even rows, lists that show they go on, and air round every switch');
}

/** Legacy pre-M14 save migration in the browser plus all 12 cars driving, steering, boosting, colliding accurately and switching all 4 cameras. */
async function checkFleet(url, engine) {
  const legacy = {
    quality: 1, native4K: false, camera: 'far', car: 'cybertruck', paint: 'ember', wheels: 'turbine', glow: 'violet', accent: 'ice',
    volume: .55, music: .3, metric: false, autoGas: true, track: 'i90-eastbound',
    best: { score: 91200, combo: 44, topMph: 201, miles: 21.7, replay: { car: 'cybertruck', speed: 44, path: [100, 925, 0, 540, 925, 0] } },
    career: {
      credits: 31400, rep: 88000,
      owned: ['car:cybertruck', 'car:calumet', 'car:kinzie', 'car:cicero', 'car:sheridan', 'paint:ember', 'wheels:turbine', 'glow:violet', 'accent:ice'],
      stages: { cybertruck: { turbo: 2, tyres: 3, brakes: 1, aero: 0, tank: 3 } },
      stars: { 'first-shift': 3, runway: 2 }, marks: { 'first-shift': 21, runway: 188.4 },
    },
  };
  const { browser, page, problems } = await openGame(url, {
    engine, width: 390, height: 844, touch: true, scale: 2,
    prepare: (page) => page.addInitScript((raw) => { localStorage.nightline90 ??= raw; }, JSON.stringify(legacy)),
  });
  await page.waitForSelector('#hub.on');
  await page.evaluate(() => qa.hold(true));
  const migrated = await page.evaluate(() => ({
    saved: qa.game.saved, car: qa.stage.style.car, camera: qa.stage.rig.mode,
  }));
  assert.equal(migrated.saved.version, 2, 'Legacy save migrates to schema v2');
  assert.equal(migrated.saved.autoGas, false, 'Legacy autoGas: true migrates to manual gas');
  assert.equal(migrated.car, 'cybertruck');
  assert.equal(migrated.camera, 'far');
  assert.deepEqual(migrated.saved.career, legacy.career);
  assert.deepEqual(migrated.saved.best, legacy.best);

  await page.tap('#play');
  await page.evaluate(() => qa.step(.2));
  assert.equal(await page.isVisible('#touch-gas'), true, 'Migrated driver gets the manual gas pedal');

  const results = await page.evaluate(async () => {
    const { game, stage, sim, cars } = qa, { renderer } = stage, gl = renderer.getContext();
    await Promise.all(cars.map((id) => stage.cars.load(id)));
    const basePrograms = renderer.info.programs.length, baseGeometries = renderer.info.memory.geometries;
    const cameras = ['close', 'far', 'cockpit', 'hood'];
    const setDrive = (ctrl) => {
      game.driver = (c) => Object.assign(c, { steer: 0, throttle: 0, brake: 0, boost: false, stabilise: false }, ctrl);
    };
    const placeSedan = (ahead, d, v = 30, width = 1.86) => {
      const { traffic, player } = sim;
      traffic.count = 1;
      traffic.kind[0] = 0;
      traffic.length[0] = 4.9;
      traffic.width[0] = width;
      traffic.s[0] = sim.track.wrap(player.s + ahead + (4.9 + player.tune.length) / 2);
      traffic.lane[0] = traffic.target[0] = 2;
      traffic.move[0] = 0;
      traffic.moveT[0] = 0;
      traffic.d[0] = d;
      traffic.v[0] = traffic.cruise[0] = v;
      traffic.ahead[0] = 1;
      traffic.seed[0] = 0.04;
    };
    const misfitOf = () => {
      const { tune } = sim.player, { index, drawRange, attributes: { position } } = stage.hero.exterior[0].geometry;
      let wide = 0, long = 0;
      for (let i = drawRange.start; i < drawRange.start + drawRange.count; i++) {
        const at = index.getX(i);
        long = Math.max(long, Math.abs(position.getZ(at)));
        if (position.getY(at) < .7) wide = Math.max(wide, Math.abs(position.getX(at)));
      }
      return Math.max(Math.abs(long - tune.length / 2), Math.abs(wide - tune.width / 2));
    };

    const fitsGlass = () => {
      const { eye, fittings: { glass: [bl, br, tl] }, windshield: { wipers, y } } = stage.hero;
      const height = (tl[1] - bl[1]) / y.y, sight = (eye.y - bl[1]) / y.y;
      if (wipers[1].z > .001 && wipers[0].x + wipers[0].z > wipers[1].x - .017) return false;
      let clear = false;
      for (const w of wipers) {
        if (w.z < .001) continue;
        const x = w.x + bl[0], dx = eye.x - x, dy = sight - w.y;
        if (Math.atan2(dy, dx) < w.w && Math.hypot(dx, dy) < w.z) clear = true;
        for (let i = 0; i <= 60; i++) {
          const a = w.w * i / 60, h = w.y + Math.sin(a) * w.z;
          if (h > height || Math.abs(x + Math.cos(a) * w.z) > br[0] - (br[0] + tl[0]) * h / height) return false;
        }
      }
      return clear;
    };
    const stepClear = (seconds) => {
      for (let t = 0; t < seconds; t += 1 / 60) { sim.traffic.count = 0; game.frame(1 / 60); }
    };

    const out = [];
    for (const car of cars) {
      game.dress({ ...stage.style, car });
      stage.rig.mode = 'close';
      sim.reset(250, 2, 42);
      stage.rig.cut(sim);

      // Accelerate under throttle, then engage boost.
      setDrive({ throttle: 1 });
      stepClear(.5);
      const accelV = sim.player.v;
      sim.player.boost = 1;
      setDrive({ throttle: 1, boost: true });
      stepClear(.35);
      const boosted = sim.player.boosting && sim.player.boost < 0.99 && sim.player.v > accelV;

      // Steer left, then steer right on the straightaway.
      sim.reset(250, 2, 50);
      const midD = sim.player.d;
      setDrive({ throttle: .4, steer: -1 });
      stepClear(.55);
      const leftD = sim.player.d;
      sim.reset(250, 2, 50);
      setDrive({ throttle: .4, steer: 1 });
      stepClear(.55);
      const rightD = sim.player.d;

      // Accurate collision against a sedan using this car's own half-width: clear pass vs shallow graze.
      const half = (1.86 + sim.player.tune.width) / 2;
      sim.reset(250, 2, 72);
      const laneD = sim.player.d;
      sim.player.d = laneD - (half + .35);
      placeSedan(10, laneD, 30);
      setDrive({ throttle: .4 });
      for (let i = 0; i < 60 && !sim.wrecked; i++) { sim.traffic.count = 1; game.frame(1 / 60); }
      const clearPass = !sim.wrecked && sim.scoring.hits === 0 && sim.scoring.nearMisses === 1;

      sim.reset(250, 2, 72);
      sim.player.d = laneD - (half - .18);
      placeSedan(10, laneD, 30);
      setDrive({ throttle: .4 });
      for (let i = 0; i < 60 && !sim.wrecked && sim.scoring.hits === 0; i++) { sim.traffic.count = 1; game.frame(1 / 60); }
      const glanceHit = !sim.wrecked && sim.scoring.hits === 1 && sim.player.damage > 0 && sim.player.damage < .4;

      // Switch across all 4 cameras cleanly.
      sim.reset(250, 2, 55);
      setDrive({ throttle: .4 });
      let peakCalls = 0, minCalls = Infinity, glError = 0;
      const seenModes = [];
      for (const mode of cameras) {
        stage.rig.mode = mode;
        stage.rig.cut(sim);
        sim.traffic.count = 0;
        game.frame(1 / 60);
        seenModes.push(stage.rig.mode);
        const c = renderer.info.render.calls;
        peakCalls = Math.max(peakCalls, c);
        minCalls = Math.min(minCalls, c);
        glError ||= gl.getError();
      }
      out.push({
        car,
        resident: renderer.info.programs.length === basePrograms && renderer.info.memory.geometries === baseGeometries,
        misfit: misfitOf(), glass: fitsGlass(),
        accelerated: accelV > 44,
        boosted,
        steered: leftD < midD - .25 && rightD > midD + .25,
        clearPass,
        glanceHit,
        camerasOk: seenModes.join(',') === 'close,far,cockpit,hood' && minCalls > 0 && peakCalls <= 90 && glError === 0,
        peakCalls,
      });
    }
    return out;
  });

  const lighting = await page.evaluate(() => {
    const { sim, stage } = qa, { lights, rig } = stage, { traffic } = sim;
    const patrol = 10, box = 8;
    const place = (s, ahead, d, kind = patrol) => {
      sim.reset(s, 1, 45);
      sim.time = 56.22;
      traffic.count = 1;
      traffic.kind[0] = kind;
      traffic.d[0] = traffic.prevD[0] = d;
      traffic.s[0] = traffic.prevS[0] = s + ahead;
      rig.replay = null;
      rig.photo.active = false;
    };
    const spill = () => {
      rig.cut(sim);
      stage.update(0);
      return [...lights.halos.material.uniforms.uFrame.value.slice(76)];
    };
    place(19846, 0, 9.25);
    const upper = spill();
    place(19846, 10, 5.55);
    const lower = spill();
    place(2172, 70, 5.55);
    const chase = spill();
    rig.replay = 'gantry';
    rig.finish = 2240;
    const gantry = spill();
    place(1400, 25, 9.25);
    const photo = (orbit) => {
      Object.assign(rig.photo.goal, { orbit, radius: 4.2, height: .8 });
      rig.photo.open(sim.time);
      return spill();
    };
    const front = photo(0), side = photo(Math.PI / 2);
    place(1400, 21, 5.55, box);
    const truck = (accel) => {
      traffic.accel[0] = accel;
      spill();
      const a = lights.data, red = [];
      for (let i = lights.start * 12; i < (lights.start + 6) * 12; i += 12) {
        if (a[i + 3] === Math.fround(.26)) red.push([a[i + 4], a[i + 7]]);
      }
      return red;
    };
    const street = lights.street, floods = [];
    for (let i = 0; i < street.data.length; i += 12) {
      if (street.data[i + 3] === Math.fround(.3) && street.data[i + 7] === Math.fround(1.2)) floods.push(street.data[i + 11]);
    }
    return { upper, lower, chase, gantry, front, side, rolling: truck(0), braking: truck(-3), floods };
  });
  assert.ok(lighting.lower[7] > 0 && !lighting.upper[7], 'A beacon lights only its own deck');
  assert.ok(lighting.chase[4] > lighting.chase[6], 'The arrow board is closest to the car');
  assert.deepEqual(lighting.gantry, lighting.chase, 'A roadside cut keeps the same light on the car');
  assert.ok(lighting.front[7] > 0);
  assert.deepEqual(lighting.side, lighting.front, 'A beacon out of shot still lights the photograph');
  assert.equal(lighting.rolling.length, 4);
  assert.ok(lighting.braking[0][0] > lighting.rolling[0][0], 'The brake lamps brighten');
  assert.deepEqual(lighting.braking.slice(2), lighting.rolling.slice(2), 'The red roof markers stay steady');
  assert.ok(lighting.floods.length && lighting.floods.every(angle => angle === -9), 'Overhead floods spill light around the hood in both directions');
  assert.equal(results.length, 12, 'All 12 cars exercised');
  for (const r of results) {
    assert.ok(r.glass, `${r.car} sweeps the driver's sightline and keeps both blade tips on the glass`);
    assert.ok(r.resident, `${r.car} stayed resident`);
    assert.ok(r.misfit < .06, `${r.car} body/box misfit ${(r.misfit * 100).toFixed(1)} cm`);
    assert.ok(r.accelerated, `${r.car} accelerated`);
    assert.ok(r.boosted, `${r.car} boosted`);
    assert.ok(r.steered, `${r.car} steered left and right`);
    assert.ok(r.clearPass, `${r.car} cleared near-miss pass`);
    assert.ok(r.glanceHit, `${r.car} registered accurate glance collision`);
    assert.ok(r.camerasOk, `${r.car} rendered all 4 cameras cleanly (peak ${r.peakCalls} calls)`);
  }
  assert.deepEqual(problems, []);
  await browser.close();
  console.log(engine, `passed legacy save migration and all 12 cars across 4 cameras (peak ${Math.max(...results.map((r) => r.peakCalls))} calls)`);
}

/** The kslop account: what goes up, what comes down, and what a drive under way makes of it. */
async function checkCloud(url, engine) {
  const api = account(), replay = { car: 'gt90', speed: 44, path: [100, 925, 0, 540, 925, 0] };
  const best = { score: 900, combo: 3, topMph: 120, miles: 2 };
  const stars = { 'first-shift': 2, 'toll-tow': 2, runway: 2, 'final-approach': 2 };
  const career = { credits: 3400, rep: 9000, owned: [], stages: {}, stars, marks: {} };
  const { browser, page, problems } = await openGame(url, {
    engine, width: 390, height: 844, touch: true, scale: 2, api,
    prepare: (page) => page.addInitScript((raw) => {
      localStorage.nightline90 ??= raw;
      localStorage['kslop.sync.nightline90'] ??= '{}';
    }, JSON.stringify({ version: 2, quality: 1, volume: .3, rain: 1, best: { ...best, replay }, career })),
  });
  const badge = (name) => page.locator('#account').getByRole('button', { name }), chooser = page.getByRole('dialog', { name: 'Which save do you want to keep?' });
  const saved = () => page.evaluate(() => JSON.parse(localStorage.nightline90));
  const until = async (what, done) => {
    for (let i = 0; i < 150 && !await done(); i++) await page.waitForTimeout(100);
    assert.ok(await done(), `${engine}: ${what}`);
  };
  const away = async (change) => {
    for (const state of ['hidden', 'visible']) {
      await page.evaluate((state) => {
        Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
        Object.defineProperty(document, 'hidden', { value: state === 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      }, state);
      if (state === 'hidden') await change?.();
    }
  };
  const reload = async () => {
    // Leaving while a picture loads would count as a failed request.
    await page.waitForFunction(() => [...document.images].every((image) => image.complete));
    await page.reload();
    await page.waitForFunction(() => window.qa);
  };
  const elsewhere = (credits, more) => store(api, { ...api.save.payload, ...more, career: { ...api.save.payload.career, credits, owned: ['car:halsted'] } }, 2);

  // A guest sends nothing, and the badge keeps clear of the hub at every size.
  await badge('Sign in').waitFor();
  for (const [width, height] of [[390, 844], [320, 568], [375, 667], [844, 390], [667, 375], [820, 1180], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    const clash = await page.evaluate(() => {
      const a = document.querySelector('#account').getBoundingClientRect();
      const on = [...document.querySelectorAll('#hub :is(h1, .wallet, .icon, .plate, .deck)')].filter((node) => {
        const b = node.getBoundingClientRect();
        return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      });
      return [a.left >= 0 && a.right <= innerWidth && a.width >= 44, ...on.map((node) => node.className)];
    });
    assert.deepEqual(clash, [true], `Account badge at ${width}×${height}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  assert.deepEqual([...new Set(api.log)], ['GET /auth/session']);

  const tab = await page.context().newPage();
  await tab.goto(new URL('audio/radio/manifest.json', page.url()).href);
  await page.bringToFront();
  const bank = (credits, etag, paint) => tab.evaluate(({ credits, etag, paint }) => {
    const save = JSON.parse(localStorage.nightline90);
    save.career.credits = credits;
    if (paint) save.paint = paint;
    localStorage.nightline90 = JSON.stringify(save);
    if (etag) {
      const key = 'kslop.sync.nightline90';
      localStorage[key] = JSON.stringify({ ...JSON.parse(localStorage[key]), etag, sent: etag });
    }
  }, { credits, etag, paint });
  await bank(6400);
  await page.tap('[data-go=garage]');
  await page.tap('[data-tab=parts]');
  await page.tap('#shelf [data-ware=tyres]');
  assert.equal((await saved()).career.credits, 5900, 'A guest spends from the balance banked in another tab');
  await page.evaluate((career) => {
    localStorage.nightline90 = JSON.stringify({ ...JSON.parse(localStorage.nightline90), career });
  }, career);

  // Signing in sends the driver's progress. The settings and the ghost stay.
  api.signedIn = true;
  await reload();
  await badge('Player One').waitFor();
  await until('the career went up', () => api.save);
  assert.equal(api.save.schemaVersion, 2, 'An incomplete sync note cannot invalidate the upload');
  assert.deepEqual(api.save.payload, { version: 2, car: 'gt90', paint: 'factory', wheels: 'factory', glow: 'none', accent: 'magenta', best, career });

  // Another device buys a car during a drive. This one finishes in its own, and is paid on top of the newer career.
  await page.evaluate(() => qa.hold(true));
  await page.tap('#play');
  await page.evaluate(() => qa.step(6));
  await away(() => elsewhere(5000, { car: 'halsted' }));
  await until('the newer career came down', async () => (await saved()).career.credits === 5000);
  assert.deepEqual(await page.evaluate(() => [qa.game.phase, qa.stage.style.car]), ['drive', 'gt90']);
  await page.tap('#resume');
  await page.evaluate(() => qa.step(2));
  await page.evaluate(() => qa.game.setPaused(true));
  await page.tap('#pause [data-title]');
  await page.evaluate(() => qa.step(.3));
  await page.waitForSelector('#hub.on');
  const after = await saved();
  assert.ok(after.career.credits > 5000, 'The drive was paid');
  assert.deepEqual([await page.evaluate(() => qa.stage.style.car), after.quality, after.volume, after.rain, after.best.replay], ['halsted', 1, .3, 1, replay]);
  await until('the pay went up', () => api.save.payload.career.credits === after.career.credits);
  assert.equal(await chooser.count(), 0);

  // Both changed. Nothing moves until the driver picks, and the hub then shows the choice without a reload.
  elsewhere(77_000);
  // A second tab has synced the new copy, but this tab still has the old one on screen.
  await page.evaluate((etag) => {
    const key = 'kslop.sync.nightline90';
    localStorage[key] = JSON.stringify({ ...JSON.parse(localStorage[key]), etag, sent: etag });
  }, api.save.etag);
  await page.tap('[data-go=garage]');
  await page.tap('[data-tab=parts]');
  await page.tap('#shelf [data-ware=tyres]');
  await away();
  await chooser.waitFor();
  const mine = (await saved()).career.credits;
  assert.ok(mine < after.career.credits);
  assert.equal(api.save.payload.career.credits, 77_000, 'A stale tab cannot spend against a save it never loaded');
  await bank(12_345);
  await page.waitForFunction(() => qa.game.saved.career.credits === 12_345);
  assert.ok(await chooser.getByText(/12,345 credits/).isVisible(), 'The chooser describes the save it would upload');
  await chooser.getByRole('button', { name: 'Keep cloud save' }).tap();
  await until('the cloud career is here', async () => (await saved()).career.credits === 77_000);
  await page.tap('#garage .back');
  assert.match(await page.textContent('#hub .wallet'), /77,000/);

  await page.tap('#play');
  await page.evaluate(() => { qa.step(3); qa.sim.player.damage = 1; qa.step(3); });
  await page.waitForSelector('#results.on');
  assert.match(await page.textContent('#result-next'), /Kennedy Rush Hour/);
  await away();
  await until('the last run went up', async () => api.save.payload.career.credits === (await saved()).career.credits);
  await away(() => store(api, { ...api.save.payload, career: { ...api.save.payload.career, credits: 77_000, stars: {} } }, 2));
  await until('the other career arrived', async () => !Object.keys((await saved()).career.stars).length);
  assert.match(await page.textContent('#result-next'), /First Shift/, 'Results cannot launch a newly locked challenge');

  await page.focus('#result-next');
  await tab.evaluate(() => {
    const save = JSON.parse(localStorage.nightline90);
    for (const id of 'first-shift toll-tow runway final-approach rush-hour express-lanes circle ramp-meter loop-trap wabash-weave clean-sprint green-mile storm-survival causeway flat-out last-exit'.split(' ')) save.career.stars[id] = 3;
    localStorage.nightline90 = JSON.stringify(save);
  });
  await page.waitForSelector('#result-next', { state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'result-again');
  await page.tap('#results [data-title]');
  await page.evaluate(() => qa.step(.3));
  await page.waitForSelector('#hub.on');
  store(api, { ...api.save.payload, career: { ...(await saved()).career, credits: 77_500 } }, 2);
  await bank(77_500, api.save.etag);
  await page.waitForFunction(() => qa.game.saved.career.credits === 77_500);
  await page.tap('[data-go=garage]');
  await page.tap('[data-tab=parts]');
  await page.tap('#shelf [data-ware=tyres]');
  await away();
  await until('the next purchase settled', async () => api.save.payload.career.credits === 77_000 || await chooser.isVisible());
  assert.equal(api.save.payload.career.credits, 77_000, 'A purchase on top of an imported save can sync without a conflict');
  await page.tap('[data-tab=paint]');
  store(api, { ...api.save.payload, paint: 'graphite' }, 2);
  await bank(77_000, api.save.etag, 'graphite');
  await page.waitForFunction(() => qa.stage.style.paint === 'graphite');
  await page.tap('[data-ware=factory]');
  await page.focus('#deal');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.tab), 'paint', 'Equipping by keyboard keeps focus in the garage');
  await away();
  await until('the paint choice settled', async () => api.save.payload.paint === 'factory' || (await saved()).paint === 'graphite' || await chooser.isVisible());
  assert.equal(api.save.payload.paint, 'factory', 'Switching back after a synced change in another tab still uploads');

  const upload = Promise.withResolvers(), start = api.log.length;
  const sending = page.waitForRequest(request => request.method() === 'PUT');
  await page.route('**/api/saves/*', async route => {
    if (route.request().method() === 'PUT') await upload.promise;
    await route.fallback();
  });
  await page.tap('[data-ware=graphite]');
  await page.tap('#deal');
  await away(async () => {
    await sending;
    await bank(77_000, undefined, 'factory');
    await page.waitForFunction(() => qa.stage.style.paint === 'factory');
    upload.resolve();
  });
  await until('the delayed upload settled', async () => api.log.slice(start).filter(line => line.startsWith('PUT')).length === 2 || (await saved()).paint === 'graphite' || await chooser.isVisible());
  assert.equal(api.save.payload.paint, 'factory', 'A delayed upload cannot undo a newer choice in another tab');
  await tab.close();
  await page.tap('#garage .back');

  // A newer save comes down while the driver reads up on the Loop, with one star to go back for on the Kennedy.
  const complete = (await saved()).career, loop = page.locator('#line button', { hasText: 'The Loop' });
  const reading = () => page.evaluate(() => {
    const at = document.activeElement;
    return { stop: document.querySelector('#line [aria-selected=true] b').textContent, down: document.querySelector('#cards').scrollTop, along: document.querySelector('#line').scrollLeft, held: at.dataset.challenge ?? at.querySelector('b')?.textContent };
  });
  const sync = async (career, card) => {
    await away(() => store(api, { ...api.save.payload, career }, 2));
    await until('the newer save is on the cards', async () => (await page.textContent('#cards')).includes(card));
  };
  await page.tap('[data-go=career]');
  await loop.tap();
  await page.waitForTimeout(900);
  await page.evaluate(() => {
    document.querySelector('[data-challenge=loop-trap]').focus();
    document.querySelector('#cards').scrollTop = 150;
  });
  const reader = await reading();
  assert.ok(reader.stop === 'The Loop' && reader.down === 150 && reader.along > 0 && reader.held === 'loop-trap', JSON.stringify(reader));
  await sync({ ...complete, stars: { ...complete.stars, 'rush-hour': 2, 'loop-trap': 1 } }, 'Start');
  assert.deepEqual(await reading(), reader, 'A sync leaves the driver at the stop they are reading');
  await page.keyboard.press('Enter');
  await sync({ ...complete, stars: { 'first-shift': 1 } }, 'more stars to open');
  await page.evaluate(() => qa.step(.3));
  assert.equal(await page.isVisible('#career.on'), true, 'A pending start cannot launch a newly locked challenge');
  assert.deepEqual({ ...await reading(), down: 0 }, { ...reader, down: 0, held: 'The Loop' }, 'With the challenges here locked again, the keyboard goes to their stop');
  await sync({ ...complete, stars: { ...complete.stars, 'rush-hour': 2 } }, 'Run it again');
  await page.tap('#career .back');
  await page.tap('[data-go=career]');
  const { stop, down } = await reading();
  assert.deepEqual([stop, down], ['Kennedy', 0], 'Coming back to the career opens the next challenge');
  await sync(complete, 'Run it again');
  await page.tap('#career .back');

  // With no API there is no badge, and the career is still here.
  api.online = false;
  await reload();
  await page.waitForSelector('#hub.on');
  await page.waitForTimeout(500);
  assert.equal(await badge(/./).count(), 0);
  assert.match(await page.textContent('#hub .wallet'), /77,000/);
  const refused = page.waitForEvent('requestfailed', request => request.url().endsWith('/auth/session'));
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await refused;
  api.online = true;
  await away();
  await badge('Player One').waitFor({ timeout: 5000 });
  await page.locator('#account [data-status=synced]').waitFor();
  const before = api.save.etag;
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'nightline90') {
        window.full = true;
        throw new DOMException('Full', 'QuotaExceededError');
      }
      set.call(this, key, value);
    };
  });
  await away(() => elsewhere(78_000));
  await page.waitForFunction(() => window.full);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage['kslop.sync.nightline90']).etag), before, 'A failed write must not acknowledge a newer cloud save');
  await reload();
  await until('reload keeps the new balance', async () => (await saved()).career.credits === 78_000);
  assert.equal(api.save.payload.career.credits, 78_000);
  // The browser itself reports the refused upload and the missing API. Nothing else went wrong.
  assert.deepEqual(problems.filter((problem) => !/kslop-api|Failed to load resource|access control checks/.test(problem)), []);
  await browser.close();
  console.log(engine, 'passed cloud saves');
}

async function checkGarageSync(url, engine) {
  for (const [width, height, touch] of [[1440, 900, false], [390, 844, true], [820, 1180, true]]) {
    const api = account(), career = { credits: 30_000, rep: 9000, owned: [], stages: {}, stars: {}, marks: {} }, stock = { turbo: 0, tyres: 2, brakes: 0, aero: 0, tank: 0 };
    api.signedIn = true;
    store(api, { version: 2, car: 'gt90', paint: 'factory', wheels: 'factory', glow: 'none', accent: 'magenta', best: null, career }, 2);
    const { browser, page, problems } = await openGame(url, { engine, width, height, touch, held: true, api, prepare: (page) => page.addInitScript(() => { localStorage['kslop.sync.nightline90'] ??= '{}'; }) });
    const press = (selector) => touch ? page.tap(selector) : page.click(selector), step = (seconds) => page.evaluate((seconds) => qa.step(seconds), seconds);
    const settled = (credits) => page.waitForFunction((credits) => qa.game.saved.career.credits === credits, credits);
    const sync = async (change) => {
      store(api, { ...api.save.payload, ...change, career: { ...api.save.payload.career, ...change.career } }, 2);
      await page.evaluate(() => dispatchEvent(new Event('online')));
      await settled(api.save.payload.career.credits);
    };
    const place = () => page.evaluate(() => {
      const { rig } = qa.stage, shelf = document.querySelector('#shelf'), at = document.activeElement;
      return { tab: document.querySelector('#shelves [aria-selected=true]').dataset.tab, down: shelf.scrollTop, along: shelf.scrollLeft, on: at.dataset.ware ?? at.dataset.tab ?? at.id,
        seen: document.querySelector('[name=seen-from]:checked').value, shot: rig.shot, swing: rig.f[0], hand: [...rig.show.f], held: rig.show.held };
    });
    const shown = () => page.evaluate(() => {
      const { car, paint } = qa.stage.style, picked = document.querySelector('#shelf [aria-pressed=true]');
      return { car, paint, picked: picked.dataset.ware, tag: picked.querySelector('.tag, .price').textContent, deal: document.querySelector('#deal').textContent };
    });
    const at = `${engine} at ${width}×${height}: `;
    await settled(30_000);
    await step(.5);
    await press('#hub [data-go=garage]');
    await step(2);

    await press('[data-tab=parts]');
    await step(2);
    await page.evaluate(() => {
      qa.stage.rig.show.turn(-90, 20);
      document.querySelector('#shelf').scrollTop = 40;
      document.querySelector('#shelf [data-ware=tyres]').focus({ preventScroll: true });
      qa.step(.2);
    });
    const reader = await place();
    assert.ok(reader.tab === 'parts' && reader.on === 'tyres' && reader.shot === 'tail' && Math.abs(reader.hand[0]) > .5 && (touch || reader.down > 0), at + JSON.stringify(reader));
    await sync({ career: { credits: 29_000, stages: { gt90: stock } } });
    assert.deepEqual(await place(), reader, at + 'an upgrade is still being read after a sync');
    assert.equal(await page.locator('#shelf [data-part=tyres] .lit').count(), 2, at + 'and shows what was fitted elsewhere');
    await sync({ career: { credits: 28_000, stages: { gt90: { ...stock, tyres: 3 } } } });
    assert.deepEqual(await place(), { ...reader, on: 'parts' }, at + 'with its button gone, the keyboard goes to the shelf');

    await press('[data-tab=paint]');
    await press('#shelf [data-ware=ember]');
    await step(2);
    await sync({ car: 'halsted', career: { credits: 27_000, owned: ['car:halsted'] } });
    assert.deepEqual(await shown(), { car: 'halsted', paint: 'ember', picked: 'ember', tag: '400', deal: 'Buy for 400' }, at + 'paint being tried on');
    await sync({ paint: 'ember', career: { credits: 26_000, owned: ['car:halsted', 'paint:ember'] } });
    assert.deepEqual(await shown(), { car: 'halsted', paint: 'ember', picked: 'ember', tag: 'On', deal: 'On the car' }, at + 'paint bought elsewhere');
    await sync({ paint: 'lake', career: { credits: 25_000, owned: ['car:halsted', 'paint:ember', 'paint:lake'] } });
    assert.deepEqual(await shown(), { car: 'halsted', paint: 'lake', picked: 'lake', tag: 'On', deal: 'On the car' }, at + 'with nothing tried on, the car follows the save');

    await press('[data-tab=car]');
    await press('#shelf [data-ware=calumet]');
    await press('#seen-from label:last-child');
    await step(2);
    await page.focus('#deal');
    await page.waitForTimeout(900);
    const seated = await place();
    assert.ok(seated.seen === 'inside' && seated.shot === 'cabin' && seated.on === 'deal', at + JSON.stringify(seated));
    await sync({ career: { credits: 24_000, owned: ['car:halsted', 'paint:lake', 'car:calumet'] } });
    assert.deepEqual(await place(), seated, at + 'the driver keeps the seat');
    assert.deepEqual(await shown(), { car: 'calumet', paint: 'lake', picked: 'calumet', tag: 'Owned', deal: 'Drive this car' });
    const glass = touch && engine === 'chromium' ? await fingers(page, engine) : null;
    const finger = glass && width === 390;
    if (finger) {
      const box = await page.locator('#deal').boundingBox();
      await glass.land(1, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    } else if (touch) await page.keyboard.down('Space');
    else {
      await page.hover('#deal');
      await page.mouse.down();
    }
    await sync({ career: { credits: 23_000, owned: ['car:halsted', 'paint:lake'] } });
    assert.equal((await shown()).deal, 'Buy for 7,500');
    if (finger) await glass.lift(1);
    else if (touch) await page.keyboard.up('Space');
    else await page.mouse.up();
    assert.equal(await page.evaluate(() => qa.game.saved.career.credits), 23_000, at + 'a held equip action cannot turn into a purchase');
    await page.focus('#deal');
    await sync({ career: { credits: 900, owned: ['car:halsted', 'paint:lake'] } });
    assert.deepEqual(await place(), { ...seated, on: 'car' }, at + 'with nothing left to press, the keyboard goes to the shelf');
    assert.equal((await shown()).deal, '6,600 credits short');

    await press('#seen-from label:first-child');
    await step(2);
    const x = width * .72, y = touch ? 190 : 420;
    const move = (x) => glass ? glass.slide(1, { x, y }) : page.mouse.move(x, y, { steps: 4 });
    if (glass) await glass.land(1, { x, y });
    else {
      await move(x);
      await page.mouse.down();
    }
    await move(x - 60);
    const hold = await place();
    assert.ok(hold.held);
    const updates = [901, 902, 903];
    await page.route('**/api/saves/*', route => {
      store(api, { ...api.save.payload, career: { ...api.save.payload.career, credits: updates.shift() } }, 2);
      return route.fallback();
    }, { times: updates.length });
    await page.evaluate(() => {
      for (let i = 0; i < 3; i++) dispatchEvent(new Event('online'));
    });
    await settled(903);
    assert.deepEqual(await place(), hold, at + 'a drag goes on through queued saves');
    await move(x - 120);
    assert.ok(Math.abs((await place()).hand[0] - hold.hand[0]) > .4);
    if (glass) await glass.lift(1);
    else await page.mouse.up();

    for (const [tab, id] of [['wheels', 'mesh'], ['glow', 'violet']]) {
      await press(`[data-tab=${tab}]`);
      await press(`#shelf [data-ware=${id}]`);
      for (const [credits, rep, locked] of [[5000, 0, true], [5001, 9000, false], [5002, 0, true]]) {
        await sync({ career: { credits, rep } });
        assert.deepEqual(await page.evaluate(tab => [qa.stage.style[tab], document.querySelector('#deal').disabled], tab), [id, locked], at + tab);
        if (!locked) await page.focus('#deal');
      }
      assert.equal((await place()).on, tab, at + 'relocking returns focus to the active shelf');
    }

    await page.evaluate(() => {
      for (let i = 0; i < 3; i++) {
        document.querySelector('#garage .back').click();
        document.querySelector('#hub [data-go=garage]').click();
      }
    });
    await press('#garage .back');
    await step(.5);
    await press('#hub [data-go=garage]');
    const { tab, down, along, seen, shot, hand } = await place();
    assert.deepEqual([tab, down, seen, shot, hand[0]], ['car', 0, 'outside', 'garage', 0], at + `a new visit opens on the cars, ${along} along`);
    assert.deepEqual(await shown(), { car: 'halsted', paint: 'lake', picked: 'halsted', tag: 'Driving', deal: 'Your car' });
    assert.deepEqual(problems, []);
    await browser.close();
  }
  console.log(engine, 'passed the garage through a cloud save');
}

/** A rival from its place on the line to its paint on the car: the race, the display, the pay, the save and the replay. */
async function checkRivals(url, engine) {
  const { browser, page, problems } = await openGame(url, { engine, width: 390, height: 844, touch: true, scale: 2, prepare: (page) => page.addInitScript(seed) });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('#hub.on');
  await page.evaluate(() => qa.hold(true));
  const text = (selector) => page.textContent(selector), step = (seconds) => page.evaluate((seconds) => qa.step(seconds), seconds);
  const saved = () => page.evaluate(() => JSON.parse(localStorage.nightline90));
  const shot = async (name) => process.env.UI_SHOTS && engine === 'chromium' && page.screenshot({ path: `${process.env.UI_SHOTS}/rival-${name}.png` });
  const reading = () => page.evaluate(() => {
    const along = (id) => new DOMMatrix(getComputedStyle(document.querySelector(id)).transform).a, { gap, raced } = qa.sim.duel;
    return { gap, raced, says: document.querySelector('#duel-gap').textContent, lead: along('#duel-lead'), trail: along('#duel-trail'), road: along('#duel-road') };
  });

  // Crossing between two lamps must follow the same curve on the rival as on the player's car.
  const lights = await page.evaluate(() => {
    const { stage, sim } = qa, { traffic } = sim, { hero, vehicles: { rival }, rig } = stage;
    sim.reset(1960, 2, 40);
    traffic.count = 0;
    traffic.send(0, sim.player, 20, 40);
    const move = (d, dt) => {
      traffic.d[0] = traffic.prevD[0] = d;
      stage.placeCars(dt);
      return rival.mesh.material.uniforms.uLamp.value[0];
    };
    rig.calm = false;
    const left = move(11.65, 0), crossing = move(11.73, 1 / 60);
    const lamps = [hero.exterior[0], hero.interior[0], rival.mesh].map(m => m.material.uniforms.uLamp.value);
    const moving = lamps.every(l => l[5] > 0);
    rig.calm = true;
    stage.placeCars(0);
    const calm = lamps.every(l => !l[4] && !l[5]);
    traffic.count = 0;
    stage.placeCars(0);
    traffic.send(0, sim.player, 20, 40);
    const back = move(11.73, 0);
    traffic.rival = 1;
    const replacement = move(11.65, 0);
    return { left, crossing, moving, calm, back, replacement };
  });
  assert.ok(lights.moving && lights.calm && Math.abs(lights.crossing - lights.left) < 3, JSON.stringify(lights));
  assert.ok(lights.back > 13 && lights.replacement === lights.left, JSON.stringify(lights));

  // Not for sale until it is won.
  await page.tap('[data-go=garage]');
  await page.tap('[data-tab=paint]');
  await page.tap('[data-ware=exactchange]');
  assert.equal(await text('#deal'), 'Beat Exact Change');
  assert.ok(await page.isDisabled('#deal'));
  await page.tap('#garage .back');

  await page.tap('[data-go=career]');
  assert.match(await text('.rival'), /Exact Change.*800/);
  await page.tap('.rival .slab');
  await step(.3);
  assert.equal(await page.isVisible('#duel'), false);
  await page.evaluate(() => {
    const { game, sim, autopilot } = qa;
    game.driver = (c) => autopilot(sim, 56, c);
    window.until = (done, limit = 90) => { for (let t = 0; t < limit && !done(); t += 1 / 30) game.frame(1 / 30); return done(); };
  });
  assert.ok(await page.evaluate(() => until(() => qa.sim.duel.phase === 'challenge')), 'It comes to find the player');
  await step(.1);
  assert.deepEqual([await text('#duel-name'), await text('#duel-gap')], ['Exact Change', 'Challenge']);
  assert.ok(await page.evaluate(() => until(() => qa.sim.duel.phase === 'race')));

  // The bar and the figure say the same as the road, on either side of the middle and in every shape of screen.
  for (const ahead of [30, -45]) {
    await page.evaluate((ahead) => {
      const { traffic, player, track } = qa.sim, i = traffic.rivalAt();
      traffic.s[i] = traffic.prevS[i] = track.wrap(player.s - ahead);
      qa.step(.1);
    }, ahead);
    const { gap, raced, says, lead, trail, road } = await reading();
    assert.equal(Math.sign(gap), Math.sign(ahead));
    assert.ok(Math.abs(Number(says.replace('−', '-').replace(' ft', '')) - gap * 3.281) < 12, `${says} at ${gap} m`);
    assert.ok(Math.abs((ahead > 0 ? lead : trail) - Math.abs(gap) / 150) < .03 && (ahead > 0 ? trail : lead) === 0, `${lead} and ${trail} at ${gap} m`);
    assert.ok(Math.abs(road - raced / 2800) < .02);
  }
  for (const [width, height] of [[390, 844], [844, 390], [390, 664], [844, 340], [375, 667], [375, 620], [667, 375], [320, 568], [740, 304], [568, 320], [820, 1180], [744, 1133], [744, 900], [768, 1024], [1180, 820], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await step(.05);
    const clash = await page.evaluate(() => {
      const box = (node) => node.getBoundingClientRect(), fork = document.querySelector('#fork');
      const under = (selector, target = '#duel') => {
        const panel = box(document.querySelector(target)), others = [...document.querySelectorAll(selector)].filter((node) => node.getClientRects().length);
        return [...panel.left < 0 || panel.right > innerWidth || !panel.height ? ['the edge of the screen'] : [],
          ...others.filter((node) => { const b = box(node); return b.left < panel.right && panel.left < b.right && b.top < panel.bottom && panel.top < b.bottom; }).map((node) => node.id || node.className)];
      };
      // The list beside it at its fullest, between the chain above and the chassis below.
      for (let i = 0; i < 3; i++) qa.game.hud.event({ kind: 'overtake', points: 1500 });
      const listed = [...document.querySelectorAll('.call')].map(box).filter(({ height }) => height), rest = [...document.querySelectorAll('.gauge, #combo, #score, #steer-pad, #duel')].filter((node) => node.getClientRects().length);
      const crowded = rest.filter((node) => { const b = box(node); return listed.some((a) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom); }).map((node) => `${node.id || node.className} and the list`);
      const clear = under('#touch button, .corner button, #steer-pad, #views, .drive, .gauge, #score, #pill, #combo, #callouts');
      // The road divides in the middle of it all.
      document.querySelector('#fork-distance').textContent = '800 ft';
      fork.classList.add('on');
      qa.game.hud.event({ kind: 'slipstream', points: 1500 });
      qa.game.hud.event({ kind: 'needle', points: 1800 });
      const divided = under('#fork, #fork .sign, #fork-distance, #callouts, .call.on, #touch button, .drive, .gauge, #steer-pad');
      divided.push(...under('.call.on, #combo, .corner button', '#fork .sign'));
      divided.push(...under('.call.on', '.gauges'));
      divided.push(...under('.call.on, #touch button, #steer-pad, .gauge, .drive', '#callouts .on b'));
      fork.classList.remove('on');
      return [...clear, ...crowded, ...divided.map((name) => `${name}, at a fork`)];
    });
    assert.deepEqual(clash, [], `The duel has its own space at ${width}×${height}`);
    await shot(`${width}x${height}`);
  }
  // The longest shout, at rest between its slam and its fade.
  for (const [width, height] of [[320, 568], [568, 320], [390, 664], [390, 844], [844, 390], [430, 932]]) {
    await page.setViewportSize({ width, height });
    const overlap = await page.evaluate(() => {
      const fork = document.querySelector('#fork'), duel = document.querySelector('#duel'), hud = document.querySelector('#hud');
      duel.classList.remove('on');
      fork.classList.add('on');
      for (let i = 0; i < 3; i++) qa.game.hud.event({ kind: 'slipstream', points: 1500 });
      qa.game.hud.event({ kind: 'needle', points: 1800 });
      const shout = document.querySelector('#callouts .needle');
      shout.getAnimations()[0].currentTime = 700;
      const overlap = [], { position, fwd } = qa.stage.hero.body;
      const horizon = (1 - position.clone().addScaledVector(fwd, 400).project(qa.stage.camera).y) / 2 * innerHeight;
      for (const trial of [false, true]) {
        hud.classList.toggle('trial', trial);
        for (const part of shout.querySelectorAll('b, span')) {
          const plate = part.getBoundingClientRect();
          if (innerWidth > 660 && plate.bottom > horizon) overlap.push('the traffic ahead');
          if (plate.left < 0 || plate.right > innerWidth) overlap.push('screen edge');
          for (const node of document.querySelectorAll('#fork, .call.on, #touch button, #steer-pad, .gauge')) {
            if (getComputedStyle(node).visibility === 'hidden') continue;
            const r = node.getBoundingClientRect();
            if (plate.left < r.right && plate.right > r.left && plate.top < r.bottom && plate.bottom > r.top) overlap.push([trial, node.id || node.className]);
          }
        }
      }
      hud.classList.remove('trial');
      fork.classList.remove('on');
      duel.classList.add('on');
      return overlap;
    });
    assert.deepEqual(overlap, [], `The shout clears the fork, scores and controls at ${width}×${height}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });

  // Left standing: the points, the purse, and the paint that comes with them.
  await page.evaluate(() => {
    const { traffic, player, track } = qa.sim, i = traffic.rivalAt();
    traffic.s[i] = traffic.prevS[i] = track.wrap(player.s - 151);
    qa.step(.1);
  });
  assert.deepEqual([await text('#duel-gap'), await text('#callouts .on b')], ['Beaten', 'Left standing']);
  await page.evaluate(() => {
    qa.sim.player.damage = 1;
    qa.step(2.5);
  });
  assert.match(await text('#result-lines'), /Beat Exact Change\+800/);
  assert.match(await text('#result-news'), /Exact Change paint and glow/);

  // The rival is in the film of it, from all four cameras, and the win is one press away.
  await page.tap('#result-replay');
  await step(.3);
  assert.deepEqual((await page.locator('#replay-moments button').allTextContents()).slice(-2), ['Rival beaten', 'Wreck']);
  await page.tap('#replay-moments .beaten');
  assert.ok(await page.evaluate(() => {
    const { replay } = qa.game, [, won] = replay.notes().find(([e]) => e.kind === 'beaten');
    return replay.playing && Math.abs(replay.at - Math.max(0, won - 1.2)) < .001;
  }));
  const pulse = await page.evaluate(() => {
    const { game, stage } = qa, { replay } = game;
    const [, won] = replay.notes().find(([e]) => e.kind === 'beaten');
    replay.seek(won - 1 / 60);
    for (let i = 0; i < 3; i++) game.frame(1 / 120);
    const played = stage.rush.thrill;
    replay.seek(replay.at);
    return [played, stage.rush.thrill];
  });
  assert.ok(pulse[0] > .1 && Math.abs(pulse[0] - pulse[1]) < .01, `Seeking keeps the rival win lit: ${pulse}`);
  const flow = await page.evaluate(() => {
    const { game: { replay }, stage: { hero } } = qa;
    replay.seek(1);
    const first = hero.flow;
    replay.seek(replay.length);
    replay.seek(1);
    return [first, hero.flow];
  });
  assert.equal(flow[1], flow[0], 'Seeking back restores the same windshield flow');
  for (const view of ['close', 'gantry', 'hood', 'bumper']) {
    const cast = await page.evaluate((view) => {
      const { replay } = qa.game, { traffic } = qa.stage.shown;
      replay.look(view);
      let frames = 0, drawn = 0, best = 0, nearest = Infinity;
      for (let at = 0; at < replay.length; at += .5) {
        replay.seek(at);
        qa.game.frame(1 / 60);
        const i = traffic.rivalAt();
        if (i < 0) continue;
        frames++;
        if (qa.rivals[traffic.rival].id !== 'exactchange' || !qa.stage.vehicles.rival.mesh.visible) continue;
        drawn++;
        const away = Math.abs(qa.sim.track.delta(qa.stage.shown.pose.s, traffic.s[i]) - 9);
        if (away < nearest) [nearest, best] = [away, at];
      }
      replay.seek(best);
      qa.game.frame(1 / 60);
      return { frames, drawn, playing: replay.view };
    }, view);
    assert.equal(cast.playing, view);
    assert.ok(cast.frames > 4 && cast.drawn > 0, `${view}: on the tape in ${cast.frames} frames and drawn in ${cast.drawn}`);
    await shot(`replay-${view}`);
  }
  await page.tap('#replay-back');
  await step(.3);
  await page.tap('#results [data-title]');
  await step(.3);
  assert.deepEqual((await saved()).career.rivals, ['exactchange']);

  // Still won after a reload, and worn like anything else.
  await page.reload();
  await page.waitForSelector('#hub.on');
  await page.evaluate(() => qa.hold(true));
  await page.tap('[data-go=garage]');
  for (const shelf of ['paint', 'glow']) {
    await page.tap(`[data-tab=${shelf}]`);
    await page.tap('[data-ware=exactchange]');
    assert.equal(await text('#deal'), 'Put it on');
    await page.tap('#deal');
    assert.equal((await saved())[shelf], 'exactchange');
  }
  await step(1);
  await shot('garage');
  await page.tap('#garage .back');
  await page.tap('[data-go=career]');
  assert.match(await text('.rival'), /Exact Change.*Beaten/);
  // Every district says what its speed trap asks, or how fast the driver has been through it.
  await page.evaluate(() => (qa.game.saved.career.traps = { loop: 151.3 }));
  const badges = [];
  for (let stop = 0; stop < 8; stop++) {
    await page.evaluate((stop) => document.querySelectorAll('#line button')[stop].click(), stop);
    assert.ok(await page.isVisible('.radar'));
    badges.push((await text('.radar b')).trim());
  }
  assert.deepEqual(badges, ['Beat 130 mph', 'Beat 135 mph', 'Beat 140 mph', 'Beat 130 mph', '151 mph', 'Beat 140 mph', 'Beat 145 mph', 'Beat 160 mph']);
  // The records of every district and the storm run, on every shape of screen.
  await page.evaluate(() => {
    const { career } = qa.game.saved;
    career.traps = { addams: 143, ohare: 188, kennedy: 188, loop: 151.3, skyway: 208 };
    career.marks['storm-survival'] = 5480;
    career.stars['storm-survival'] = 2;
    document.querySelector('#line button').click();
  });
  assert.deepEqual(await page.locator('.records .done b').allTextContents(), ['143 mph', '188 mph', '188 mph', '151 mph', '208 mph', '2.6 mi', '3.2 mi']);
  assert.match(await text('.records'), /5 of 8.*Best 3\.4 mi/);
  for (const [width, height] of [[568, 320], [320, 568], [390, 844], [844, 390], [744, 1133], [820, 1180], [1024, 768], [1280, 720], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    for (const metric of [true, false]) {
      await page.evaluate((metric) => {
        qa.game.saved.metric = metric;
        document.querySelector('#line button').click();
      }, metric);
      assert.match(await text('.records .done b'), metric ? /km\/h/ : /mph/);
      assert.deepEqual(await page.locator('.records li').evaluateAll((items) => items.filter((item) => [...item.children].some((part) => {
        const range = document.createRange();
        range.selectNodeContents(part);
        return range.getBoundingClientRect().right > item.getBoundingClientRect().right + 1;
      })).map((item) => item.textContent)), [], `Every record fits its column at ${width}×${height}`);
    }
    const inside = (selector) => page.locator(selector).evaluateAll((nodes) => nodes.every((node) => node.getBoundingClientRect().bottom <= innerHeight));
    if (width > 1050) assert.ok(await inside('article .slab'), `Start is in sight at ${width}×${height}`);
    await page.locator('.records li').last().scrollIntoViewIfNeeded();
    assert.ok(await inside('.records li'), `The records can be reached at ${width}×${height}`);
    if (process.env.UI_SHOTS && engine === 'chromium') {
      await page.screenshot({ path: `${process.env.UI_SHOTS}/records-${width}x${height}.png` });
    }
  }
  assert.deepEqual(problems, []);
  await browser.close();
  console.log(engine, 'passed a duel, its display, its prize and its replay');
}

/** The sign for the next speed trap: what it says on the way in, when it lights and goes, and that it never lands on anything else. */
async function checkTraps(url, engine) {
  for (const [touch, sizes] of [
    [false, [[1440, 900], [1280, 720], [1112, 834], [1024, 768], [768, 600]]],
    [true, [[390, 844], [390, 664], [375, 667], [360, 640], [320, 568], [844, 390], [844, 340], [740, 360], [740, 304], [667, 375], [640, 360], [568, 320], [1024, 580], [761, 561], [768, 600], [1024, 600], [841, 701], [884, 690], [820, 1180], [744, 1133], [768, 1024], [1024, 768], [1112, 834], [1180, 820]]],
  ]) {
    const { browser, page, problems } = await openGame(url, { engine, width: 1440, height: 900, touch, prepare: (page) => page.addInitScript(seed) });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForSelector('#hub.on');
    await page.evaluate(() => {
      qa.hold(true);
      document.querySelector('#play').click();
      /** Put the car on an empty road at a steady speed, `before` metres short of `s`. */
      window.near = (s, before, mph) => {
        const { sim, stage, game } = qa, v = mph / 2.236936;
        sim.reset(sim.track.wrap(s - before), 1, v);
        stage.rig.cut(sim);
        game.driver = (controls) => {
          sim.traffic.count = 0;
          sim.player.v = v;
          return qa.autopilot(sim, v, controls);
        };
        qa.step(.1);
      };
    });
    const cue = () => page.evaluate(() => {
      const node = document.querySelector('#trap-cue');
      return node.checkVisibility() ? `${node.textContent.trim().replace(/\s+/g, ' ')}${node.classList.contains('hot') ? ', lit' : ''}` : null;
    });
    const at = async (...place) => {
      await page.evaluate((place) => near(...place), place);
      return cue();
    };
    if (!touch) {
      assert.deepEqual([await at(1240, 700, 100), await at(1240, 640, 100), await at(1240, 300, 129), await at(1240, 300, 131)],
        [null, '0.4 mi Beat 130 mph', '1000 ft Beat 130 mph', '1000 ft Beat 130 mph, lit']);
      // A record is only cleared by going faster than it, and shows in the units picked on the way.
      await page.evaluate(() => (qa.game.saved.career.traps = { addams: 143.6 }));
      assert.deepEqual([await at(1240, 300, 143), await at(1240, 300, 144.5)], ['1000 ft PB 144 mph', '1000 ft PB 144 mph, lit']);
      await page.keyboard.press('Escape');
      await page.click('#pause [data-open=settings]');
      await page.click('#sections [value=display]');
      await page.click('#units [value=kmh]');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await page.evaluate(() => qa.step(1 / 120));
      assert.equal(await cue(), '300 m PB 231 km/h, lit');
      // The second time round, the pass from the first lap is the one to beat.
      await page.evaluate(() => { qa.sim.scoring.trap('addams', 151.34); qa.step(.1); });
      assert.equal(await cue(), '300 m PB 243 km/h');
      // It is there from the first frame inside the notice to the last one before the gantry, and only written to when it changes.
      const pass = await page.evaluate(() => {
        near(1240, 700, 150);
        const { sim, game } = qa, node = document.querySelector('#trap-cue'), wrong = [], said = [];
        const watch = new MutationObserver(() => {});
        watch.observe(node, { subtree: true, characterData: true, childList: true, attributes: true });
        for (let writes = 0; sim.pose.s < 1300;) {
          game.frame(1 / 60);
          const ahead = 1240 - sim.player.s, on = node.classList.contains('on');
          if (on !== (ahead > 0 && ahead <= 640)) wrong.push(ahead);
          writes = watch.takeRecords().length;
          if (writes) said.push([on ? document.querySelector('#trap-distance').textContent : 'gone', writes]);
        }
        return { wrong, said, shout: document.querySelector('#callouts .trap b')?.textContent };
      });
      assert.deepEqual(pass.wrong, []);
      assert.deepEqual(pass.said.map(([text]) => text), ['700 m', '600 m', '500 m', '400 m', '300 m', '200 m', '100 m', 'gone']);
      assert.ok(pass.said.slice(1).every(([, writes]) => writes === 1), JSON.stringify(pass.said));
      assert.equal(pass.shout, 'Speed trap');
      // It leaves with the rest of the display.
      await at(1240, 300, 100);
      await page.keyboard.press('Escape');
      assert.equal(await cue(), null, 'Paused');
      await page.keyboard.press('Escape');
      assert.ok(await cue());
      await page.keyboard.press('KeyP');
      assert.equal(await cue(), null, 'Photo mode');
      await page.keyboard.press('KeyP');
      assert.ok(await cue());
      await page.keyboard.press('Escape');
      await page.click('#pause [data-title]');
      await page.evaluate(() => qa.step(.4));
      await page.click('#play');
      assert.equal(await cue(), null, 'Play never reveals the last run’s sign while waiting for the first frame');
      const [normal, flash, restarted] = await page.evaluate(() => {
        const { game, stage } = qa, exposure = () => stage.pipeline.postData[5];
        near(1240, 12, 150);
        const normal = exposure();
        qa.step(.1);
        const flash = exposure();
        game.setPaused(true);
        game.restart();
        game.frame(0);
        return [normal, flash, exposure()];
      });
      assert.ok(flash > normal, 'Crossing the gantry lights the scene');
      assert.equal(restarted, normal, 'Restarting during the flash leaves it on the old road');
      const [opened, rewound, shutters] = await page.evaluate(() => {
        const { sim, stage, game: { replay, mixer } } = qa;
        // Cross the gantry on tick two, the first recorded frame. Leave another trap as the last one seen.
        near(1240, .8, 150);
        let count = 0;
        const event = mixer.event;
        mixer.event = e => { if (e.kind === 'trap') count++; };
        stage.traps.trip('skyway', sim.time);
        const light = () => {
          stage.update(0);
          return stage.lights.halos.material.uniforms.uFrame.value[82];
        };
        replay.open('close');
        const first = light();
        replay.seek(.05);
        replay.seek(0);
        const again = light();
        const silent = count;
        replay.advance(.02);
        replay.advance(.02);
        mixer.event = event;
        replay.close();
        return [first, again, [silent, count]];
      });
      assert.ok(rewound > 1, 'The tape starts on a speed trap flash');
      assert.equal(opened, rewound, 'Opening and rewinding show the same flash on frame one');
      assert.deepEqual(shutters, [0, 1], 'Only playback sounds the shutter, exactly once');
      await at(1240, 300, 100);
      await page.evaluate(() => { qa.sim.player.damage = 1; qa.step(2.5); });
      await page.click('#result-replay');
      await page.evaluate(() => qa.step(1));
      assert.deepEqual([await page.evaluate(() => qa.game.replay.active), await cue()], [true, null], 'Replay');
      await page.click('#replay-back');
      await page.evaluate(() => qa.step(1));
      await page.click('#result-next');
      await page.evaluate(() => qa.step(1));
    }

    // Everything that can be up at the same time, on the road before a trap, before each fork, and in a challenge.
    await page.evaluate(() => (qa.game.saved.career.traps = {}));
    for (const [name, s, before] of [['skyway', 38000, 401], ['kennedy', 10600, 260], ['wacker', 19480, 401]]) {
      await page.evaluate(([s, before]) => {
        near(s, before, 90);
        for (const id of ['#duel', '#wash', '#draft']) document.querySelector(id).classList.add('on');
        document.querySelector('#duel-name').textContent = 'Exact Change';
        document.querySelector('#duel-gap').textContent = '+149 ft';
        document.querySelector('#combo').classList.add('on');
        document.querySelector('#multiplier').textContent = '×7.5';
        document.querySelector('#chain').textContent = '17 in a row';
      }, [s, before]);
      assert.equal(await page.isVisible('#fork'), name !== 'skyway');
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        const clash = await page.evaluate(() => {
          const { game: { hud }, sim } = qa, node = document.querySelector('#trap-cue'), box = (node) => node.getBoundingClientRect(), found = new Set();
          // These leave by the clock on the wall, however long the sizes before this one took.
          for (let i = 0; i < 3; i++) hud.event({ kind: 'overtake', points: 1500 });
          hud.event({ kind: 'needle', points: 1800 });
          // Nobody pulls up to race in a challenge, and it counts points or, at its widest, speed.
          for (const metric of [false, true]) for (const trial of [null, ['In a slipstream', '19,400', '1:08.2', '24,000'], ['Top speed', '286 km/h', '0:31.1', '298 km/h']]) {
            hud.metric = metric;
            hud.update(sim, .2, false);
            document.querySelector('#hud').classList.toggle('trial', !!trial);
            document.querySelector('#goal').classList.toggle('on', !!trial);
            document.querySelector('#duel').classList.toggle('on', !trial);
            if (trial) ['task', 'value', 'clock', 'next'].forEach((id, i) => { document.querySelector(`#goal-${id}`).textContent = trial[i]; });
            // What stands beside it: the chain at its longest on one line, the warnings and the pads, and a gantry with nothing across it
            // wherever there is height or width enough to give it a place of its own.
            const roomy = innerHeight > innerWidth || innerWidth >= 1024;
            const chain = document.querySelector('#combo'), meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
            // Between trap cues the track announcement returns beside the sign or challenge clock.
            node.classList.remove('on');
            const pill = document.querySelector('#pill');
            if (pill.checkVisibility({ visibilityProperty: true })) {
              for (const other of document.querySelectorAll('#goal > *, #district, #duel, #fork')) {
                if (box(other).width && meets(box(pill), box(other))) found.add(`track on ${other.id || other.className}`);
              }
            }
            node.classList.add('on');
            for (const [factor, links] of [['×7.5', 17], ['×13.125', 18]]) {
              document.querySelector('#multiplier').textContent = factor;
              document.querySelector('#chain').textContent = `${links} in a row`;
              const plate = box(chain), lean = Math.tan(13 * Math.PI / 180) * plate.height / 2;
              if (box(document.querySelector('#chain')).height > 1.6 * parseFloat(getComputedStyle(document.querySelector('#chain')).fontSize)) found.add('the chain wraps');
              for (const other of document.querySelectorAll('.corner button, #pill, #fork')) {
                const b = box(other);
                if (b.width && (roomy || other.id !== 'fork') && meets({ left: plate.left - lean, right: plate.right + lean, top: plate.top, bottom: plate.bottom }, b)) found.add(`the chain at ${factor} on ${other.id}${trial ? ' in a challenge' : ''}`);
              }
            }
            const gantry = box(document.querySelector('#fork'));
            if (gantry.width && roomy && innerWidth > 743 && meets(gantry, box(document.querySelector('#callouts .on')))) found.add(`the shout on the gantry${trial ? ' in a challenge' : ''}`);
            for (const seated of [false, true]) {
              document.querySelector('#hud').classList.toggle('seated', seated);
              for (const warning of document.querySelectorAll('.tells > span')) for (const other of document.querySelectorAll('#touch button, #steer-pad, .gauge')) {
                if (meets(box(warning), box(other))) found.add(`${warning.id} on ${other.id || other.className}${seated ? ' from the seat' : ''}`);
              }
            }
            document.querySelector('#hud').classList.remove('seated');
            const { scrollWidth, clientWidth } = document.querySelector('.figures');
            if (scrollWidth > clientWidth) found.add('the speed is cut');
            const sign = box(node);
            for (const id of ['#draft', '#wash']) {
              if (!box(document.querySelector(id)).width) found.add(`${id} missing`);
            }
            if (!sign.width || sign.left < 0 || sign.right > innerWidth || [...node.children].some((part) => box(part).width && (box(part).left < sign.left || box(part).right > sign.right))) found.add('its own edge');
            for (const other of document.querySelectorAll('#district, #fork, #duel, #callouts, .call, #pill, #goal > *, #score, #combo, .gauge, .drive, .tells > span, #views, .corner button, #touch button, #steer-pad')) {
              if (!other.checkVisibility({ visibilityProperty: true })) continue;
              const b = box(other);
              if (b.left < sign.right && sign.left < b.right && b.top < sign.bottom && sign.top < b.bottom) found.add(`${other.id || other.className}${trial ? ` in a challenge, ${trial[1]}` : ''}, ${node.textContent.trim().replace(/\s+/g, ' ')}`);
            }
          }
          return [...found];
        });
        assert.deepEqual(clash, [], `The ${name} trap has its own space at ${width}×${height}`);
        if (process.env.UI_SHOTS && engine === 'chromium') await page.screenshot({ path: `${process.env.UI_SHOTS}/trap-${name}-${touch ? 'touch-' : ''}${width}x${height}.png` });
      }
    }
    assert.deepEqual(problems, []);
    await browser.close();
  }
  console.log(engine, 'passed the sign for the next speed trap, on every shape of screen');
}

async function checkReplayBoost(url, engine) {
  const { browser, page, problems } = await openGame(url, { engine, width: 844, height: 390, held: true });
  await page.click('#play');
  const boost = await page.evaluate(() => {
    const { game, sim, stage, autopilot } = qa, { replay } = game;
    sim.reset(250, 2, 44, 0);
    sim.storm.phase = 40;
    const controls = {};
    for (let i = 0; i < 720; i++) {
      autopilot(sim, 44, controls);
      controls.boost = i < 90 || (i >= 333 && i < 336);
      if (controls.boost) controls.throttle = 1;
      sim.advance(1 / 60, controls);
    }
    sim.player.damage = 1;
    game.frame(1 / 60);
    game.watch();
    const opening = [stage.shown.player.boosting, stage.rush.surge];
    replay.seek(4.5);
    game.frame(.1);
    const light = () => [...stage.hero.sweep.lamp, ...stage.hero.exterior[0].material.uniforms.uGust.value.toArray().map(Math.fround)];
    const played = stage.rush.surge;
    replay.seek(replay.at);
    const sought = stage.rush.surge;
    game.frame(1 / 120);
    game.frame(1 / 120);
    const before = light();
    replay.seek(replay.at);
    return { opening, played, sought, before, after: light() };
  });
  assert.deepEqual(boost.before, boost.after, 'Playback and a seek put the same light on the car and the same rain in the air');
  assert.ok(boost.sought > .05 && Math.abs(boost.played - boost.sought) < .001, JSON.stringify(boost));
  assert.ok(boost.opening[0] && boost.opening[1] > .95, JSON.stringify(boost));
  const crash = await page.evaluate(() => {
    const { game, stage } = qa, { replay } = game;
    const [, wreck] = replay.notes().find(([e]) => e.kind === 'wreck');
    const blur = () => {
      game.frame(1 / 60);
      const { postData } = stage.pipeline;
      return [postData[2], postData[4]];
    };
    replay.seek(wreck - .05);
    qa.step(.1);
    replay.play(false);
    const chase = blur();
    game.act('photo');
    const photo = blur();
    game.act('photo');
    const restored = blur();
    replay.look('gantry');
    return { chase, photo, restored, trackside: blur() };
  });
  assert.ok(crash.chase.every(v => v > .5));
  assert.deepEqual(crash.restored, crash.chase);
  assert.deepEqual(crash.photo, [0, 0]);
  assert.deepEqual(crash.trackside, [0, 0]);
  assert.deepEqual(problems, []);
  await browser.close();
  console.log(engine, 'passed replay boost, seeking and crash blur from stationary cameras');
}

/** The four framings of photo mode, by tap and by key, from the pause sheet and from a replay, and what the picture is called. */
async function checkPhoto(url, engine) {
  const { browser, page, problems } = await openGame(url, { engine, width: 1440, height: 900, held: true });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const step = (seconds) => page.evaluate((seconds) => qa.step(seconds), seconds), key = (name) => page.keyboard.press(name);
  /** The preset lit, what the lens and tilt sliders say, and the framing asked for. */
  const photo = () => page.evaluate(() => {
    const dial = (id) => [document.querySelector(`#${id}`).valueAsNumber, document.querySelector(`[for=${id}]`).value], { goal } = qa.stage.rig.photo;
    return { lit: document.querySelector('[name=photo-preset]:checked')?.value ?? null, mm: dial('photo-mm'), roll: dial('photo-roll'), goal: { ...goal } };
  });
  const lit = async () => (await photo()).lit;
  /** How far the lens is from where the last look left it, metres. */
  const moved = () => page.evaluate(() => {
    const { camera } = qa.stage, far = window.eye ? camera.position.distanceTo(window.eye) : 0;
    window.eye = camera.position.clone();
    return far;
  });
  const tap = (value) => page.click(`#photo-presets label:has([value=${value}])`);

  await step(.5);
  await page.click('#play');
  await page.evaluate(() => { qa.step(3, 1 / 30); qa.sim.reset(17800, 1, 50); qa.stage.rig.cut(qa.sim); qa.step(.5); });
  const opening = await photo();
  await key('2');
  assert.deepEqual(await photo(), opening, 'On the road the number keys do nothing');
  await key('Escape');
  const rush = await page.evaluate(() => qa.stage.pipeline.rush.value);
  await page.click('#pause-photo');
  assert.deepEqual([opening.lit, opening.mm, opening.roll], ['hero', [26, '26 mm'], [0, '0°']]);

  const framings = [];
  for (const [name, value] of [['4', 'chase'], ['3', 'side'], ['2', 'low'], ['1', 'hero']]) {
    await step(1);
    await moved();
    await key(name);
    const { goal, ...shown } = await photo();
    assert.deepEqual(shown, { lit: value, mm: [goal.mm, `${goal.mm} mm`], roll: [goal.roll, `${goal.roll}°`] }, 'The sliders follow the preset');
    await step(1 / 60);
    const first = await moved();
    await step(1);
    assert.ok(first > .1 && await moved() > .1, `The lens eases over to ${value}`);
    if (value === 'low') {
      assert.ok(await page.evaluate(() => {
        const { stage: { road }, sim } = qa;
        return road.geometry.drawRange.start <= road.rowStarts[Math.floor((sim.pose.s - 150) / 4)];
      }), 'Low framing draws the road 150 m behind the car');
    }
    await tap('chase');
    await tap(value);
    assert.deepEqual(await photo(), { goal, ...shown }, `A tap is the same as the ${name} key`);
    framings.push(goal);
  }
  assert.deepEqual(framings.at(-1), opening.goal, 'Hero is how photo mode opens');
  assert.equal(new Set(framings.map((goal) => JSON.stringify(goal))).size, 4);

  // The keys keep the game's own manners.
  await key('Control+2');
  await page.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit2', repeat: true })));
  assert.equal(await lit(), 'hero');
  await page.focus('#photo-ev');
  await key('2');
  assert.equal(await lit(), 'low', 'A slider in focus leaves the number keys alone');

  // Moved by hand, the framing is no preset's any more. The light is not part of one.
  await page.locator('#photo-ev').fill('1');
  await page.locator('#photo-rain').fill('50');
  assert.equal(await lit(), 'low');
  const loosened = async (why, act) => {
    await key('2');
    await act();
    assert.equal(await lit(), null, why);
  };
  await loosened('lens', () => page.locator('#photo-mm').fill('60'));
  await loosened('tilt', () => page.locator('#photo-roll').fill('-3'));
  await loosened('zoom', async () => {
    await page.mouse.move(700, 300);
    await page.mouse.wheel(0, 200);
    await page.waitForFunction(() => !document.querySelector('[name=photo-preset]:checked'));
  });
  for (const button of ['left', 'right']) await loosened(`${button} drag`, async () => {
    await page.mouse.down({ button });
    await page.mouse.move(760, 330);
    await page.mouse.up({ button });
    await page.mouse.move(700, 300);
  });
  await page.click('#photo-reset');
  assert.deepEqual(await photo(), opening);
  assert.deepEqual(await page.evaluate(() => [qa.stage.rig.photo.ev, qa.stage.rig.photo.rain]), [0, 1]);

  // With the controls hidden the keys still frame the picture, and the controls stay hidden.
  await key('h');
  await key('3');
  assert.deepEqual([await lit(), await page.isVisible('#photo')], ['side', false]);
  await key('h');
  assert.equal(await page.isVisible('#photo'), true);

  // Asked for less motion, the lens goes straight there.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => qa.stage.rig.calm);
  await key('4');
  await step(1 / 60);
  await moved();
  await step(1);
  assert.ok(await moved() < .001);

  const saved = async () => {
    const download = page.waitForEvent('download');
    await page.click('#photo-save');
    return (await download).suggestedFilename();
  };
  assert.equal(await saved(), 'nightline-90-gt90-loop.png');
  const box = (nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON());
  for (const [width, height] of [[1920, 1080], [1280, 720], [1051, 700], [1050, 700], [820, 1180], [568, 320], [320, 568]]) {
    await page.setViewportSize({ width, height });
    const boxes = await page.locator('#photo .segments, #photo [type=range], #photo button').evaluateAll(box);
    for (const [i, a] of boxes.entries()) {
      assert.ok(a.left >= 0 && a.top >= 0 && a.right <= width && a.bottom <= height, `Photo controls outside ${width}×${height}: ${JSON.stringify(a)}`);
      for (const b of boxes.slice(i + 1)) assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `Photo controls overlap at ${width}×${height}: ${JSON.stringify([a, b])}`);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.click('#photo-exit');
  assert.equal(await page.isVisible('#pause.on'), true);
  assert.equal(await page.evaluate(() => qa.stage.pipeline.rush.value), rush, 'Restore the paused frame after a photo');

  // The same again over a replay, in the car and the district of the clip.
  await page.click('#resume');
  await page.evaluate(() => {
    qa.sim.reset(21000, 1, 40);
    qa.step(3, 1 / 30);
    qa.sim.emit({ kind: 'wreck', side: 0 });
    qa.step(1.5);
  });
  await page.click('#result-replay');
  await step(.5);
  assert.equal(await page.locator('#replay > .row, #replay > .segments').evaluateAll((nodes) => new Set(nodes.map((node) => { const { top, bottom } = node.getBoundingClientRect(); return Math.round(top + bottom); })).size), 1, 'One row of buttons, with their keys on them');
  const clip = () => page.evaluate(() => [qa.game.replay.view, qa.game.replay.slow, qa.game.replay.playing, qa.stage.rig.photo.goal]), playing = await clip();
  await key('1');
  assert.deepEqual(await clip(), playing, 'In the replay itself the number keys do nothing');
  await page.click('#replay-photo');
  for (const [name, value] of [['1', 'hero'], ['2', 'low'], ['3', 'side'], ['4', 'chase']]) {
    await key(name);
    await step(1 / 60);
    const { height, d, left } = await page.evaluate(() => {
      const { stage: { camera, hero: { body }, shown: { pose } } } = qa, away = camera.position.clone().sub(body.position);
      return { height: away.dot(body.up), d: pose.d + away.dot(body.right), left: pose.d };
    });
    assert.equal(await lit(), value);
    // Two lanes under a roof 4.9 m up, with a wall on either side.
    assert.ok(left < 7.4 && d > -2 && d < 7 && height > .3 && height < 4.7, `${value} stays in the tunnel: ${JSON.stringify({ height, d, left })}`);
  }
  assert.equal(await saved(), 'nightline-90-gt90-wacker.png');
  await page.click('#photo-exit');
  assert.equal(await page.isVisible('#replay'), true);
  await page.click('#replay-play');
  await step(1 / 60);
  assert.deepEqual(await page.evaluate(() => [qa.game.replay.playing, qa.game.mixer.scene]), [true, 'drive'], 'Play before the next frame restores replay sound');
  assert.deepEqual(await page.evaluate(() => {
    const { game: { mixer, replay }, stage: { rig: { photo } } } = qa, axes = [0, 0], buttons = Array.from({ length: 17 }, () => ({ value: 0 }));
    const tilt = (x, y, seconds) => { axes[0] = x; axes[1] = y; qa.step(seconds); }, lit = () => document.querySelector('[name=photo-preset]:checked')?.value ?? null;
    const press = (button) => { for (const value of [1, 0]) { buttons[button].value = value; qa.step(1 / 60); } };
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [{ index: 0, connected: true, mapping: 'standard', axes, buttons }] });
    dispatchEvent(new Event('gamepadconnected'));
    const from = replay.at;
    tilt(1, 0, .2);
    const ahead = replay.at, hushed = mixer.scene;
    tilt(0, 0, .1);
    const scrub = [ahead > from + .8, hushed, replay.at > ahead && replay.at < ahead + .2, mixer.scene];
    press(4);
    const opened = photo.active, preset = lit(), { orbit, height } = photo.goal;
    tilt(1, 1, .2);
    const walked = [photo.goal.orbit < orbit, photo.goal.height > height, lit()];
    tilt(0, 0, 0);
    press(4);
    delete navigator.getGamepads;
    return { scrub, opened, preset, walked, closed: !photo.active };
  }), { scrub: [true, 'paused', true, 'drive'], opened: true, preset: 'chase', walked: [true, true, null], closed: true }, 'A controller scrubs the replay, opens photo mode and walks round the car');
  assert.deepEqual(problems, []);
  await browser.close();

  // By thumb the picture goes to the share sheet. Put away, that is the end of it. Refused, the picture is downloaded, but never from the Home Screen.
  const hand = await openGame(url, { engine, width: 820, height: 1180, touch: true, held: true, prepare: (page) => page.addInitScript(() => {
    window.saves = [];
    Object.assign(navigator, {
      canShare: ({ files }) => files.length === 1,
      share: async ({ files: [{ name, type }] }) => {
        saves.push(`shared ${name} ${type}`);
        if (window.refusal) throw new DOMException('', refusal);
      },
    });
    HTMLAnchorElement.prototype.click = function () { saves.push(`downloaded ${this.download}`); };
  }) });
  await hand.page.evaluate(() => qa.step(.5));
  await hand.page.tap('#play');
  await hand.page.evaluate(() => qa.step(1));
  await hand.page.tap('#touch-photo');
  await hand.page.setViewportSize({ width: 844, height: 390 });
  await hand.page.waitForFunction(() => qa.stage.camera.aspect > 2);
  assert.deepEqual(await hand.page.evaluate(covered, '#photo .row, #photo .lens-controls, #photo-presets, #photo-save'), [], 'The controls leave the car in the picture on a sideways phone');
  const name = 'nightline-90-gt90-addams.png', shared = `shared ${name} image/png`;
  for (const [refusal, saves, toast, home] of [
    ['', [shared], /^Saved \d+ × \d+ PNG$/],
    ['AbortError', [shared], /^$/],
    ['NotAllowedError', [shared, `downloaded ${name}`], /^Saved \d+ × \d+ PNG$/],
    ['NotAllowedError', [shared], /could not be saved/, true],
    ['No files', [], /could not be saved/, true],
    ['No API', [], /could not be saved/, true],
  ]) {
    await hand.page.evaluate(([refusal, home]) => {
      Object.assign(window, { refusal, saves: [] });
      document.querySelector('#toast').textContent = '';
      if (home) window.matchMedia = () => ({ matches: true });
      if (refusal === 'No files') navigator.canShare = () => false;
      if (refusal === 'No API') navigator.canShare = navigator.share = undefined;
    }, [refusal, home]);
    await hand.page.tap('#photo-save');
    await hand.page.waitForFunction(() => refusal === 'AbortError' ? saves.length : document.querySelector('#toast').textContent);
    assert.deepEqual(await hand.page.evaluate(() => saves), saves, refusal || 'Shared');
    assert.match(await hand.page.textContent('#toast'), toast);
  }
  assert.deepEqual(hand.problems, []);
  await hand.browser.close();
  console.log(engine, 'passed photo presets by tap and key, calm motion, hidden controls, photo names and the share sheet');
}

/** What the next stage of a part would do, read off the garage before it is paid for. */
async function checkWorkshop(url, engine) {
  for (const [width, height, touch] of [[1440, 900, false], [390, 844, true]]) {
    // Enough for three stages of turbo and two of tires, and then not for the third.
    const { browser, page, problems } = await openGame(url, { engine, width, height, touch, held: true, prepare: (page) => page.addInitScript(() => {
      localStorage.nightline90 ??= JSON.stringify({ career: { credits: 7000, rep: 9000, owned: [], stages: {}, stars: {} } });
    }) });
    const press = (selector) => touch ? page.tap(selector) : page.click(selector), fit = (part) => `#shelf [data-ware=${part}]`, card = (part, inside) => `.parts > :has([data-ware=${part}]) ${inside}`;
    const step = () => page.evaluate(() => qa.step(.2));
    /** The figures, and which of them say they would change. */
    const specs = () => page.locator('#specs').evaluate((node) => {
      const rows = [...node.children].map((row) => ({ name: row.querySelector('span').textContent, figure: row.querySelector('b').textContent, gain: row.querySelector('em').textContent,
        now: row.querySelector('.bar').style.getPropertyValue('--now'), then: row.querySelector('.bar').style.getPropertyValue('--then') }));
      return { figures: rows.map(({ figure }) => figure), gains: rows.filter(({ gain }) => gain).map(({ name, gain }) => `${name} ${gain[0]}`), moved: rows.filter(({ now, then }) => now !== then).map(({ name }) => name) };
    });
    const TURBO = ['Top speed +', 'Boost +'], TYRES = ['Grip at speed +', 'In the wet +'];
    const gains = async () => {
      const { gains, moved } = await specs();
      assert.deepEqual(moved, gains.map((gain) => gain.slice(0, -2)), 'The bars and the figures agree');
      return gains;
    };
    const credits = () => page.evaluate(() => JSON.parse(localStorage.nightline90).career.credits);
    await step();
    await press('#hub [data-go=garage]');
    await press('[data-tab=parts]');
    await step();
    const stock = await specs();
    assert.deepEqual(await gains(), [], 'At rest the figures are the car as it is');

    if (touch) {
      await page.tap(card('brakes', 'b'));
      assert.deepEqual(await gains(), [], 'A tap on a card leaves no preview');
      await page.tap(fit('turbo'));
      assert.equal(await credits(), 6500);
      assert.deepEqual(await gains(), [], 'Nor does a tap that buys');
      assert.notDeepEqual((await specs()).figures, stock.figures);
    } else {
      const away = () => page.mouse.move(1100, 300);
      await page.hover(card('tyres', 'small'));
      assert.deepEqual(await gains(), TYRES);
      await page.hover(card('turbo', 'b'));
      assert.deepEqual(await gains(), TURBO);
      await away();
      assert.deepEqual(await specs(), stock, 'Off the card, back to the car as it is');

      // Fitted under a mouse that never leaves the button: straight on to the stage after, then nothing once there is none.
      await page.hover(fit('turbo'));
      for (const left of [6500, 5200, 2400]) {
        const { figures } = await specs();
        await page.mouse.down();
        await page.mouse.up();
        assert.equal(await credits(), left);
        assert.deepEqual(await gains(), left === 2400 ? [] : TURBO);
        if (left === 2400) assert.deepEqual((await specs()).figures, figures, 'What was promised is what was fitted');
      }
      await away();
      await page.click(fit('tyres'));
      assert.deepEqual([await credits(), await gains()], [1900, TYRES], 'Another part, with the last one clicked still in focus');
      await away();
      assert.deepEqual(await gains(), []);

      // From the keyboard, which keeps its place through a purchase and past the last one there is money for.
      await page.focus('[data-tab=accent]');
      const held = () => page.evaluate(() => document.activeElement.dataset.ware ?? null);
      await page.keyboard.press('Tab');
      const option = engine === 'webkit' && await held() === null ? 'Alt+' : '';
      if (option) {
        await page.focus('[data-tab=accent]');
        await page.keyboard.press('Alt+Tab');
      }
      assert.deepEqual([await held(), await gains()], ['tyres', TYRES]);
      await page.keyboard.press('Enter');
      assert.deepEqual([await credits(), await held(), await gains()], [600, 'tyres', TYRES]);
      assert.equal(await page.getAttribute(fit('tyres'), 'aria-disabled'), 'true');
      await page.keyboard.press('Enter');
      assert.deepEqual([await credits(), await gains()], [600, TYRES], 'Out of reach, it can still be looked at');
      await page.keyboard.press(`${option}Tab`);
      assert.deepEqual([await held(), await gains()], ['brakes', ['Brakes +']]);
      // Tabbing scrolls the shelf under a stationary mouse.
      await page.hover(card('tyres', 'small'));
      await page.keyboard.press(`${option}Tab`);
      await page.keyboard.press(`${option}Tab`);
      await page.waitForFunction(() => document.querySelector('#shelf').scrollTop > 0);
      assert.deepEqual([await held(), await gains()], ['tank', ['Boost +']]);
      await page.keyboard.press(`${option}Shift+Tab`);
      await page.keyboard.press(`${option}Shift+Tab`);
      // The mouse takes over while it is on a card, and hands back.
      await page.hover(card('tank', 'b'));
      assert.deepEqual(await gains(), ['Boost +']);
      await away();
      assert.deepEqual(await gains(), ['Brakes +']);
      await page.keyboard.press(`${option}Shift+Tab`);
      await page.keyboard.press(`${option}Shift+Tab`);
      assert.deepEqual(await gains(), []);

      // Leave the mouse in place while switching shelves and leaving the garage.
      await page.hover(card('aero', 'b'));
      assert.deepEqual(await gains(), ['Top speed +']);
      await page.focus('[data-tab=car]');
      await page.keyboard.press('Enter');
      assert.deepEqual(await gains(), []);
      await page.keyboard.press(`${option}Tab`);
      await page.keyboard.press('Enter');
      assert.deepEqual(await gains(), []);
      await page.hover(card('aero', 'small'));
      await page.keyboard.press('Escape');
      assert.deepEqual(await gains(), []);
      await page.click('#hub [data-go=garage]');
      assert.deepEqual(await gains(), []);
    }
    assert.deepEqual(problems, []);
    await browser.close();
  }
  console.log(engine, 'passed upgrade previews by mouse, keyboard and touch');
}

async function checkSettings(url, engine) {
  const { browser, page, problems } = await openGame(url, { engine, width: 1440, height: 900, held: true, prepare: (page) => page.addInitScript(seed) });
  await page.waitForSelector('#hub.on');
  const step = (seconds) => page.evaluate((seconds) => qa.step(seconds), seconds);
  await page.evaluate(() => {
    const axes = [0, 0], buttons = Array.from({ length: 17 }, () => ({ value: 0 })), { mixer } = qa.game, { ui } = mixer;
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [{ index: 0, connected: true, mapping: 'standard', axes, buttons }] });
    dispatchEvent(new Event('gamepadconnected'));
    window.heard = [];
    mixer.ui = (name) => (heard.push(name), ui.call(mixer, name));
    window.pad = (...names) => {
      for (const name of names) for (const value of [1, 0]) {
        buttons[{ a: 0, b: 1, menu: 9, up: 12, down: 13, left: 14, right: 15 }[name]].value = value;
        qa.step(1 / 60);
      }
      const at = document.activeElement;
      return [document.querySelector('.screen.on')?.id ?? null, mixer.scene, at.dataset.open ?? at.dataset.go ?? (at.name ? `${at.name} ${at.value}` : at.id || at.className)];
    };
  });
  const pad = (...names) => page.evaluate((names) => pad(...names), names);

  await page.evaluate(() => document.querySelector('#hub [data-open=settings]').focus());
  assert.deepEqual(await pad('a'), ['settings', 'settings', 'back']);
  assert.deepEqual(await pad('down'), ['settings', 'settings', 'section audio']);
  assert.deepEqual(await pad('down'), ['settings', 'settings', 'volume 0.8']);
  await page.evaluate(() => heard.length = 0);
  assert.deepEqual(await pad('left', 'left'), ['settings', 'settings', 'volume 0.7']);
  assert.deepEqual(await pad('down', 'down'), ['settings', 'settings', 'effects 1']);
  assert.deepEqual(await pad('left', 'left', 'left'), ['settings', 'settings', 'effects 0.85']);
  assert.deepEqual(await page.evaluate(() => [heard, JSON.parse(localStorage.nightline90).volume, JSON.parse(localStorage.nightline90).effects]),
    [['press', 'press', 'road', 'road', 'road'], .7, .85], 'Each notch of a slider is heard and kept');
  assert.deepEqual(await pad('up', 'up', 'up', 'right'), ['settings', 'settings', 'section display']);
  assert.ok(await page.isVisible('#cameras'));
  assert.deepEqual(await pad('down', 'right', 'right', 'right'), ['settings', 'settings', 'camera hood']);
  assert.equal(await page.evaluate(() => qa.game.saved.camera), 'hood');
  assert.deepEqual(await pad('b'), ['hub', 'menu', 'settings']);

  for (const screen of ['career', 'garage', 'radio']) {
    await page.click(`[data-go=${screen}]`);
    assert.equal(await page.evaluate(() => qa.game.mixer.scene), screen);
    assert.deepEqual((await pad('b')).slice(0, 2), ['hub', 'menu']);
  }

  await page.click('#play');
  await step(2);
  assert.deepEqual((await pad()).slice(0, 2), [null, 'drive']);
  assert.deepEqual((await pad('b', 'down', 'left')).slice(0, 2), [null, 'drive'], 'The menu buttons do nothing on the road');
  assert.deepEqual(await pad('menu'), ['pause', 'paused', 'resume']);
  for (let i = 0; i < 6 && (await pad())[2] !== 'settings'; i++) await pad('down');
  assert.deepEqual(await pad('a'), ['settings', 'settings', 'back']);
  assert.deepEqual(await pad('b'), ['pause', 'paused', 'settings']);
  assert.deepEqual((await pad('b')).slice(0, 2), [null, 'drive']);
  await page.keyboard.press('Escape');
  await page.click('#pause [data-open=settings]');
  await page.keyboard.press('Escape');
  assert.deepEqual((await pad()).slice(0, 2), ['pause', 'paused']);
  assert.deepEqual(problems, []);
  await browser.close();
  console.log(engine, 'passed the settings by controller and the sound of every screen');
}

async function interruptAudio(page) {
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      window.blockedTrack = this;
      HTMLMediaElement.prototype.play = play;
      return Promise.reject(new DOMException('Gesture required', 'NotAllowedError'));
    };
  });
  await page.click('#weather label:has-text("Squall")');
  await page.waitForFunction(() => qa.game.mixer.loops.size && window.blockedTrack);
  await page.click('#play');
  await page.waitForFunction(() => qa.game.mixer.radio.deck);
  assert.deepEqual(await page.evaluate(() => [qa.game.mixer.radio.index, blockedTrack.paused]), [0, false]);

  const held = await page.evaluate(async () => {
    const { mixer } = qa.game;
    const { promise, resolve } = Promise.withResolvers();
    mixer.context.resume = () => promise;
    const waking = mixer.wake();
    await mixer.suspend();
    resolve();
    await waking;
    delete mixer.context.resume;
    return blockedTrack.paused;
  });
  assert.ok(held, 'A late resume must leave the stream suspended');
  const rotation = await page.evaluate(async () => {
    const { mixer } = qa.game, { radio } = mixer;
    await mixer.wake();
    blockedTrack.dispatchEvent(new Event('error'));
    await Promise.resolve();
    const next = radio.index;
    await radio.play(0);
    blockedTrack.dispatchEvent(new Event('error'));
    await Promise.resolve();
    const retry = radio.index;
    await radio.play(1);
    await radio.step(-1);
    return [next, retry, radio.index];
  });
  assert.deepEqual(rotation, [1, 0, 0], 'Skip a failed stream and return a successful retry to rotation');
  const suspended = await page.evaluate(async () => {
    const { mixer } = qa.game, { radio } = mixer;
    await mixer.suspend();
    await radio.step(1);
    await radio.step(-1);
    const tails = radio.fading.size;
    await mixer.wake();
    return tails;
  });
  assert.equal(suspended, 0, 'A frozen audio clock must not keep skipped tracks alive');
  await page.keyboard.press('KeyN');
  await page.keyboard.press('KeyN');
  await page.keyboard.press('KeyR');
  await page.keyboard.press('KeyR');
  await page.evaluate(() => qa.step(.3));
}

async function checkStartup(url, engine) {
  const { browser, page, problems } = await openGame(url, { engine, prepare: (page) => page.addInitScript(() => {
    if (sessionStorage.failed) return;
    sessionStorage.failed = 'yes';
    WebGL2RenderingContext.prototype.drawElements = () => { throw new Error('First draw failed'); };
  }) });
  assert.match(await page.textContent('#failure-text'), /First draw failed/);
  await page.click('#failure button');
  await page.waitForFunction(() => window.qa);

  // The screen stays lit for as long as someone is driving, where the browser allows it.
  await page.evaluate(() => {
    window.lit = window.asked = 0;
    const request = async () => {
      if (++asked === 3) throw new DOMException('Low battery', 'NotAllowedError');
      lit++;
      return { release: async () => { lit--; } };
    };
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
  });
  const frames = () => page.evaluate(async () => {
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    return [asked, lit];
  });
  assert.deepEqual(await frames(), [0, 0], 'The hub lets the screen sleep');
  await page.click('#play');
  await page.waitForFunction(() => qa.game.phase === 'drive');
  const pause = (on) => page.evaluate((on) => qa.game.setPaused(on), on);
  assert.deepEqual(await frames(), [1, 1]);
  await pause(true);
  assert.deepEqual(await frames(), [1, 0], 'So does a pause');
  await pause(false);
  assert.deepEqual(await frames(), [2, 1]);
  await pause(true);
  await frames();
  await pause(false);
  assert.deepEqual(await frames(), [3, 0], 'The road goes on without it');
  await pause(true);
  await frames();
  await pause(false);
  assert.deepEqual(await frames(), [4, 1]);
  // Animation frames can stop the instant the app goes into the background.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
    qa.game.setPaused(false);
  });
  assert.deepEqual(await frames(), [5, 1], 'A return straight to the road requests a fresh lock');
  await pause(true);
  await frames();
  await page.evaluate(() => Object.defineProperty(navigator, 'wakeLock', { value: undefined }));
  await pause(false);
  await frames();
  assert.deepEqual(problems, []);
  await browser.close();
  console.log(engine, 'passed retry after a failed first draw and keeping the screen lit');
}

async function checkFirstRun(url, engine) {
  const cue = (page) => page.evaluate(() => {
    const board = document.querySelector('#lesson');
    return board.classList.contains('on') ? [...board.children].map((node) => node.textContent).join(' ') : null;
  });
  const facing = (page) => page.evaluate(() => [qa.game.phase, document.querySelectorAll('.screen.on, dialog[open]').length]);
  const wreck = (page) => page.evaluate(() => { qa.sim.player.damage = 1; qa.step(3); });
  const near = (page) => page.evaluate(() => { qa.sim.scoring.pass(.4, 30, 1, false); qa.step(.1); });

  const { browser, page, problems } = await openGame(url, { engine, width: 1280, height: 720, held: true });
  const step = (seconds) => page.evaluate((seconds) => qa.step(seconds), seconds);
  const during = async (key, seconds = .2) => {
    await page.keyboard.down(key);
    await step(seconds);
    await page.keyboard.up(key);
    await step(1 / 60);
  };
  await step(.5);
  assert.equal(await cue(page), null, 'The hub teaches nothing');
  await page.keyboard.press('Enter');
  await step(.4);
  assert.deepEqual(await facing(page), ['drive', 0], 'The first press of the first visit is on the road with nothing in front of it');
  assert.equal(await cue(page), 'A D Steer');
  await during('KeyD');
  assert.equal(await cue(page), 'W Gas', 'Steering puts the steering cue away');
  await during('KeyW');
  assert.equal(await cue(page), 'Shift Boost ready');
  await page.keyboard.down('KeyW');
  await during('ShiftLeft');
  await page.keyboard.up('KeyW');
  assert.equal(await cue(page), 'Pass close to refill boost');
  await near(page);
  assert.equal(await cue(page), null, 'The near miss ends the lesson');
  await page.waitForSelector('#lesson', { state: 'hidden' });

  await wreck(page);
  await page.waitForSelector('#results.on');
  assert.match(await page.textContent('#result-lines'), /First run\+300/);
  assert.ok(await page.evaluate(() => JSON.parse(localStorage.nightline90).career.credits) >= 300);
  assert.match(await page.textContent('#result-carrot'), /^(\d+ CR to |1 star to unlock Kennedy$|Next rival: Exact Change$)/);
  assert.equal(await page.textContent('#results .ready'), 'Upgrade ready');
  assert.equal(await page.isVisible('#results .ready'), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'result-again');
  await page.keyboard.press('Enter');
  await step(.4);
  assert.deepEqual(await facing(page), ['drive', 0], 'One key drives again');
  assert.equal(await cue(page), null, 'The second run teaches nothing');
  await wreck(page);
  await page.waitForSelector('#results.on');
  assert.doesNotMatch(await page.textContent('#result-lines'), /First run/);
  await page.click('#results .rest [data-go=garage]');
  await step(.5);
  assert.equal(await page.locator('#shelves [aria-selected=true]').count(), 1);
  assert.notEqual(await page.getAttribute('#shelves [aria-selected=true]', 'data-tab'), 'car', 'The badge leads to something the driver can buy, and no car is');
  await page.click('#garage .back');
  await step(.5);
  assert.equal(await page.textContent('#garage-status'), 'Upgrade ready');

  const broke = () => page.evaluate(() => {
    const { saved } = qa.game;
    saved.career.credits = 0;
    saved.career.stars = { 'first-shift': 3 };
    qa.game.menu.refresh();
    return document.querySelector('#garage-status').classList.contains('ready');
  });
  assert.equal(await broke(), false, 'An empty wallet has nothing ready');
  await page.click('#play');
  await wreck(page);
  await page.waitForSelector('#results.on');
  assert.equal(await page.isVisible('#results .ready'), false);
  assert.match(await page.textContent('#result-carrot'), /^(\d+ CR to |\d+ stars? to unlock |Next rival: )/);
  assert.deepEqual(problems, []);
  await browser.close();

  const pad = await openGame(url, { engine, width: 1280, height: 720, held: true, prepare: (page) => page.addInitScript(() => {
    window.axes = [0, 0];
    window.buttons = Array.from({ length: 17 }, () => ({ value: 0 }));
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [{ index: 0, connected: true, mapping: 'standard', axes, buttons }] });
  }) });
  const press = (button, seconds = 1 / 60) => pad.page.evaluate(([button, seconds]) => {
    for (const value of [1, 0]) {
      buttons[button].value = value;
      qa.step(value ? seconds : 1 / 30);
    }
  }, [button, seconds]);
  await pad.page.evaluate(() => { dispatchEvent(new Event('gamepadconnected')); qa.step(.5); });
  await press(0);
  await pad.page.evaluate(() => qa.step(.4));
  assert.deepEqual(await facing(pad.page), ['drive', 0]);
  assert.equal(await cue(pad.page), 'Left stick Steer');
  await pad.page.evaluate(() => { axes[0] = 1; qa.step(.2); axes[0] = 0; qa.step(.1); });
  assert.equal(await cue(pad.page), 'RT Gas');
  await press(7, .2);
  assert.equal(await cue(pad.page), 'A Boost ready');
  await pad.page.evaluate(() => { buttons[7].value = 1; });
  await press(0, .2);
  assert.equal(await cue(pad.page), 'Pass close to refill boost');
  await wreck(pad.page);
  await pad.page.waitForSelector('#results.on');
  assert.equal(await cue(pad.page), null, 'A wreck takes the lesson down');
  await press(0);
  await pad.page.evaluate(() => qa.step(.4));
  assert.deepEqual(await facing(pad.page), ['drive', 0], 'The A button drives again');
  assert.deepEqual(pad.problems, []);
  await pad.browser.close();

  const hand = await openGame(url, { engine, width: 844, height: 390, touch: true, held: true });
  await hand.page.tap('#play');
  await hand.page.evaluate(() => qa.step(.4));
  assert.deepEqual(await facing(hand.page), ['drive', 0]);
  const seen = [await cue(hand.page)];
  for (let i = 0; i < 4; i++) {
    await hand.page.evaluate(() => qa.step(5));
    seen.push(await cue(hand.page));
  }
  assert.deepEqual(seen, ['Slide left thumb to steer', 'Hold Gas', 'Boost ready. Tap Boost', 'Pass close to refill boost', null], 'A cue nobody answers leaves by itself, and the last is gone in 21 seconds');
  assert.deepEqual(hand.problems, []);
  await hand.browser.close();
  console.log(engine, 'passed one press to the road, the first lesson by key, pad and thumb, and one press to drive again');
}

async function checkDaily(url, engine) {
  const { browser, page, problems } = await openGame(url, { engine, width: 1280, height: 720, held: true, prepare: async (page) => {
    await page.clock.setFixedTime(new Date(2027, 2, 12, 23, 50));
    await page.addInitScript(() => {
      localStorage.nightline90 ??= JSON.stringify({ career: { credits: 0, rep: 500, owned: [], stages: {}, stars: {}, daily: { day: '2027-03-11', marks: [4, 12, 5000] } } });
    });
  } });
  const read = (box) => page.evaluate((box) => [document.querySelector(`${box} p span`).textContent,
    ...[...document.querySelectorAll(`${box} li`)].map((row) => `${row.children[0].textContent} ${row.children[1].textContent}${row.classList.contains('fresh') ? ' now' : ''}`)], box);
  const run = (counts) => page.evaluate((counts) => {
    qa.step(.5);
    Object.assign(qa.sim.scoring, counts);
    qa.sim.player.damage = 1;
    qa.step(3);
  }, counts);
  const daily = () => page.evaluate(() => JSON.parse(localStorage.nightline90).career.daily);
  await page.evaluate(() => qa.step(.5));
  assert.deepEqual(await read('#hub-daily'), ['0 of 3', 'Distance 0/3.1 mi', 'Top speed 0/140', 'Gaps threaded 0/1'], 'Yesterday does not count towards today');

  await page.click('#play');
  await run({ needles: 1, distance: 3000 });
  await page.waitForSelector('#results.on');
  const [count, distance, , gaps] = await read('#result-daily');
  assert.deepEqual([count, gaps], ['1 of 3', 'Gaps threaded 1 now']);
  assert.match(distance, /^Distance 1\.[89]\/3\.1 mi$/);
  assert.match(await page.textContent('#result-lines'), /Daily objective1\+250/);
  const { day, marks } = await daily();
  assert.deepEqual([day, marks[2]], ['2027-03-12', 1]);

  await page.click('#result-again');
  await run({ needles: 1, distance: 2500 });
  await page.waitForSelector('#results.on');
  const second = await read('#result-daily');
  assert.deepEqual([second[0], second[1], second[3]], ['2 of 3', 'Distance 3.1 mi now', 'Gaps threaded 1'], 'Two runs add up, and an objective is paid for once');
  assert.match(await page.textContent('#result-lines'), /Daily objective1\+250/);

  await page.reload();
  await page.waitForFunction(() => window.qa);
  await page.evaluate(() => qa.step(.5));
  assert.equal((await read('#hub-daily'))[0], '2 of 3', 'The day so far is saved');
  await page.click('[data-go=career]');
  await page.evaluate(() => qa.step(.5));
  assert.equal((await read('#career .daily'))[0], '2 of 3');

  await page.clock.setFixedTime(new Date(2027, 2, 13, 0, 5));
  await page.click('#career .back');
  await page.evaluate(() => qa.step(.5));
  assert.deepEqual(await read('#hub-daily'), ['0 of 3', 'Distance 0/3.1 mi', 'Best chain 0/8', 'Top speed 0/155'], 'Midnight deals three new ones without a reload');
  assert.deepEqual((await daily()).day, '2027-03-12', 'Looking at a new day writes nothing');
  await page.click('#play');
  await run({ distance: 1000 });
  await page.waitForSelector('#results.on');
  assert.equal((await daily()).day, '2027-03-13');
  assert.deepEqual(problems, []);
  await browser.close();
  console.log(engine, 'passed the daily objectives across two runs, a reload and midnight');
}

async function checkEmbed(_, engine) {
  const home = '/embed/nightline90/', game = await preview({ base: home, logLevel: 'warn', preview: { host: '127.0.0.1' } });
  const origin = `http://127.0.0.1:${new URL(game.resolvedUrls.local[0]).port}`, portal = createServer((_, answer) => answer.setHeader('Content-Type', 'text/html').end(`<!doctype html><link rel="icon" href="data:,">
    <style>body { margin: 0 } iframe { border: 0; width: 100vw; height: 100vh }</style><script>window.qa = true</script><iframe src="${origin}${home}?qa" allow="autoplay; gamepad; fullscreen; screen-wake-lock"></iframe>`));
  await new Promise((ready) => portal.listen(0, 'localhost', ready));
  try {
    const asked = [];
    const { browser, page, problems } = await openGame(`http://localhost:${portal.address().port}/`, { engine, width: 1180, height: 820, prepare: async (page) => {
      await page.route('https://kslop-api.kaushrajesh.com/**', (route) => route.fulfill({ headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' }, json: { authenticated: false } }));
      await page.addInitScript(() => {
        const ask = requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (draw) => ask((now) => {
          draw(now);
          if (!window.playable && document.querySelector('#hub.on')) window.playable = performance.now();
        });
      });
      page.on('request', (request) => request.url().startsWith('blob:') || asked.push(request));
    } });
    const frame = await (await page.waitForSelector('iframe')).contentFrame();
    await frame.waitForFunction(() => window.playable && window.qa);
    await frame.waitForFunction(() => performance.getEntriesByType('resource').filter(({ name }) => name.endsWith('.mp3')).length >= 17);
    const early = await frame.evaluate(() => performance.getEntriesByType('resource').filter(({ name, startTime }) => name.endsWith('.mp3') && startTime < playable).map(({ name }) => name));
    assert.deepEqual(early, [], 'No sound is fetched before the first picture');
    const paths = asked.map((request) => new URL(request.url())).filter((to) => to.origin === origin).map(({ pathname }) => pathname);
    assert.deepEqual(paths.filter((path) => !path.startsWith(home)), [], 'Every file is found from the folder the game is in');
    assert.equal(paths.filter((path) => path.endsWith('.glb')).length, 4);
    const first = [...new Set(paths)].filter((path) => !path.endsWith('.mp3')), sizes = await Promise.all(first.map(async (path) => (await stat(`dist/${path.slice(home.length) || 'index.html'}`)).size));
    const total = sizes.reduce((sum, size) => sum + size, 0);
    assert.ok(total < FIRST_LOAD, `${(total / 1e6).toFixed(2)} MB before the first picture`);
    await frame.click('#play');
    await frame.waitForFunction(() => qa.game.phase === 'drive' && qa.sim.scoring.distance > 20);
    assert.deepEqual(asked.filter((request) => new URL(request.url()).origin === origin && !new URL(request.url()).pathname.startsWith(home)).map((request) => request.url()), []);
    assert.deepEqual(problems, []);
    await browser.close();
    console.log(engine, `passed the road from a folder inside another site, ${(total / 1e6).toFixed(2)} MB before the first picture`);
  } finally {
    portal.close();
    await game.close();
  }
}

const SDKS = {
  poki: () => {
    window.told = [];
    const tell = (event) => () => void told.push(event);
    window.PokiSDK = {
      init: async () => {}, gameLoadingFinished: tell('loaded'), gameplayStart: tell('start'), gameplayStop: tell('stop'),
      commercialBreak: async (before) => { before(); told.push('break'); },
      rewardedBreak: async ({ onStart }) => { onStart(); told.push('reward'); return true; },
    };
  },
  crazygames: () => {
    window.told = [];
    const tell = (event) => () => void told.push(event);
    window.CrazyGames = { SDK: {
      environment: 'crazygames', init: async () => {},
      game: { settings: { muteAudio: false }, addSettingsChangeListener() {}, loadingStart() {}, loadingStop: tell('loaded'), gameplayStart: tell('start'), gameplayStop: tell('stop') },
      ad: {
        hasAdblock: async () => false,
        requestAd: (type, { adStarted, adFinished }) => { adStarted(); told.push(type === 'midgame' ? 'break' : 'reward'); adFinished(); },
      },
      data: { getItem: (key) => localStorage.getItem(`cloud-${key}`), setItem: (key, value) => localStorage.setItem(`cloud-${key}`, value) },
      user: { addAuthListener() {} },
    } };
  },
};

async function checkPortals(_, engine) {
  const root = await mkdtemp(join(tmpdir(), 'nightline-portal-'));
  try {
    for (const [platform, sdks] of Object.entries(PORTALS)) {
      const { outDir } = await buildPortal(platform, root), game = await preview({ logLevel: 'warn', build: { outDir }, preview: { host: '127.0.0.1' } });
      const origin = game.resolvedUrls.local[0], [sdk] = sdks, asked = [];
      const open = (answer, size) => openGame(origin, { engine, ...size, prepare: async (page) => {
        page.on('request', (request) => asked.push(request.url()));
        if (sdk) await page.route(sdk, answer);
      } });
      const { browser, page, problems } = await open((route) => route.fulfill({ contentType: 'text/javascript', body: `(${SDKS[platform]})()` }), { width: 390, height: 844, touch: true });
      await page.waitForSelector('#hub.on');
      assert.equal(await page.locator('#account').evaluate((node) => node.childElementCount), 0, `${platform} has no account badge`);
      assert.equal(await page.locator('a[href]').count(), 0, `${platform} links nowhere`);
      const wreck = async () => {
        await page.waitForFunction(() => qa.game.phase === 'drive' && !qa.game.pending);
        await page.keyboard.press('ArrowUp', { delay: 120 });
        await page.evaluate(() => {
          qa.sim.scoring.distance += 3000;
          qa.sim.player.damage = 1;
        });
        await page.waitForSelector('#results.on');
      };
      const offers = () => page.locator('#offers button').allTextContents();
      const credits = () => page.evaluate(() => JSON.parse(localStorage.nightline90).career.credits);
      const told = () => page.evaluate(() => told);
      await page.tap('#play');
      if (sdk) assert.deepEqual(await told(), ['loaded'], `${platform} hears of play only once the driver steers`);
      await wreck();
      if (sdk) {
        assert.deepEqual(await offers(), ['🎬 Revive', '🎬 2× credits']);
        for (const [width, height] of [[390, 844], [360, 640], [844, 390], [820, 1180], [1180, 820], [1920, 1080]]) {
          await page.setViewportSize({ width, height });
          await page.waitForFunction((width) => innerWidth === width && document.querySelector('#results').getAnimations({ subtree: true })
            .every((moving) => moving.playState === 'finished' || moving.effect.getComputedTiming().endTime === Infinity), width);
          if (process.env.UI_SHOTS && engine === 'chromium') await page.screenshot({ path: `${process.env.UI_SHOTS}/offers-${platform}-${width}.png` });
          const wrong = await page.locator('#results .row button').evaluateAll((nodes) => {
            const seen = nodes.filter((node) => node.getClientRects().length).map((node) => [node.textContent, node.getBoundingClientRect()]), { height: again } = document.querySelector('#result-again').getBoundingClientRect();
            return seen.flatMap(([name, a], i) => [
              ...a.left < 0 || a.top < 0 || a.right > innerWidth || a.bottom > innerHeight ? [`${name} off the screen`] : [],
              ...a.height > again + .5 ? [`${name} bigger than Drive again`] : [],
              ...seen.slice(i + 1).filter(([, b]) => a.left < b.right - .5 && b.left < a.right - .5 && a.top < b.bottom - .5 && b.top < a.bottom - .5).map(([other]) => `${name} on ${other}`),
            ]);
          });
          assert.deepEqual(wrong, [], `${platform} offers at ${width}×${height}`);
        }
        await page.setViewportSize({ width: 390, height: 844 });
        const pay = await credits();
        await page.tap('#offers button:last-child');
        await page.waitForFunction(() => !document.querySelector('#offers'));
        assert.equal(await credits(), pay * 2);
        await page.tap('#result-again');
        await wreck();
        assert.deepEqual(await told(), ['loaded', 'start', 'stop', 'reward', 'start', 'stop'], `${platform} shows no ad on the first retry`);
        await page.tap('#result-again');
        await wreck();
        assert.deepEqual((await told()).slice(6), ['break', 'start', 'stop']);
        const score = await page.evaluate(() => qa.sim.scoring.score), earlier = await credits();
        await page.tap('#offers button:first-child');
        await page.waitForFunction(() => qa.game.phase === 'drive' && !qa.sim.wrecked);
        assert.ok(await page.evaluate(() => qa.sim.scoring.score) >= score, 'A revived run goes on from the score it had');
        await wreck();
        assert.deepEqual(await offers(), ['🎬 2× credits'], 'One revive to a run');
        assert.ok(await credits() > earlier);
      } else assert.deepEqual(await offers(), []);
      assert.deepEqual(problems, []);
      assert.deepEqual(asked.filter((url) => /^https?:/.test(url) && !url.startsWith(origin) && url !== sdk), [], `${platform} asks no other site for anything`);
      await browser.close();
      if (sdk) {
        const { browser, page } = await open((route) => route.abort('blockedbyclient'), { width: 1180, height: 820 });
        await page.click('#play');
        await page.waitForFunction(() => qa.game.phase === 'drive');
        await page.evaluate(() => { qa.sim.player.damage = 1; });
        await page.waitForSelector('#results.on');
        assert.equal(await page.locator('#offers').count(), 0, `${platform} offers nothing behind an ad blocker`);
        await page.click('#result-again');
        await page.waitForFunction(() => qa.game.phase === 'drive' && !qa.sim.wrecked);
        await browser.close();
      }
      await game.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  console.log(engine, `passed ${Object.keys(PORTALS).join(', ')} with no account and no outside requests, and with the ads on, paid for and blocked`);
}

async function checkLifecycle(url, engine) {
  const api = account();
  const { browser, page, problems } = await openGame(url, { engine, held: true, api });
  const silent = engine === 'webkit' && await page.evaluate(() => typeof AudioContext === 'undefined');
  if (silent) {
    await page.click('#weather label:has-text("Squall")');
    await page.evaluate(() => qa.step(2));
    await page.click('#play');
    await page.keyboard.press('KeyN');
    await page.evaluate(() => qa.step(.3));
    assert.equal(await page.evaluate(() => qa.sim.recording.ticks > 0), true);
  } else await interruptAudio(page);
  await page.evaluate(() => qa.game.setPaused(true));
  const pausedQuality = await page.evaluate(async () => {
    const { game, stage } = qa, before = stage.quality.level;
    game.tick = () => .05;
    qa.hold(false);
    for (let i = 0; i < 90; i++) await new Promise(requestAnimationFrame);
    qa.hold(true);
    delete game.tick;
    return [before, stage.quality.level];
  });
  assert.equal(pausedQuality[1], pausedQuality[0], 'Slow frames on the pause sheet leave driving quality alone');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => qa.stage.camera.aspect < 1);
  assert.ok(await page.evaluate(() => {
    qa.step(.1);
    const { camera, backdrop } = qa.stage;
    const inverse = camera.matrixWorld.clone().multiply(camera.projectionMatrixInverse);
    return inverse.elements.every((n, i) => Math.abs(n - backdrop.unproject.value.elements[i]) < 1e-5);
  }), 'Rotating while paused updates the sky projection');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForFunction(() => qa.stage.camera.aspect > 1);
  await page.evaluate(() => qa.game.setPaused(false));
  await page.keyboard.press('KeyP');
  await page.waitForSelector('#photo');
  const photos = await page.evaluate(() => {
    const canvas = document.querySelector('#view'), save = () => document.querySelector('#photo-save').click();
    canvas.toBlob = () => { throw new DOMException('Encoding refused', 'SecurityError'); };
    save();
    const failure = document.querySelector('#toast').textContent;
    let encodes = 0;
    canvas.toBlob = (receive) => { encodes++; window.finishPhoto = receive; };
    save();
    qa.game.act('confirm');
    const { width, height } = canvas;
    return { failure, encodes, width, height };
  });
  await page.evaluate(() => {
    window.audioContext = qa.game.mixer.context;
    qa.stage.renderer.forceContextLoss();
  });
  await page.waitForSelector('#failure.on');
  const requests = api.log.length;
  const lost = await page.evaluate(async () => {
    dispatchEvent(new Event('online'));
    qa.clear();
    qa.hold(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise(resolve => setTimeout(resolve, 250));
    const { mixer } = qa.game;
    return [audioContext?.state, mixer.radio.playing, !!mixer.radio.deck, mixer.radio.fading.size, qa.samples().cpu.length];
  });
  assert.equal(api.log.length, requests, 'A stopped game cannot sync on reconnect');
  assert.deepEqual(lost, [silent ? undefined : 'closed', false, false, 0, 0]);
  assert.equal(await page.isVisible('#photo'), false, 'A disposed renderer cannot take photos');
  const afterLoss = await page.evaluate(() => {
    let downloads = 0;
    HTMLAnchorElement.prototype.click = () => downloads++;
    finishPhoto(new Blob());
    document.querySelector('#photo-freeze').click();
    document.querySelector('#touch-gas').dispatchEvent(new PointerEvent('pointerdown'));
    return [downloads, qa.stage.rig.photo.freeze, document.querySelector('#touch-gas').classList.contains('held')];
  });
  if (engine === 'chromium') {
    // Lose the replacement context while the worker is still building the road.
    await page.addInitScript(() => {
      if (sessionStorage.stalled) return;
      sessionStorage.stalled = 'yes';
      Worker.prototype.postMessage = () => {};
    });
    const loading = page.waitForEvent('worker', worker => worker.url().includes('prepare.worker'));
    const loaded = page.waitForEvent('requestfinished', request => request.url().includes('prepare.worker'));
    await page.click('#failure button');
    const [worker] = await Promise.all([loading, loaded]);
    const finished = worker.waitForEvent('close', { timeout: 5000 });
    await page.evaluate(() => document.querySelector('#view').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
    await finished;
    await page.waitForSelector('#failure.on');
  }
  await page.click('#failure button');
  await page.waitForSelector('#hub.on');
  await page.waitForFunction(() => window.qa);
  assert.deepEqual(await page.evaluate(() => [qa.game.phase, qa.sim.storm.held]), ['title', 1]);
  assert.deepEqual(photos, { failure: 'The photo could not be saved', encodes: 1, width: 1920, height: 1080 });
  assert.deepEqual(afterLoss, [0, true, false]);
  assert.deepEqual(problems, []);
  await browser.close();
  console.log(engine, silent ? 'passed driving without Web Audio and context recovery' : 'passed autoplay retry, interrupted resume and context recovery during a skip');
}

const server = await preview({ logLevel: 'warn' });
try {
  // Name one to run it alone: node tests/ui.mjs checkCloud
  const checks = [checkUI, checkSettings, checkThumbs, checkWords, checkLayout, checkViews, checkShowroom, checkStarts, checkMirrorGrid, checkReflections, checkWeather, checkTraffic, checkShowCar, checkFleet, checkRivals, checkTraps, checkReplayBoost, checkPhoto, checkWorkshop, checkCloud, checkGarageSync, checkStartup, checkFirstRun, checkDaily, checkEmbed, checkPortals, checkLifecycle].filter(({ name }) => !process.argv[2] || name === process.argv[2]).flatMap((check) => ENGINES.map((engine) => () => check(server.resolvedUrls.local[0], engine)));
  const results = await Promise.allSettled(checks.map(withBrowserSlot));
  const failures = results.filter(result => result.status === 'rejected');
  if (failures.length) throw new AggregateError(failures.map(result => result.reason), 'UI checks failed');
} finally {
  await server.close();
}
