import { type Career, newCareer, owns } from '../career/career';
import { CHALLENGES } from '../career/challenges';
import { DAILY_COUNT, standings } from '../career/daily';
import { isShelfItem, type Shelf, SHELVES, type Style } from '../career/shop';
import { CAMERA_MODES, type CameraMode } from '../render/cameraRig';
import { CARS, PARTS, STAGES, STOCK, type Stages } from '../sim/cars';
import { CAPACITY, type Replay } from '../sim/replay';
import { RIVALS } from '../sim/rivals';
import { WEATHERS } from '../sim/storm';
import { CROWDS } from '../sim/traffic';
import { DISTRICTS } from '../world/corridor';

export const KEY = 'nightline90';
/** Before version 2 a touch screen held the gas by itself unless told otherwise, so `autoGas` in those saves was never a choice. */
export const VERSION = 2;

export interface BestRun { readonly score: number; readonly combo: number; readonly topMph: number; readonly miles: number; readonly replay?: Replay }

/** Everything the browser remembers between visits, including what the car on the road is wearing. */
export interface Saved extends Style {
  version: typeof VERSION;
  /** Quality level index, or null for Auto. */
  quality: number | null;
  native4K: boolean;
  camera: CameraMode;
  volume: number;
  music: number;
  effects: number;
  metric: boolean;
  /** On a touch screen the car holds its own gas, in place of the pedal. */
  autoGas: boolean;
  /** Rain held for a quick run, or null to let the fronts come and go. */
  rain: number | null;
  /** How busy the road is on a quick run, against the usual 1. */
  crowd: number;
  /** Track the radio was left on. */
  track: string | null;
  best: BestRun | null;
  career: Career;
}

const fallback = (): Saved => ({
  version: VERSION, quality: null, native4K: false, camera: 'close', car: 'gt90', paint: 'factory', wheels: 'factory', glow: 'none', accent: 'magenta',
  volume: 0.8, music: 0.6, effects: 1, metric: false, autoGas: false, rain: null, crowd: 1, track: null, best: null, career: newCareer(),
});

/** The part of a save that belongs to the driver and not to this device. */
export type Progress = Style & Pick<Saved, 'version' | 'best' | 'career'>;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const isShare = (x: unknown): x is number => typeof x === 'number' && x >= 0 && x <= 1;
const isCount = (x: unknown, most = Number.MAX_SAFE_INTEGER): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= most;

function parseReplay(x: unknown): Replay | undefined {
  if (!isRecord(x)) return;
  const car = CARS.find((c) => c.id === x.car), { path, speed } = x;
  if (!car || typeof speed !== 'number' || speed < 0 || speed > 120 || !Array.isArray(path)
    || path.length < 6 || path.length > CAPACITY || path.length % 3) return;
  for (let i = 0; i < path.length; i += 3) {
    if (!Number.isInteger(path[i]) || path[i] < 0 || path[i] > 4100000 ||
        !Number.isInteger(path[i + 1]) || path[i + 1] < -300 || path[i + 1] > 2600 ||
        !Number.isInteger(path[i + 2]) || Math.abs(path[i + 2]) > 3200) return;
  }
  return { car: car.id, speed, path };
}

function parseBest(x: unknown): BestRun | null {
  if (!isRecord(x)) return null;
  const { score, combo, topMph, miles } = x;
  if (!isCount(score) || !isCount(combo) || !isCount(topMph) || typeof miles !== 'number' || !Number.isFinite(miles) || miles < 0) return null;
  return { score, combo, topMph, miles, replay: parseReplay(x.replay) };
}

function parseCareer(x: unknown): Career {
  const career = newCareer();
  if (!isRecord(x)) return career;
  if (isCount(x.credits)) career.credits = x.credits;
  if (isCount(x.rep)) career.rep = x.rep;
  if (Array.isArray(x.owned)) {
    career.owned = [...new Set(x.owned as unknown[])].filter((entry): entry is string => {
      if (typeof entry !== 'string') return false;
      const [shelf, id] = entry.split(':');
      return Object.hasOwn(SHELVES, shelf!) && isShelfItem(shelf as Shelf, id);
    });
  }
  if (isRecord(x.stages)) for (const { id } of CARS) {
    const fitted = x.stages[id];
    if (!isRecord(fitted) || !owns(career, 'car', id)) continue;
    const stages: Record<keyof Stages, number> = { ...STOCK };
    for (const part of PARTS) if (isCount(fitted[part.id], STAGES)) stages[part.id] = fitted[part.id] as number;
    career.stages[id] = stages;
  }
  if (isRecord(x.stars)) for (const { id } of CHALLENGES) {
    const stars = x.stars[id];
    if (isCount(stars, 3) && stars) career.stars[id] = stars;
  }
  if (isRecord(x.marks)) for (const { id } of CHALLENGES) {
    const mark = x.marks[id];
    if (typeof mark === 'number' && Number.isFinite(mark) && mark > 0) career.marks[id] = mark;
  }
  if (Array.isArray(x.rivals)) {
    const beaten = x.rivals as unknown[], rivals = RIVALS.map(({ id }) => id).filter((id) => beaten.includes(id));
    if (rivals.length) career.rivals = rivals;
  }
  if (isRecord(x.traps)) for (const { id } of DISTRICTS) {
    const mph = x.traps[id];
    if (typeof mph === 'number' && Number.isFinite(mph) && mph > 0) (career.traps ??= {})[id] = mph;
  }
  if (isRecord(x.daily)) {
    const { day, marks } = x.daily;
    if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Array.isArray(marks) && marks.length === DAILY_COUNT
      && marks.every((mark) => typeof mark === 'number' && Number.isFinite(mark) && mark >= 0)) {
      career.daily = { day, marks: standings({ day, marks }, day).map(({ value }) => value) };
    }
  }
  return career;
}

/** What the driver has won, bought and fitted. */
function parseProgress(raw: Record<string, unknown>): Progress {
  const { version, car, paint, wheels, glow, accent } = fallback();
  const progress: Progress = { version, car, paint, wheels, glow, accent, best: parseBest(raw.best), career: parseCareer(raw.career) };
  // Before the garage, these finishes and cars were free. Keep exactly what
  // was fitted on that last drive, once, without granting any newer stock.
  if (!('career' in raw)) {
    const { owned } = progress.career;
    if (raw.car === 'kspec' || raw.car === 'interceptor') owned.push(`car:${raw.car}`);
    if (raw.paint === 'lake' || raw.paint === 'ember' || raw.paint === 'pearl') owned.push(`paint:${raw.paint}`);
    if (raw.accent === 'amber' || raw.accent === 'cyan' || raw.accent === 'ice') owned.push(`accent:${raw.accent}`);
  }
  // Only what the driver owns can be on the car.
  const worn = <S extends Shelf>(shelf: S, id: unknown) => {
    if (isShelfItem(shelf, id) && owns(progress.career, shelf, id)) (progress as Style)[shelf] = id;
  };
  worn('car', raw.car);
  worn('paint', raw.paint);
  worn('wheels', raw.wheels);
  worn('glow', raw.glow);
  worn('accent', raw.accent);
  return progress;
}

function readSaved(): Record<string, unknown> | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return isRecord(raw) ? raw : null;
  } catch {
    return null;
  }
}

const parseCrowd = (value: unknown) => CROWDS.find(({ crowd }) => crowd === value)?.crowd;
/** This tab's choice at load or its last successful save. Never part of the save itself. */
const localCrowd = new WeakMap<Saved, number>();

/** Read stored settings. Storage can be blocked, stale or edited by hand, so each field falls back on its own. */
export function loadSaved(levels: number): Saved {
  const saved = fallback(), raw = readSaved();
  saved.crowd = parseCrowd(raw?.crowd) ?? saved.crowd;
  localCrowd.set(saved, saved.crowd);
  if (!raw) return saved;
  const camera = CAMERA_MODES.find((m) => m === raw.camera);
  if (isCount(raw.quality, levels - 1)) saved.quality = raw.quality;
  saved.native4K = raw.native4K === true;
  if (camera) saved.camera = camera;
  if (isShare(raw.volume)) saved.volume = raw.volume;
  if (isShare(raw.music)) saved.music = raw.music;
  if (isShare(raw.effects)) saved.effects = raw.effects;
  if (typeof raw.metric === 'boolean') saved.metric = raw.metric;
  if (raw.version === VERSION) saved.autoGas = raw.autoGas === true;
  saved.rain = WEATHERS.find(({ rain }) => rain === raw.rain)?.rain ?? null;
  if (typeof raw.track === 'string') saved.track = raw.track;
  return Object.assign(saved, parseProgress(raw));
}

let stored = () => {};
/** What to do after each change to the driver's progress. */
export const onStore = (then: () => void) => void (stored = then);

function write(saved: Saved, banking: boolean): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
    return true;
  } catch (error) {
    if (banking && error instanceof DOMException && error.name === 'QuotaExceededError' && saved.best?.replay) {
      return write({ ...saved, best: { ...saved.best, replay: undefined } }, false);
    }
    return false;
  }
}

function save(saved: Saved, banking: boolean, incoming?: Progress): void {
  const disk = readSaved(), data = { ...saved, ...incoming };
  // Leave another tab's traffic alone unless this driver has an unsaved pick.
  if (saved.crowd === localCrowd.get(saved)) data.crowd = parseCrowd(disk?.crowd) ?? saved.crowd;
  if (!banking && disk) Object.assign(data, parseProgress(disk));
  if (write(data, banking)) localCrowd.set(saved, saved.crowd);
  else if (incoming && disk) throw new Error('Could not replace local progress');
}

/** A setting must not replace progress banked in another tab or evict a ghost to make room. */
export function keep(saved: Saved): void {
  save(saved, false);
}

/** Keep the driver's progress. */
export function store(saved: Saved): void {
  save(saved, true);
  stored();
}

function keepGhost({ best }: Saved, progress: Progress): void {
  const incoming = progress.best;
  if (best?.replay && incoming && !incoming.replay && best.score === incoming.score && best.combo === incoming.combo &&
      best.topMph === incoming.topMph && best.miles === incoming.miles) progress.best = best;
}

export function refreshProgress(saved: Saved): boolean {
  const disk = readSaved();
  if (!disk) return false;
  const progress = parseProgress(disk);
  keepGhost(saved, progress);
  if (JSON.stringify(progress) === JSON.stringify(parseProgress({ ...saved }))) return false;
  Object.assign(saved, progress);
  return true;
}

function cloudProgress(progress: Progress): Progress {
  const { best } = progress;
  return parseProgress({ ...progress, best: best && { ...best, replay: undefined } });
}

/** Written the same way every time, so two copies compare as text. Null for a driver who has not earned anything yet. */
export function progressOf(saved: Saved): Progress | null {
  const { best, career } = saved;
  if (!best && JSON.stringify(career) === JSON.stringify(newCareer())) return null;
  return cloudProgress(saved);
}

/** Carry on from another device. The ghost stays for as long as its run is still the best. */
export function takeProgress(saved: Saved, progress: Progress): void {
  const incoming = cloudProgress(progress);
  keepGhost(saved, incoming);
  save(saved, true, incoming);
  Object.assign(saved, incoming);
}
