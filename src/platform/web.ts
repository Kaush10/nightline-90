import { connect } from '../cloud';
import { type Connect, standalone } from './adapter';

export const web: Connect = (host) => {
  connect(host.saved, host.refresh, host.signal);
  return standalone(host);
};
