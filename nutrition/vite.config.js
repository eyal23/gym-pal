import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// Served from GitHub Pages next to Gym Pal: https://eyal23.github.io/gym-pal/nutrition/
export default defineConfig({
  base: '/gym-pal/nutrition/',
  plugins: [preact()],
  build: { outDir: 'dist', emptyOutDir: true },
});
