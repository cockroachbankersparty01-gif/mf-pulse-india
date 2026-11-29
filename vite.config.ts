import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative asset paths so the bundle loads from Capacitor's https://localhost origin and from any sub-folder.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2019',
    sourcemap: false,
    chunkSizeWarningLimit: 1600
  },
  server: {
    host: true,
    port: 5173
  }
});
