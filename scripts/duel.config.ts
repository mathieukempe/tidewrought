import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { include: ['scripts/duel.ts'], disableConsoleIntercept: true } });
