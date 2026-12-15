// @vitest-environment jsdom
/**
 * Experiments and outline review cards send the decision as the card shows it and take the assistant's suggestions;
 * chat cards and the inbox show the reviews research runs and papers wait on; the guidance section adopts, dismisses,
 * writes, and retires standing guidance.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, within, type BoundFunctions, type queries } from '@testing-library/react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { CardBody } from '../src/client/ResearchLoopCard.tsx'
import { GuidanceSection, type SessionGuidanceActions } from '../src/client/GuidanceSection.tsx'
import { PaperCardBody } from '../src/client/PaperSection.tsx'
import { ReviewPanel, reviewDraftStore, type ReviewActions } from '../src/client/ReviewPanel.tsx'
import { waitingReviews } from '../src/client/ReviewInbox.tsx'
import type { LoopReview, LoopSuggestion } from '../src/shared/campaign-types.ts'
import type { PaperRun, ResearchRun, ResearchView } from '../src/shared/schema.ts'
import type { GuidanceChange, GuidanceResult } from '../src/types.ts'
import { t } from './campaign-render.client.ts'

afterEach(cleanup)

const SESSION = 's-1' as SessionId

function actionsSpy() {
  const drafts = reviewDraftStore()
  return {
    decide: vi.fn<ReviewActions['decide']>(async () => ({ status: 'recorded' })),
    ask: vi.fn<ReviewActions['ask']>(async () => ({ status: 'sent' })),
    draft: (reviewId: string) => drafts.draft(SESSION, reviewId),
    forget: vi.fn<ReviewActions['forget']>((reviewId) => { drafts.forget(SESSION, reviewId) }),
  }
}

const experiments: LoopReview = {
  reviewId: 'rv-e',
  gate: 'experiments',
  status: 'open',
  experiments: {
    roundId: 'rd-1',
    number: 1,
    summary: 'Two experiments on warmup',
    needsHuman: 'confirm the GPU budget',
    items: [
      { key: 'e1', title: 'Warmup widens the range', question: 'Does warmup help?', hypothesis: 'The range grows', role: 'confirmatory' },
      { key: 'e2', title: 'Seed spread', role: 'exploratory' },
    ],
  },
}

const outline: LoopReview = {
  reviewId: 'rv-o',
  gate: 'outline',
  status: 'open',
  outline: {
    title: 'Warmup and range',
    thesis: 'Warmup widens the range.',
    summary: 'Seven sections and one figure',
    items: [{ key: 'curve', kind: 'figure', title: 'Range by warmup', section: 'results' }],
  },
}

type View = ReturnType<typeof render>
type Scope = BoundFunctions<typeof queries>

function item(view: View, key: string): Scope {
  const row = view.getByText(key).closest('li')
  if (row === null) throw new Error(`no item ${key}`)
  return within(row)
}

function addForm(view: View, summary: string): Scope {
  const details = view.getByText(summary).closest('details')
  if (details === null) throw new Error(`no form ${summary}`)
  return within(details)
}

function button(view: View, name: string): HTMLButtonElement {
  return view.getByRole('button', { name }) as HTMLButtonElement
}

describe('experiments review', () => {
  it('explains the plan and sends verdicts, edits, added experiments, and the note for the round', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={experiments} actions={actions} t={t} />)
    expect(view.getByText('Two experiments on warmup')).toBeTruthy()
    expect(view.getByText('The plan asks you: confirm the GPU budget')).toBeTruthy()
    expect(view.getByText('2 to run')).toBeTruthy()

    const first = item(view, 'e1')
    fireEvent.click(first.getByRole('button', { name: 'Edit' }))
    fireEvent.change(first.getByLabelText('Title'), { target: { value: 'Warmup only' } })
    fireEvent.change(first.getByLabelText('Role'), { target: { value: 'exploratory' } })
    fireEvent.click(first.getByRole('button', { name: 'Done' }))
    expect(first.getByText('Edited')).toBeTruthy()
    fireEvent.click(item(view, 'e2').getByRole('radio', { name: 'Reject' }))

    const add = addForm(view, 'Add your own experiment')
    expect(add.getByRole<HTMLButtonElement>('button', { name: 'Add' }).disabled).toBe(true)
    fireEvent.change(add.getByLabelText('Title'), { target: { value: 'Longer warmup' } })
    fireEvent.change(add.getByLabelText('Question'), { target: { value: 'Does twice the warmup help?' } })
    fireEvent.click(add.getByRole('button', { name: 'Add' }))
    expect(view.getByText('Longer warmup')).toBeTruthy()
    expect(view.getByText('2 to run')).toBeTruthy()
    fireEvent.change(view.getByLabelText('Note for this round\'s agents (optional)'), { target: { value: 'reuse the e1 baseline' } })

    await act(async () => { fireEvent.click(button(view, 'Approve and run')) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-e', {
      gate: 'experiments',
      action: 'approve',
      items: [{ key: 'e1', status: 'approved', edits: { title: 'Warmup only', role: 'exploratory' } }, { key: 'e2', status: 'rejected' }],
      added: [{ title: 'Longer warmup', role: 'exploratory', question: 'Does twice the warmup help?' }],
      hint: 'reuse the e1 baseline',
    })
  })

  it('runs nothing without an approved or added experiment, and stops the loop', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={experiments} actions={actions} t={t} />)
    fireEvent.click(item(view, 'e1').getByRole('radio', { name: 'Reject' }))
    fireEvent.click(item(view, 'e2').getByRole('radio', { name: 'Reject' }))
    expect(view.getByText('0 to run')).toBeTruthy()
    expect(button(view, 'Approve and run').disabled).toBe(true)
    await act(async () => { fireEvent.click(button(view, 'Stop the loop')) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-e', { gate: 'experiments', action: 'stop' })
  })

  it('asks with the draft only once the user changed something', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={experiments} actions={actions} t={t} />)
    fireEvent.change(view.getByLabelText('Ask the assistant'), { target: { value: 'Is e2 needed?' } })
    await act(async () => { fireEvent.click(button(view, 'Ask')) })
    expect(actions.ask).toHaveBeenLastCalledWith('rv-e', 'Is e2 needed?', undefined)
    fireEvent.click(item(view, 'e2').getByRole('radio', { name: 'Reject' }))
    fireEvent.change(view.getByLabelText('Ask the assistant'), { target: { value: 'And now?' } })
    await act(async () => { fireEvent.click(button(view, 'Ask')) })
    expect(actions.ask).toHaveBeenLastCalledWith('rv-e', 'And now?', {
      gate: 'experiments', action: 'approve', items: [{ key: 'e1', status: 'approved' }, { key: 'e2', status: 'rejected' }],
    })
  })

  const suggestion: LoopSuggestion = {
    suggestionId: 'sg-e',
    at: 1,
    note: 'e2 repeats e1',
    items: [{ key: 'e2', status: 'rejected' }, { key: 'e1', title: 'Warmup only', role: 'exploratory' }],
    addedExperiments: [{ title: 'Longer warmup', question: 'Does twice the warmup help?', role: 'confirmatory' }],
    hint: 'reuse the e1 baseline',
  }

  it('shows each suggested change and accepts them all at once', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={{ ...experiments, suggestion }} actions={actions} t={t} />)
    expect(view.getByText('e2 repeats e1')).toBeTruthy()
    expect(item(view, 'e2').getByText('Mark as: Reject')).toBeTruthy()
    expect(item(view, 'e1').getByText('Warmup only')).toBeTruthy()
    expect(view.getByText('Suggested addition')).toBeTruthy()
    fireEvent.click(button(view, 'Accept all'))
    expect(view.queryByText('Mark as: Reject')).toBeNull()
    expect(view.queryByRole('button', { name: 'Use this note' })).toBeNull()
    await act(async () => { fireEvent.click(button(view, 'Approve and run')) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-e', {
      gate: 'experiments',
      action: 'approve',
      items: [{ key: 'e1', status: 'approved', edits: { title: 'Warmup only', role: 'exploratory' } }, { key: 'e2', status: 'rejected' }],
      added: [{ title: 'Longer warmup', role: 'confirmatory', question: 'Does twice the warmup help?' }],
      hint: 'reuse the e1 baseline',
    })
  })

  it('takes one suggested change at a time and keeps the user\'s own', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={{ ...experiments, suggestion }} actions={actions} t={t} />)
    fireEvent.click(item(view, 'e2').getByRole('button', { name: 'Keep mine' }))
    expect(view.queryByText('Mark as: Reject')).toBeNull()
    fireEvent.click(item(view, 'e1').getByRole('button', { name: 'Accept' }))
    fireEvent.click(button(view, 'Use this note'))
    expect((view.getByLabelText('Note for this round\'s agents (optional)') as HTMLTextAreaElement).value).toBe('reuse the e1 baseline')
    await act(async () => { fireEvent.click(button(view, 'Approve and run')) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-e', {
      gate: 'experiments',
      action: 'approve',
      items: [{ key: 'e1', status: 'approved', edits: { title: 'Warmup only', role: 'exploratory' } }, { key: 'e2', status: 'approved' }],
      hint: 'reuse the e1 baseline',
    })
  })

  it('collapses a decided review to the loop it stops', () => {
    const view = render(<ReviewPanel review={{ ...experiments, status: 'decided', action: 'stop' }} actions={actionsSpy()} t={t} />)
    expect(view.getByText('Decision recorded: stop the loop. Waiting for the agent to resume.')).toBeTruthy()
  })
})

describe('outline review', () => {
  it('sends a changed title, dropped and added figures and tables, and the note for the writers', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={outline} actions={actions} t={t} />)
    expect(view.getByText('Seven sections and one figure')).toBeTruthy()
    expect(view.getByText('1 figures and tables')).toBeTruthy()
    fireEvent.change(view.getByLabelText('Paper title'), { target: { value: 'Warmup widens the range' } })
    fireEvent.click(item(view, 'curve').getByRole('radio', { name: 'Drop' }))

    const add = addForm(view, 'Add a figure or table')
    fireEvent.change(add.getByLabelText('Kind'), { target: { value: 'table' } })
    fireEvent.change(add.getByLabelText('Title'), { target: { value: 'Rates' } })
    fireEvent.change(add.getByLabelText('Section'), { target: { value: 'discussion' } })
    fireEvent.click(add.getByRole('button', { name: 'Add' }))
    expect(view.getByText('Table · Discussion')).toBeTruthy()
    fireEvent.change(view.getByLabelText('Note for the writers (optional)'), { target: { value: 'cite e1' } })

    await act(async () => { fireEvent.click(button(view, 'Approve and write')) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-o', {
      gate: 'outline',
      action: 'approve',
      title: 'Warmup widens the range',
      items: [{ key: 'curve', status: 'rejected' }],
      added: [{ kind: 'table', title: 'Rates', section: 'discussion' }],
      hint: 'cite e1',
    })
  })

  it('needs a title, writes as outlined, and stops the paper', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={outline} actions={actions} t={t} />)
    fireEvent.change(view.getByLabelText('Paper title'), { target: { value: ' ' } })
    expect(button(view, 'Approve and write').disabled).toBe(true)
    fireEvent.change(view.getByLabelText('Paper title'), { target: { value: 'Warmup and range' } })
    await act(async () => { fireEvent.click(button(view, 'Approve and write')) })
    expect(actions.decide).toHaveBeenLastCalledWith('rv-o', { gate: 'outline', action: 'approve', items: [{ key: 'curve', status: 'approved' }] })
    cleanup()
    const stopping = actionsSpy()
    const again = render(<ReviewPanel review={outline} actions={stopping} t={t} />)
    await act(async () => { fireEvent.click(button(again, 'Stop the paper')) })
    expect(stopping.decide).toHaveBeenCalledExactlyOnceWith('rv-o', { gate: 'outline', action: 'stop' })
  })

  it('shows a suggested title and section and accepts them all at once', async () => {
    const actions = actionsSpy()
    const suggestion: LoopSuggestion = {
      suggestionId: 'sg-o',
      at: 1,
      items: [{ key: 'curve', status: 'approved', section: 'discussion' }],
      addedOutlineItems: [{ kind: 'table', title: 'Rates', section: 'results' }],
      outline: { title: 'Warmup widens the range' },
      hint: 'cite e1',
    }
    const view = render(<ReviewPanel review={{ ...outline, suggestion }} actions={actions} t={t} />)
    expect(view.getByText('Warmup widens the range')).toBeTruthy()
    expect(item(view, 'curve').getByText('Discussion')).toBeTruthy()
    fireEvent.click(button(view, 'Accept all'))
    expect((view.getByLabelText('Paper title') as HTMLInputElement).value).toBe('Warmup widens the range')
    await act(async () => { fireEvent.click(button(view, 'Approve and write')) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-o', {
      gate: 'outline',
      action: 'approve',
      title: 'Warmup widens the range',
      items: [{ key: 'curve', status: 'approved', edits: { section: 'discussion' } }],
      added: [{ kind: 'table', title: 'Rates', section: 'results' }],
      hint: 'cite e1',
    })
  })

  it('collapses a resumed review to the paper it stopped', () => {
    const view = render(<ReviewPanel review={{ ...outline, status: 'resumed', action: 'stop' }} actions={actionsSpy()} t={t} />)
    expect(view.getByText('Decision recorded: stop the paper. Paper writing resumed.')).toBeTruthy()
  })
})

const researchRun: ResearchRun = { runId: 'wf-1', status: 'completed', startedAt: 1_000, workspace: '/ws', rounds: [], notes: [], gateReview: experiments }

const paperRun: PaperRun = {
  runId: 'wf-p',
  status: 'completed',
  startedAt: 2_000,
  workspace: '/ws',
  title: 'Warmup and range',
  sections: [],
  items: [],
  audits: [],
  revisions: 0,
  open: [],
  members: [],
  notes: [],
  gateReview: outline,
}

const view: ResearchView = { v: 10, runs: [researchRun], papers: [paperRun], campaign: { rounds: [] }, agentPreset: 'research', skillLoaded: true }

describe('chat cards and inbox', () => {
  it('shows the review a research run or paper waits on in its chat card', async () => {
    const actions = actionsSpy()
    const loop = render(<CardBody view={view} runId="wf-1" openNotebook={vi.fn()} reviewActions={actions} t={t} />)
    expect(loop.getByRole('region', { name: 'Review this round\'s plan' })).toBeTruthy()
    expect(loop.getByRole('img', { name: 'Awaiting your review' })).toBeTruthy()
    await act(async () => { fireEvent.click(button(loop, 'Approve and run')) })
    expect(actions.decide).toHaveBeenCalledOnce()
    cleanup()
    const paper = render(<PaperCardBody view={view} runId="wf-p" openNotebook={vi.fn()} t={t} />)
    expect(paper.getByRole('region', { name: 'Review the paper outline' })).toBeTruthy()
    expect(paper.getByRole('img', { name: 'Awaiting your review' })).toBeTruthy()
    expect(button(paper, 'Approve and write').disabled).toBe(true)
  })

  it('shows a run as done once its review is decided', () => {
    const decided: ResearchView = { ...view, runs: [{ ...researchRun, gateReview: { ...experiments, status: 'decided', action: 'approve' } }] }
    const loop = render(<CardBody view={decided} runId="wf-1" openNotebook={vi.fn()} t={t} />)
    expect(loop.getByRole('img', { name: 'Done' })).toBeTruthy()
    expect(loop.queryByText('Awaiting your review')).toBeNull()
  })

  it('lists the open reviews of research runs and papers', () => {
    const here = 's-1' as SessionId
    const decided = { ...view, papers: [{ ...paperRun, gateReview: { ...outline, status: 'decided' as const, action: 'approve' as const } }] }
    const state: SessionListState = {
      ids: [here, 's-2' as SessionId],
      byId: {},
      phase: 'ready',
      projectionsBySession: {
        [here]: { values: { scienceResearchLoop: view }, state: 'ready', error: null },
        ['s-2' as SessionId]: { values: { scienceResearchLoop: decided }, state: 'ready', error: null },
      },
    }
    expect(waitingReviews(state).map(entry => [entry.sessionId, entry.reviewId, entry.gate]))
      .toEqual([[here, 'rv-e', 'experiments'], [here, 'rv-o', 'outline'], ['s-2', 'rv-e', 'experiments']])
  })
})

const proposed: GuidanceResult = {
  status: 'ok',
  guidance: [
    { guidanceId: 'g-1', text: 'Prefer confirmatory experiments', scope: 'research', fromReviews: ['rv-a', 'rv-b'] },
    { guidanceId: 'g-0', text: 'Old rule', scope: 'all', fromReviews: [], retiredAt: '2026-11-20T00:00:00Z' },
  ],
  patterns: [{
    patternId: 'pt-2',
    scope: 'campaign',
    text: 'Reject rounds of only exploratory experiments',
    summary: 'You rejected 3 exploratory experiments',
    count: 3,
    reviews: ['rv-c', 'rv-d', 'rv-e'],
    examples: ['e2: seed spread', 'old → new'],
  }],
}

function guidanceSpy(...results: GuidanceResult[]) {
  const queue = [...results]
  return vi.fn<SessionGuidanceActions>(async () => queue.shift() ?? proposed)
}

function region(view: View): Scope {
  return within(view.getByRole('region', { name: 'Standing guidance' }))
}

describe('standing guidance', () => {
  it('lists proposals, active entries, and retired ones', async () => {
    const actions = guidanceSpy()
    const view = render(<GuidanceSection actions={actions} sessionId={SESSION} revision={0} t={t} />)
    expect(view.getByText('Reading guidance…')).toBeTruthy()
    const section = await vi.waitFor(() => region(view))
    await vi.waitFor(() => section.getByText('You rejected 3 exploratory experiments'))
    expect(section.getByText('For example: e2: seed spread · old → new')).toBeTruthy()
    expect(section.getByText('Prefer confirmatory experiments')).toBeTruthy()
    expect(section.getByText('from 2 reviews')).toBeTruthy()
    expect(section.getByText('Retired (1)')).toBeTruthy()
    expect(actions).toHaveBeenCalledExactlyOnceWith(SESSION, undefined)
  })

  it('adopts a reworded proposal with another scope, then dismisses and retires', async () => {
    const actions = guidanceSpy()
    const view = render(<GuidanceSection actions={actions} sessionId={SESSION} revision={0} t={t} />)
    await vi.waitFor(() => view.getByText('You rejected 3 exploratory experiments'))
    const pattern = item(view, 'You rejected 3 exploratory experiments')
    fireEvent.change(pattern.getByLabelText('Guidance'), { target: { value: 'Reject exploratory-only rounds' } })
    fireEvent.change(pattern.getByLabelText('Applies to'), { target: { value: 'research' } })
    await act(async () => { fireEvent.click(pattern.getByRole('button', { name: 'Adopt' })) })
    await act(async () => { fireEvent.click(item(view, 'You rejected 3 exploratory experiments').getByRole('button', { name: 'Stop proposing' })) })
    await act(async () => { fireEvent.click(item(view, 'Prefer confirmatory experiments').getByRole('button', { name: 'Retire' })) })
    const changes: (GuidanceChange | undefined)[] = actions.mock.calls.map(([, change]) => change)
    expect(changes).toEqual([
      undefined,
      { action: 'adopt', patternId: 'pt-2', text: 'Reject exploratory-only rounds', scope: 'research' },
      { action: 'dismiss', patternId: 'pt-2' },
      { action: 'retire', guidanceId: 'g-1' },
    ])
  })

  it('writes the user\'s own guidance and keeps the lists when a change is refused', async () => {
    const actions = guidanceSpy(proposed, { status: 'refused', reason: 'invalid', message: 'guidance text is too long' })
    const view = render(<GuidanceSection actions={actions} sessionId={SESSION} revision={0} t={t} />)
    await vi.waitFor(() => view.getByText('Write your own guidance'))
    const own = addForm(view, 'Write your own guidance')
    fireEvent.change(own.getByLabelText('Guidance'), { target: { value: 'Cite the ledger' } })
    fireEvent.change(own.getByLabelText('Applies to'), { target: { value: 'campaign' } })
    await act(async () => { fireEvent.click(own.getByRole('button', { name: 'Adopt' })) })
    expect(actions).toHaveBeenLastCalledWith(SESSION, { action: 'adopt', text: 'Cite the ledger', scope: 'campaign' })
    expect(view.getByRole('alert').textContent).toBe('The change was not accepted.guidance text is too long')
    expect(view.getByText('Prefer confirmatory experiments')).toBeTruthy()
    expect(own.getByLabelText<HTMLTextAreaElement>('Guidance').value).toBe('Cite the ledger')
  })

  it('hides without a workspace and reads again after a refused read or a new decision', async () => {
    const hidden = render(<GuidanceSection actions={guidanceSpy({ status: 'refused', reason: 'no-workspace' })} sessionId={SESSION} revision={0} t={t} />)
    await vi.waitFor(() => { expect(hidden.container.innerHTML).toBe('') })
    cleanup()
    const actions = guidanceSpy({ status: 'refused', reason: 'unavailable', message: 'sagent could not run' })
    const view = render(<GuidanceSection actions={actions} sessionId={SESSION} revision={0} t={t} />)
    await vi.waitFor(() => view.getByText('sagent could not run'))
    await act(async () => { fireEvent.click(button(view, 'Try again')) })
    await vi.waitFor(() => view.getByText('Prefer confirmatory experiments'))
    view.rerender(<GuidanceSection actions={actions} sessionId={SESSION} revision={1} t={t} />)
    await vi.waitFor(() => { expect(actions).toHaveBeenCalledTimes(3) })
  })
})
