import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  test: {
    env: { DATABASE_URL: 'postgres://postgres:postgres@localhost:5433/hall_test' },
    fileParallelism: false,
  },
})
