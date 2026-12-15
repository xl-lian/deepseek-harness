// @vitest-environment jsdom
/** Review cards send the decision as the card shows it, ask the assistant, show its suggestions, and report the Host's answer in place. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { NotebookContent } from '../src/client/ResearchLoopView.tsx'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ReviewPanel, reviewDraftStore, type ReviewActions, type SessionReviewActions } from '../src/client/ReviewPanel.tsx'
import { STAGES, type LoopReview, type LoopRound, type LoopStage, type StageId } from '../src/shared/campaign-types.ts'
import type { AutonomyResult, ReviewDecisionResult, ReviewQuestionResult } from '../src/types.ts'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { UseSessions } from '@deepseek-ai/dsh-client-ui-session/client'
import { AutonomyControl, cachedAutonomy } from '../src/client/AutonomyControl.tsx'
import { ReviewInbox, waitingReviews } from '../src/client/ReviewInbox.tsx'
import { campaignView, notebookProps, t } from './campaign-render.client.ts'

afterEach(cleanup)

const hypotheses: LoopReview = {
  reviewId: 'rv-1',
  gate: 'hypotheses',
  status: 'open',
  maxCandidates: 2,
  proposals: [
    { key: 'p1', statement: 'log-transform the target', prediction: 'auc rises 0.01', codeSelected: true },
    { key: 'p2', statement: 'drop the id column', codeSelected: false, note: 'over budget' },
  ],
}

const failure: LoopReview = {
  reviewId: 'rv-2',
  gate: 'failure',
  status: 'open',
  failure: { stage: 'hypotheses', reason: 'no-hypotheses', detail: 'every lens returned nothing', retryFrom: ['scout', 'hypotheses'] },
}

const SESSION = 's-1' as SessionId

function actionsSpy(decision: ReviewDecisionResult = { status: 'recorded' }, question: ReviewQuestionResult = { status: 'sent' }) {
  const drafts = reviewDraftStore()
  return {
    decide: vi.fn<ReviewActions['decide']>(async () => decision),
    ask: vi.fn<ReviewActions['ask']>(async () => question),
    draft: (reviewId: string) => drafts.draft(SESSION, reviewId),
    forget: vi.fn<ReviewActions['forget']>((reviewId) => { drafts.forget(SESSION, reviewId) }),
  }
}

function proposal(view: ReturnType<typeof render>, key: string): HTMLElement {
  const item = view.getByText(key).closest('li')
  if (item === null) throw new Error(`no proposal ${key}`)
  return item
}

describe('hypotheses review', () => {
  it('starts from the default picks and sends edits, verdicts, and added hypotheses', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={hypotheses} actions={actions} t={t} />)
    expect(view.getByText('1 of 2 selected')).toBeTruthy()
    expect(within(proposal(view, 'p1')).getByRole('radio', { name: 'Run' }).getAttribute('aria-checked')).toBe('true')
    expect(within(proposal(view, 'p2')).getByRole('radio', { name: 'Later' }).getAttribute('aria-checked')).toBe('true')

    const first = within(proposal(view, 'p1'))
    fireEvent.click(first.getByRole('button', { name: 'Edit' }))
    fireEvent.change(first.getByLabelText('Hypothesis'), { target: { value: 'log1p the target' } })
    fireEvent.click(first.getByRole('button', { name: 'Done' }))
    expect(first.getByText('Edited')).toBeTruthy()
    fireEvent.click(within(proposal(view, 'p2')).getByRole('radio', { name: 'Reject' }))

    fireEvent.click(view.getByText('Add your own hypothesis'))
    const add = within(view.getByText('Add your own hypothesis').closest('details') as HTMLElement)
    fireEvent.change(add.getByLabelText('Hypothesis'), { target: { value: 'target-encode the city' } })
    fireEvent.click(add.getByRole('button', { name: 'Add' }))
    expect(view.getByText('2 of 2 selected')).toBeTruthy()
    fireEvent.change(view.getByLabelText('Note for the record (optional)'), { target: { value: 'p2 leaks the label' } })

    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Approve and run' })) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-1', {
      gate: 'hypotheses',
      action: 'approve',
      items: [{ key: 'p1', status: 'approved', edits: { statement: 'log1p the target' } }, { key: 'p2', status: 'rejected' }],
      added: [{ statement: 'target-encode the city' }],
      note: 'p2 leaks the label',
    })
    expect(view.getByRole('status').textContent).toBe('Recorded: approved. The agent is resuming the round.')
    expect((view.getByRole('button', { name: 'Approve and run' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('disables approval over the round budget and with nothing selected', () => {
    const view = render(<ReviewPanel review={hypotheses} actions={actionsSpy()} t={t} />)
    const approve = view.getByRole('button', { name: 'Approve and run' }) as HTMLButtonElement
    fireEvent.click(within(proposal(view, 'p1')).getByRole('radio', { name: 'Reject' }))
    expect(approve.disabled).toBe(true)
    fireEvent.click(within(proposal(view, 'p1')).getByRole('radio', { name: 'Run' }))
    fireEvent.click(within(proposal(view, 'p2')).getByRole('radio', { name: 'Run' }))
    expect(approve.disabled).toBe(false)
    fireEvent.click(view.getByText('Add your own hypothesis'))
    const add = within(view.getByText('Add your own hypothesis').closest('details') as HTMLElement)
    fireEvent.change(add.getByLabelText('Hypothesis'), { target: { value: 'a third idea' } })
    fireEvent.click(add.getByRole('button', { name: 'Add' }))
    expect(view.getByText('3 of 2 selected').getAttribute('data-over')).toBe('true')
    expect(approve.disabled).toBe(true)
  })

  it('shows why the Host refused and lets the user try again', async () => {
    const actions = actionsSpy({ status: 'refused', reason: 'invalid', message: 'proposal p9 is unknown' })
    const view = render(<ReviewPanel review={hypotheses} actions={actions} t={t} />)
    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Stop campaign' })) })
    expect(actions.decide).toHaveBeenCalledWith('rv-1', { gate: 'hypotheses', action: 'stop' })
    expect(view.getByRole('alert').textContent).toBe('The decision was not accepted.proposal p9 is unknown')
    expect((view.getByRole('button', { name: 'Stop campaign' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it.each([
    { reason: 'expired' as const, text: 'This review expired because its round already ended in the workspace.' },
    { reason: 'not-open' as const, text: 'This review was already decided.' },
  ])('locks the card and drops its draft when the workspace refuses the review as $reason', async ({ reason, text }) => {
    const message = `review rv-1 is ${reason}`
    const actions = actionsSpy({ status: 'refused', reason, message })
    const view = render(<ReviewPanel review={hypotheses} actions={actions} t={t} />)
    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Stop campaign' })) })
    expect(view.getByRole('alert').textContent).toBe(`${text}${message}`)
    expect((view.getByRole('button', { name: 'Stop campaign' }) as HTMLButtonElement).disabled).toBe(true)
    expect((view.getByRole('button', { name: 'Approve and run' }) as HTMLButtonElement).disabled).toBe(true)
    expect(actions.forget).toHaveBeenCalledExactlyOnceWith('rv-1')
  })

  it('edits a prediction, removes an added hypothesis, and reports an unreachable Host', async () => {
    const actions = { ...actionsSpy(), decide: vi.fn<ReviewActions['decide']>(async () => { throw new Error('offline') }) }
    const view = render(<ReviewPanel review={hypotheses} actions={actions} t={t} />)
    const first = within(proposal(view, 'p1'))
    fireEvent.click(first.getByRole('button', { name: 'Edit' }))
    fireEvent.change(first.getByLabelText('Falsifiable prediction'), { target: { value: 'auc rises 0.03' } })
    fireEvent.click(view.getByText('Add your own hypothesis'))
    const add = within(view.getByText('Add your own hypothesis').closest('details') as HTMLElement)
    fireEvent.change(add.getByLabelText('Hypothesis'), { target: { value: 'a dropped idea' } })
    fireEvent.click(add.getByRole('button', { name: 'Add' }))
    fireEvent.click(within(view.getByText('a dropped idea').closest('li') as HTMLElement).getByRole('button', { name: 'Remove' }))
    expect(view.queryByText('a dropped idea')).toBeNull()

    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Approve and run' })) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-1', {
      gate: 'hypotheses',
      action: 'approve', items: [{ key: 'p1', status: 'approved', edits: { prediction: 'auc rises 0.03' } }, { key: 'p2', status: 'deferred' }],
    })
    expect(view.getByRole('alert').textContent).toBe('The decision could not be recorded.')
    expect(actions.forget).not.toHaveBeenCalled()
  })
})

describe('failure review', () => {
  it('retries from the chosen stage with the hint', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={failure} actions={actions} t={t} />)
    expect(view.getByText('hypotheses: no-hypotheses')).toBeTruthy()
    expect(view.queryByText('Adjust the retry')).toBeNull()
    expect(view.getByText('every lens returned nothing')).toBeTruthy()
    fireEvent.click(view.getByLabelText('hypotheses'))
    fireEvent.change(view.getByLabelText('What should change (optional)'), { target: { value: 'propose feature crosses' } })
    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Retry' })) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-2', { gate: 'failure', action: 'retry', from: 'hypotheses', hint: 'propose feature crosses' })
  })

  it('skips the round', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={failure} actions={actions} t={t} />)
    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Skip round' })) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-2', { gate: 'failure', action: 'skip' })
  })
})

describe('assistant suggestions', () => {
  const suggested: LoopReview = {
    ...hypotheses,
    suggestion: {
      suggestionId: 'sg-1',
      at: 5,
      note: 'p2 is the cheaper check',
      items: [{ key: 'p1', statement: 'log1p the target' }, { key: 'p2', status: 'approved' }],
      added: [{ statement: 'target-encode the city', prediction: 'auc rises 0.005' }],
    },
  }

  it('shows each suggested change beside the draft until the user accepts or keeps their own', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={{ ...suggested, maxCandidates: 3 }} actions={actions} t={t} />)
    expect(view.getByText('p2 is the cheaper check')).toBeTruthy()
    const first = within(proposal(view, 'p1'))
    expect(first.getByText('log-transform the target', { selector: 'del' })).toBeTruthy()
    expect(first.getByText('log1p the target', { selector: 'ins' })).toBeTruthy()
    fireEvent.click(first.getByRole('button', { name: 'Accept' }))
    expect(first.queryByText('Assistant suggestion')).toBeNull()
    expect(first.getByText('Edited')).toBeTruthy()
    const second = within(proposal(view, 'p2'))
    expect(second.getByText('Mark as: Run')).toBeTruthy()
    fireEvent.click(second.getByRole('button', { name: 'Keep mine' }))
    expect(second.queryByText('Mark as: Run')).toBeNull()
    fireEvent.click(within(view.getByText('Suggested addition').closest('li') as HTMLElement).getByRole('button', { name: 'Add' }))
    expect(view.queryByText('Suggested addition')).toBeNull()

    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Approve and run' })) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-1', {
      gate: 'hypotheses',
      action: 'approve',
      items: [{ key: 'p1', status: 'approved', edits: { statement: 'log1p the target' } }, { key: 'p2', status: 'deferred' }],
      added: [{ statement: 'target-encode the city', prediction: 'auc rises 0.005' }],
    })
  })

  it('accepts every suggested change at once, and a dismissed suggestion stays hidden', () => {
    const view = render(<ReviewPanel review={{ ...suggested, maxCandidates: 3 }} actions={actionsSpy()} t={t} />)
    fireEvent.click(view.getByRole('button', { name: 'Accept all' }))
    expect(view.getByText('3 of 3 selected')).toBeTruthy()
    expect(within(proposal(view, 'p1')).getByText('log1p the target')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: 'Dismiss' }))
    expect(view.queryByText('p2 is the cheaper check')).toBeNull()
    view.rerender(<ReviewPanel review={{ ...suggested, suggestion: { suggestionId: 'sg-2', at: 9, note: 'a newer idea' } }} actions={actionsSpy()} t={t} />)
    expect(view.getByText('a newer idea')).toBeTruthy()
  })

  it('asks about the review with the unsubmitted draft once the user changed anything', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={hypotheses} actions={actions} t={t} />)
    const ask = view.getByRole('button', { name: 'Ask' }) as HTMLButtonElement
    expect(ask.disabled).toBe(true)
    fireEvent.change(view.getByLabelText('Ask the assistant'), { target: { value: 'Is p2 worth it?' } })
    await act(async () => { fireEvent.click(ask) })
    expect(actions.ask).toHaveBeenLastCalledWith('rv-1', 'Is p2 worth it?', undefined)
    expect(view.getByRole('status').textContent).toBe('Sent. The assistant answers in the chat; its suggested changes appear on this card.')
    expect((view.getByLabelText('Ask the assistant') as HTMLTextAreaElement).value).toBe('')

    fireEvent.click(within(proposal(view, 'p2')).getByRole('radio', { name: 'Reject' }))
    fireEvent.change(view.getByLabelText('Ask the assistant'), { target: { value: 'and now?' } })
    await act(async () => { fireEvent.click(ask) })
    expect(actions.ask).toHaveBeenLastCalledWith('rv-1', 'and now?', {
      gate: 'hypotheses',
      action: 'approve', items: [{ key: 'p1', status: 'approved' }, { key: 'p2', status: 'rejected' }],
    })
    view.rerender(<ReviewPanel review={{ ...hypotheses, askedAt: 7 }} actions={actions} t={t} />)
    expect(view.getByRole('status').textContent).toBe('The assistant is answering in the chat…')
  })

  it('diffs a suggested prediction and reports an unreachable Host', async () => {
    const actions = { ...actionsSpy(), ask: vi.fn<ReviewActions['ask']>(async () => { throw new Error('offline') }) }
    const review: LoopReview = { ...hypotheses, suggestion: { suggestionId: 'sg-3', at: 1, items: [{ key: 'p1', prediction: 'auc rises 0.02' }] } }
    const view = render(<ReviewPanel review={review} actions={actions} t={t} />)
    const first = within(proposal(view, 'p1'))
    expect(first.getByText('auc rises 0.01', { selector: 'del' })).toBeTruthy()
    expect(first.getByText('auc rises 0.02', { selector: 'ins' })).toBeTruthy()
    fireEvent.change(view.getByLabelText('Ask the assistant'), { target: { value: 'why?' } })
    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Ask' })) })
    expect(view.getByRole('alert').textContent).toBe('The question could not be sent.')
  })

  it('keeps the unsubmitted draft when the card mounts again and drops it once the decision is recorded', async () => {
    const actions = actionsSpy()
    const review: LoopReview = { ...hypotheses, suggestion: { suggestionId: 'sg-4', at: 1, note: 'try p2', items: [{ key: 'p2', status: 'approved' }] } }
    const first = render(<ReviewPanel review={review} actions={actions} t={t} />)
    fireEvent.click(within(proposal(first, 'p2')).getByRole('radio', { name: 'Reject' }))
    fireEvent.change(first.getByLabelText('Note for the record (optional)'), { target: { value: 'p2 leaks' } })
    fireEvent.click(first.getByRole('button', { name: 'Dismiss' }))
    fireEvent.change(first.getByLabelText('Ask the assistant'), { target: { value: 'half typed' } })
    first.unmount()

    const again = render(<ReviewPanel review={review} actions={actions} t={t} />)
    expect(within(proposal(again, 'p2')).getByRole('radio', { name: 'Reject' }).getAttribute('aria-checked')).toBe('true')
    expect((again.getByLabelText('Note for the record (optional)') as HTMLInputElement).value).toBe('p2 leaks')
    expect(again.queryByText('try p2')).toBeNull()
    expect((again.getByLabelText('Ask the assistant') as HTMLTextAreaElement).value).toBe('half typed')
    await act(async () => { fireEvent.click(again.getByRole('button', { name: 'Approve and run' })) })
    expect(actions.forget).toHaveBeenCalledExactlyOnceWith('rv-1')
    again.unmount()

    const fresh = render(<ReviewPanel review={review} actions={actions} t={t} />)
    expect(within(proposal(fresh, 'p2')).getByRole('radio', { name: 'Later' }).getAttribute('aria-checked')).toBe('true')
    expect(fresh.getByText('try p2')).toBeTruthy()
  })

  it('reports a refused question in place', async () => {
    const actions = actionsSpy(undefined, { status: 'refused', reason: 'busy' })
    const view = render(<ReviewPanel review={hypotheses} actions={actions} t={t} />)
    fireEvent.change(view.getByLabelText('Ask the assistant'), { target: { value: 'why?' } })
    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Ask' })) })
    expect(view.getByRole('alert').textContent).toBe('A decision on this review is being recorded.')
    expect((view.getByLabelText('Ask the assistant') as HTMLTextAreaElement).value).toBe('why?')
  })
})

describe('retry tuning', () => {
  const tunable: LoopReview = {
    reviewId: 'rv-3',
    gate: 'failure',
    status: 'open',
    failure: { stage: 'select', reason: 'registration-failed', retryFrom: ['hypotheses', 'select'], tune: { lenses: ['data', 'model', 'loss'], maxHypotheses: 3 } },
  }

  it('sends only the proposal count and lenses the user changed', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={tunable} actions={actions} t={t} />)
    const retry = view.getByRole('button', { name: 'Retry' }) as HTMLButtonElement
    await act(async () => { fireEvent.click(retry) })
    expect(actions.decide).toHaveBeenLastCalledWith('rv-3', { gate: 'failure', action: 'retry', from: 'hypotheses' })

    view.unmount()
    const tuned = render(<ReviewPanel review={{ ...tunable, reviewId: 'rv-4' }} actions={actions} t={t} />)
    const count = tuned.getByLabelText('Hypotheses to propose')
    const retryTuned = tuned.getByRole('button', { name: 'Retry' }) as HTMLButtonElement
    fireEvent.change(count, { target: { value: '11' } })
    expect(retryTuned.disabled).toBe(true)
    fireEvent.change(count, { target: { value: '5' } })
    fireEvent.click(tuned.getByLabelText('model'))
    fireEvent.click(tuned.getByLabelText('loss'))
    fireEvent.click(tuned.getByLabelText('loss'))
    await act(async () => { fireEvent.click(retryTuned) })
    expect(actions.decide).toHaveBeenLastCalledWith('rv-4', { gate: 'failure', action: 'retry', from: 'hypotheses', overrides: { maxHypotheses: 5, lenses: ['data', 'loss'] } })
  })

  it('leaves lenses out of a retry that does not propose again', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={tunable} actions={actions} t={t} />)
    fireEvent.click(view.getByLabelText('model'))
    fireEvent.click(view.getByLabelText('select'))
    expect((view.getByLabelText('data') as HTMLInputElement).disabled).toBe(true)
    expect(view.getByText('Lenses apply only when hypotheses are proposed again.')).toBeTruthy()
    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Retry' })) })
    expect(actions.decide).toHaveBeenLastCalledWith('rv-3', { gate: 'failure', action: 'retry', from: 'select' })
  })

  it('fills the form from the suggested retry', async () => {
    const actions = actionsSpy()
    const review: LoopReview = {
      ...tunable,
      suggestion: { suggestionId: 'sg-1', at: 1, action: 'retry', from: 'hypotheses', hint: 'propose feature crosses', overrides: { maxHypotheses: 4, lenses: ['data'] } },
    }
    const view = render(<ReviewPanel review={review} actions={actions} t={t} />)
    expect(view.getByText('Retry from hypotheses')).toBeTruthy()
    fireEvent.click(view.getByLabelText('select'))
    fireEvent.click(view.getByRole('button', { name: 'Use this retry' }))
    expect((view.getByLabelText('What should change (optional)') as HTMLTextAreaElement).value).toBe('propose feature crosses')
    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Retry' })) })
    expect(actions.decide).toHaveBeenLastCalledWith('rv-3', {
      gate: 'failure',
      action: 'retry', from: 'hypotheses', hint: 'propose feature crosses', overrides: { maxHypotheses: 4, lenses: ['data'] },
    })
  })

  it('keeps the retry form when the card mounts again', () => {
    const actions = actionsSpy()
    const first = render(<ReviewPanel review={tunable} actions={actions} t={t} />)
    fireEvent.click(first.getByLabelText('select'))
    fireEvent.change(first.getByLabelText('What should change (optional)'), { target: { value: 'register one at a time' } })
    fireEvent.change(first.getByLabelText('Hypotheses to propose'), { target: { value: '2' } })
    fireEvent.click(first.getByLabelText('loss'))
    first.unmount()

    const again = render(<ReviewPanel review={tunable} actions={actions} t={t} />)
    expect((again.getByLabelText('select') as HTMLInputElement).checked).toBe(true)
    expect((again.getByLabelText('What should change (optional)') as HTMLTextAreaElement).value).toBe('register one at a time')
    expect((again.getByLabelText('Hypotheses to propose') as HTMLInputElement).value).toBe('2')
    expect((again.getByLabelText('loss') as HTMLInputElement).checked).toBe(false)
  })

  it('shows a suggested skip without filling the form', () => {
    const view = render(<ReviewPanel review={{ ...tunable, suggestion: { suggestionId: 'sg-2', at: 1, action: 'skip' } }} actions={actionsSpy()} t={t} />)
    expect(view.getByText('Suggested: skip this round')).toBeTruthy()
    expect(view.queryByRole('button', { name: 'Use this retry' })).toBeNull()
  })
})

describe('notebook round', () => {
  const pausedRound: LoopRound = {
    id: 'round-1',
    roundId: 'rd-1',
    status: 'blocked',
    anchor: { kind: 'workflow', id: 'run:run-1' },
    suppressedAnchors: [],
    stages: Object.fromEntries(STAGES.map((id): [StageId, LoopStage] => [id, { id, status: 'pending', members: [] }])) as Record<StageId, LoopStage>,
    review: failure,
  }

  it('shows the review of a paused round and sends decisions for its Session', async () => {
    const reviewActions: SessionReviewActions = {
      decide: vi.fn<SessionReviewActions['decide']>(async () => ({ status: 'recorded' })),
      ask: vi.fn<SessionReviewActions['ask']>(async () => ({ status: 'sent' })),
      ...reviewDraftStore(),
    }
    const view = render(<NotebookContent {...notebookProps(campaignView([pausedRound]))} reviewActions={reviewActions} />)
    expect(view.getByText('every lens returned nothing')).toBeTruthy()
    fireEvent.change(view.getByLabelText('Ask the assistant'), { target: { value: 'why did it fail?' } })
    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Ask' })) })
    expect(reviewActions.ask).toHaveBeenCalledExactlyOnceWith('s-1', 'rv-2', 'why did it fail?', undefined)
    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Stop campaign' })) })
    expect(reviewActions.decide).toHaveBeenCalledExactlyOnceWith('s-1', 'rv-2', { gate: 'failure', action: 'stop' })
  })

  it('disables the actions where decisions cannot be sent', () => {
    const view = render(<NotebookContent {...notebookProps(campaignView([pausedRound]))} />)
    expect(view.getByText('every lens returned nothing')).toBeTruthy()
    expect((view.getByRole('button', { name: 'Stop campaign' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

it('keeps one draft per Session and review until it is forgotten', () => {
  const store = reviewDraftStore()
  const other = 's-2' as SessionId
  store.draft(SESSION, 'rv-1').set('note', 'mine')
  expect(store.draft(SESSION, 'rv-1').get('note')).toBe('mine')
  expect(store.draft(other, 'rv-1').get('note')).toBeUndefined()
  store.forget(SESSION, 'rv-1')
  expect(store.draft(SESSION, 'rv-1').get('note')).toBeUndefined()
})

it('shows an edit in every mounted card of the review at once', () => {
  const actions = actionsSpy()
  const transcript = within(render(<ReviewPanel review={hypotheses} actions={actions} t={t} />).container)
  const notebook = within(render(<ReviewPanel review={hypotheses} actions={actions} t={t} />).container)
  const p2 = (card: typeof notebook): HTMLElement => {
    const item = card.getByText('p2').closest('li')
    if (item === null) throw new Error('no proposal p2')
    return item
  }
  fireEvent.click(within(p2(notebook)).getByRole('radio', { name: 'Reject' }))
  fireEvent.change(notebook.getByLabelText('Note for the record (optional)'), { target: { value: 'p2 leaks' } })
  expect(within(p2(transcript)).getByRole('radio', { name: 'Reject' }).getAttribute('aria-checked')).toBe('true')
  expect(transcript.getByLabelText<HTMLInputElement>('Note for the record (optional)').value).toBe('p2 leaks')
})

it('collapses a decided or resumed review to one line without actions', () => {
  const view = render(<ReviewPanel review={{ ...hypotheses, status: 'resumed', action: 'approve' }} actions={actionsSpy()} t={t} />)
  expect(view.getByText('Decision recorded: approved. The round resumed.')).toBeTruthy()
  expect(view.queryAllByRole('button')).toEqual([])
})

const plan: LoopReview = {
  reviewId: 'rv-p',
  gate: 'plan',
  status: 'open',
  plan: {
    mode: 'full',
    modeReason: 'healthy workspace',
    strategy: 'explore',
    strategyReason: 'two rounds without gain',
    maxHypotheses: 3,
    maxRuns: 6,
    runTimeoutS: 1800,
    slots: [{ slot: 1, operator: 'improve', parents: ['r1'], family: 'gbm', reason: 'best so far' }],
    previous: { roundId: 'rd-0', outcome: 'no_change', bestRunId: 'r1' },
  },
}

const results: LoopReview = {
  reviewId: 'rv-r',
  gate: 'results',
  status: 'open',
  results: {
    metric: 'auc',
    direction: 'maximize',
    chosenRunId: 'r2',
    rationale: 'best_verified_mean',
    reference: { runId: 'r1', delta: 0.012, threshold: 0.004, beyondNoise: true },
    candidates: [
      { runId: 'r2', rank: 1, statement: 'cross features', mean: 0.822, sd: 0.002, seeds: 3, verdict: 'pass', levels: ['L0', 'L1'], warnings: [] },
      { runId: 'r3', rank: 2, mean: 0.818, seeds: 3, verdict: 'warn', levels: ['L0'], warnings: [{ layer: 'L1', summary: 'rerun gave different outputs' }] },
    ],
    eliminated: [{ runId: 'r4', reason: 'screened_out' }],
  },
}

function row(view: ReturnType<typeof render>, runId: string): HTMLElement {
  const item = view.getByText(runId).closest('li')
  if (item === null) throw new Error(`no candidate ${runId}`)
  return item
}

function button(view: ReturnType<typeof render>, name: string): HTMLButtonElement {
  return view.getByRole('button', { name }) as HTMLButtonElement
}

describe('plan review', () => {
  it('explains the plan and sends only what the user changed', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={plan} actions={actions} t={t} />)
    expect(view.getByText('Last round rd-0: no_change')).toBeTruthy()
    expect(view.getByText('Full round: every lens proposes candidates for the planned work slots.')).toBeTruthy()
    expect(view.getByText('Code chose Explore: two rounds without gain')).toBeTruthy()
    expect(view.getByText('1 planned work slots')).toBeTruthy()
    expect(view.getByText('Improve')).toBeTruthy()

    fireEvent.click(view.getByRole('radio', { name: /^Exploit/ }))
    fireEvent.change(view.getByLabelText('Runs at most'), { target: { value: '4' } })
    fireEvent.change(view.getByLabelText('Minutes per run'), { target: { value: '20' } })
    fireEvent.change(view.getByLabelText('Note for the scout and proposers (optional)'), { target: { value: ' try crosses ' } })
    await act(async () => { fireEvent.click(button(view, 'Run this round')) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-p', {
      gate: 'plan', action: 'approve', plan: { strategy: 'exploit', maxRuns: 4, runTimeoutS: 1200 }, hint: 'try crosses',
    })
  })

  it('blocks a budget above the plan and a timeout under a minute', () => {
    const view = render(<ReviewPanel review={plan} actions={actionsSpy()} t={t} />)
    fireEvent.change(view.getByLabelText('Runs at most'), { target: { value: '9' } })
    expect(button(view, 'Run this round').disabled).toBe(true)
    fireEvent.change(view.getByLabelText('Runs at most'), { target: { value: '6' } })
    fireEvent.change(view.getByLabelText('Minutes per run'), { target: { value: '0.5' } })
    expect(button(view, 'Run this round').disabled).toBe(true)
    fireEvent.change(view.getByLabelText('Hypotheses to propose'), { target: { value: '11' } })
    fireEvent.change(view.getByLabelText('Minutes per run'), { target: { value: '30' } })
    expect(button(view, 'Run this round').disabled).toBe(true)
  })

  it('runs as planned or stops, and asks with the changed draft', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={plan} actions={actions} t={t} />)
    fireEvent.change(view.getByLabelText('Ask the assistant'), { target: { value: 'too many runs?' } })
    await act(async () => { fireEvent.click(button(view, 'Ask')) })
    expect(actions.ask).toHaveBeenLastCalledWith('rv-p', 'too many runs?', undefined)
    fireEvent.change(view.getByLabelText('Runs at most'), { target: { value: '3' } })
    fireEvent.change(view.getByLabelText('Ask the assistant'), { target: { value: 'and now?' } })
    await act(async () => { fireEvent.click(button(view, 'Ask')) })
    expect(actions.ask).toHaveBeenLastCalledWith('rv-p', 'and now?', { gate: 'plan', action: 'approve', plan: { maxRuns: 3 } })
    await act(async () => { fireEvent.click(button(view, 'Stop campaign')) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-p', { gate: 'plan', action: 'stop' })

    const fresh = actionsSpy()
    const unchanged = render(<ReviewPanel review={{ ...plan, reviewId: 'rv-p2' }} actions={fresh} t={t} />)
    await act(async () => { fireEvent.click(within(unchanged.container).getByRole('button', { name: 'Run this round' })) })
    expect(fresh.decide).toHaveBeenCalledExactlyOnceWith('rv-p2', { gate: 'plan', action: 'approve' })
  })

  it('fills the form from the assistant suggestion', async () => {
    const actions = actionsSpy()
    const suggestion = { suggestionId: 'sg-1', at: 1, note: 'smaller is enough', plan: { strategy: 'exploit' as const, maxRuns: 4, runTimeoutS: 600 }, hint: 'try crosses' }
    const view = render(<ReviewPanel review={{ ...plan, suggestion }} actions={actions} t={t} />)
    expect(view.getByText('smaller is enough')).toBeTruthy()
    fireEvent.click(button(view, 'Use these changes'))
    expect((view.getByLabelText('Minutes per run') as HTMLInputElement).value).toBe('10')
    await act(async () => { fireEvent.click(button(view, 'Run this round')) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-p', {
      gate: 'plan', action: 'approve', plan: { strategy: 'exploit', maxRuns: 4, runTimeoutS: 600 }, hint: 'try crosses',
    })
    cleanup()
    const stop = render(<ReviewPanel review={{ ...plan, suggestion: { suggestionId: 'sg-2', at: 2, action: 'stop' } }} actions={actionsSpy()} t={t} />)
    expect(stop.getByText('Suggested: stop the campaign')).toBeTruthy()
    expect(stop.queryByRole('button', { name: 'Use these changes' })).toBeNull()
  })
})

describe('results review', () => {
  it('explains the candidates and leaves one out only with a reason', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={results} actions={actions} t={t} />)
    expect(view.getByText('auc: higher is better')).toBeTruthy()
    expect(view.getByText('Beyond noise')).toBeTruthy()
    expect(within(row(view, 'r2')).getByText('Code pick')).toBeTruthy()
    expect(within(row(view, 'r2')).getByText('ran to completion with stable outputs')).toBeTruthy()
    expect(within(row(view, 'r3')).getByText('rerun gave different outputs')).toBeTruthy()
    expect(view.getByText('1 runs eliminated by code')).toBeTruthy()

    fireEvent.click(within(row(view, 'r3')).getByRole('checkbox', { name: 'Leave out' }))
    expect(view.getByText('Give a reason for each candidate you leave out')).toBeTruthy()
    expect(button(view, 'Close round and continue').disabled).toBe(true)
    expect(button(view, 'Close and stop campaign').disabled).toBe(true)
    fireEvent.change(within(row(view, 'r3')).getByLabelText('Why leave it out'), { target: { value: ' unstable rerun ' } })
    await act(async () => { fireEvent.click(button(view, 'Close round and continue')) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-r', { gate: 'results', action: 'approve', exclude: [{ runId: 'r3', reason: 'unstable rerun' }] })
  })

  it('closes and stops with the exclusions, and says when every candidate is left out', async () => {
    const actions = actionsSpy()
    const view = render(<ReviewPanel review={results} actions={actions} t={t} />)
    for (const runId of ['r2', 'r3']) {
      fireEvent.click(within(row(view, runId)).getByRole('checkbox', { name: 'Leave out' }))
      fireEvent.change(within(row(view, runId)).getByLabelText('Why leave it out'), { target: { value: 'leak' } })
    }
    expect(view.getByText('Every candidate is left out: the round closes with no change.')).toBeTruthy()
    fireEvent.click(within(row(view, 'r2')).getByRole('checkbox', { name: 'Leave out' }))
    await act(async () => { fireEvent.click(button(view, 'Close and stop campaign')) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-r', { gate: 'results', action: 'stop', exclude: [{ runId: 'r3', reason: 'leak' }] })
  })

  it('accepts the exclusions the assistant suggests for listed candidates', async () => {
    const actions = actionsSpy()
    const suggestion = { suggestionId: 'sg-1', at: 1, exclude: [{ runId: 'r3', reason: 'unstable rerun' }, { runId: 'r9', reason: 'not listed' }] }
    const view = render(<ReviewPanel review={{ ...results, suggestion }} actions={actions} t={t} />)
    expect(view.getByText('Leave out r3')).toBeTruthy()
    expect(view.queryByText('Leave out r9')).toBeNull()
    fireEvent.click(button(view, 'Accept all'))
    await act(async () => { fireEvent.click(button(view, 'Close round and continue')) })
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith('rv-r', { gate: 'results', action: 'approve', exclude: [{ runId: 'r3', reason: 'unstable rerun' }] })
  })
})

describe('autonomy', () => {
  const ok = (level: 'auto' | 'checkpoints' | 'every-stage', isDefault = false): AutonomyResult => ({ status: 'ok', level, gates: [], isDefault })

  it('shows the level and sets another, and every selector of the Session follows', async () => {
    const call = vi.fn(async (_session: SessionId, level?: 'auto' | 'checkpoints' | 'every-stage') => ok(level ?? 'checkpoints', level === undefined))
    const actions = cachedAutonomy(call)
    const view = await act(async () => render(
      <>
        <div data-testid="a"><AutonomyControl actions={actions} sessionId={SESSION} t={t} /></div>
        <div data-testid="b"><AutonomyControl actions={actions} sessionId={SESSION} t={t} /></div>
      </>,
    ))
    expect(call).toHaveBeenCalledExactlyOnceWith(SESSION)
    const first = within(view.getByTestId('a'))
    expect(first.getByRole('radio', { name: 'Checkpoints' }).getAttribute('aria-checked')).toBe('true')
    expect(first.getByText(/Review cards for hypotheses/)).toBeTruthy()
    await act(async () => { fireEvent.click(first.getByRole('radio', { name: 'Every stage' })) })
    expect(call).toHaveBeenLastCalledWith(SESSION, 'every-stage')
    expect(within(view.getByTestId('b')).getByRole('radio', { name: 'Every stage' }).getAttribute('aria-checked')).toBe('true')
  })

  it('hides without a campaign workspace, and reports a refused change', async () => {
    const none = await act(async () => render(<AutonomyControl actions={cachedAutonomy(async () => ({ status: 'refused', reason: 'no-workspace' }))} sessionId={SESSION} t={t} />))
    expect(none.container.innerHTML).toBe('')
    cleanup()
    const call = vi.fn(async (_session: SessionId, level?: 'auto' | 'checkpoints' | 'every-stage'): Promise<AutonomyResult> => (
      level === undefined ? ok('auto') : { status: 'refused', reason: 'invalid', message: 'ledger is locked' }
    ))
    const view = await act(async () => render(<AutonomyControl actions={cachedAutonomy(call)} sessionId={SESSION} t={t} />))
    await act(async () => { fireEvent.click(view.getByRole('radio', { name: 'Every stage' })) })
    expect(view.getByRole('alert').textContent).toBe('The level was not accepted.ledger is lockedTry again')
    expect(view.getByRole('radio', { name: 'Never' }).getAttribute('aria-checked')).toBe('true')
  })

  it('reads again after a refused read', async () => {
    const call = vi.fn(async (): Promise<AutonomyResult> => ({ status: 'refused', reason: 'unavailable' }))
    const actions = cachedAutonomy(call)
    await actions.read(SESSION)
    await actions.read(SESSION)
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('shows the level once the Remote mounts after the selector', async () => {
    let mounted = false
    const call = vi.fn(async (): Promise<AutonomyResult> => (mounted ? ok('checkpoints', true) : { status: 'refused', reason: 'unavailable' }))
    const actions = cachedAutonomy(call)
    const view = await act(async () => render(<AutonomyControl actions={actions} sessionId={SESSION} t={t} />))
    expect(view.getByRole('alert').textContent).toContain('The level could not be read or set.')
    mounted = true
    await act(async () => { actions.refresh() })
    expect(view.queryByRole('alert')).toBeNull()
    expect(view.getByRole('radio', { name: 'Checkpoints' }).getAttribute('aria-checked')).toBe('true')
  })

  it('reads again when the user retries a refused read', async () => {
    const call = vi.fn<() => Promise<AutonomyResult>>()
      .mockResolvedValueOnce({ status: 'refused', reason: 'unavailable', message: 'sagent could not run' })
      .mockResolvedValueOnce(ok('every-stage'))
    const view = await act(async () => render(<AutonomyControl actions={cachedAutonomy(call)} sessionId={SESSION} t={t} />))
    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Try again' })) })
    expect(call).toHaveBeenCalledTimes(2)
    expect(view.getByRole('radio', { name: 'Every stage' }).getAttribute('aria-checked')).toBe('true')
  })
})

describe('review inbox', () => {
  const round = (id: string, review: LoopReview): LoopRound => ({
    id,
    status: 'blocked',
    anchor: { kind: 'workflow', id: `run:${id}` },
    suppressedAnchors: [],
    stages: Object.fromEntries(STAGES.map((stage): [StageId, LoopStage] => [stage, { id: stage, status: 'pending', members: [] }])) as
      Record<StageId, LoopStage>,
    review,
  })
  const here = 's-1' as SessionId
  const other = 's-2' as SessionId
  const quiet = 's-3' as SessionId
  const summary = (id: SessionId, displayTitle: string) => (
    { id, displayTitle, running: false, retainedBy: {}, blank: false, updatedAt: 0 }
  )
  const projection = (rounds: readonly LoopRound[]) => (
    { values: { scienceResearchLoop: campaignView(rounds) }, state: 'ready' as const, error: null }
  )
  const state: SessionListState = {
    ids: [here, other, quiet],
    byId: { [here]: summary(here, 'Titanic'), [other]: summary(other, 'House prices'), [quiet]: summary(quiet, 'Quiet') },
    phase: 'ready',
    projectionsBySession: {
      [here]: projection([round('a', plan)]),
      [other]: projection([round('b', results), round('c', { ...hypotheses, reviewId: 'rv-h' })]),
      [quiet]: projection([round('d', { ...failure, status: 'decided', action: 'skip' })]),
    },
  }

  it('lists every open review of the listed Sessions', () => {
    expect(waitingReviews(state).map(entry => [entry.sessionId, entry.gate]))
      .toEqual([[here, 'plan'], [other, 'results'], [other, 'hypotheses']])
  })

  it('counts the waiting cards and opens their Session, or the notebook for this one', () => {
    const useSessions = ((selector: (value: SessionListState) => unknown) => selector(state)) as UseSessions
    const openSession = vi.fn()
    const openNotebook = vi.fn()
    const view = render(
      <ReviewInbox useSessions={useSessions} sessionId={here} openSession={openSession} openNotebook={openNotebook} t={t} />,
    )
    expect(view.getByText('3 review cards wait for you')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: /This conversation/ }))
    expect(openNotebook).toHaveBeenCalledOnce()
    fireEvent.click(view.getByRole('button', { name: /House prices/ }))
    expect(openSession).toHaveBeenCalledExactlyOnceWith(other)
    expect(view.getByText('+1')).toBeTruthy()
  })

  it('names one card or one further conversation in the singular', () => {
    const render1 = (list: SessionListState) => {
      const useSessions = ((selector: (value: SessionListState) => unknown) => selector(list)) as UseSessions
      return render(<ReviewInbox useSessions={useSessions} sessionId={here} openSession={vi.fn()} openNotebook={vi.fn()} t={t} />)
    }
    const one = render1({ ...state, projectionsBySession: { [here]: projection([round('a', plan)]) } })
    expect(one.getByText('One review card waits for you')).toBeTruthy()
    cleanup()
    const ids = ['s-a', 's-b', 's-c', 's-d'] as SessionId[]
    const four = render1({
      ids,
      byId: Object.fromEntries(ids.map(id => [id, summary(id, id)])),
      phase: 'ready',
      projectionsBySession: Object.fromEntries(ids.map(id => [id, projection([round(id, plan)])])),
    })
    expect(four.getByText('4 review cards wait for you')).toBeTruthy()
    expect(four.getByText('One more conversation')).toBeTruthy()
  })

  it('shows nothing while no review waits', () => {
    const empty = { ...state, projectionsBySession: {} }
    const useSessions = ((selector: (value: SessionListState) => unknown) => selector(empty)) as UseSessions
    const view = render(<ReviewInbox useSessions={useSessions} sessionId={here} openSession={vi.fn()} openNotebook={vi.fn()} t={t} />)
    expect(view.container.innerHTML).toBe('')
  })
})
