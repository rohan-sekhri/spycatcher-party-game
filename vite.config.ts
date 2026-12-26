import {defineConfig} from 'vite';

const hostedApi = 'https://play-alibi-club.rohan10-sekhri.chatgpt.site';
const api = process.env.GAME_SERVER || hostedApi;
const proxy = { '/api/game': {target: api, changeOrigin: true} };

export default defineConfig({
  // Relative assets work at the nested GitHub Pages project URL.
  base: './',
  build: {outDir:'docs', emptyOutDir:true},
  define: { __GAME_SERVER__: JSON.stringify(api) },
  server: { proxy },
  preview: { proxy }
});
