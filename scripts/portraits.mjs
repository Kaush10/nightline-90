/** Run with npm run portraits after building. Photographs each player car on its own, for the garage and the hub. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { preview } from 'vite';
import { closeGames, openGame } from './browser.mjs';

const OUT = 'public/cars';
const server = await preview({ logLevel: 'warn', build: { outDir: process.env.DIST ?? 'dist' } });
try {
  const { browser, page } = await openGame(server.resolvedUrls.local[0], { width: 1120, height: 460, held: true, scale: 1 });
  await page.waitForSelector('#hub.on');
  mkdirSync(OUT, { recursive: true });
  for (const car of await page.evaluate(() => qa.cars)) {
    const data = await page.evaluate(async (car) => {
      const { game, stage, sim } = qa, { hero, rig, camera, renderer } = stage;
      stage.manual = 0;
      await stage.cars.load(car);
      stage.wear({ car, paint: 'factory', wheels: 'factory', glow: 'none', accent: 'magenta' }, { turbo: 0, tyres: 0, brakes: 0, aero: 0, tank: 0 });
      game.place(17560, 0);
      sim.traffic.count = 0;
      rig.cut(sim, 'garage');
      qa.step(.6);
      const { update } = rig, { body } = hero;
      rig.update = () => {};
      camera.position.copy(body.position).addScaledVector(body.right, 9.6).addScaledVector(body.fwd, 5.4).addScaledVector(body.up, 1.35);
      camera.up.copy(body.up);
      camera.lookAt(body.position.clone().addScaledVector(body.up, .68).addScaledVector(body.fwd, .10));
      // One lens for the whole garage, so the pickup towers over the wedge. It just takes in the longest.
      camera.fov = 13.4;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      stage.update(0);
      // Nobody's lamps are running down its side.
      hero.glint.value.set(9, 0, 9, 0);
      const own = new Set(hero.exterior), world = hero.exterior[0].parent, seen = world.children.map((node) => node.visible);
      const shoot = (ground) => {
        renderer.setClearColor(ground);
        world.children.forEach((node, i) => { node.visible = seen[i] && own.has(node); });
        for (let i = 0; i < 3; i++) stage.render();
        const copy = new OffscreenCanvas(renderer.domElement.width, renderer.domElement.height), pen = copy.getContext('2d');
        pen.drawImage(renderer.domElement, 0, 0);
        return pen.getImageData(0, 0, copy.width, copy.height);
      };
      // Whatever changes with the backdrop is backdrop.
      const dark = shoot(0x000000), light = shoot(0xffffff);
      world.children.forEach((node, i) => { node.visible = seen[i]; });
      rig.update = update;
      renderer.setClearColor(0x000000);
      const { width, height, data: a } = dark, b = light.data, full = b[1] - a[1];
      for (let i = 0; i < a.length; i += 4) {
        const alpha = 1 - Math.max(0, Math.min(1, (b[i + 1] - a[i + 1]) / full));
        for (let k = 0; k < 3; k++) a[i + k] = alpha > .02 ? Math.min(255, a[i + k] / alpha) : 0;
        a[i + 3] = Math.round(alpha * 255);
      }
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext('2d').putImageData(dark, 0, 0);
      const small = new OffscreenCanvas(560, 230), pen = small.getContext('2d');
      pen.imageSmoothingQuality = 'high';
      pen.drawImage(canvas, 0, 0, 560, 230);
      const bytes = new Uint8Array(await (await small.convertToBlob({ type: 'image/webp', quality: .82 })).arrayBuffer());
      return btoa(String.fromCharCode(...bytes));
    }, car);
    writeFileSync(`${OUT}/${car}.webp`, Buffer.from(data, 'base64'));
  }
  await browser.close();
} finally {
  await closeGames();
  await server.close();
}
