import { defineConfig } from 'vite';

const worker = 'https://spycatcher-api.rohan-sekhri.workers.dev';
const proxy = (target: string) => ({
  '/api/game': { target, changeOrigin: true, ws: true }
});

export default defineConfig({
  // Resolve all assets under the GitHub Pages project path.
  base: './',
  build: { outDir: 'docs', emptyOutDir: true },
  define: { __GAME_SERVER__: JSON.stringify(worker) },
  server: { proxy: proxy(process.env.GAME_SERVER || 'http://127.0.0.1:8787') },
  preview: { proxy: proxy(worker) }
});
