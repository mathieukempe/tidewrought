import { defineConfig } from 'vitest/config';

// `--mode preview-bundle` emits one script file for hosts that dislike hundreds of shader chunks.
export default defineConfig(({ mode }) => ({
  base: './',
  build: {
    target: 'es2022',
    outDir: mode === 'preview-bundle' ? 'dist-single' : 'dist',
    chunkSizeWarningLimit: 6000,
    assetsInlineLimit: mode === 'preview-bundle' ? 200_000 : 4096,
    rolldownOptions: mode === 'preview-bundle' ? { output: { codeSplitting: false } } : {},
  },
  server: { port: 5173 },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 20_000 },
}));
