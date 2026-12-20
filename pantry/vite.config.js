import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// Served from GitHub Pages next to Gym Pal: https://eyal23.github.io/gym-pal/pantry/
export default defineConfig({
  base: '/gym-pal/pantry/',
  plugins: [preact()],
  build: { outDir: 'dist', emptyOutDir: true },
});
