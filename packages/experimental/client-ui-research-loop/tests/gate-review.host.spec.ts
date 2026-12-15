/**
 * Experiments and outline reviews: a paused research-loop round or paper folds into a review card on its run, the
 * Host records the user's decision with the `sagent` the run named, and standing guidance reads and changes the
 * workspace's guidance.
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-tool-workflow/types'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { researchLoopProjection, toResearchView } from '../src/projection/definition.ts'
import { mapGateReview } from '../src/projection/gate-review.ts'
import { initResearchState, reduceResearchEvent } from '../src/projection/reduce.ts'
import { describeDecision, describeQuestion } from '../src/review/message.ts'
import { toSagentDecision } from '../src/review/sagent.ts'
import type { LoopReview, LoopSuggestion, ReviewGate } from '../src/shared/campaign-types.ts'
import type { ResearchState } from '../src/shared/schema.ts'
import type { AnyReviewDecision, ExperimentsDecision, OutlineDecision } from '../src/types.ts'
import { logWorkflow, serviceFixture } from './research-service.ts'
import { call, event, result, undefinedPaths } from './session-events.ts'

function fold(events: readonly SessionEvent[], from: ResearchState = initResearchState('research')): ResearchState {
  return events.reduce(reduceResearchEvent, from)
}

const loopArgs = { workspace: '/ws/study', saBin: '/opt/sa/sagent', maxRounds: 2 }

const pausedLoop = {
  started: true,
  workspace: '/ws/study',
  rounds: [{
    round_id: 'rd-1', number: 1, retrieval: { focuses: 1, passes: 1, enough: true }, planned: 2, experiments: [],
    decision: null, review_id: 'rv-e', unsaved: [], closed: false,
  }],
  stop: { reason: 'awaiting-review', detail: 'rv-e' },
  paused: true,
  reason: 'awaiting-review',
  reviewId: 'rv-e',
  gate: 'experiments',
  review: {
    reviewId: 'rv-e',
    gate: 'experiments',
    roundId: 'rd-1',
    number: 1,
    experiments: [
      { key: 'e1', title: 'Warmup widens the range', question: 'Does warmup help?', hypothesis: 'The range grows', role: 'confirmatory' },
      { key: 'e2', title: 'Seed spread', role: 'pilot' },
      { key: 'bad' },
    ],
    summary: 'Two experiments on warmup',
    needsHuman: 'confirm the GPU budget',
  },
  report: null,
}

const experimentsReview: LoopReview = {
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

const paperArgs = { workspace: '/ws/study', kitDir: '/kit', saBin: '/opt/sa/sagent' }

const pausedPaper = {
  started: true,
  paused: true,
  reason: 'awaiting-review',
  reviewId: 'rv-o',
  gate: 'outline',
  workspace: '/ws/study',
  review: {
    reviewId: 'rv-o',
    gate: 'outline',
    outline: {
      title: 'Warmup and range',
      thesis: 'Warmup widens the range.',
      items: [
        { key: 'curve', kind: 'figure', title: 'Range by warmup', section: 'results' },
        { key: 'odd', kind: 'chart', title: 'Not a kind', section: 'results' },
      ],
    },
    summary: 'Seven sections and one figure',
  },
  paper: { dir: 'paper', title: 'Warmup and range', thesis: 'Warmup widens the range.', tex: 'paper/main.tex', pdf: null, pages: null },
  sections: [],
  items: [],
}

const outlineReview: LoopReview = {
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

function returned(callId: string, payload: object): SessionEvent {
  return result(callId, `Workflow finished.\nReturn value:\n${JSON.stringify(payload)}`)
}

function suggestCall(callId: string, reviewId: string): SessionEvent {
  const command = `/opt/sa/sagent -w /ws/study review suggest ${reviewId} --file - --json <<'SA_JSON'\n{"note": "x"}\nSA_JSON`
  return event('tool/call', { turn: 2, step: 1, callId, name: 'bash', arguments: JSON.stringify({ command }) })
}

function suggested(callId: string, data: object): SessionEvent {
  return result(callId, JSON.stringify({ ok: true, data }))
}

function userMessage(source: object): SessionEvent {
  return event('user/message', { role: 'user', id: 'msg-1', content: [{ type: 'text', text: 'message' }], source })
}

const decided = (reviewId: string, action: string): SessionEvent =>
  userMessage({ kind: 'research-review', reviewId, action, form: 'notice', summary: `Review ${reviewId}: ${action}` })

const asked = (reviewId: string): SessionEvent =>
  userMessage({ kind: 'research-review-question', reviewId, form: 'notice', summary: `Asked about review ${reviewId}: why?` })

/** The suggestion without the time its result was logged, which each run of the spec assigns afresh. */
function withoutTime(suggestion: LoopSuggestion | undefined): Omit<LoopSuggestion, 'at'> | undefined {
  if (suggestion === undefined) return undefined
  const { at: _at, ...rest } = suggestion
  return rest
}

const pausedLoopEvents = [
  call('c-loop', 'workflow', { name: 'research-loop', args: loopArgs }),
  event('tool-workflow/run-start', { runId: 'wf-1', name: 'research-loop' }),
  event('tool-workflow/run-end', { runId: 'wf-1', stopReason: 'completed' }),
  returned('c-loop', pausedLoop),
]

const pausedPaperEvents = [
  call('c-paper', 'workflow', { name: 'paper-writing', args: paperArgs }),
  event('tool-workflow/run-start', { runId: 'wf-p', name: 'paper-writing' }),
  event('tool-workflow/run-end', { runId: 'wf-p', stopReason: 'completed' }),
  returned('c-paper', pausedPaper),
]

describe('experiments and outline review fold', () => {
  it('opens an experiments review on the paused research run and follows it to its resume', () => {
    const paused = fold(pausedLoopEvents)
    expect(paused.runs[0]).toMatchObject({ workspace: '/ws/study', saBin: '/opt/sa/sagent', stop: { reason: 'awaiting-review', detail: 'rv-e' } })
    expect(paused.runs[0]?.gateReview).toEqual(experimentsReview)
    expect(undefinedPaths(toResearchView(paused))).toEqual([])
    expect(researchLoopProjection.stateSchema.parse(paused)).toEqual(paused)

    const question = fold([asked('rv-e')], paused)
    expect(question.runs[0]?.gateReview?.askedAt).toEqual(expect.any(Number))
    const suggestion = fold([suggestCall('c-s', 'rv-e'), suggested('c-s', {
      suggestion_id: 'sg-e',
      review_id: 'rv-e',
      gate: 'experiments',
      by: 'agent',
      note: 'e2 repeats e1',
      items: [{ key: 'e2', status: 'rejected', fields: {} }, { key: 'e1', fields: { title: 'Warmup only', role: 'exploratory' } }],
      added: [{ title: 'Longer warmup', question: 'Does twice the warmup help?', role: 'confirmatory' }, { question: 'no title' }],
      hint: 'reuse the e1 baseline',
    })], question)
    expect(suggestion.calls).toEqual(question.calls)
    expect(withoutTime(suggestion.runs[0]?.gateReview?.suggestion)).toEqual({
      suggestionId: 'sg-e',
      note: 'e2 repeats e1',
      items: [{ key: 'e2', status: 'rejected' }, { key: 'e1', title: 'Warmup only', role: 'exploratory' }],
      addedExperiments: [{ title: 'Longer warmup', question: 'Does twice the warmup help?', role: 'confirmatory' }],
      hint: 'reuse the e1 baseline',
    })
    expect(researchLoopProjection.wire.viewSchema.parse(toResearchView(suggestion))).toEqual(toResearchView(suggestion))

    const answered = fold([event('turn/end', { turn: 2, reason: { kind: 'completed' } })], suggestion)
    expect(answered.runs[0]?.gateReview?.askedAt).toBeUndefined()
    expect(fold([event('turn/end', { turn: 3, reason: { kind: 'completed' } })], answered)).toBe(answered)

    expect(fold([decided('rv-other', 'approve')], answered)).toBe(answered)
    const decision = fold([decided('rv-e', 'approve')], answered)
    expect(decision.runs[0]?.gateReview).toMatchObject({ status: 'decided', action: 'approve' })
    expect(fold([suggestCall('c-late', 'rv-e')], decision)).toBe(decision)

    const resumed = fold([call('c-resume', 'workflow', { name: 'research-loop', args: { ...loopArgs, resume: { reviewId: 'rv-e' } } })], decision)
    expect(resumed.runs[0]?.gateReview).toMatchObject({ status: 'resumed', action: 'approve' })
  })

  it('opens an outline review on the paused paper and records a stopped resume', () => {
    const paused = fold(pausedPaperEvents)
    expect(paused.papers[0]).toMatchObject({ workspace: '/ws/study', saBin: '/opt/sa/sagent' })
    expect(paused.papers[0]?.gateReview).toEqual(outlineReview)
    expect(undefinedPaths(toResearchView(paused))).toEqual([])

    const suggestion = fold([suggestCall('c-s', 'rv-o'), suggested('c-s', {
      suggestion_id: 'sg-o',
      review_id: 'rv-o',
      gate: 'outline',
      by: 'agent',
      note: null,
      items: [{ key: 'curve', status: 'approved', fields: { section: 'discussion' } }],
      added: [{ kind: 'table', title: 'Rates', section: 'results' }, { kind: 'chart', title: 'x', section: 'results' }],
      outline: { title: 'Warmup widens the range' },
      hint: 'cite e1',
    })], paused)
    expect(withoutTime(suggestion.papers[0]?.gateReview?.suggestion)).toEqual({
      suggestionId: 'sg-o',
      items: [{ key: 'curve', status: 'approved', section: 'discussion' }],
      addedOutlineItems: [{ kind: 'table', title: 'Rates', section: 'results' }],
      outline: { title: 'Warmup widens the range' },
      hint: 'cite e1',
    })

    const stopped = fold([
      decided('rv-o', 'stop'),
      call('c-resume', 'workflow', { name: 'paper-writing', args: { ...paperArgs, resume: { reviewId: 'rv-o' } } }),
      event('tool-workflow/run-start', { runId: 'wf-p2', name: 'paper-writing' }),
      event('tool-workflow/run-end', { runId: 'wf-p2', stopReason: 'completed' }),
      returned('c-resume', { started: false, reason: 'stopped-by-user', note: 'not worth a paper yet' }),
    ], suggestion)
    expect(stopped.papers[0]?.gateReview).toMatchObject({ status: 'resumed', action: 'stop' })
    expect(stopped.papers[1]?.stop).toEqual({ reason: 'stopped-by-user', detail: 'not worth a paper yet' })
    expect(stopped.papers[1]?.gateReview).toBeUndefined()
  })

  it('closes an experiments or outline review that a shell sagent review decide decided', () => {
    const decideCall = (callId: string, reviewId: string): SessionEvent => event('tool/call', {
      turn: 2, step: 1, callId, name: 'bash',
      arguments: JSON.stringify({ command: `/opt/sa/sagent -w /ws/study review decide ${reviewId} --file - --json <<'SA_JSON'\n{"action": "stop"}\nSA_JSON` }),
    })
    const decidedBy = (reviewId: string, action: string): object => ({ review_id: reviewId, status: 'decided', decision: { action } })
    const paused = fold(pausedLoopEvents)
    const closed = fold([decideCall('c-d', 'rv-e'), suggested('c-d', decidedBy('rv-e', 'stop'))], paused)
    expect(closed.runs[0]?.gateReview).toMatchObject({ status: 'decided', action: 'stop' })
    expect(closed.calls).toEqual(paused.calls)
    expect(researchLoopProjection.stateSchema.parse(fold([decideCall('c-d', 'rv-e')], paused))).toEqual(fold([decideCall('c-d', 'rv-e')], paused))

    const paper = fold(pausedPaperEvents)
    expect(fold([decideCall('c-d', 'rv-o'), suggested('c-d', decidedBy('rv-o', 'approve'))], paper).papers[0]?.gateReview)
      .toMatchObject({ status: 'decided', action: 'approve' })

    // A rejected or failed decision, one for another review, or one with no action leaves the card open.
    for (const outcome of [
      result('c-d', JSON.stringify({ ok: false, error: { code: 'STATE_CONFLICT', message: 'expired', details: { status: 'expired' } } })),
      event('tool/result', {
        turn: 2, step: 1,
        message: { role: 'tool', source: { kind: 'tool', callId: 'c-d' }, toolCallId: 'c-d', content: [{ type: 'text', text: JSON.stringify({ ok: true, data: decidedBy('rv-e', 'stop') }) }], isError: true },
      }),
      suggested('c-d', decidedBy('rv-other', 'stop')),
      suggested('c-d', { review_id: 'rv-e', decision: { action: 'pause' } }),
    ]) {
      expect(fold([decideCall('c-d', 'rv-e'), outcome], paused).runs[0]?.gateReview?.status).toBe('open')
    }
    expect(fold([decideCall('c-d', 'rv-other')], paused)).toBe(paused)
  })

  it.each([
    { name: 'a review without an id', payload: { ...pausedLoop, review: { ...pausedLoop.review, reviewId: '' } } },
    { name: 'a gate this fold does not know', payload: { ...pausedLoop, review: { ...pausedLoop.review, gate: 'budget' } } },
    { name: 'an experiments review that lists no experiment', payload: { ...pausedLoop, review: { ...pausedLoop.review, experiments: [{ key: 'bad' }] } } },
    { name: 'an outline review without a title', payload: { ...pausedPaper, review: { ...pausedPaper.review, outline: { items: [] } } } },
  ])('opens no review for $name', ({ payload }) => {
    expect(mapGateReview(payload)).toBeUndefined()
  })
})

const experimentsApprove: ExperimentsDecision = {
  gate: 'experiments',
  action: 'approve',
  items: [{ key: 'e1', status: 'approved', edits: { title: 'Warmup only', role: 'exploratory' } }, { key: 'e2', status: 'rejected' }],
  added: [{ title: 'Longer warmup', question: 'Does twice the warmup help?', role: 'confirmatory' }],
  hint: 'reuse the e1 baseline',
  note: 'the budget is tight',
}

const outlineApprove: OutlineDecision = {
  gate: 'outline',
  action: 'approve',
  title: 'Warmup widens the range',
  items: [{ key: 'curve', status: 'approved', edits: { section: 'discussion' } }],
  added: [{ kind: 'table', title: 'Rates', section: 'results' }],
  hint: 'cite e1',
}

describe('experiments and outline decisions', () => {
  it('writes an experiments decision under sagent field names and describes it for the model', () => {
    expect(toSagentDecision(experimentsApprove)).toEqual({
      action: 'approve',
      items: [{ key: 'e1', status: 'approved', fields: { title: 'Warmup only', role: 'exploratory' } }, { key: 'e2', status: 'rejected', fields: {} }],
      added: [{ title: 'Longer warmup', question: 'Does twice the warmup help?', role: 'confirmatory' }],
      hint: 'reuse the e1 baseline',
      note: 'the budget is tight',
    })
    expect(describeDecision(experimentsReview, 'rd-1', experimentsApprove)).toEqual({
      text: [
        'The user decided review rv-e of round rd-1 (experiments gate): approve.',
        'Approved experiments: e1 (edited: title, role).',
        'Rejected experiments: e2.',
        'Experiments added by the user: 1.',
        'Note for the round\'s nodes: reuse the e1 baseline',
        'Note: the budget is tight',
        'This decision is already recorded in the workspace ledger; do not record it again.',
        'Resume now: call the workflow that paused with the same name and args, plus resume: {reviewId: "rv-e"}.',
      ].join('\n'),
      summary: 'Review rv-e: 1 approved, 1 rejected, 1 added',
    })
    const stop: ExperimentsDecision = { gate: 'experiments', action: 'stop' }
    expect(toSagentDecision(stop)).toEqual({ action: 'stop' })
    expect(describeDecision(experimentsReview, 'rd-1', stop).summary).toBe('Review rv-e: stop the loop')
    expect(describeDecision(experimentsReview, 'rd-1', stop).text).toContain('Stop the research loop before this round runs.')
  })

  it('writes an outline decision under sagent field names and describes it for the model', () => {
    expect(toSagentDecision(outlineApprove)).toEqual({
      action: 'approve',
      title: 'Warmup widens the range',
      items: [{ key: 'curve', status: 'approved', fields: { section: 'discussion' } }],
      added: [{ kind: 'table', title: 'Rates', section: 'results' }],
      hint: 'cite e1',
    })
    expect(describeDecision(outlineReview, undefined, outlineApprove)).toEqual({
      text: [
        'The user decided review rv-o (outline gate): approve.',
        'Changed: title.',
        'Kept figures and tables: curve (edited: section).',
        'Dropped figures and tables: none.',
        'Figures and tables added by the user: 1.',
        'Note for the writers: cite e1',
        'This decision is already recorded in the workspace ledger; do not record it again.',
        'Resume now: call the workflow that paused with the same name and args, plus resume: {reviewId: "rv-o"}.',
      ].join('\n'),
      summary: 'Review rv-o: write the paper with changes',
    })
    const asOutlined: OutlineDecision = { gate: 'outline', action: 'approve', items: [{ key: 'curve', status: 'approved' }] }
    expect(toSagentDecision(asOutlined)).toEqual({ action: 'approve', items: [{ key: 'curve', status: 'approved', fields: {} }], added: [] })
    expect(describeDecision(outlineReview, undefined, asOutlined).summary).toBe('Review rv-o: write the paper as outlined')
    expect(describeDecision(outlineReview, undefined, asOutlined).text).toContain('Title and thesis: unchanged.')
    const dropped: OutlineDecision = { gate: 'outline', action: 'approve', items: [{ key: 'curve', status: 'rejected' }] }
    expect(describeDecision(outlineReview, undefined, dropped).summary).toBe('Review rv-o: write the paper with changes')
    const stop: OutlineDecision = { gate: 'outline', action: 'stop', note: 'not yet' }
    expect(toSagentDecision(stop)).toEqual({ action: 'stop', note: 'not yet' })
    expect(describeDecision(outlineReview, undefined, stop).summary).toBe('Review rv-o: stop the paper')
  })

  it('tells the model how to suggest changes to a research plan or an outline', () => {
    const where = { roundId: 'rd-1', workspace: '/ws/study', saBin: '/opt/sa/sagent' }
    const plan = describeQuestion(experimentsReview, where, 'Is e2 needed?', undefined).text
    expect(plan).toContain('The user asks about open review rv-e of round rd-1 (experiments gate):\nIs e2 needed?')
    expect(plan).toContain('/opt/sa/sagent -w /ws/study review suggest rv-e --file - --json <<\'SA_JSON\'\n{"items": [{"key": "<experiment id>"')
    expect(plan).toContain('The plan freezes once a run starts.')
    const outline = describeQuestion(outlineReview, { workspace: '/ws/study', saBin: 'sagent' }, 'Do we need the curve?', '{"action":"approve"}').text
    expect(outline).toContain('The user asks about open review rv-o (outline gate):')
    expect(outline).toContain('The review card holds this unsubmitted draft (sagent decision JSON):\n{"action":"approve"}')
    expect(outline).toContain('"added": [{"kind": "<figure|table>", "title": "<title>", "section": "<section>"}]')
    expect(outline).toContain('added figures and tables, and a hint.')
  })
})

function logPausedLoop(agent: Agent): void {
  logWorkflow(agent, { callId: 'c-loop', runId: 'wf-1', name: 'research-loop', args: loopArgs, payload: pausedLoop })
}

function logPausedPaper(agent: Agent): void {
  logWorkflow(agent, { callId: 'c-paper', runId: 'wf-p', name: 'paper-writing', args: paperArgs, payload: pausedPaper })
}

const decideArgv = (reviewId: string): string[] =>
  ['/usr/bin/confine', '/opt/sa/sagent', '-w', '/ws/study', 'review', 'decide', reviewId, '--file', '-', '--json']

describe('experiments and outline review service', () => {
  it('records an experiments decision with the sagent and workspace the research run named', async () => {
    const f = await serviceFixture()
    logPausedLoop(f.agent)
    await expect(f.service.decideReview(f.agent, 'rv-e', experimentsApprove)).resolves.toEqual({ status: 'recorded' })
    expect(f.spawns.map(spawn => [spawn.argv, spawn.cwd])).toEqual([[decideArgv('rv-e'), '/ws/study']])
    expect(JSON.parse(f.spawns[0]?.stdin ?? '')).toEqual(toSagentDecision(experimentsApprove))
    expect(f.followups[0]?.source).toEqual({
      kind: 'research-review', reviewId: 'rv-e', action: 'approve', form: 'notice', summary: 'Review rv-e: 1 approved, 1 rejected, 1 added',
    })
    expect(f.followups[0]?.content).toEqual([{ type: 'text', text: describeDecision(experimentsReview, 'rd-1', experimentsApprove).text }])
  })

  it('records an outline decision with the sagent and workspace the paper named', async () => {
    const f = await serviceFixture()
    logPausedPaper(f.agent)
    await expect(f.service.decideReview(f.agent, 'rv-o', { gate: 'outline', action: 'stop', note: 'not yet' })).resolves.toEqual({ status: 'recorded' })
    expect(f.spawns[0]?.argv).toEqual(decideArgv('rv-o'))
    expect(JSON.parse(f.spawns[0]?.stdin ?? '')).toEqual({ action: 'stop', note: 'not yet' })
    expect(f.followups[0]?.source).toMatchObject({ reviewId: 'rv-o', action: 'stop', summary: 'Review rv-o: stop the paper' })
  })

  it('refuses a decision or draft for another gate without running sagent', async () => {
    const f = await serviceFixture()
    logPausedLoop(f.agent)
    await expect(f.service.decideReview(f.agent, 'rv-e', outlineApprove)).resolves.toEqual({ status: 'refused', reason: 'wrong-action' })
    const asHypotheses = { gate: 'hypotheses', action: 'approve', items: [{ key: 'e1', status: 'approved' }] } as const
    await expect(f.service.decideReview(f.agent, 'rv-e', asHypotheses)).resolves.toEqual({ status: 'refused', reason: 'wrong-action' })
    await expect(f.service.decideReview(f.agent, 'rv-e', { gate: 'failure', action: 'stop' })).resolves.toEqual({ status: 'refused', reason: 'wrong-action' })
    expect(f.service.askReview(f.agent, 'rv-e', 'why?', outlineApprove))
      .toEqual({ status: 'refused', reason: 'invalid', message: 'the draft does not decide the experiments gate' })
    expect(f.spawns).toEqual([])
    expect(f.followups).toEqual([])
  })

  it('names the gate in every decision the Remote accepts', () => {
    // The Remote codec takes the first union member that parses and strips undeclared fields, so only a gate literal
    // on every member keeps an experiments or outline decision from parsing as a hypotheses or failure decision.
    expectTypeOf<AnyReviewDecision['gate']>().toEqualTypeOf<ReviewGate>()
  })

  it('sends an outline question with its draft and the paper\'s sagent', async () => {
    const f = await serviceFixture()
    logPausedPaper(f.agent)
    expect(f.service.askReview(f.agent, 'rv-o', 'Do we need the curve?', outlineApprove)).toEqual({ status: 'sent' })
    expect(f.followups[0]?.source).toEqual({
      kind: 'research-review-question', reviewId: 'rv-o', form: 'notice', summary: 'Asked about review rv-o: Do we need the curve?',
    })
    const text = JSON.stringify(f.followups[0]?.content)
    expect(text).toContain('/opt/sa/sagent -w /ws/study review suggest rv-o')
    expect(text).toContain(JSON.stringify(JSON.stringify(toSagentDecision(outlineApprove))).slice(1, -1))
  })

  it('reads the autonomy level of a Session that ran only the research loop', async () => {
    const f = await serviceFixture({ stdout: JSON.stringify({ ok: true, data: { level: 'checkpoints', gates: ['experiments', 'outline'], default: true } }) })
    logPausedLoop(f.agent)
    await expect(f.service.autonomy(f.agent)).resolves.toEqual({ status: 'ok', level: 'checkpoints', gates: ['experiments', 'outline'], isDefault: true })
    expect(f.spawns[0]?.argv).toEqual(['/usr/bin/confine', '/opt/sa/sagent', '-w', '/ws/study', 'campaign', 'autonomy', '--json'])
  })
})

const shown = {
  guidance: [
    {
      guidance_id: 'g-1', text: 'Prefer confirmatory experiments', scope: 'research', pattern_id: 'pt-1', from_reviews: ['rv-a', 'rv-b'],
      adopted_at: '2026-12-01T00:00:00Z', adopted_by: 'human',
    },
    {
      guidance_id: 'g-0', text: 'Old rule', scope: 'all', pattern_id: null, from_reviews: [], adopted_at: '2026-11-01T00:00:00Z',
      adopted_by: 'human', retired_at: '2026-11-20T00:00:00Z',
    },
    { guidance_id: 'g-bad', text: 'x', scope: 'everywhere' },
  ],
  patterns: [{
    pattern_id: 'pt-2',
    kind: 'rejected-role',
    scope: 'campaign',
    text: 'Reject rounds of only exploratory experiments',
    summary: 'You rejected 3 exploratory experiments',
    count: 3,
    reviews: ['rv-c', 'rv-d', 'rv-e'],
    examples: ['e2: seed spread', { from: 'old', to: 'new' }, { run_id: 'r3', reason: 'unstable' }, 7],
  }],
}

const guidanceRead = {
  status: 'ok',
  guidance: [
    {
      guidanceId: 'g-1', text: 'Prefer confirmatory experiments', scope: 'research', fromReviews: ['rv-a', 'rv-b'], patternId: 'pt-1',
      adoptedAt: '2026-12-01T00:00:00Z',
    },
    { guidanceId: 'g-0', text: 'Old rule', scope: 'all', fromReviews: [], adoptedAt: '2026-11-01T00:00:00Z', retiredAt: '2026-11-20T00:00:00Z' },
  ],
  patterns: [{
    patternId: 'pt-2',
    scope: 'campaign',
    text: 'Reject rounds of only exploratory experiments',
    summary: 'You rejected 3 exploratory experiments',
    count: 3,
    reviews: ['rv-c', 'rv-d', 'rv-e'],
    examples: ['e2: seed spread', 'old → new', 'r3: unstable'],
  }],
}

describe('standing guidance', () => {
  const guidanceFixture = async (stdout: string = JSON.stringify({ ok: true, data: shown })) => {
    const f = await serviceFixture({ stdout })
    logPausedPaper(f.agent)
    return f
  }
  const commands = (f: Awaited<ReturnType<typeof guidanceFixture>>): string[][] => f.spawns.map(spawn => spawn.argv.slice(4))

  it('reads the guidance and proposed patterns of the newest workspace', async () => {
    const f = await guidanceFixture()
    await expect(f.service.guidance(f.agent)).resolves.toEqual(guidanceRead)
    expect(f.spawns[0]?.argv).toEqual(['/usr/bin/confine', '/opt/sa/sagent', '-w', '/ws/study', 'guidance', 'show', '--json'])
  })

  it.each([
    {
      name: 'adopts a reworded pattern',
      change: { action: 'adopt', patternId: 'pt-2', text: 'Reject exploratory-only rounds', scope: 'research' },
      args: ['guidance', 'add', '--pattern', 'pt-2', '--text', 'Reject exploratory-only rounds', '--scope', 'research', '--json'],
    },
    { name: 'adopts a pattern as proposed', change: { action: 'adopt', patternId: 'pt-2' }, args: ['guidance', 'add', '--pattern', 'pt-2', '--json'] },
    {
      name: 'adds the user\'s own guidance',
      change: { action: 'adopt', text: 'Cite the ledger', scope: 'all' },
      args: ['guidance', 'add', '--text', 'Cite the ledger', '--scope', 'all', '--json'],
    },
    { name: 'dismisses a pattern', change: { action: 'dismiss', patternId: 'pt-2' }, args: ['guidance', 'dismiss', 'pt-2', '--json'] },
    { name: 'retires an entry', change: { action: 'retire', guidanceId: 'g-1' }, args: ['guidance', 'retire', 'g-1', '--json'] },
  ] as const)('$name, then reads the guidance again', async ({ change, args }) => {
    const f = await guidanceFixture()
    await expect(f.service.guidance(f.agent, change)).resolves.toEqual(guidanceRead)
    expect(commands(f)).toEqual([args, ['guidance', 'show', '--json']])
  })

  it('reports a change sagent rejected without reading the guidance again', async () => {
    const f = await guidanceFixture(JSON.stringify({ ok: false, error: { code: 'USAGE', message: 'unknown pattern pt-9' } }))
    await expect(f.service.guidance(f.agent, { action: 'dismiss', patternId: 'pt-9' }))
      .resolves.toEqual({ status: 'refused', reason: 'invalid', message: 'unknown pattern pt-9' })
    expect(commands(f)).toEqual([['guidance', 'dismiss', 'pt-9', '--json']])
  })

  it('refuses without a workspace or a live root, before running sagent', async () => {
    const f = await serviceFixture()
    await expect(f.service.guidance(f.agent)).resolves.toEqual({ status: 'refused', reason: 'no-workspace' })
    logPausedPaper(f.agent)
    const other = { ...f.agent } as Agent
    await expect(f.service.guidance(other, { action: 'retire', guidanceId: 'g-1' })).resolves.toEqual({ status: 'refused', reason: 'not-live-root' })
    expect(f.spawns).toEqual([])
  })

  it.each([
    { name: 'data without guidance lists', stdout: JSON.stringify({ ok: true, data: { guidance: [] } }), result: { message: 'sagent reported no guidance' } },
    { name: 'a command that printed no JSON', stdout: 'boom', result: {} },
  ])('reports $name as unavailable', async ({ stdout, result }) => {
    const f = await guidanceFixture(stdout)
    await expect(f.service.guidance(f.agent)).resolves.toMatchObject({ status: 'refused', reason: 'unavailable', ...result })
  })
})
