import type { Plugin } from 'vite'

/** An inert inventory for explicit case downloads, not a preload or a network request. */
export function offlineStoryRuntime(): Plugin {
  return {
    name: 'offline-story-runtime', apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_, { bundle }) {
        if (!bundle) return []
        const assets = new Set<string>()
        const visit = (name: string): void => {
          if (assets.has(name)) return
          const chunk = bundle[name]
          if (chunk?.type !== 'chunk') return
          assets.add(name)
          for (const css of chunk.viteMetadata?.importedCss ?? []) assets.add(css)
          for (const dep of chunk.imports) visit(dep)
        }
        for (const part of Object.values(bundle)) {
          if (part.type === 'chunk' && part.facadeModuleId?.replaceAll('\\', '/').endsWith('/src/game/app.ts')) visit(part.fileName)
        }
        return [...assets].sort().map(name => ({ tag: 'meta', attrs: { name: 'ltt-offline-runtime', content: `./${name}` } }))
      },
    },
  }
}
