import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    maxWorkers: 1,
    testTimeout: 30000,
    hookTimeout: 60000,
    sequence: { concurrent: false },
    reporters: ['default'],
  },
})
