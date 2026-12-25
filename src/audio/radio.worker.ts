import type { SynthId } from './scores';
import { compose } from './synth';

onmessage = ({ data }: MessageEvent<SynthId>) => {
  const tape = compose(data);
  postMessage(tape, { transfer: [tape.left.buffer, tape.right.buffer] as Transferable[] });
};
