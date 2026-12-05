import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.PORT) || 5173,
    proxy: {
      '/api': 'http://localhost:5000',
    },
    fs: {
      // src/lib/seo.js re-exports ../../shared/seo.js which sits outside the
      // client root — allow the dev server to serve from the repo root.
      allow: ['..'],
    },
  },
});
