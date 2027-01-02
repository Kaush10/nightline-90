import { defineConfig } from 'vite';
import { packModels } from './scripts/pack.mjs';
import { forPortal, PORTALS } from './scripts/portals.mjs';

export default defineConfig(() => {
  const platform = process.env.VITE_PLATFORM ?? 'web';
  if (platform !== 'web' && !Object.hasOwn(PORTALS, platform)) throw new Error(`Unknown VITE_PLATFORM "${platform}"`);
  return {
    base: './',
    define: { 'import.meta.env.VITE_PLATFORM': JSON.stringify(platform) },
    plugins: [packModels(), forPortal(platform)],
    build: { target: 'es2023', chunkSizeWarningLimit: 1200 },
  };
});
