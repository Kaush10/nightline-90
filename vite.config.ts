import { defineConfig } from 'vite';
import { packModels } from './scripts/pack.mjs';

export default defineConfig({
  base: './',
  plugins: [packModels()],
  build: { target: 'es2023', chunkSizeWarningLimit: 1200 },
});
