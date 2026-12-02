import { manusGameTuning } from './scripts/manus-tuning/vite.mjs'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

// Relative base keeps production output portable; the Session owns preview HOST/PORT.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', ['HOST', 'PORT'])
  const port = Number(env.PORT ?? 3000)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')
  return {
    base: './',
    plugins: [manusGameTuning(), {
      name: 'offline-runtime-index',
      apply: 'build',
      // List optional chunks without requesting them on first paint. An explicit case-pack
      // download can then include the language, archive and map even before their first use.
      transformIndexHtml: { order: 'post', handler(_, ctx) {
        return Object.keys(ctx.bundle ?? {}).filter(file => /\.(js|css)$/.test(file)).map(file => ({
          tag: 'meta', attrs: { name: 'ltt-offline-runtime', content: `./${file}` }, injectTo: 'head' as const,
        }))
      } },
    }],
    server: {
      host: env.HOST ?? '127.0.0.1', port, strictPort: true,
      allowedHosts: ['.manuspre.computer', '.manus.computer', '.manus-asia.computer', '.manuscomputer.ai', '.manusvm.computer', 'localhost', '127.0.0.1'],
    },
    build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 4600, sourcemap: false, cssCodeSplit: true },
    test: { environment: 'node', include: ['tests/**/*.test.{ts,mjs}'] },
  }
})
