import { defineConfig } from 'vite';

export default defineConfig({
  base: '/nightline-90/',
  build: { target: 'es2023', chunkSizeWarningLimit: 1200 },
});
