import { h, ico, iconBtn, setIcon } from './dom';
import { gestureEl } from './gestures';
import { openOverlay, type Overlay } from './overlay';
import { pebbleSvg } from './pebble';

export type PauseActions = {
  onResume: () => void;
  onToggleSound: () => boolean; // returns new muted state
  muted: boolean;
  onExit: (e: MouseEvent) => void;
};

/** Three pictogram panels: gesture → action → trap. Plus "a whisper may be a halo or horns". */
export const howToPlay = (): HTMLElement =>
  h('div', { class: 'howto' }, [
    h('div', { class: 'how-tile' }, [gestureEl('move')]),
    h('div', { class: 'how-tile' }, [gestureEl('jump')]),
    h('div', { class: 'how-tile' }, [gestureEl('roll')]),
    h('div', { class: 'how-tile lie', attrs: { role: 'img', 'aria-label': 'Whispers can be true or lies' } }, [
      h('span', { class: 'how-bubble' }, [ico('bubble'), ico('fire', 'in')]),
      ico('next', 'g-to'),
      ico('halo', 'big'),
      h('span', { class: 'qm', text: '?' }),
      ico('horns', 'big'),
    ]),
  ]);

export const showPause = (host: HTMLElement, a: PauseActions): Overlay => {
  const sound = iconBtn(a.muted ? 'mute' : 'sound', 'Sound', 'rb', () => {
    setIcon(sound, a.onToggleSound() ? 'mute' : 'sound');
  });
  return openOverlay(
    host,
    'dialog',
    'pause',
    [
      h('div', { class: 'dlg-pebble', svg: pebbleSvg('happy') }),
      h('div', { class: 'pause-row' }, [
        sound,
        iconBtn('play', 'Resume', 'rb xl primary pulse resume', () => a.onResume()),
        iconBtn('exit', 'Exit', 'rb', (e) => a.onExit(e)),
      ]),
      howToPlay(),
    ],
    undefined,
    'Paused'
  );
};
