import type { Radio } from '../audio/radio';
import { element, h, icon } from './dom';

/** The jukebox, and the small note on the driving display that says what is playing. */
export class RadioScreen {
  private readonly list = element('#tracks');
  private readonly pill = element('#pill');
  private station?: Radio['station'];

  constructor(private readonly radio: Radio, press: () => void, remember: (track: string) => void) {
    const does = (selector: string, act: () => void) => element(selector).addEventListener('click', () => {
      press();
      act();
    });
    does('#track-prev', () => void radio.step(-1));
    does('#track-next', () => void radio.step(1));
    does('#track-power', () => radio.power(!radio.on));
    radio.changed = () => {
      this.draw();
      if (radio.playing) remember(radio.track.id);
    };
    this.draw();
  }

  /** Bring the track that is playing into the list's window. */
  reveal(): void {
    this.list.children[this.radio.index]!.scrollIntoView({ block: 'nearest' });
  }

  private draw(): void {
    const { radio, list } = this, { station, track, on } = radio;
    if (this.station !== station) {
      this.station = station;
      list.replaceChildren(...station.tracks.map(({ title, artist }, i) =>
        h('li', {}, h('button', { onclick: () => void radio.play(i) }, h('b', { text: title }), h('span', { text: artist })))));
    }
    [...list.children].forEach((row, i) => {
      if (i === radio.index) row.firstElementChild!.setAttribute('aria-current', 'true');
      else row.firstElementChild!.removeAttribute('aria-current');
    });
    this.reveal();
    element('#station').textContent = station.name;
    element('#tuner').style.setProperty('--at', String((radio.index + .5) / station.tracks.length));
    element('#track-title').textContent = track.title;
    element('#track-artist').textContent = on ? track.artist : 'Off';
    element('#radio').classList.toggle('silent', !on);
    const power = element('#track-power');
    power.replaceChildren(icon(on ? 'stop-icon' : 'play-icon'));
    power.ariaLabel = on ? 'Turn the radio off' : 'Turn the radio on';
    element('#radio-status').textContent = on ? track.title : 'Off';
    this.pill.classList.toggle('silent', !on);
    this.pill.querySelector('b')!.textContent = track.title;
    this.pill.querySelector('span')!.textContent = track.artist;
    // Announce the change, then settle back.
    for (const animation of this.pill.getAnimations()) {
      animation.cancel();
      animation.play();
    }
  }
}
