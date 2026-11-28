import type { Session } from './session'

export type ReturnSummary = {
  caseTitle: string
  discoveries: string[]
  people: string[]
  next?: string
}

/** Read-only recap. Every item is checked against the active case state before it is named. */
export function buildReturnSummary(session: Session): ReturnSummary {
  const file = session.caseFile
  const knownEvidence = new Map(file.evidence.map(item => [item.id, item]))
  const knownDeductions = new Map(file.deductions.map(item => [item.id, item]))
  const latest = new Map(session.state.caseLog.map(item => [`${item.kind}:${item.id}`, item.at]))
  const discoveries = [
    ...[...session.state.evidence].flatMap(([id, at]) => {
      const evidence = knownEvidence.get(id)
      return evidence ? [{ at: latest.get(`evidence:${id}`) ?? at, text: `دليل اكتشفته: ${evidence.title}` }] : []
    }),
    ...[...session.state.deductions].flatMap(id => {
      const deduction = knownDeductions.get(id)
      return deduction ? [{ at: latest.get(`deduction:${id}`) ?? 0, text: `استنتاج وصلت له: ${deduction.title}` }] : []
    }),
  ].sort((a, b) => b.at - a.at).slice(0, 4).map(item => item.text)
  const people = session.knownCharacters()
    .filter(person => session.state.flags.has(`met_${person.id}`))
    .map(person => person.name)
  const objective = session.engine.currentObjective()
  return {
    caseTitle: file.title,
    discoveries,
    people,
    next: objective ? session.fill(objective.title) : undefined,
  }
}
