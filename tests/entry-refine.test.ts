import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getTutorialStep, tutorialStageForAction } from '../src/ui/tutorial'

describe('entry UX refinement', () => {
  const shellSource = readFileSync(new URL('../src/ui/shell.ts', import.meta.url), 'utf8')
  const tutorialSource = readFileSync(new URL('../src/ui/tutorial.ts', import.meta.url), 'utf8')
  const styleSource = readFileSync(new URL('../src/styles/entry-refine.css', import.meta.url), 'utf8')

  it('keeps resume and the full custom route while exposing a guarded Yassin story shortcut', () => {
    expect(shellSource).toContain("action('ابدأ القصة مع ياسين'")
    expect(shellSource).toContain("'quick-yassin'")
    expect(shellSource).toContain("this.act.create({ kind: 'yassin'")
    expect(shellSource).toContain("}, 'story')")
    expect(shellSource).toContain('if (!this.s.profiles.canCreate)')
    expect(shellSource).toContain("action('العب بشخصية من اختيارك'")
    expect(shellSource).toContain("'custom-create'")
    expect(shellSource).toContain('title-resume-card')
  })

  it('exposes the optional atlas route from all requested shell surfaces', () => {
    expect(shellSource).toContain('atlas?: () => void')
    expect(shellSource).toContain("'data-entry-action': 'atlas'")
    expect(shellSource).toContain('موسم الساقية')
    expect(shellSource).toContain("file.id === 'case03' && h('button'")
    expect(shellSource).toContain("h('button', { class: 'btn', onclick: () => this.act.atlas?.() }, 'دفتر الأثر')")
  })

  it('keeps tutorial completion semantics while marking step two as a soft, described hint', () => {
    const step = getTutorialStep('mahmoud_house', new Set(['scene']))
    expect(step?.id).toBe('casefile')
    expect(tutorialStageForAction('casefile')).toBe('casefile')
    expect(tutorialSource).toContain("current.id === 'casefile'")
    expect(tutorialSource).toContain("role: 'status'")
    expect(tutorialSource).toContain("target!.setAttribute('aria-describedby', this.bubble.id)")
    expect(styleSource).toContain('.tutorial-layer.tutorial-soft')
    expect(styleSource).toMatch(/pointer-events:\s*none/)
    expect(styleSource).not.toContain('playVoice')
  })
})
