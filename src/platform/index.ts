import { type Connect, standalone } from './adapter';
import { crazygames } from './crazygames';
import { poki } from './poki';
import { web } from './web';

export const connect: Connect =
  import.meta.env.VITE_PLATFORM === 'web' ? web
  : import.meta.env.VITE_PLATFORM === 'crazygames' ? crazygames
  : import.meta.env.VITE_PLATFORM === 'poki' ? poki
  : standalone;
