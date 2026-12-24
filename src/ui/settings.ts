import type { CameraMode } from '../render/cameraRig';
import { CAMERA_MODES } from '../render/cameraRig';
import { type CarId, CARS } from '../sim/cars';
import { ACCENTS, PAINTS, type Accent, type Paint } from '../render/stage';

const KEY = 'nightline90';

export interface BestRun { readonly score: number; readonly combo: number; readonly topMph: number; readonly miles: number }

/** Everything the browser remembers between visits. */
export interface Saved {
  /** Quality level index, or null for Auto. */
  quality: number | null;
  camera: CameraMode;
  car: CarId;
  accent: Accent;
  paint: Paint;
  volume: number;
  music: number;
  metric: boolean;
  best: BestRun | null;
}

const fallback = (): Saved => ({ quality: null, camera: 'close', car: 'gt90', accent: 'magenta', paint: 'graphite', volume: 0.8, music: 0.6, metric: false, best: null });

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const isKey = <T extends object>(table: T, x: unknown): x is keyof T => typeof x === 'string' && Object.hasOwn(table, x);
const isShare = (x: unknown): x is number => typeof x === 'number' && x >= 0 && x <= 1;

function parseBest(x: unknown): BestRun | null {
  if (!isRecord(x)) return null;
  const { score, combo, topMph, miles } = x;
  return typeof score === 'number' && typeof combo === 'number' && typeof topMph === 'number' && typeof miles === 'number' ? { score, combo, topMph, miles } : null;
}

/** Read stored settings. Storage can be blocked, stale or edited by hand, so each field falls back on its own. */
export function loadSaved(levels: number): Saved {
  const saved = fallback();
  let raw: unknown;
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    return saved;
  }
  if (!isRecord(raw)) return saved;
  const camera = CAMERA_MODES.find((m) => m === raw.camera), car = CARS.find((c) => c.id === raw.car);
  if (typeof raw.quality === 'number' && Number.isInteger(raw.quality) && raw.quality >= 0 && raw.quality < levels) saved.quality = raw.quality;
  if (camera) saved.camera = camera;
  if (car) saved.car = car.id;
  if (isKey(ACCENTS, raw.accent)) saved.accent = raw.accent;
  if (isKey(PAINTS, raw.paint)) saved.paint = raw.paint;
  if (isShare(raw.volume)) saved.volume = raw.volume;
  if (isShare(raw.music)) saved.music = raw.music;
  if (typeof raw.metric === 'boolean') saved.metric = raw.metric;
  saved.best = parseBest(raw.best);
  return saved;
}

export function store(saved: Saved): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Private windows can refuse storage. The game plays on without it.
  }
}
