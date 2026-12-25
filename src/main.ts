import '@fontsource/overpass/latin-500.css';
import '@fontsource/overpass/latin-600.css';
import '@fontsource/overpass/latin-700.css';
import '@fontsource/overpass/latin-800.css';
import '@fontsource/overpass/latin-900.css';
import './ui/style.css';
import { Mixer } from './audio/mixer';
import { Game } from './game';
import { largeOutput, LEVELS } from './render/quality';
import { ACCENTS, Stage } from './render/stage';
import { Sim } from './sim/sim';
import { bindTouch, Hud } from './ui/hud';
import { Input } from './ui/input';
import { Menu } from './ui/menu';
import { loadSaved } from './ui/settings';
import { Track } from './world/track';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const saved = loadSaved(LEVELS.length);
const menu = new Menu(saved, {
  play: () => {
    void mixer.unlock();
    game?.play();
  },
  raceBest: () => game?.raceBest(),
  resume: () => game?.setPaused(false),
  restart: () => game?.restart(),
  title: (s) => game?.title(s),
  settings: () => applySettings(),
});
const mixer = new Mixer(import.meta.env.BASE_URL);
let game: Game | null = null;
let stage: Stage | null = null;
let hud: Hud | null = null;

function applySettings(): void {
  document.documentElement.style.setProperty('--accent', ACCENTS[saved.accent].css);
  mixer.setVolume(saved.volume, saved.music);
  if (!stage || !hud) return;
  stage.manual = saved.quality;
  stage.native4K = saved.native4K;
  stage.setCar(saved.car);
  stage.setPaint(saved.paint);
  stage.setAccent(saved.accent);
  stage.rig.mode = saved.camera;
  hud.metric = stage.metric = saved.metric;
  fit();
}

function fit(): void {
  if (!stage) return;
  stage.resize(innerWidth, innerHeight, devicePixelRatio);
  const { width, height } = canvas;
  const output = document.querySelector<HTMLElement>('#output')!;
  output.hidden = !largeOutput(width, height);
  if (!output.hidden) {
    const { pipeline } = stage;
    document.querySelector('#output-label')!.textContent = width === 3840 && height === 2160 ? '4K driving' : 'Driving resolution';
    document.querySelector('#source-size')!.textContent =
      `${pipeline.width} × ${pipeline.height} source · ${width} × ${height} output`;
  }
}

async function boot(): Promise<void> {
  if (!canvas.getContext('webgl2', { antialias: false, alpha: false, stencil: false, depth: false, powerPreference: 'high-performance' })) {
    menu.fail('This browser cannot draw the road', 'Nightline 90 needs WebGL 2. Turn on hardware acceleration, or try a current version of Chrome, Edge, Firefox or Safari.');
    return;
  }
  const track = new Track(), sim = new Sim(track);
  try {
    stage = await Stage.create(canvas, track, sim, matchMedia('(pointer: coarse)').matches ? 2 : 0);
  } catch (error) {
    menu.fail('The road did not load', `Check your connection, then try again. (${error instanceof Error ? error.message : String(error)})`);
    return;
  }
  hud = new Hud();
  const input = new Input((action) => game?.act(action), () => game?.phase === 'drive' && !game.paused);
  game = new Game(sim, stage, input, hud, menu, mixer, saved);
  bindTouch(input, () => game?.act('flash'));
  document.querySelector('#touch-camera')!.addEventListener('click', () => game?.act('camera'));
  document.querySelector('#touch-pause')!.addEventListener('click', () => game?.act('pause'));
  applySettings();
  stage.warm();

  addEventListener('resize', fit);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    game?.setPaused(true);
    void mixer.suspend();
  });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    game?.keep();
    game = null; // Every key, button and frame goes through it.
    void mixer.suspend();
    menu.fail('The graphics driver restarted', 'Reload the page to get back on the road. Your best run is saved.');
  });

  const { quality } = stage;
  const frame = (now: number) => {
    if (!game) return;
    const gap = game.tick(now);
    if (saved.quality === null && quality.sample(gap * 1000)) fit();
    game.frame(gap);
  };
  if (new URLSearchParams(location.search).has('qa')) (await import('./qa')).attach(game, stage, frame);
  else {
    const spin = (now: number) => {
      requestAnimationFrame(spin);
      frame(now);
    };
    requestAnimationFrame(spin);
  }
}

void boot();
