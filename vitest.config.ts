import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const here = fileURLToPath(new URL('.', import.meta.url))

// Standalone config for the plugin. The plugin's pure logic (src/dashscope.ts)
// and tests import no @deepseek-ai/* workspace packages, so no tsconfig paths
// resolution is needed here. `root` is pinned to this directory so the include
// glob resolves no matter which cwd invokes vitest.
export default defineConfig({
  test: {
    root: here,
    include: ['tests/**/*.spec.ts'],
    environment: 'node',
  },
})
