/** The notebook accent follows the main Session's scenario: research sage, campaign mist, paper coral, general lilac. */

import { describe, expect, it } from 'vitest'
import { scenarioOf, type NotebookScenario } from '../src/client/model.ts'
import {
  followScenario,
  NOTEBOOK_HUE_TOKENS,
  NOTEBOOK_THEME_TOKENS,
  scenarioTokens,
  type ScenarioObservable,
  type ScenarioSession,
} from '../src/client/theme.ts'
import { STAGES, type LoopRound, type LoopStage, type StageId } from '../src/shared/campaign-types.ts'
import type { PaperRun, ResearchRun, ResearchView } from '../src/shared/schema.ts'

const stages = Object.fromEntries(STAGES.map((id): [StageId, LoopStage] => [id, { id, status: 'pending', members: [] }])) as Record<StageId, LoopStage>

function round(status: LoopRound['status'], startedAt: number): LoopRound {
  return { id: `round-${startedAt}`, status, startedAt, anchor: { kind: 'workflow', id: `run:${startedAt}` }, suppressedAnchors: [], stages }
}

function research(status: ResearchRun['status'], startedAt: number): ResearchRun {
  return { runId: `wf-${startedAt}`, status, startedAt, rounds: [], notes: [] }
}

function paper(status: PaperRun['status'], startedAt: number): PaperRun {
  return { runId: `wf-p-${startedAt}`, status, startedAt, sections: [], items: [], audits: [], revisions: 0, open: [], members: [], notes: [] }
}

function view(parts: { runs?: ResearchRun[]; rounds?: LoopRound[]; papers?: PaperRun[] }): ResearchView {
  return { v: 10, runs: parts.runs ?? [], papers: parts.papers ?? [], campaign: { rounds: parts.rounds ?? [] }, agentPreset: 'research', skillLoaded: true }
}

/** A settable observable that counts its listeners. */
function observable<T>(initial: T): ScenarioObservable<T> & { set: (value: T) => void; readonly listeners: Set<() => void> } {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    listeners,
    getSnapshot: () => value,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set: (next) => {
      value = next
      for (const listener of [...listeners]) listener()
    },
  }
}

describe('notebook scenario', () => {
  it('is the kind of the latest running entry, else of the latest entry, else general', () => {
    expect(scenarioOf(view({}))).toBe('general')
    expect(scenarioOf(view({ runs: [research('completed', 1)] }))).toBe('research')
    expect(scenarioOf(view({ rounds: [round('completed', 1)], papers: [paper('completed', 2)] }))).toBe('paper')
    // A campaign still running outranks a paper draft started after it.
    expect(scenarioOf(view({ rounds: [round('running', 1)], papers: [paper('completed', 2)] }))).toBe('campaign')
  })

  it('colors every accent token with the scenario hue and keeps states apart from the hues', () => {
    const hues: Record<NotebookScenario, string> = {
      research: NOTEBOOK_HUE_TOKENS.sage,
      campaign: NOTEBOOK_HUE_TOKENS.mist,
      paper: NOTEBOOK_HUE_TOKENS.coral,
      general: NOTEBOOK_HUE_TOKENS.lilac,
    }
    for (const [scenario, hue] of Object.entries(hues) as [NotebookScenario, string][]) {
      const accent = scenarioTokens(scenario)
      expect(accent['--dsw-alias-brand-primary']).toEqual(NOTEBOOK_THEME_TOKENS[hue])
      expect(accent['--dsw-alias-button-info-fill']).toEqual(NOTEBOOK_THEME_TOKENS[hue])
    }
    expect(scenarioTokens('campaign')['--dsw-alias-brand-primary']).toEqual({ light: '#58707d', dark: '#a6bac5' })
    expect(scenarioTokens('paper')['--dsw-alias-brand-primary']).toEqual({ light: '#ae5233', dark: '#d77657' })
    expect(NOTEBOOK_THEME_TOKENS['--dsw-alias-brand-primary']).toBeUndefined()
    const success = NOTEBOOK_THEME_TOKENS['--dsw-alias-state-success-primary']
    expect(Object.values(hues).map(hue => NOTEBOOK_THEME_TOKENS[hue])).not.toContainEqual(success)
  })

  it('follows the main Session, its parent for a subagent child, and stops on dispose', () => {
    const main = observable<string | undefined>(undefined)
    const parent: ScenarioSession & { projection: ReturnType<typeof observable<unknown>> } = {
      snapshot: observable({ blank: false }),
      projection: observable<unknown>(undefined),
    }
    const blank = { snapshot: observable({ blank: true }), projection: observable<unknown>(undefined) }
    const sessions: Record<string, ScenarioSession | undefined> = { parent, child: parent, blank, orphan: undefined }
    const shown: NotebookScenario[] = []
    const stop = followScenario({ main, followed: id => sessions[id] }, (scenario) => { shown.push(scenario) })
    expect(shown).toEqual(['general'])

    main.set('parent')
    // No projection snapshot yet: the scenario on screen stays.
    expect(shown).toEqual(['general'])
    parent.projection.set(view({ rounds: [round('running', 1)] }))
    expect(shown).toEqual(['general', 'campaign'])
    main.set('child')
    expect(shown.at(-1)).toBe('campaign')
    main.set('orphan')
    expect(shown.at(-1)).toBe('campaign')
    main.set('blank')
    expect(shown.at(-1)).toBe('general')

    stop()
    expect(main.listeners.size + parent.projection.listeners.size + blank.snapshot.listeners.size).toBe(0)
  })
})
