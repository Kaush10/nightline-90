import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { preview } from 'vite';
import { openGame } from './browser.mjs';

const OUT = process.argv[2] ?? 'portal-kit', ONLY = process.argv[3] ?? '';
const FPS = 30, TAPE = 15, SPEED = 72, CLOSE = 2, LEAD = .6, CAB_ALONGSIDE = .25;

const WIDE = { orbit: .45, radius: 6, height: .95, across: .5, above: .5, mm: 25 };
const SQUARE = { orbit: .42, radius: 6.8, height: .95, across: .2, above: .6, mm: 24 };
const TALL = { orbit: .38, radius: 7.4, height: 1, across: .15, above: .55, mm: 24 };

// https://docs.crazygames.com/requirements/game-covers/
const COVERS = [
  { file: 'cover-16x9.png', width: 1920, height: 1080, framing: WIDE },
  { file: 'cover-1x1.png', width: 1080, height: 1080, framing: SQUARE },
  { file: 'cover-3x4.png', width: 900, height: 1200, framing: TALL },
  { file: 'crazygames/cover-16x9.png', width: 1920, height: 1080, framing: WIDE, title: true },
  { file: 'crazygames/cover-1x1.png', width: 800, height: 800, framing: SQUARE, title: true },
  { file: 'crazygames/cover-2x3.png', width: 800, height: 1200, framing: TALL, title: true },
];
const FILMS = [
  { file: 'hover-preview.mp4', width: 1280, height: 720, seconds: 10 },
  { file: 'crazygames/preview-16x9.mp4', width: 1920, height: 1080, seconds: 16 },
  { file: 'crazygames/preview-2x3.mp4', width: 1080, height: 1620, seconds: 16 },
];
const SCENES = [
  { car: 'gt90', glow: 'magenta', at: 17600, rain: .8 },
  { car: 'cicero', glow: 'amber', at: 10000, rain: .8 },
  { car: 'zephyr', glow: 'cyan', at: 24000, rain: 1 },
  { car: 'kinzie', glow: 'violet', at: 4000, rain: .8 },
];
const BARE = `
  body > :not(#view, #lockup) { display: none !important; }
  #lockup { position: fixed; top: 6vmin; left: 6vmin; width: 64vmin; height: auto; color: #f4f6fa; --accent: #ff3d9a; filter: drop-shadow(0 .4vmin 2.4vmin #000); }`;
const H264 = ['-c:v', 'libx264', '-crf', '25', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];

const encode = (input, format, file, made) => {
  const path = join(OUT, file);
  mkdirSync(dirname(path), { recursive: true });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', ...format, '-i', '-', ...made, path], { input });
  console.log(path);
};

async function onSet(url, { width, height, scale }, scene, shoot) {
  const { browser, page, problems } = await openGame(url, { width, height, scale, held: true });
  await page.waitForSelector('#hub.on');
  await page.addStyleTag({ content: BARE });
  const passes = await page.evaluate(async ({ scene: { car, glow, at, rain }, TAPE, SPEED, CLOSE }) => {
    const { autopilot, game, sim, stage } = qa, controls = { steer: 0, throttle: 0, brake: 0, boost: false, stabilise: false };
    await stage.cars.load(car);
    Object.assign(game.saved, { car, glow, rain, crowd: 1.3 });
    stage.manual = 0;
    stage.native4K = true;
    dispatchEvent(new Event('resize'));
    game.place(at, SPEED);
    for (let t = 0; t < TAPE; t += 1 / 60) sim.advance(1 / 60, autopilot(sim, SPEED, controls));
    sim.events.length = 0;
    game.replay.open('close');
    return game.replay.notes().flatMap(([{ kind, clearance, heavy, side }, seconds]) => kind === 'pass' && clearance < CLOSE ? [{ heavy, side, seconds }] : []);
  }, { scene, TAPE, SPEED, CLOSE });
  const taken = await shoot(page, passes);
  await browser.close();
  if (problems.length) throw new Error(problems.join('\n'));
  return taken;
}

async function cover(url, { file, width, height, framing, title }) {
  const shot = await onSet(url, { width, height, scale: 2 }, SCENES[0], async (page, passes) => {
    const { side, seconds } = passes.findLast(({ heavy }) => heavy);
    await page.evaluate(({ framing, seconds, side, title }) => {
      const { game, stage } = qa, { photo } = stage.rig;
      game.replay.seek(seconds);
      game.paused = true;
      Object.assign(photo.goal, framing, { orbit: framing.orbit * -side, across: framing.across * -side });
      photo.open(stage.shown.time);
      if (title) document.body.insertAdjacentHTML('beforeend', '<svg id="lockup" viewBox="0 0 691.4 214"><use href="#wordmark"/></svg>');
      qa.step(.5);
    }, { framing, seconds: seconds + CAB_ALONGSIDE, side, title });
    return page.screenshot();
  });
  encode(shot, [], file, ['-vf', `scale=${width}:${height}:flags=lanczos`]);
}

async function film(url, { file, width, height, seconds }) {
  const cut = seconds / SCENES.length;
  const clips = await Promise.all(SCENES.map((scene) => onSet(url, { width, height }, scene, async (page, passes) => {
    const worth = (from) => passes.filter((pass) => pass.seconds >= from && pass.seconds < from + cut).reduce((sum, { heavy }) => sum + (heavy ? 2 : 1), 0);
    const from = passes.map((pass) => Math.max(0, Math.min(pass.seconds - LEAD, TAPE - cut - 1 / FPS))).reduce((best, start) => worth(start) > worth(best) ? start : best);
    await page.evaluate((from) => {
      qa.stage.pipeline.postData[6] = 1;
      qa.game.replay.seek(from);
    }, from);
    const frames = [];
    for (let i = 0; i < cut * FPS; i++) {
      await page.evaluate((gap) => qa.game.frame(gap), 1 / FPS);
      frames.push(await page.screenshot({ type: 'jpeg', quality: 96 }));
    }
    return frames;
  })));
  encode(Buffer.concat(clips.flat()), ['-c:v', 'mjpeg', '-framerate', String(FPS)], file, H264);
}

const server = await preview({ logLevel: 'warn', build: { outDir: process.env.DIST ?? 'dist' } }), url = server.resolvedUrls.local[0];
const wanted = ({ file }) => file.includes(ONLY);
try {
  await Promise.all(COVERS.filter(wanted).map((spec) => cover(url, spec)));
  for (const spec of FILMS.filter(wanted)) await film(url, spec);
} finally {
  await server.close();
}
