import type { UserConfig } from 'tsdown'

/**
 * Standalone tsdown config for dsh-tool-describe-image: the host half (lib/
 * Node ESM consumed by the dsh Loader) plus the browser half (lib/client.js in
 * the DSH client-module contract: a CJS bundle handed to
 * `window.__ModuleLoader__.load`). The browser half stays external for the
 * platform modules the shell shares into the frozen module table (react,
 * cordis, ui-slots); everything else inlines.
 */

const PLUGIN_ID = 'dsh-tool-describe-image'

/** Platform modules the shell shares into the frozen module table (mirror of @deepseek-ai/dsh-client-web/src/platform.ts). */
const CLIENT_EXTERNALS = [
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-web-react',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-attachment',
  '@deepseek-ai/dsh-client-schema-form',
  '@deepseek-ai/dsh-client-runtime/client',
] as const

export default ({ env }: { env?: Record<string, string | undefined> }) => {
  // Host half is emitted by tsc (tsconfig.build.json); tsdown owns the browser
  // bundle only, so a bare host face emits nothing.
  if (env?.DSH_BUILD_FACE === 'host') return []

  const client: UserConfig = {
    name: `${PLUGIN_ID}/client`,
    entry: { client: 'src/client.tsx' },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    dts: false,
    sourcemap: true,
    clean: false,
    external: [...CLIENT_EXTERNALS],
    define: {
      'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    },
    noExternal: (id: string) => (CLIENT_EXTERNALS.includes(id as never) ? undefined : true),
    outputOptions: {
      entryFileNames: 'client.js',
      banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(PLUGIN_ID)}, factory: (require) => {`,
      footer: 'return module.exports; } });',
      intro: 'var module = { exports: {} }; var exports = module.exports;',
    },
  }

  return [client]
}
