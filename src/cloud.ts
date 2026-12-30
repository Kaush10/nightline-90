import { MOST_STARS, starsOf } from './career/career';
import { createKslopClient } from './kslop/kslop.js';
import { starCount } from './ui/careerScreen';
import { figures } from './ui/dom';
import { KEY, onStore, type Progress, progressOf, refreshProgress, type Saved, takeProgress, VERSION } from './ui/settings';

/** The driver's kslop account. Their progress follows them. The settings and the ghost of the best run stay with this device. */
export function connect(saved: Saved, onCloudSave: () => void, signal: AbortSignal) {
  const client = createKslopClient<Progress>({
    gameId: 'nightline-90',
    schemaVersion: VERSION,
    localStorageKey: KEY,
    storage: { read: () => progressOf(saved), write: (progress) => takeProgress(saved, progress) },
    describeSave: ({ career }) => ({ label: `${starCount(career)}, ${figures(career.credits)} credits`, progress: starsOf(career) / MOST_STARS }),
    onCloudSave,
  });
  onStore(client.changed);
  addEventListener('storage', (event) => {
    if (event.key !== KEY || !refreshProgress(saved)) return;
    client.refreshLocal();
    onCloudSave();
  }, { signal });
  const unmount = client.mountAccountBadge(document.querySelector<HTMLElement>('#account')!, { accent: '#ff5fa2', align: 'right' });
  signal.addEventListener('abort', () => {
    onStore(() => {});
    unmount();
    client.destroy();
  });
}
