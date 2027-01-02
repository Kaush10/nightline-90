import './ui/style.css';
import { Mixer } from './audio/mixer';
import { isOpen } from './career/career';
import { ACCENTS } from './career/shop';
import { Game } from './game';
import { connect } from './platform';
import { largeOutput, LEVELS } from './render/quality';
import { Stage } from './render/stage';
import { bindShow } from './ui/garageScreen';
import { bindViews, Hud } from './ui/hud';
import { Input } from './ui/input';
import { Menu } from './ui/menu';
import { loadSaved } from './ui/settings';
import { bindTouch } from './ui/touch';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const saved = loadSaved(LEVELS.length);
const lifetime = new AbortController();
const { signal } = lifetime;
const mixer = new Mixer(import.meta.env.BASE_URL, saved.track, signal);
const menu = new Menu(saved, {
  play: (s) => {
    void mixer.unlock();
    game?.play(s);
  },
  challenge: (challenge) => game?.dip(() => { if (isOpen(saved.career, challenge)) game?.attempt(challenge); }),
  duel: (rival) => game?.dip(() => { if (isOpen(saved.career, rival)) game?.duel(rival.id, rival.district); }),
  raceBest: () => game?.dip(() => game?.raceBest()),
  resume: () => game?.setPaused(false),
  standing: () => game!.standing(),
  restart: () => void game?.retry(),
  replay: () => game?.dip(() => game?.watch()),
  title: (s, screen) => game?.dip(() => game?.title(s, screen)),
  leaveHub: () => game?.dip(null),
  crowd: () => stage!.sim.traffic.crowd,
  weather: () => stage?.sim.storm.turn(saved.rain),
  settings: () => applySettings(),
  dress: (style) => {
    document.documentElement.style.setProperty('--accent', ACCENTS[style.accent].css);
    game?.dress(style);
  },
  flare: () => { if (stage) stage.rush.startle(1.6); },
  frame: (shot) => {
    releaseShow();
    stage?.rig.go(shot, 1.5);
  },
  showCar: () => stage!.showCar,
  sound: (name) => mixer.ui(name),
  scene: (scene) => mixer.setScene(scene),
}, mixer.radio);
let game: Game | null = null;
let stage: Stage | null = null;
let hud: Hud | null = null;
let input: Input | null = null;
let releaseShow: () => void;

const platform = connect({
  saved, signal,
  refresh() {
    // On the road the driver finishes in the car they are in. The run then counts on top of the newer save.
    if (game?.phase === 'title') game.dress(saved);
    menu.refresh();
  },
  mute: (on) => mixer.mute(on),
  hold(on) {
    document.querySelector('main')!.inert = on;
    game?.hold(on);
  },
});

function applySettings(): void {
  mixer.setVolume(saved.volume, saved.music, saved.effects);
  if (!stage || !hud || !input) return;
  stage.manual = saved.quality;
  stage.native4K = saved.native4K;
  stage.rig.mode = saved.camera;
  hud.view(saved.camera);
  input.touch.autoGas = saved.autoGas;
  document.body.classList.toggle('auto-gas', saved.autoGas);
  hud.metric = stage.metric = saved.metric;
  fit();
}

/**
 * A controller never touches the glass, so the screen would dim in the middle of a run. A browser may not know this lock, or refuse it
 * on a low battery, and then the screen does what it always did. One the browser took back with the page hidden is safe to release.
 */
let awake: Promise<WakeLockSentinel | undefined> | null = null;
function keepAwake(on: boolean): void {
  if (on === !!awake) return;
  if (awake) void awake.then((lock) => lock?.release());
  awake = on ? Promise.resolve(navigator.wakeLock?.request('screen')).catch(() => undefined) : null;
}
signal.addEventListener('abort', () => {
  keepAwake(false);
  platform.playing(false);
});

let density = devicePixelRatio;
function fit(): void {
  if (!stage) return;
  density = devicePixelRatio;
  stage.resize(innerWidth, innerHeight, density);
  if (game?.paused) stage.update(0);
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
  // The context can be lost while the road is still loading.
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    game?.stop();
    game = null;
    lifetime.abort();
    menu.fail('The graphics driver restarted', 'Reload the page to get back on the road. Your best run is saved.');
  }, { once: true, signal });
  stage = await Stage.create(canvas, matchMedia('(pointer: coarse)').matches ? 2 : 0, saved.car, signal);
  stage.cars.lost = () => { if (!signal.aborted) menu.toast('That car did not load. Check your connection.'); };
  hud = new Hud(saved);
  input = new Input((action) => game?.act(action), () => game?.phase === 'drive' && !game.paused, signal);
  releaseShow = bindShow(stage.rig.show, signal);
  signal.addEventListener('abort', releaseShow);
  game = new Game(stage.sim, stage, input, hud, menu, mixer, saved, platform.ads);
  bindTouch(input, (action) => game?.act(action), signal);
  bindViews((mode) => game?.setCamera(mode));
  applySettings();
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const settleDown = () => {
    stage!.rig.calm = still.matches;
    if (game?.paused) stage!.update(0);
  };
  settleDown();
  stage.warm();
  still.addEventListener('change', settleDown, { signal });
  const unlock = () => {
    if (!mixer.running || mixer.radio.held) void mixer.unlock();
  };
  addEventListener('pointerdown', unlock, { signal });
  addEventListener('keydown', unlock, { signal });
  addEventListener('resize', fit, { signal });
  const { quality } = stage;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return void mixer.wake();
    // The browser takes the lock back and can stop drawing before the pause gets a frame.
    keepAwake(false);
    platform.playing(false);
    quality.interrupt();
    game?.setPaused(true);
    input?.release();
    void mixer.suspend();
  }, { signal });

  const frame = (now: number) => {
    if (!game) return;
    const gap = game.tick(now);
    const auto = saved.quality === null && !game.paused && !document.hidden;
    if (!auto) quality.interrupt();
    if (density !== devicePixelRatio || (auto && quality.sample(gap * 1000))) fit();
    game.frame(gap);
    keepAwake(game.phase === 'drive' && !game.paused && !document.hidden);
    platform.playing(game.playing && !document.hidden);
  };
  const run = new URLSearchParams(location.search).has('qa') ? (await import('./qa')).attach(game, stage, frame) : frame;
  const spin = (now: number) => {
    if (!game) return;
    requestAnimationFrame(spin);
    run(now);
  };
  requestAnimationFrame((now) => {
    spin(now);
    mixer.load();
    platform.loaded();
  });
}

void boot().catch((error: unknown) => {
  if (signal.aborted) return;
  game = null;
  lifetime.abort();
  menu.fail('The road did not load', `Check your connection, then try again. (${error instanceof Error ? error.message : String(error)})`);
});
