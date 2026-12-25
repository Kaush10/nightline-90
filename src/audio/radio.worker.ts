import { compose, type SynthId } from './synth';

onmessage = ({ data }: MessageEvent<SynthId>) => {
  const tape = compose(data);
  postMessage(tape, { transfer: [tape.left.buffer, tape.right.buffer] as Transferable[] });
};
