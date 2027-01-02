import type { UiSound } from '../audio/mixer';
import { CAMERA_MODES, CAMERA_NAMES } from '../render/cameraRig';
import { LEVELS } from '../render/quality';
import { choice, element, level } from './dom';
import { keep, type Saved } from './settings';

const DETENTS = 20;
const detent = (volume: number) => Math.round(volume * DETENTS);

export class SettingsScreen {
  private readonly form = element<HTMLFormElement>('#settings form');

  constructor(private readonly saved: Saved, changed: () => void, sound: (name: UiSound) => void) {
    const { form } = this;
    choice('#quality', 'quality', 'auto', 'Auto');
    LEVELS.forEach(({ name }, i) => choice('#quality', 'quality', String(i), name));
    for (const mode of CAMERA_MODES) choice('#cameras', 'camera', mode, CAMERA_NAMES[mode]);
    choice('#render-size', 'renderSize', 'reconstructed', 'Reconstructed');
    choice('#render-size', 'renderSize', 'native', 'Native');
    choice('#auto-gas', 'autoGas', 'off', 'Off');
    choice('#auto-gas', 'autoGas', 'on', 'On');
    choice('#units', 'units', 'mph', 'mph');
    choice('#units', 'units', 'kmh', 'km/h');
    if (matchMedia('(pointer: coarse)').matches) element<HTMLInputElement>('[name=device][value=touch]').checked = true;
    form.addEventListener('submit', (e) => e.preventDefault());
    form.addEventListener('input', () => {
      const { volume, effects } = saved;
      this.read();
      keep(saved);
      changed();
      if (detent(volume) !== detent(saved.volume)) sound('press');
      if (detent(effects) !== detent(saved.effects)) sound('road');
    });
  }

  open(): void {
    const { saved } = this;
    this.field('quality').value = saved.quality === null ? 'auto' : String(saved.quality);
    this.field('renderSize').value = saved.native4K ? 'native' : 'reconstructed';
    this.field('camera').value = saved.camera;
    this.field('autoGas').value = saved.autoGas ? 'on' : 'off';
    this.field('units').value = saved.metric ? 'kmh' : 'mph';
    this.field('volume').value = String(saved.volume);
    this.field('music').value = String(saved.music);
    this.field('effects').value = String(saved.effects);
    this.fill();
  }

  private field(name: string): HTMLInputElement | RadioNodeList {
    return this.form.elements.namedItem(name) as HTMLInputElement | RadioNodeList;
  }

  private fill(): void {
    for (const input of this.form.querySelectorAll<HTMLInputElement>('input[type=range]')) level(input);
  }

  private read(): void {
    const { saved } = this, data = new FormData(this.form), quality = String(data.get('quality'));
    this.fill();
    saved.quality = quality === 'auto' ? null : Number(quality);
    saved.native4K = data.get('renderSize') === 'native';
    saved.camera = CAMERA_MODES.find((m) => m === data.get('camera'))!;
    saved.autoGas = data.get('autoGas') === 'on';
    saved.metric = data.get('units') === 'kmh';
    saved.volume = Number(data.get('volume'));
    saved.music = Number(data.get('music'));
    saved.effects = Number(data.get('effects'));
  }
}
