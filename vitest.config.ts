import { defineConfig } from 'vitest/config'

// Separate from vite.config.ts so the Start/Nitro plugins don't load in tests.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  define: { __APP_VERSION__: JSON.stringify('test') },
  test: { include: ['src/**/*.test.ts', 'src/**/*.test.tsx'] },
})
