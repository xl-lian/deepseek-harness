/** Review gates: paused rounds fold into review cards, and the Host records decisions with sagent before the model resumes. */
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tool-workflow/types'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { describe, expect, it, vi } from 'vitest'
import ResearchLoopService from '../src/index.ts'
import { initCampaignState, reduceCampaignEvent } from '../src/projection/campaign.ts'
import { toCampaignView } from '../src/projection/campaign-view.ts'
import { describeDecision, describeQuestion } from '../src/review/message.ts'
import { toSagentDecision } from '../src/review/sagent.ts'
import type { CampaignState, LoopReview, LoopSuggestion } from '../src/shared/campaign-types.ts'
import type { PlanDecision, ResultsDecision, ReviewDecision } from '../src/types.ts'
import { logWorkflow, serviceFixture } from './research-service.ts'
import { event, undefinedPaths } from './session-events.ts'

const campaignArgs = { workspace: '/ws', saBin: '/opt/bin/sagent', maxRounds: 3 }

function campaignCall(callId: string, args: object = campaignArgs): SessionEvent {
  return event('tool/call', { turn: 1, step: 1, callId, name: 'workflow', arguments: JSON.stringify({ name: 'science-campaign', args }) })
}

function toolResult(callId: string, payload: unknown): SessionEvent {
  return event('tool/result', {
    turn: 1,
    step: 1,
    message: { role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, content: [{ type: 'text', text: JSON.stringify(payload) }], isError: false },
  })
}

const pausedHypotheses = {
  paused: true,
  reason: 'awaiting-review',
  gate: 'hypotheses',
  reviewId: 'rv-1',
  roundId: 'rd-a',
  mode: 'full',
  maxCandidates: 2,
  scout: { status: 'ok', summary: 'tabular binary target', metric: 'auc' },
  proposals: [
    { key: 'p1', statement: 'log-transform the target', falsifiable_prediction: 'auc rises 0.01', expected_delta: 0.01, cost: 'low', code_selected: true, score: 0.8 },
    { key: 'p2', statement: 'drop the id column', code_selected: false, note: 'over budget' },
    { key: 'bad' },
  ],
}

const pausedCampaign = { started: true, paused: true, campaignId: 'cp-1', review: pausedHypotheses }

function pausedState(payload: object = pausedCampaign): CampaignState {
  return [
    campaignCall('call-c'),
    event('tool-workflow/run-start', { runId: 'run-c', name: 'science-campaign' }),
    event('tool-workflow/log', { runId: 'run-c', message: 'Round 1: rd-a mode=full — ' }),
    event('tool-workflow/log', { runId: 'run-c', message: 'Round rd-a paused on a review' }),
    event('tool-workflow/run-end', { runId: 'run-c', stopReason: 'completed' }),
    toolResult('call-c', payload),
  ].reduce(reduceCampaignEvent, initCampaignState())
}

function decidedMessage(reviewId: string, action: string): SessionEvent {
  return event('user/message', {
    role: 'user',
    id: 'msg-1',
    content: [{ type: 'text', text: 'decided' }],
    source: { kind: 'research-review', reviewId, action, form: 'notice', summary: `Review ${reviewId}: ${action}` },
  })
}

describe('review fold', () => {
  it('opens a hypotheses review on the paused round, then marks it decided and resumed', () => {
    const paused = pausedState()
    const round = paused.rounds.find(candidate => candidate.roundId === 'rd-a')
    expect(round?.status).toBe('blocked')
    expect(round?.workflow).toMatchObject({ workspace: '/ws', saBin: '/opt/bin/sagent' })
    expect(round?.scout?.metric).toBe('auc')
    expect(round?.review).toEqual({
      reviewId: 'rv-1',
      gate: 'hypotheses',
      status: 'open',
      maxCandidates: 2,
      proposals: [
        { key: 'p1', statement: 'log-transform the target', prediction: 'auc rises 0.01', expectedDelta: 0.01, cost: 'low', codeSelected: true, score: 0.8 },
        { key: 'p2', statement: 'drop the id column', codeSelected: false, note: 'over budget' },
      ],
    })
    expect(undefinedPaths(toCampaignView(paused))).toEqual([])

    expect(reduceCampaignEvent(paused, decidedMessage('rv-other', 'approve'))).toBe(paused)
    const userMessage = event('user/message', { role: 'user', id: 'msg-0', content: [], source: { kind: 'user' } })
    expect(reduceCampaignEvent(paused, userMessage)).toBe(paused)

    const decided = reduceCampaignEvent(paused, decidedMessage('rv-1', 'approve'))
    expect(decided.rounds.find(candidate => candidate.roundId === 'rd-a')?.review).toMatchObject({ status: 'decided', action: 'approve' })
    expect(reduceCampaignEvent(decided, decidedMessage('rv-1', 'stop'))).toBe(decided)

    const resumed = reduceCampaignEvent(decided, campaignCall('call-r', { ...campaignArgs, resume: { reviewId: 'rv-1' } }))
    expect(resumed.rounds.find(candidate => candidate.roundId === 'rd-a')?.review).toMatchObject({ status: 'resumed', action: 'approve' })
  })

  it('opens a failure review from a round run on its own', () => {
    const call = event('tool/call', {
      turn: 1,
      step: 1,
      callId: 'call-1',
      name: 'workflow',
      arguments: JSON.stringify({ name: 'science-round', args: { workspace: '/ws', roundId: 'rd-1', mode: 'quick' } }),
    })
    const state = [call, toolResult('call-1', {
      started: false,
      paused: true,
      reason: 'scout-blocked',
      gate: 'failure',
      reviewId: 'rv-2',
      roundId: 'rd-1',
      failure: { stage: 'scout', reason: 'scout-blocked', detail: 'data/raw is empty', retryFrom: ['scout'] },
    })].reduce(reduceCampaignEvent, initCampaignState())
    expect(state.rounds[0]?.status).toBe('blocked')
    expect(state.rounds[0]?.review).toEqual({
      reviewId: 'rv-2',
      gate: 'failure',
      status: 'open',
      failure: { stage: 'scout', reason: 'scout-blocked', detail: 'data/raw is empty', retryFrom: ['scout'] },
    })
    expect(state.rounds[0]?.workflow?.error).toBeUndefined()
  })

  it('keeps the tuning a failure review offers', () => {
    const state = [campaignCall('call-c'), toolResult('call-c', {
      started: false,
      paused: true,
      gate: 'failure',
      reviewId: 'rv-3',
      roundId: 'rd-a',
      failure: { stage: 'hypotheses', reason: 'no-hypotheses', retryFrom: ['scout', 'hypotheses'], tune: { lenses: ['data', 'model', 7], max_hypotheses: 3 } },
    })].reduce(reduceCampaignEvent, initCampaignState())
    expect(state.rounds[0]?.review?.failure?.tune).toEqual({ lenses: ['data', 'model'], maxHypotheses: 3 })
  })

  it('shows the newest suggestion the assistant recorded for an open review', () => {
    const paused = pausedState()
    const first = [
      suggestCall('call-s1', 'rv-1'),
      toolResult('call-s1', { ok: true, data: suggestion('sg-1', { note: 'p2 is cheaper', items: [{ key: 'p2', status: 'approved', fields: {} }] }) }),
    ].reduce(reduceCampaignEvent, paused)
    expect(untimed(reviewOf(first)?.suggestion)).toEqual({ suggestionId: 'sg-1', note: 'p2 is cheaper', items: [{ key: 'p2', status: 'approved' }] })
    const second = [
      suggestCall('call-s2', 'rv-1'),
      toolResult('call-s2', {
        ok: true,
        data: suggestion('sg-2', {
          items: [{ key: 'p1', fields: { statement: 'log1p the target', falsifiable_prediction: 'auc rises', cost: 'low' } }],
          added: [{ statement: 'target-encode the city', falsifiable_prediction: 'auc rises 0.005' }, { cost: 'low' }],
        }),
      }),
    ].reduce(reduceCampaignEvent, first)
    expect(untimed(reviewOf(second)?.suggestion)).toEqual({
      suggestionId: 'sg-2',
      items: [{ key: 'p1', statement: 'log1p the target', prediction: 'auc rises' }],
      added: [{ statement: 'target-encode the city', prediction: 'auc rises 0.005' }],
    })
    expect(second.calls).toEqual({})
    expect(undefinedPaths(toCampaignView(second))).toEqual([])
  })

  it('ignores a failed suggestion and one for a review that is no longer open', () => {
    const paused = pausedState()
    const rejected = [suggestCall('call-s1', 'rv-1'), toolResult('call-s1', { ok: false, error: { code: 'USAGE', message: 'unknown proposal key p9' } })]
      .reduce(reduceCampaignEvent, paused)
    expect(reviewOf(rejected)?.suggestion).toBeUndefined()
    const decided = reduceCampaignEvent(paused, decidedMessage('rv-1', 'approve'))
    const late = [suggestCall('call-s2', 'rv-1'), toolResult('call-s2', { ok: true, data: suggestion('sg-1', { note: 'late' }) })]
      .reduce(reduceCampaignEvent, decided)
    expect(reviewOf(late)?.suggestion).toBeUndefined()
    expect(reduceCampaignEvent(paused, suggestCall('call-s3', 'rv-other'))).toBe(paused)
  })

  it('maps a suggested retry with its overrides', () => {
    const state = [campaignCall('call-c'), toolResult('call-c', {
      started: false, paused: true, gate: 'failure', reviewId: 'rv-3', roundId: 'rd-a',
      failure: { stage: 'hypotheses', reason: 'no-hypotheses', retryFrom: ['scout', 'hypotheses'], tune: { lenses: ['data'], max_hypotheses: 3 } },
    }), suggestCall('call-s', 'rv-3'), toolResult('call-s', {
      ok: true,
      data: { suggestion_id: 'sg-9', review_id: 'rv-3', gate: 'failure', by: 'agent', note: null, action: 'retry', from: 'hypotheses', hint: 'try crosses', overrides: { max_hypotheses: 5, lenses: ['data'] } },
    })].reduce(reduceCampaignEvent, initCampaignState())
    expect(untimed(state.rounds[0]?.review?.suggestion)).toEqual({
      suggestionId: 'sg-9', action: 'retry', from: 'hypotheses', hint: 'try crosses', overrides: { maxHypotheses: 5, lenses: ['data'] },
    })
  })

  it('marks a review asked until the turn that answers the question ends', () => {
    const paused = pausedState()
    const asked = reduceCampaignEvent(paused, { ...questionMessage('rv-1'), time: 42 })
    expect(reviewOf(asked)?.askedAt).toBe(42)
    expect(reduceCampaignEvent(paused, questionMessage('rv-other'))).toBe(paused)
    const answered = reduceCampaignEvent(asked, event('turn/end', { turn: 2, reason: { kind: 'completed' } }))
    expect(reviewOf(answered)?.askedAt).toBeUndefined()
    expect(reviewOf(answered)).toEqual(reviewOf(paused))
  })

  it('opens the review of a later round a resumed campaign paused on with the call\'s workspace and executable', () => {
    const resumed = [
      campaignCall('call-r', { ...campaignArgs, resume: { reviewId: 'rv-1' } }),
      event('tool-workflow/run-start', { runId: 'run-r', name: 'science-campaign' }),
      event('tool-workflow/log', { runId: 'run-r', message: 'Round 1: rd-a mode=full — ' }),
      event('tool-workflow/log', { runId: 'run-r', message: 'Round 2: rd-b mode=full — highest UCB' }),
      event('tool-workflow/run-end', { runId: 'run-r', stopReason: 'completed' }),
      toolResult('call-r', laterPause),
    ].reduce(reduceCampaignEvent, pausedState())
    const later = resumed.rounds.find(round => round.roundId === 'rd-b')
    expect(later?.workflow).toMatchObject({ callId: 'call-r', runId: 'run-r', workspace: '/ws', saBin: '/opt/bin/sagent' })
    expect(later?.review).toMatchObject({ reviewId: 'rv-2', status: 'open' })
    expect(resumed.rounds.filter(round => round.roundId === 'rd-a').map(round => round.review?.reviewId)).toEqual(['rv-1', undefined])
    expect(resumed.calls).toEqual({})
  })

  it('settles a campaign call that failed on the round its run had reached', () => {
    const failed = [
      campaignCall('call-c'),
      event('tool-workflow/run-start', { runId: 'run-c', name: 'science-campaign' }),
      event('tool-workflow/log', { runId: 'run-c', message: 'Round 1: rd-a mode=full — ' }),
      event('tool-workflow/log', { runId: 'run-c', message: 'Round 2: rd-b mode=full — ' }),
      event('tool/result', {
        turn: 1, step: 1,
        message: { role: 'tool', source: { kind: 'tool', callId: 'call-c' }, toolCallId: 'call-c', content: [{ type: 'text', text: 'engine crashed' }], isError: true },
      }),
    ].reduce(reduceCampaignEvent, initCampaignState())
    expect(failed.rounds.map(round => [round.roundId, round.status, round.workflow?.error])).toEqual([
      ['rd-a', 'completed', undefined],
      ['rd-b', 'failed', 'engine crashed'],
    ])
  })

  it('keeps the call binding of a round it does not split', () => {
    // A direct round begun by hand holds the call binding of the workflow it did not start.
    const state = [
      campaignCall('call-c'),
      event('tool-workflow/run-start', { runId: 'run-c', name: 'science-campaign' }),
      event('tool-workflow/log', { runId: 'run-c', message: 'Round 1: rd-a mode=full — ' }),
    ].reduce(reduceCampaignEvent, initCampaignState())
    const rebound: CampaignState = { ...state, calls: { 'call-c': { roundId: 'round-other', purposes: ['workflow'] } } }
    const split = reduceCampaignEvent(rebound, event('tool-workflow/log', { runId: 'run-c', message: 'Round 2: rd-b mode=full — ' }))
    expect(split.calls).toEqual(rebound.calls)
    const unbound: CampaignState = { ...state, calls: {} }
    expect(reduceCampaignEvent(unbound, event('tool-workflow/log', { runId: 'run-c', message: 'Round 2: rd-b mode=full — ' })).calls).toEqual({})
    // A run whose call the log never showed splits its rounds without a call to carry.
    const orphan = [
      event('tool-workflow/run-start', { runId: 'run-o', name: 'science-campaign' }),
      event('tool-workflow/log', { runId: 'run-o', message: 'Round 1: rd-a mode=full — ' }),
      event('tool-workflow/log', { runId: 'run-o', message: 'Round 2: rd-b mode=full — ' }),
    ].reduce(reduceCampaignEvent, initCampaignState())
    expect(orphan.rounds.map(round => [round.roundId, round.workflow?.runId, round.workflow?.callId, round.workflow?.workspace])).toEqual([
      ['rd-a', 'run-o', undefined, undefined],
      ['rd-b', 'run-o', undefined, undefined],
    ])
  })

  it('opens the review a background campaign returned on its newest card for the round', () => {
    const resumed = [
      campaignCall('call-r', { ...campaignArgs, resume: { reviewId: 'rv-1' }, run_in_background: true }),
      toolResult('call-r', 'Started in the background as job j-1'),
      event('tool-workflow/run-start', { runId: 'run-r', name: 'science-campaign' }),
      event('tool-workflow/log', { runId: 'run-r', message: 'Round 1: rd-a mode=full — ' }),
      event('tool-workflow/run-end', { runId: 'run-r', stopReason: 'completed' }),
    ].reduce(reduceCampaignEvent, pausedState())
    const retry = { ...pausedCampaign, review: { ...pausedHypotheses, reviewId: 'rv-2' } }
    const reopened = reduceCampaignEvent(resumed, toolResult('call-j', retry))
    expect(reopened.rounds.filter(round => round.roundId === 'rd-a').map(round => [round.review?.reviewId, round.review?.status]))
      .toEqual([['rv-1', 'resumed'], ['rv-2', 'open']])
    // A paused research loop names no campaign: its review is not a campaign round's.
    const loop = { started: true, paused: true, review: { reviewId: 'rv-e', gate: 'experiments', roundId: 'rd-a' } }
    expect(reduceCampaignEvent(resumed, toolResult('call-j', loop))).toBe(resumed)
    // A paused campaign that names no round opens its review on the newest workflow card, and on none without one.
    const unnamed = { ...pausedCampaign, review: { ...pausedHypotheses, reviewId: 'rv-3', roundId: undefined } }
    expect(reduceCampaignEvent(resumed, toolResult('call-j', unnamed)).rounds.at(-1)?.review?.reviewId).toBe('rv-3')
    const empty = initCampaignState()
    expect(reduceCampaignEvent(empty, toolResult('call-j', unnamed))).toBe(empty)
  })

  it('closes a review that a shell sagent review decide decided', () => {
    const paused = pausedState()
    const decideCall = (callId: string, reviewId: string): SessionEvent => event('tool/call', {
      turn: 2, step: 1, callId, name: 'bash',
      arguments: JSON.stringify({ command: `/opt/bin/sagent -w /ws review decide ${reviewId} --file - --json <<'SA_JSON'\n{"action": "stop"}\nSA_JSON` }),
    })
    const decided = [decideCall('call-d', 'rv-1'), toolResult('call-d', { ok: true, data: { review_id: 'rv-1', status: 'decided', decision: { action: 'stop' } } })]
      .reduce(reduceCampaignEvent, paused)
    expect(reviewOf(decided)).toMatchObject({ status: 'decided', action: 'stop' })
    expect(decided.calls).toEqual({})
    const rejected = [decideCall('call-d', 'rv-1'), toolResult('call-d', { ok: false, error: { code: 'STATE_CONFLICT', message: 'review rv-1 is expired, not open' } })]
      .reduce(reduceCampaignEvent, paused)
    expect(reviewOf(rejected)?.status).toBe('open')
    const failed = [decideCall('call-d', 'rv-1'), event('tool/result', {
      turn: 2, step: 1,
      message: {
        role: 'tool', source: { kind: 'tool', callId: 'call-d' }, toolCallId: 'call-d',
        content: [{ type: 'text', text: JSON.stringify({ ok: true, data: { review_id: 'rv-1', decision: { action: 'stop' } } }) }], isError: true,
      },
    })].reduce(reduceCampaignEvent, paused)
    expect(reviewOf(failed)?.status).toBe('open')
    expect(reduceCampaignEvent(paused, decideCall('call-d', 'rv-other'))).toBe(paused)
  })
})

/** A resumed campaign that ran round rd-a and paused round rd-b on review rv-2. */
const laterPause = { ...pausedCampaign, review: { ...pausedHypotheses, reviewId: 'rv-2', roundId: 'rd-b' } }

/** A suggestion without the log time it was recorded at. */
function untimed(suggestion: LoopSuggestion | undefined): Omit<LoopSuggestion, 'at'> | undefined {
  if (suggestion === undefined) return undefined
  const { at: _at, ...rest } = suggestion
  return rest
}

function reviewOf(state: CampaignState): LoopReview | undefined {
  return state.rounds.find(candidate => candidate.review !== undefined)?.review
}

function suggestCall(callId: string, reviewId: string): SessionEvent {
  const command = `/opt/bin/sagent -w /ws review suggest ${reviewId} --file - --json <<'SA_JSON'\n{"note": "x"}\nSA_JSON`
  return event('tool/call', { turn: 2, step: 1, callId, name: 'bash', arguments: JSON.stringify({ command }) })
}

function suggestion(suggestionId: string, fields: object): object {
  return { suggestion_id: suggestionId, review_id: 'rv-1', gate: 'hypotheses', by: 'agent', note: null, items: [], added: [], ...fields }
}

function questionMessage(reviewId: string): SessionEvent {
  return event('user/message', {
    role: 'user',
    id: 'msg-q',
    content: [{ type: 'text', text: 'question' }],
    source: { kind: 'research-review-question', reviewId, form: 'notice', summary: `Asked about review ${reviewId}: why p2?` },
  })
}

const review: LoopReview = {
  reviewId: 'rv-1',
  gate: 'hypotheses',
  status: 'open',
  maxCandidates: 2,
  proposals: [{ key: 'p1', statement: 's1', codeSelected: true }, { key: 'p2', statement: 's2', codeSelected: false }],
}

const approve: ReviewDecision = {
  gate: 'hypotheses',
  action: 'approve',
  items: [
    { key: 'p1', status: 'approved', edits: { statement: 'log1p the target', prediction: 'auc rises' } },
    { key: 'p2', status: 'rejected' },
  ],
  added: [{ statement: 'target-encode the city', prediction: 'auc rises 0.005' }],
  note: 'p2 leaks the label',
}

describe('decision payload and message', () => {
  it('passes the decision to sagent under its field names', () => {
    expect(toSagentDecision(approve)).toEqual({
      action: 'approve',
      items: [
        { key: 'p1', status: 'approved', fields: { statement: 'log1p the target', falsifiable_prediction: 'auc rises' } },
        { key: 'p2', status: 'rejected', fields: {} },
      ],
      added: [{ statement: 'target-encode the city', falsifiable_prediction: 'auc rises 0.005' }],
      note: 'p2 leaks the label',
    })
    expect(toSagentDecision({ gate: 'failure', action: 'retry', from: 'hypotheses', hint: 'use the lag features' })).toEqual({ action: 'retry', from: 'hypotheses', hint: 'use the lag features' })
    expect(toSagentDecision({ gate: 'hypotheses', action: 'stop' })).toEqual({ action: 'stop' })
  })

  it('tells the model the decision is recorded and how to resume', () => {
    expect(describeDecision(review, 'rd-a', approve)).toEqual({
      text: [
        'The user decided review rv-1 of round rd-a (hypotheses gate): approve.',
        'Approved: p1 (edited: statement, prediction).',
        'Rejected: p2.',
        'Deferred: none.',
        'Added by the user: 1.',
        'Note: p2 leaks the label',
        'This decision is already recorded in the workspace ledger; do not record it again.',
        'Resume now: call the workflow that paused with the same name and args, plus resume: {reviewId: "rv-1"}.',
      ].join('\n'),
      summary: 'Review rv-1: 1 approved, 1 rejected, 1 added',
    })
    expect(describeDecision(review, 'rd-a', { gate: 'failure', action: 'skip' })).toMatchObject({ summary: 'Review rv-1: skip this round' })
    expect(describeDecision({ ...review, reviewId: 'r'.repeat(60) }, 'rd-a', { gate: 'hypotheses', action: 'stop' }).summary).toBe(`Review ${'r'.repeat(47)}…: stop the campaign`)
    const failure: LoopReview = { reviewId: 'rv-2', gate: 'failure', status: 'open', failure: { stage: 'scout', reason: 'scout-blocked', retryFrom: ['scout'] } }
    expect(describeDecision(failure, undefined, { gate: 'failure', action: 'retry', from: 'scout', hint: 'unzip the data first' }).text).toBe([
      'The user decided review rv-2 (failure gate): retry.',
      'Retry from: scout.',
      'Hint for the retried stage: unzip the data first',
      'This decision is already recorded in the workspace ledger; do not record it again.',
      'Resume now: call the workflow that paused with the same name and args, plus resume: {reviewId: "rv-2"}.',
    ].join('\n'))
    expect(describeDecision(failure, undefined, { gate: 'failure', action: 'retry', from: 'hypotheses', overrides: { maxHypotheses: 5, lenses: ['data', 'model'] } }).text)
      .toContain('Retry from: hypotheses.\nFor this attempt: propose 5 hypotheses; use lenses data, model.\n')
  })

  it('passes retry overrides to sagent under its field names', () => {
    expect(toSagentDecision({ gate: 'failure', action: 'retry', from: 'hypotheses', overrides: { maxHypotheses: 5, lenses: ['data'] } }))
      .toEqual({ action: 'retry', from: 'hypotheses', overrides: { max_hypotheses: 5, lenses: ['data'] } })
    expect(toSagentDecision({ gate: 'failure', action: 'retry', from: 'select', overrides: { maxHypotheses: 2 } }))
      .toEqual({ action: 'retry', from: 'select', overrides: { max_hypotheses: 2 } })
    expect(toSagentDecision({ gate: 'failure', action: 'retry', from: 'scout', overrides: { lenses: ['data'] } }))
      .toEqual({ action: 'retry', from: 'scout', overrides: { lenses: ['data'] } })
    const scoutFailure = { stage: 'scout', reason: 'scout-blocked', retryFrom: ['scout'] }
    const failure: LoopReview = { reviewId: 'rv-2', gate: 'failure', status: 'open', failure: scoutFailure }
    expect(describeDecision(failure, undefined, { gate: 'failure', action: 'retry', from: 'scout', overrides: { lenses: ['data'] } }).text).toContain('For this attempt: use lenses data.')
    expect(describeDecision(failure, undefined, { gate: 'failure', action: 'retry', from: 'scout', overrides: { maxHypotheses: 2 } }).text).toContain('For this attempt: propose 2 hypotheses.')
    const untuned = describeQuestion({ ...failure, failure: undefined }, { saBin: 'sagent' }, 'why?', undefined).text
    expect(untuned).toContain('{"action": "retry", "from": "<scout>", "hint": "<what the retried stage should change>", "note": "<your answer>"}')
    const countOnly = describeQuestion({ ...failure, failure: { ...scoutFailure, tune: { maxHypotheses: 3 } } }, { saBin: 'sagent' }, 'why?', undefined).text
    expect(countOnly).toContain('"overrides": {"max_hypotheses": <1-10>}')
  })

  it('asks the model to answer a question and record changes as a suggestion', () => {
    const draft = JSON.stringify(toSagentDecision({ gate: 'hypotheses', action: 'approve', items: [{ key: 'p1', status: 'approved' }, { key: 'p2', status: 'rejected' }] }))
    expect(describeQuestion(review, { roundId: 'rd-a', workspace: '/data/my ws', saBin: '/opt/bin/sagent' }, 'Is p2 worth running?', draft)).toEqual({
      text: [
        'The user asks about open review rv-1 of round rd-a (hypotheses gate):',
        'Is p2 worth running?',
        '',
        'The review card holds this unsubmitted draft (sagent decision JSON):',
        draft,
        '',
        'Answer the user. To propose changes, record them in one call; the review card shows them and the user decides:',
        '/opt/bin/sagent -w \'/data/my ws\' review suggest rv-1 --file - --json <<\'SA_JSON\'',
        '{"items": [{"key": "p1", "status": "approved", "fields": {"statement": "<revised statement>"}}], '
        + '"added": [{"statement": "<new hypothesis>", "falsifiable_prediction": "<prediction>"}], "note": "<your answer>"}',
        'SA_JSON',
        'The card can accept a verdict, a statement, or a falsifiable_prediction; put other advice in the note.',
        'List only what you would change. A suggestion changes nothing by itself. Do not decide the review, and do not resume the paused workflow.',
      ].join('\n'),
      summary: 'Asked about review rv-1: Is p2 worth running?',
    })
    const failure: LoopReview = {
      reviewId: 'rv-2', gate: 'failure', status: 'open',
      failure: { stage: 'hypotheses', reason: 'no-hypotheses', retryFrom: ['scout', 'hypotheses'], tune: { lenses: ['data', 'model'], maxHypotheses: 3 } },
    }
    const asked = describeQuestion(failure, { saBin: 'sagent' }, 'q'.repeat(100), undefined)
    expect(asked.text).toContain([
      'The user asks about open review rv-2 (failure gate):',
      'q'.repeat(100),
      '',
      'Answer the user. To propose changes, record them in one call; the review card shows them and the user decides:',
      'sagent review suggest rv-2 --file - --json <<\'SA_JSON\'',
      '{"action": "retry", "from": "<scout|hypotheses>", "hint": "<what the retried stage should change>", '
      + '"overrides": {"max_hypotheses": <1-10>, "lenses": <subset of ["data","model"]>}, "note": "<your answer>"}',
    ].join('\n'))
    expect(asked.summary).toBe(`Asked about review rv-2: ${'q'.repeat(79)}…`)
  })
})

function logPausedRound(agent: Agent, payload: object = pausedCampaign, args: object = campaignArgs): void {
  logWorkflow(agent, { callId: 'call-c', runId: 'run-c', name: 'science-campaign', args, logs: ['Round 1: rd-a mode=full — '], payload })
}

describe('review service', () => {
  it('records a decision on a later round of a resumed campaign with the call\'s workspace and executable', async () => {
    const f = await serviceFixture()
    logPausedRound(f.agent)
    await expect(f.service.decideReview(f.agent, 'rv-1', approve)).resolves.toEqual({ status: 'recorded' })
    logWorkflow(f.agent, {
      callId: 'call-r', runId: 'run-r', name: 'science-campaign', args: { ...campaignArgs, resume: { reviewId: 'rv-1' } },
      logs: ['Round 1: rd-a mode=full — ', 'Round 2: rd-b mode=full — highest UCB'], payload: laterPause,
    })
    await expect(f.service.decideReview(f.agent, 'rv-2', { gate: 'hypotheses', action: 'stop' })).resolves.toEqual({ status: 'recorded' })
    expect(f.spawns[1]?.argv).toEqual(['/usr/bin/confine', '/opt/bin/sagent', '-w', '/ws', 'review', 'decide', 'rv-2', '--file', '-', '--json'])
    expect(JSON.stringify(f.followups[1]?.content)).toContain('review rv-2 of round rd-b')
    expect(f.service.askReview(f.agent, 'rv-2', 'why p2?')).toEqual({ status: 'sent' })
    expect(JSON.stringify(f.followups[2]?.content)).toContain('/opt/bin/sagent -w /ws review suggest rv-2')
  })

  it.each([
    { status: 'expired', reason: 'expired' },
    { status: 'decided', reason: 'not-open' },
    { status: 'applied', reason: 'not-open' },
  ])('refuses as $reason when sagent reports the review $status', async ({ status, reason }) => {
    const message = `review rv-1 is ${status}, not open`
    const f = await serviceFixture({ exitCode: 7, stdout: JSON.stringify({ ok: false, error: { code: 'STATE_CONFLICT', message, details: { status } } }) })
    logPausedRound(f.agent)
    await expect(f.service.decideReview(f.agent, 'rv-1', approve)).resolves.toEqual({ status: 'refused', reason, message })
    expect(f.followups).toEqual([])
  })

  it.each([
    { name: 'another conflict', error: { code: 'STATE_CONFLICT', message: 'round busy', details: { status: 'open' } } },
    { name: 'a conflict without details', error: { code: 'STATE_CONFLICT', message: 'round busy', details: null } },
    { name: 'a conflict whose details name no status', error: { code: 'STATE_CONFLICT', message: 'round busy', details: { round: 'rd-a' } } },
    { name: 'a usage error with a status', error: { code: 'USAGE', message: 'round busy', details: { status: 'expired' } } },
  ])('reports $name as invalid', async ({ error }) => {
    const f = await serviceFixture({ exitCode: 7, stdout: JSON.stringify({ ok: false, error }) })
    logPausedRound(f.agent)
    await expect(f.service.decideReview(f.agent, 'rv-1', approve)).resolves.toEqual({ status: 'refused', reason: 'invalid', message: 'round busy' })
  })
  it('records the decision in the confined sagent and queues the resume message', async () => {
    const f = await serviceFixture()
    logPausedRound(f.agent)
    await expect(f.service.decideReview(f.agent, 'rv-1', approve)).resolves.toEqual({ status: 'recorded' })
    expect(f.spawns).toHaveLength(1)
    expect(f.spawns[0]?.argv).toEqual(['/usr/bin/confine', '/opt/bin/sagent', '-w', '/ws', 'review', 'decide', 'rv-1', '--file', '-', '--json'])
    expect(f.spawns[0]?.cwd).toBe('/ws')
    expect(JSON.parse(f.spawns[0]?.stdin ?? '')).toEqual(toSagentDecision(approve))
    expect(f.followups).toHaveLength(1)
    expect(f.followups[0]?.source).toEqual({
      kind: 'research-review', reviewId: 'rv-1', action: 'approve', form: 'notice', summary: 'Review rv-1: 1 approved, 1 rejected, 1 added',
    })
    expect(f.followups[0]?.content).toEqual([{ type: 'text', text: describeDecision(review, 'rd-a', approve).text }])
  })

  it('runs unconfined only under danger-full-access', async () => {
    const f = await serviceFixture({ mode: 'danger-full-access' })
    logPausedRound(f.agent)
    await f.service.decideReview(f.agent, 'rv-1', { gate: 'hypotheses', action: 'stop' })
    expect(f.spawns[0]?.argv[0]).toBe('/opt/bin/sagent')
  })

  it('refuses without running sagent when the review is unknown, closed, or takes another action', async () => {
    const f = await serviceFixture()
    await expect(f.service.decideReview(f.agent, 'rv-1', { gate: 'hypotheses', action: 'stop' })).resolves.toEqual({ status: 'refused', reason: 'unknown-review' })
    logPausedRound(f.agent)
    await expect(f.service.decideReview(f.agent, 'rv-1', { gate: 'failure', action: 'retry', from: 'scout' })).resolves.toEqual({ status: 'refused', reason: 'wrong-action' })
    f.agent.session.append('user/message', {
      role: 'user', id: 'msg-1', content: [{ type: 'text', text: 'decided' }],
      source: { kind: 'research-review', reviewId: 'rv-1', action: 'stop', form: 'notice', summary: 'Review rv-1: stop the campaign' },
    } as never, { surfaceOp: 'append' })
    await expect(f.service.decideReview(f.agent, 'rv-1', { gate: 'hypotheses', action: 'stop' })).resolves.toEqual({ status: 'refused', reason: 'not-open' })
    expect(f.spawns).toEqual([])
    expect(f.followups).toEqual([])
  })

  it('refuses a second decision while the first is in flight', async () => {
    const f = await serviceFixture()
    logPausedRound(f.agent)
    const first = f.service.decideReview(f.agent, 'rv-1', { gate: 'hypotheses', action: 'stop' })
    await expect(f.service.decideReview(f.agent, 'rv-1', { gate: 'hypotheses', action: 'stop' })).resolves.toEqual({ status: 'refused', reason: 'busy' })
    await expect(first).resolves.toEqual({ status: 'recorded' })
    expect(f.followups).toHaveLength(1)
  })

  it('reports what sagent rejected and does not tell the model', async () => {
    const f = await serviceFixture({
      exitCode: 2,
      stdout: JSON.stringify({ ok: false, error: { code: 'USAGE', message: "this round's run budget fits 2 proposal(s); 3 are approved" } }),
    })
    logPausedRound(f.agent)
    await expect(f.service.decideReview(f.agent, 'rv-1', approve)).resolves.toEqual({
      status: 'refused', reason: 'invalid', message: "this round's run budget fits 2 proposal(s); 3 are approved",
    })
    expect(f.followups).toEqual([])
  })

  it('reports a command that printed no JSON result as unavailable', async () => {
    const f = await serviceFixture({ exitCode: 1, stdout: '' })
    logPausedRound(f.agent)
    await expect(f.service.decideReview(f.agent, 'rv-1', { gate: 'hypotheses', action: 'stop' })).resolves.toEqual({
      status: 'refused', reason: 'unavailable', message: 'sagent exited 1 without a JSON result: Traceback: boom',
    })
    expect(f.followups).toEqual([])
  })

  it('refuses a decision larger than maxDecisionBytes before running sagent', async () => {
    const f = await serviceFixture()
    logPausedRound(f.agent)
    const note = 'x'.repeat(70_000)
    await expect(f.service.decideReview(f.agent, 'rv-1', { gate: 'hypotheses', action: 'stop', note })).resolves.toEqual({
      status: 'refused', reason: 'invalid', message: 'the decision exceeds 65536 bytes',
    })
    expect(f.spawns).toEqual([])
  })

  it('releases its projections and Remote when its fiber is disposed', async () => {
    const f = await serviceFixture()
    await f.fiber.dispose()
    expect(f.ctx.get('researchLoop')).toBeUndefined()
    // A leaked projection key would make the second registration fail.
    await f.ctx.plugin(ResearchLoopService)
    logPausedRound(f.agent)
    await expect(f.ctx.researchLoop.decideReview(f.agent, 'rv-1', { gate: 'hypotheses', action: 'stop' })).resolves.toEqual({ status: 'recorded' })
  })

  it('uses sagentCommand when the paused call named no executable', async () => {
    const f = await serviceFixture({ mode: 'danger-full-access' })
    logPausedRound(f.agent, pausedCampaign, { workspace: '/ws' })
    await expect(f.service.decideReview(f.agent, 'rv-1', { gate: 'hypotheses', action: 'stop' })).resolves.toEqual({ status: 'recorded' })
    expect(f.spawns[0]?.argv[0]).toBe('/usr/bin/sagent')
  })

  it.each([
    { name: 'no workspace', args: { saBin: 'sagent' }, options: {}, message: 'the paused workflow call named no workspace' },
    { name: 'a relative workspace', args: { workspace: 'ws' }, options: {}, message: 'workspace ws is not an absolute path' },
    { name: 'a missing executable', args: campaignArgs, options: { missingExecutable: true }, message: 'sagent could not run' },
  ])('reports $name as unavailable without telling the model', async ({ args, options, message }) => {
    const f = await serviceFixture(options)
    logPausedRound(f.agent, pausedCampaign, args)
    await expect(f.service.decideReview(f.agent, 'rv-1', { gate: 'hypotheses', action: 'stop' })).resolves.toEqual({ status: 'refused', reason: 'unavailable', message })
    expect(f.spawns).toEqual([])
    expect(f.followups).toEqual([])
  })

  it('does not tell a Session that closed while sagent recorded the decision', async () => {
    const f = await serviceFixture()
    logPausedRound(f.agent)
    const roots = vi.spyOn(f.ctx.agents, 'roots')
    roots.mockReturnValueOnce([f.agent]).mockReturnValue([])
    await expect(f.service.decideReview(f.agent, 'rv-1', { gate: 'hypotheses', action: 'stop' })).resolves.toEqual({
      status: 'refused', reason: 'not-live-root', message: 'the decision is recorded; the Session closed before the model was told',
    })
    expect(f.spawns).toHaveLength(1)
    expect(f.followups).toEqual([])
  })

  it('refuses an Agent that is not a live root', async () => {
    const f = await serviceFixture()
    logPausedRound(f.agent)
    const other = { ...f.agent } as Agent
    await expect(f.service.decideReview(other, 'rv-1', { gate: 'hypotheses', action: 'stop' })).resolves.toEqual({ status: 'refused', reason: 'not-live-root' })
    expect(f.service.askReview(other, 'rv-1', 'why?')).toEqual({ status: 'refused', reason: 'not-live-root' })
  })
})

describe('review questions', () => {
  it('queues the question with the draft and the suggest command, without running sagent', async () => {
    const f = await serviceFixture()
    logPausedRound(f.agent)
    const draft: ReviewDecision = { gate: 'hypotheses', action: 'approve', items: [{ key: 'p1', status: 'approved' }, { key: 'p2', status: 'deferred' }] }
    expect(f.service.askReview(f.agent, 'rv-1', '  Why is p2 over budget?  ', draft)).toEqual({ status: 'sent' })
    expect(f.spawns).toEqual([])
    expect(f.followups).toHaveLength(1)
    expect(f.followups[0]?.source).toEqual({
      kind: 'research-review-question', reviewId: 'rv-1', form: 'notice', summary: 'Asked about review rv-1: Why is p2 over budget?',
    })
    const where = { roundId: 'rd-a', workspace: '/ws', saBin: '/opt/bin/sagent' }
    expect(f.followups[0]?.content).toEqual([{
      type: 'text',
      text: describeQuestion(review, where, 'Why is p2 over budget?', JSON.stringify(toSagentDecision(draft))).text,
    }])
    expect(f.service.askReview(f.agent, 'rv-1', 'and p1?')).toEqual({ status: 'sent' })
    expect(JSON.stringify(f.followups[1]?.content)).not.toContain('unsubmitted draft')
  })

  it.each([
    { name: 'an empty question', question: '   ', message: 'the question is empty' },
    { name: 'a question over maxQuestionChars', question: 'x'.repeat(2_001), message: 'the question exceeds 2000 characters' },
  ])('refuses $name', async ({ question, message }) => {
    const f = await serviceFixture()
    logPausedRound(f.agent)
    expect(f.service.askReview(f.agent, 'rv-1', question)).toEqual({ status: 'refused', reason: 'invalid', message })
    expect(f.followups).toEqual([])
  })

  it('refuses a draft larger than maxDecisionBytes', async () => {
    const f = await serviceFixture()
    logPausedRound(f.agent)
    expect(f.service.askReview(f.agent, 'rv-1', 'ok?', { gate: 'hypotheses', action: 'stop', note: 'é'.repeat(33_000) }))
      .toEqual({ status: 'refused', reason: 'invalid', message: 'the draft exceeds 65536 bytes' })
  })

  it('refuses an unknown or closed review, and one whose decision is in flight', async () => {
    const f = await serviceFixture()
    expect(f.service.askReview(f.agent, 'rv-1', 'why?')).toEqual({ status: 'refused', reason: 'unknown-review' })
    logPausedRound(f.agent)
    const decision = f.service.decideReview(f.agent, 'rv-1', { gate: 'hypotheses', action: 'stop' })
    expect(f.service.askReview(f.agent, 'rv-1', 'why?')).toEqual({ status: 'refused', reason: 'busy' })
    await decision
    f.agent.session.append('user/message', decidedMessage('rv-1', 'stop').data as never, { surfaceOp: 'append' })
    expect(f.service.askReview(f.agent, 'rv-1', 'why?')).toEqual({ status: 'refused', reason: 'not-open' })
    expect(f.followups.map(message => message.source.kind)).toEqual(['research-review'])
  })
})

const planPaused = {
  started: true,
  paused: true,
  campaignId: 'cp-1',
  review: {
    started: false,
    paused: true,
    reason: 'awaiting-review',
    gate: 'plan',
    reviewId: 'rv-p',
    roundId: 'rd-a',
    mode: 'full',
    plan: {
      mode: 'full',
      mode_reason: 'healthy workspace',
      strategy: 'explore',
      strategy_reason: 'two rounds without gain',
      max_hypotheses: 3,
      max_runs: 6,
      run_timeout_s: 1800,
      slots: [
        { slot: 0, operator: 'draft', parent_run_ids: [], family: null, reason: 'a new family' },
        { slot: 1, operator: 'improve', parent_run_ids: ['r1'], family: 'gbm', reason: 'best so far' },
      ],
    },
    previous: { round_id: 'rd-0', outcome: 'no_change', best_run_id: null },
  },
}

const resultsPaused = {
  started: true,
  paused: true,
  campaignId: 'cp-1',
  review: {
    started: false,
    paused: true,
    reason: 'awaiting-review',
    gate: 'results',
    reviewId: 'rv-r',
    roundId: 'rd-a',
    results: {
      metric: 'auc',
      direction: 'maximize',
      chosen_run_id: 'r2',
      rationale_code: 'best_verified_mean',
      reference: { reference_run_id: 'r1', reference_mean: 0.81, delta: 0.012, threshold: 0.004, beyond_noise: true },
      candidates: [
        { run_id: 'r2', rank: 1, label: 'gbm-cross', statement: 'cross features', verified_mean: 0.822, verified_sd: 0.002, seeds: 3, verdict: 'pass', trust: 'high', levels: ['L0', 'L1', 'L2', 'L3'], warnings: [] },
        { run_id: 'r3', rank: 2, verified_mean: 0.818, seeds: 3, verdict: 'warn', levels: ['L0', 'L1'], warnings: [{ layer: 'L1', check_id: 'deterministic_rerun', summary: 'rerun gave different outputs' }] },
        { rank: 3 },
      ],
      eliminated: [{ run_id: 'r4', reason: 'screened_out' }, { run_id: 'r5' }],
    },
  },
}

function stageSuggestion(callId: string, reviewId: string, data: object): SessionEvent[] {
  return [suggestCall(callId, reviewId), toolResult(callId, { ok: true, data: { suggestion_id: 'sg-s', review_id: reviewId, by: 'agent', note: 'why', ...data } })]
}

describe('plan and results review fold', () => {
  it('opens a plan review with the planned budget, work slots, and the previous round', () => {
    const state = pausedState(planPaused)
    expect(state.rounds[0]?.status).toBe('blocked')
    expect(reviewOf(state)).toEqual({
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
        slots: [
          { slot: 0, operator: 'draft', parents: [], reason: 'a new family' },
          { slot: 1, operator: 'improve', parents: ['r1'], family: 'gbm', reason: 'best so far' },
        ],
        previous: { roundId: 'rd-0', outcome: 'no_change' },
      },
    })
    expect(undefinedPaths(toCampaignView(state))).toEqual([])
    const suggested = stageSuggestion('call-s', 'rv-p', { gate: 'plan', action: 'approve', plan: { strategy: 'exploit', max_runs: 4 }, hint: 'try crosses' })
      .reduce(reduceCampaignEvent, state)
    expect(untimed(reviewOf(suggested)?.suggestion)).toEqual({
      suggestionId: 'sg-s', note: 'why', action: 'approve', hint: 'try crosses', plan: { strategy: 'exploit', maxRuns: 4 },
    })
  })

  it('opens a results review with the ranked candidates and the runs code eliminated', () => {
    const state = pausedState(resultsPaused)
    expect(reviewOf(state)).toEqual({
      reviewId: 'rv-r',
      gate: 'results',
      status: 'open',
      results: {
        metric: 'auc',
        direction: 'maximize',
        chosenRunId: 'r2',
        rationale: 'best_verified_mean',
        reference: { runId: 'r1', mean: 0.81, delta: 0.012, threshold: 0.004, beyondNoise: true },
        candidates: [
          { runId: 'r2', rank: 1, label: 'gbm-cross', statement: 'cross features', mean: 0.822, sd: 0.002, seeds: 3, verdict: 'pass', trust: 'high', levels: ['L0', 'L1', 'L2', 'L3'], warnings: [] },
          { runId: 'r3', rank: 2, mean: 0.818, seeds: 3, verdict: 'warn', levels: ['L0', 'L1'], warnings: [{ layer: 'L1', checkId: 'deterministic_rerun', summary: 'rerun gave different outputs' }] },
        ],
        eliminated: [{ runId: 'r4', reason: 'screened_out' }],
      },
    })
    expect(undefinedPaths(toCampaignView(state))).toEqual([])
    const suggested = stageSuggestion('call-s', 'rv-r', { gate: 'results', exclude: [{ run_id: 'r3', reason: 'unstable rerun' }, { run_id: 'r2' }] })
      .reduce(reduceCampaignEvent, state)
    expect(untimed(reviewOf(suggested)?.suggestion)).toEqual({ suggestionId: 'sg-s', note: 'why', exclude: [{ runId: 'r3', reason: 'unstable rerun' }] })
  })

  it('leaves a round without a card for a plan review missing its budget or a gate it does not know', () => {
    const noBudget = { ...planPaused, review: { ...planPaused.review, plan: { mode: 'full', max_runs: 6 } } }
    const unknown = { ...planPaused, review: { ...planPaused.review, gate: 'submission' } }
    for (const payload of [noBudget, unknown]) {
      expect(reviewOf(pausedState(payload))).toBeUndefined()
    }
  })
})

const planReview: LoopReview = {
  reviewId: 'rv-p',
  gate: 'plan',
  status: 'open',
  plan: { mode: 'full', strategy: 'explore', maxHypotheses: 3, maxRuns: 6, runTimeoutS: 1800, slots: [] },
}

const resultsReview: LoopReview = {
  reviewId: 'rv-r',
  gate: 'results',
  status: 'open',
  results: { candidates: [{ runId: 'r2', levels: [], warnings: [] }], eliminated: [] },
}

describe('plan and results decisions', () => {
  it('passes plan changes and the scout note to sagent under its field names, and tells the model', () => {
    const decision: PlanDecision = { gate: 'plan', action: 'approve', plan: { strategy: 'exploit', maxHypotheses: 2, maxRuns: 4, runTimeoutS: 600 }, hint: 'try crosses', note: 'cheaper' }
    expect(toSagentDecision(decision)).toEqual({
      action: 'approve', plan: { strategy: 'exploit', max_hypotheses: 2, max_runs: 4, run_timeout_s: 600 }, hint: 'try crosses', note: 'cheaper',
    })
    expect(toSagentDecision({ gate: 'plan', action: 'approve' })).toEqual({ action: 'approve' })
    expect(toSagentDecision({ gate: 'plan', action: 'stop', note: 'enough' })).toEqual({ action: 'stop', note: 'enough' })
    const message = describeDecision(planReview, 'rd-a', decision)
    expect(message.summary).toBe('Review rv-p: run the round with changes')
    expect(message.text).toContain('Run the round with these plan changes: exploit the best runs; propose 2 hypotheses; at most 4 runs; run timeout 600 s.')
    expect(message.text).toContain('Note for the scout and proposers: try crosses')
    expect(describeDecision(planReview, 'rd-a', { gate: 'plan', action: 'approve' }).summary).toBe('Review rv-p: run the round as planned')
    expect(describeDecision(planReview, 'rd-a', { gate: 'plan', action: 'stop' }).text).toContain('End this round before it runs and stop the campaign.')
  })

  it('passes exclusions to sagent, and tells the model the round closes with them', () => {
    const decision: ResultsDecision = { gate: 'results', action: 'stop', exclude: [{ runId: 'r2', reason: 'leaks the label' }] }
    expect(toSagentDecision(decision)).toEqual({ action: 'stop', exclude: [{ run_id: 'r2', reason: 'leaks the label' }] })
    expect(toSagentDecision({ gate: 'results', action: 'approve' })).toEqual({ action: 'approve', exclude: [] })
    const message = describeDecision(resultsReview, 'rd-a', decision)
    expect(message.summary).toBe('Review rv-r: close and stop, 1 excluded')
    expect(message.text).toContain('Close this round, then stop the campaign.\nExcluded candidates: r2 (leaks the label).')
    expect(describeDecision(resultsReview, undefined, { gate: 'results', action: 'approve' }).text)
      .toContain('Close this round and continue the campaign.\nExcluded candidates: none.')
  })

  it('shows the model a plan or results suggestion example that fits the review', () => {
    const where = { roundId: 'rd-a', workspace: '/ws', saBin: '/opt/bin/sagent' }
    const plan = describeQuestion(planReview, where, 'too big?', undefined).text
    expect(plan).toContain('"max_runs": <1-6>, "run_timeout_s": <60-1800>')
    expect(plan).toContain('the run budget and timeout cannot exceed the plan')
    expect(describeQuestion({ ...planReview, plan: undefined }, where, 'too big?', undefined).text).toContain('"max_runs": <runs>, "run_timeout_s": <seconds>')
    const results = describeQuestion(resultsReview, where, 'is r2 real?', undefined).text
    expect(results).toContain('{"exclude": [{"run_id": "<a listed candidate>", "reason": "<why it should not be chosen>"}]')
    expect(results).toContain('a run that failed verification is never a candidate')
  })
})

describe('plan and results review service', () => {
  it('records a plan decision through sagent and queues the resume message', async () => {
    const f = await serviceFixture()
    logPausedRound(f.agent, planPaused)
    const decision: PlanDecision = { gate: 'plan', action: 'approve', plan: { maxRuns: 4 } }
    await expect(f.service.decideReview(f.agent, 'rv-p', decision)).resolves.toEqual({ status: 'recorded' })
    expect(f.spawns[0]?.argv).toEqual(['/usr/bin/confine', '/opt/bin/sagent', '-w', '/ws', 'review', 'decide', 'rv-p', '--file', '-', '--json'])
    expect(JSON.parse(f.spawns[0]?.stdin ?? '')).toEqual({ action: 'approve', plan: { max_runs: 4 } })
    expect(f.followups[0]?.source).toMatchObject({ kind: 'research-review', reviewId: 'rv-p', action: 'approve' })
  })

  it('refuses a decision that names another gate without running sagent', async () => {
    const f = await serviceFixture()
    logPausedRound(f.agent, planPaused)
    await expect(f.service.decideReview(f.agent, 'rv-p', { gate: 'hypotheses', action: 'stop' })).resolves.toEqual({ status: 'refused', reason: 'wrong-action' })
    await expect(f.service.decideReview(f.agent, 'rv-p', { gate: 'results', action: 'approve' })).resolves.toEqual({ status: 'refused', reason: 'wrong-action' })
    expect(f.service.askReview(f.agent, 'rv-p', 'why?', { gate: 'results', action: 'stop' }))
      .toEqual({ status: 'refused', reason: 'invalid', message: 'the draft does not decide the plan gate' })
    const g = await serviceFixture()
    logPausedRound(g.agent)
    await expect(g.service.decideReview(g.agent, 'rv-1', { gate: 'plan', action: 'stop' })).resolves.toEqual({ status: 'refused', reason: 'wrong-action' })
    expect(g.service.askReview(g.agent, 'rv-1', 'why?', { gate: 'plan', action: 'stop' }))
      .toEqual({ status: 'refused', reason: 'invalid', message: 'the draft does not decide the hypotheses gate' })
    expect([...f.spawns, ...g.spawns]).toEqual([])
    expect([...f.followups, ...g.followups]).toEqual([])
  })

  it('sends a results question with its draft as sagent decision JSON', async () => {
    const f = await serviceFixture()
    logPausedRound(f.agent, resultsPaused)
    const draft: ResultsDecision = { gate: 'results', action: 'approve', exclude: [{ runId: 'r3', reason: 'unstable' }] }
    expect(f.service.askReview(f.agent, 'rv-r', 'is r2 real?', draft)).toEqual({ status: 'sent' })
    expect(JSON.stringify(f.followups[0]?.content)).toContain(JSON.stringify(JSON.stringify({ action: 'approve', exclude: [{ run_id: 'r3', reason: 'unstable' }] })).slice(1, -1))
  })
})

describe('autonomy', () => {
  const level = (data: object): string => JSON.stringify({ ok: true, data })

  it('reads the level in the workspace the newest campaign call named', async () => {
    const f = await serviceFixture({ stdout: level({ level: 'checkpoints', gates: ['hypotheses', 'failure', 7], default: true, levels: ['auto'] }) })
    logPausedRound(f.agent)
    await expect(f.service.autonomy(f.agent)).resolves.toEqual({ status: 'ok', level: 'checkpoints', gates: ['hypotheses', 'failure'], isDefault: true })
    expect(f.spawns[0]?.argv).toEqual(['/usr/bin/confine', '/opt/bin/sagent', '-w', '/ws', 'campaign', 'autonomy', '--json'])
  })

  it('sets the level with --set', async () => {
    const f = await serviceFixture({ stdout: level({ level: 'every-stage', gates: ['plan', 'hypotheses', 'results', 'failure'], default: false }) })
    logPausedRound(f.agent)
    await expect(f.service.autonomy(f.agent, 'every-stage')).resolves.toMatchObject({ status: 'ok', level: 'every-stage', isDefault: false })
    expect(f.spawns[0]?.argv.slice(-5)).toEqual(['campaign', 'autonomy', '--set', 'every-stage', '--json'])
  })

  it('refuses without a campaign workspace or a live root, before running sagent', async () => {
    const f = await serviceFixture()
    await expect(f.service.autonomy(f.agent)).resolves.toEqual({ status: 'refused', reason: 'no-workspace' })
    logPausedRound(f.agent)
    const other = { ...f.agent } as Agent
    await expect(f.service.autonomy(other)).resolves.toEqual({ status: 'refused', reason: 'not-live-root' })
    expect(f.spawns).toEqual([])
  })

  it.each([
    { name: 'what sagent rejected', options: { stdout: JSON.stringify({ ok: false, error: { code: 'USAGE', message: 'unknown level' } }) }, result: { status: 'refused', reason: 'invalid', message: 'unknown level' } },
    { name: 'data without a known level', options: { stdout: level({ level: 'sometimes', gates: [] }) }, result: { status: 'refused', reason: 'unavailable', message: 'sagent reported no autonomy level' } },
    { name: 'a command that printed no JSON', options: { stdout: 'boom', exitCode: 1 }, result: { status: 'refused', reason: 'unavailable' } },
    { name: 'a missing executable', options: { missingExecutable: true }, result: { status: 'refused', reason: 'unavailable', message: 'sagent could not run' } },
  ])('reports $name', async ({ options, result }) => {
    const f = await serviceFixture(options)
    logPausedRound(f.agent)
    await expect(f.service.autonomy(f.agent)).resolves.toMatchObject(result)
  })
})
