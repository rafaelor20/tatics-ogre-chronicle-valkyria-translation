import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['emu-tests/**/*.test.ts'],
  },
});
