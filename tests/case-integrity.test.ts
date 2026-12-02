import { describe, expect, it } from 'vitest'
import { CHARACTERS } from '../src/data/characters'
import { CASE_01 } from '../src/data/case01'
import { CASE_02 } from '../src/data/case02'
import { CASE_03 } from '../src/data/case03'
import { DIALOGUES_BY_CASE } from '../src/data/dialogues'
import type { CaseFile, Condition, Dialogue, Effect } from '../src/data/types'

const CASES: CaseFile[] = [CASE_01, CASE_02, CASE_03]
const SYSTEM_FLAGS = new Set(['case_solved'])

type ReachableState = {
  evidence: Set<string>
  deductions: Set<string>
  flags: Set<string>
}

function duplicateValues(values: string[]): string[] {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value)
    seen.add(value)
  }
  return [...duplicates]
}

/** Story mode ignores clock, calendar, weather, and all spatial access constraints. */
function conditionHolds(condition: Condition | undefined, state: ReachableState): boolean {
  if (!condition) return true
  return (condition.flags ?? []).every(id => state.flags.has(id))
    && (condition.notFlags ?? []).every(id => !state.flags.has(id))
    && (condition.evidence ?? []).every(id => state.evidence.has(id))
    && (condition.notEvidence ?? []).every(id => !state.evidence.has(id))
    && (condition.deductions ?? []).every(id => state.deductions.has(id))
}

function applyEffects(effects: Effect[] | undefined, state: ReachableState): void {
  for (const effect of effects ?? []) {
    if (effect.type === 'evidence') state.evidence.add(effect.id)
    else if (effect.type === 'flag') state.flags.add(effect.id)
    // Ignore unflags in this monotone, conservative closure: they can only make more
    // conditional content available, and are not needed to prove positive reachability.
  }
}

function processDialogue(dialogue: Dialogue, state: ReachableState): void {
  const entry = dialogue.entries.find(candidate => conditionHolds(candidate.when, state))
  if (!entry) return
  // GameSession.talk() marks a character as met once the dialogue can be started.
  state.flags.add(`met_${dialogue.character}`)

  const pending = [entry.node]
  const visited = new Set<string>()
  while (pending.length > 0) {
    const nodeId = pending.pop()!
    if (visited.has(nodeId)) continue
    visited.add(nodeId)
    const node = dialogue.nodes[nodeId]
    if (!node) continue // Static validation reports the invalid reference separately.

    applyEffects(node.effects, state)
    const visibleChoices = (node.choices ?? []).filter(choice => conditionHolds(choice.when, state))
    for (const choice of visibleChoices) {
      applyEffects(choice.effects, state)
      pending.push(choice.next)
    }
    // Runtime advances automatically only when there are no visible choices.
    if (visibleChoices.length === 0 && node.next) pending.push(node.next)
  }
}

/**
 * Compute the optimistic story-mode closure from collectible hotspots, usable dialogue
 * branches, and any deduction whose declared evidence pair has been collected.
 */
function reachableStoryState(file: CaseFile, dialogues: Dialogue[]): ReachableState {
  const state: ReachableState = {
    evidence: new Set(),
    deductions: new Set(),
    flags: new Set(),
  }
  let changed = true
  let passes = 0
  while (changed && passes < 256) {
    passes += 1
    const before = `${state.evidence.size}/${state.deductions.size}/${state.flags.size}`

    for (const hotspot of file.hotspots) {
      if (conditionHolds(hotspot.when, state)) applyEffects(hotspot.effects, state)
    }
    for (const dialogue of dialogues) processDialogue(dialogue, state)
    for (const deduction of file.deductions) {
      if (state.deductions.has(deduction.id)) continue
      const hasLinkableCollectedPair = deduction.pairs.some(([a, b]) =>
        a !== b && state.evidence.has(a) && state.evidence.has(b))
      if (hasLinkableCollectedPair) {
        state.deductions.add(deduction.id)
        for (const flag of deduction.sets ?? []) state.flags.add(flag)
      }
    }

    changed = before !== `${state.evidence.size}/${state.deductions.size}/${state.flags.size}`
  }

  if (passes >= 256 && changed) throw new Error(`${file.id}: story reachability did not converge`)
  return state
}

function eachCondition(file: CaseFile, dialogues: Dialogue[], visit: (where: string, condition: Condition | undefined) => void): void {
  file.evidence.forEach(evidence => {
    evidence.question?.answeredWhen.forEach((condition, index) =>
      visit(`evidence ${evidence.id}.question.answeredWhen[${index}]`, condition))
  })
  file.deductions.forEach(deduction => {
    // Pair references are checked separately; this covers flags added by a linked deduction.
    for (const flag of deduction.sets ?? []) {
      if (!flag) throw new Error(`${file.id}: ${deduction.id} has an empty deduction flag`)
    }
  })
  file.objectives.forEach(objective => {
    visit(`objective ${objective.id}.when`, objective.when)
    visit(`objective ${objective.id}.doneWhen`, objective.doneWhen)
  })
  file.hotspots.forEach(hotspot => visit(`hotspot ${hotspot.id}.when`, hotspot.when))
  visit('finale.requires', file.finale.requires)
  dialogues.forEach(dialogue => {
    dialogue.entries.forEach((entry, index) => visit(`dialogue ${dialogue.character}.entries[${index}].when`, entry.when))
    Object.values(dialogue.nodes).forEach(node => {
      node.choices?.forEach((choice, index) => visit(`dialogue ${dialogue.character}.${node.id}.choices[${index}].when`, choice.when))
    })
  })
}

function effectsIn(dialogues: Dialogue[]): Effect[] {
  return dialogues.flatMap(dialogue => Object.values(dialogue.nodes).flatMap(node => [
    ...(node.effects ?? []),
    ...(node.choices ?? []).flatMap(choice => choice.effects ?? []),
  ]))
}

function collectConditions(file: CaseFile, dialogues: Dialogue[]): { where: string; condition: Condition }[] {
  const conditions: { where: string; condition: Condition }[] = []
  eachCondition(file, dialogues, (where, condition) => {
    if (condition) conditions.push({ where, condition })
  })
  return conditions
}

for (const file of CASES) {
  const dialogues = Object.values(DIALOGUES_BY_CASE[file.id] ?? {}) as Dialogue[]
  const evidenceIds = new Set(file.evidence.map(item => item.id))
  const deductionIds = new Set(file.deductions.map(item => item.id))

  describe(`${file.id} case data integrity`, () => {
    it('has unique evidence, deduction, objective, and hotspot IDs', () => {
      expect(duplicateValues(file.evidence.map(item => item.id)), 'duplicate evidence IDs').toEqual([])
      expect(duplicateValues(file.deductions.map(item => item.id)), 'duplicate deduction IDs').toEqual([])
      expect(duplicateValues(file.objectives.map(item => item.id)), 'duplicate objective IDs').toEqual([])
      expect(duplicateValues(file.hotspots.map(item => item.id)), 'duplicate hotspot IDs').toEqual([])
    })

    it('uses valid evidence, deduction, and producible flag references', () => {
      const errors: string[] = []
      const availableFlags = new Set([...SYSTEM_FLAGS, `${file.id}_solved`])
      const allEffects = [
        ...file.hotspots.flatMap(hotspot => hotspot.effects ?? []),
        ...effectsIn(dialogues),
      ]
      // This flag is emitted by GameSession.talk(), outside the dialogue data itself.
      for (const dialogue of dialogues) availableFlags.add(`met_${dialogue.character}`)
      for (const effect of allEffects) {
        if (effect.type === 'flag' || effect.type === 'unflag') availableFlags.add(effect.id)
        if (effect.type === 'evidence' && !evidenceIds.has(effect.id)) {
          errors.push(`effect references unknown evidence ${effect.id}`)
        }
      }
      for (const deduction of file.deductions) {
        for (const flag of deduction.sets ?? []) availableFlags.add(flag)
        for (const [index, pair] of deduction.pairs.entries()) {
          if (pair.length !== 2 || pair[0] === pair[1]) errors.push(`${deduction.id}.pairs[${index}] is not a distinct evidence pair`)
          for (const evidenceId of pair) {
            if (!evidenceIds.has(evidenceId)) errors.push(`${deduction.id}.pairs[${index}] references unknown evidence ${evidenceId}`)
          }
        }
      }
      for (const evidence of file.evidence) {
        evidence.question?.answeredWhen.forEach((condition, index) => {
          for (const id of condition.evidence ?? []) if (!evidenceIds.has(id)) errors.push(`${evidence.id}.question[${index}] references unknown evidence ${id}`)
          for (const id of condition.deductions ?? []) if (!deductionIds.has(id)) errors.push(`${evidence.id}.question[${index}] references unknown deduction ${id}`)
          for (const id of condition.flags ?? []) if (!availableFlags.has(id)) errors.push(`${evidence.id}.question[${index}] references unproducible flag ${id}`)
          for (const id of condition.notFlags ?? []) if (!availableFlags.has(id)) errors.push(`${evidence.id}.question[${index}] references unproducible flag ${id}`)
        })
      }
      for (const { where, condition } of collectConditions(file, dialogues)) {
        for (const id of [...(condition.evidence ?? []), ...(condition.notEvidence ?? [])]) {
          if (!evidenceIds.has(id)) errors.push(`${where} references unknown evidence ${id}`)
        }
        for (const id of condition.deductions ?? []) {
          if (!deductionIds.has(id)) errors.push(`${where} references unknown deduction ${id}`)
        }
        for (const id of [...(condition.flags ?? []), ...(condition.notFlags ?? [])]) {
          if (!availableFlags.has(id)) errors.push(`${where} references unproducible flag ${id}`)
        }
      }
      for (const dialogue of dialogues) {
        for (const node of Object.values(dialogue.nodes)) {
          for (const choice of node.choices ?? []) {
            if (choice.present && !evidenceIds.has(choice.present)) {
              errors.push(`dialogue ${dialogue.character}.${node.id} presents unknown evidence ${choice.present}`)
            }
          }
        }
      }
      expect(errors, errors.join('\n')).toEqual([])
    })

    it('has complete dialogue node links and valid speakers/content references', () => {
      const errors: string[] = []
      for (const [characterKey, dialogue] of Object.entries(DIALOGUES_BY_CASE[file.id] ?? {})) {
        if (!dialogue) continue
        if (!CHARACTERS[dialogue.character]) errors.push(`${characterKey} uses unknown character ${dialogue.character}`)
        if (characterKey !== dialogue.character) errors.push(`${characterKey} dialogue declares character ${dialogue.character}`)
        for (const entry of dialogue.entries) {
          if (!dialogue.nodes[entry.node]) errors.push(`${dialogue.character} entry points to missing node ${entry.node}`)
        }
        for (const [nodeKey, node] of Object.entries(dialogue.nodes)) {
          if (node.id !== nodeKey) errors.push(`${dialogue.character} node key ${nodeKey} disagrees with id ${node.id}`)
          if (node.next && !dialogue.nodes[node.next]) errors.push(`${dialogue.character}.${nodeKey} points to missing next node ${node.next}`)
          for (const line of node.lines) {
            if (line.who !== 'player' && line.who !== 'narrator' && !CHARACTERS[line.who]) {
              errors.push(`${dialogue.character}.${nodeKey} has unknown speaker ${line.who}`)
            }
          }
          for (const choice of node.choices ?? []) {
            if (!dialogue.nodes[choice.next]) errors.push(`${dialogue.character}.${nodeKey} choice points to missing node ${choice.next}`)
          }
        }
      }
      expect(errors, errors.join('\n')).toEqual([])
    })

    it('gives every finale-required deduction at least one real, tieable evidence pair', () => {
      const missing: string[] = []
      for (const requiredId of file.finale.requires.deductions ?? []) {
        const deduction = file.deductions.find(item => item.id === requiredId)
        if (!deduction) {
          missing.push(`${requiredId}: no deduction record`)
          continue
        }
        const pair = deduction.pairs.find(([a, b]) => a !== b && evidenceIds.has(a) && evidenceIds.has(b))
        if (!pair) missing.push(`${requiredId}: no distinct pair from this case's evidence`)
      }
      expect(missing, missing.join('\n')).toEqual([])
    })

    it('can reach the finale and complete its objectives in story mode', () => {
      const state = reachableStoryState(file, dialogues)
      const canReachFinale = conditionHolds(file.finale.requires, state)
      expect(canReachFinale, `${file.id}: finale.requires is not reachable`).toBe(true)

      // GameSession.accuse() emits both flags after a successful final accusation.
      if (canReachFinale) {
        state.flags.add('case_solved')
        state.flags.add(`${file.id}_solved`)
      }

      const unreachableObjectives = file.objectives
        .filter(objective => !conditionHolds(objective.doneWhen, state))
        .map(objective => {
          const condition = objective.doneWhen
          const missing = [
            ...(condition.evidence ?? []).filter(id => !state.evidence.has(id)).map(id => `evidence:${id}`),
            ...(condition.deductions ?? []).filter(id => !state.deductions.has(id)).map(id => `deduction:${id}`),
            ...(condition.flags ?? []).filter(id => !state.flags.has(id)).map(id => `flag:${id}`),
          ]
          return `${objective.id} (${missing.join(', ') || 'condition not satisfied'})`
        })
      expect(unreachableObjectives, `${file.id}: unreachable objectives: ${unreachableObjectives.join('; ')}`).toEqual([])
    })

    it('can collect a tieable pair for every deduction required by the finale', () => {
      const state = reachableStoryState(file, dialogues)
      const unreachable = (file.finale.requires.deductions ?? []).filter(id => {
        const deduction = file.deductions.find(item => item.id === id)
        return !deduction?.pairs.some(([a, b]) => a !== b && state.evidence.has(a) && state.evidence.has(b))
      })
      expect(unreachable, `${file.id}: required deductions lack a reachable evidence pair: ${unreachable.join(', ')}`).toEqual([])
    })
  })
}
