import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { packModels } from './scripts/pack.mjs';

export default defineConfig({
  base: './',
  plugins: [packModels()],
  resolve: { alias: { 'three/addons/loaders/GLTFLoader.js': fileURLToPath(new URL('./src/packed.ts', import.meta.url)) } },
  build: { target: 'es2023', chunkSizeWarningLimit: 1200 },
});
