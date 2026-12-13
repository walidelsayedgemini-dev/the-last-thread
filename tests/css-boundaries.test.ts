import { existsSync, readFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const mainSource = source('../src/main.ts')
const appSource = source('../src/game/app.ts')
const memorySource = source('../src/ui/memoryView.ts')
const coldStyles = source('../src/styles/main-cold.css')
const gameplayStyles = source('../src/styles/gameplay.css')
const distRoot = resolve(process.env.CSS_BOUNDARY_DIST ?? 'dist')
const indexPath = join(distRoot, 'index.html')

function localAsset(ref: string): string | undefined {
  const path = fileURLToPath(new URL(ref, pathToFileURL(indexPath)))
  const root = `${distRoot}/`
  return path.startsWith(root) ? path : undefined
}

function builtCss(): { eager: string[]; runtime: string[] } {
  const html = readFileSync(indexPath, 'utf8')
  const eager = [...html.matchAll(/<link\b[^>]*>/gi)]
    .filter(match => /\brel=["'][^"']*stylesheet[^"']*["']/i.test(match[0]))
    .map(match => match[0].match(/\bhref=["']([^"']+)["']/i)?.[1])
    .filter((ref): ref is string => Boolean(ref))
    .map(localAsset)
    .filter((path): path is string => path !== undefined && extname(path) === '.css')
  const runtime = [...html.matchAll(/<meta\b[^>]*>/gi)]
    .filter(match => /\bname=["']ltt-offline-runtime["']/i.test(match[0]))
    .map(match => match[0].match(/\bcontent=["']([^"']+)["']/i)?.[1])
    .filter((ref): ref is string => Boolean(ref))
    .map(localAsset)
    .filter((path): path is string => path !== undefined && extname(path) === '.css')
  return { eager, runtime }
}

const cssText = (paths: string[]) => paths.map(path => readFileSync(path, 'utf8')).join('\n')

describe('screen-specific CSS boundaries', () => {
  it('keeps title/settings CSS in the cold entry and gameplay sheets out of it', () => {
    expect(mainSource).toContain("import './styles/main-cold.css'")
    expect(mainSource).toContain("import './styles/entry-refine.css'")
    expect(mainSource).toContain("import './styles/title-shell.css'")
    expect(mainSource).not.toContain("import './styles/investigation.css'")
    expect(mainSource).not.toContain("import './styles/memory.css'")
    expect(coldStyles).toContain('.shell[data-screen=\'title\']')
    expect(coldStyles).toContain('.settings-group')
    expect(coldStyles).not.toContain('.inv-scene-art')
    expect(coldStyles).not.toContain('.inv-map-head')
    expect(coldStyles).not.toContain('.memory-view')
  })

  it('statically imports the gameplay aggregate from the already-lazy runtime entry', () => {
    expect(appSource).toContain("import '../styles/gameplay.css'")
    expect(appSource).not.toContain("import('../styles/gameplay.css')")
    expect(appSource).not.toContain('loadGameplayStyles')
    for (const sheet of ['main-game.css', 'investigation.css', 'dialogue.css', 'board-visuals.css', 'file-accessible.css']) {
      expect(gameplayStyles).toContain(`'./${sheet}'`)
    }
    expect(source('../src/ui/casefile.ts')).toContain("import '../styles/thread-map-refine.css'")
    expect(gameplayStyles).not.toContain("'./memory.css'")
  })

  it('emits investigation CSS in the runtime metadata, not the eager index stylesheet', () => {
    expect(existsSync(indexPath), 'run pnpm build before checking emitted CSS boundaries').toBe(true)
    const { eager, runtime } = builtCss()
    expect(eager.length).toBeGreaterThan(0)
    expect(runtime.length).toBeGreaterThan(0)
    const investigationSignature = /\.inv-scene-art\s*\{|\.inv-map-head\s*\{|\.inv-header\s*\{/i
    expect(cssText(runtime)).toMatch(investigationSignature)
    expect(cssText(eager)).not.toMatch(investigationSignature)
    expect(runtime.some(path => !eager.includes(path) && investigationSignature.test(readFileSync(path, 'utf8')))).toBe(true)
  })

  it('keeps archive CSS with the archive module rather than the cold entry', () => {
    expect(memorySource).toContain("import '../styles/memory.css'")
    expect(mainSource).not.toContain("import './styles/memory.css'")
  })
})
