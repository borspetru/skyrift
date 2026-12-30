import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  cacheDir: '.cache/vite',
  server: {
    port: 5173,
    strictPort: true,
    hmr: false,
    watch: { ignored: ['**/.cache/**', '**/shots/**', '**/save-data/**', '**/public/assets/**'] },
  },
  preview: { port: 5180, strictPort: false },
  optimizeDeps: {
    entries: ['index.html', 'tests/*.html'],
    include: ['three', 'postprocessing', 'n8ao', 'three-mesh-bvh', 'peerjs'],
  },
  build: { copyPublicDir: false, target: 'es2022', chunkSizeWarningLimit: 4000, assetsInlineLimit: 0 },
});
