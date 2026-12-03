/**
 * Follow-up messages about a paused review: a recorded decision that resumes the paused workflow, and a question the
 * model answers with suggestions.
 */

import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { LoopReview } from '../shared/campaign-types.ts'
import { isStageDecision } from '../shared/review.ts'
import type {
  AnyReviewDecision, CandidateExclusion, ExperimentsDecision, ItemDecision, OutlineDecision, PlanChanges, ProposalDecision, RetryOverrides,
  StageDecision,
} from '../types.ts'

/** Review ids and questions shown in the notice summary are clipped so the summary stays one short line. */
const MAX_SUMMARY_ID_CHARS = 48
const MAX_SUMMARY_QUESTION_CHARS = 80

/** Model-facing text and the one-line notice summary for one recorded decision. */
export interface DecisionMessage {
  readonly text: string
  readonly summary: string
}

function keyList(items: readonly (ProposalDecision | ItemDecision<object>)[], status: ProposalDecision['status']): string {
  const keys = items.filter(item => item.status === status).map((item) => {
    const edited = Object.keys(item.edits ?? {})
    return edited.length === 0 ? item.key : `${item.key} (edited: ${edited.join(', ')})`
  })
  return keys.length === 0 ? 'none' : keys.join(', ')
}

function overrideList(overrides: RetryOverrides): string {
  return [
    ...(overrides.maxHypotheses === undefined ? [] : [`propose ${overrides.maxHypotheses} hypotheses`]),
    ...(overrides.lenses === undefined ? [] : [`use lenses ${overrides.lenses.join(', ')}`]),
  ].join('; ')
}

function planList(plan: PlanChanges): string {
  return [
    ...(plan.strategy === undefined ? [] : [plan.strategy === 'explore' ? 'explore new idea families' : 'exploit the best runs']),
    ...(plan.maxHypotheses === undefined ? [] : [`propose ${plan.maxHypotheses} hypotheses`]),
    ...(plan.maxRuns === undefined ? [] : [`at most ${plan.maxRuns} runs`]),
    ...(plan.runTimeoutS === undefined ? [] : [`run timeout ${plan.runTimeoutS} s`]),
  ].join('; ')
}

function exclusionList(exclude: readonly CandidateExclusion[]): string {
  return exclude.map(entry => `${entry.runId} (${entry.reason})`).join('; ')
}

function stageLines(decision: StageDecision): { lines: string[]; brief: string } {
  switch (decision.gate) {
    case 'plan': {
      if (decision.action === 'stop') return { lines: ['End this round before it runs and stop the campaign.'], brief: 'stop the campaign' }
      const changes = decision.plan === undefined ? '' : planList(decision.plan)
      return {
        lines: [
          changes === '' ? 'Run the round as planned.' : `Run the round with these plan changes: ${changes}.`,
          ...(decision.hint === undefined ? [] : [`Note for the scout and proposers: ${decision.hint}`]),
        ],
        brief: changes === '' ? 'run the round as planned' : 'run the round with changes',
      }
    }
    case 'results': {
      const exclude = decision.exclude ?? []
      const close = decision.action === 'stop' ? 'Close this round, then stop the campaign.' : 'Close this round and continue the campaign.'
      return {
        lines: [close, exclude.length === 0 ? 'Excluded candidates: none.' : `Excluded candidates: ${exclusionList(exclude)}.`],
        brief: `${decision.action === 'stop' ? 'close and stop' : 'close the round'}${exclude.length === 0 ? '' : `, ${exclude.length} excluded`}`,
      }
    }
    case 'experiments':
      return experimentsLines(decision)
    case 'outline':
      return outlineLines(decision)
    default:
      return assertNever(decision, 'stage review decision')
  }
}

function experimentsLines(decision: ExperimentsDecision): { lines: string[]; brief: string } {
  if (decision.action === 'stop') return { lines: ['Stop the research loop before this round runs.'], brief: 'stop the loop' }
  const added = decision.added?.length ?? 0
  const approved = decision.items.filter(item => item.status === 'approved').length
  const rejected = decision.items.length - approved
  return {
    lines: [
      `Approved experiments: ${keyList(decision.items, 'approved')}.`,
      `Rejected experiments: ${keyList(decision.items, 'rejected')}.`,
      `Experiments added by the user: ${added}.`,
      ...(decision.hint === undefined ? [] : [`Note for the round's nodes: ${decision.hint}`]),
    ],
    brief: `${approved} approved, ${rejected} rejected${added === 0 ? '' : `, ${added} added`}`,
  }
}

function outlineLines(decision: OutlineDecision): { lines: string[]; brief: string } {
  if (decision.action === 'stop') return { lines: ['Stop the paper at its outline.'], brief: 'stop the paper' }
  const changed = [...(decision.title === undefined ? [] : ['title']), ...(decision.thesis === undefined ? [] : ['thesis'])]
  const added = decision.added?.length ?? 0
  const dropped = decision.items.filter(item => item.status === 'rejected').length
  const edited = changed.length > 0 || added > 0 || dropped > 0 || decision.items.some(item => item.edits !== undefined)
  return {
    lines: [
      changed.length === 0 ? 'Title and thesis: unchanged.' : `Changed: ${changed.join(', ')}.`,
      `Kept figures and tables: ${keyList(decision.items, 'approved')}.`,
      `Dropped figures and tables: ${keyList(decision.items, 'rejected')}.`,
      `Figures and tables added by the user: ${added}.`,
      ...(decision.hint === undefined ? [] : [`Note for the writers: ${decision.hint}`]),
    ],
    brief: edited ? 'write the paper with changes' : 'write the paper as outlined',
  }
}

function decisionLines(decision: AnyReviewDecision): { lines: string[]; brief: string } {
  if (isStageDecision(decision)) return stageLines(decision)
  switch (decision.action) {
    case 'approve': {
      const added = decision.added?.length ?? 0
      const approved = decision.items.filter(item => item.status === 'approved').length
      const rejected = decision.items.filter(item => item.status === 'rejected').length
      return {
        lines: [
          `Approved: ${keyList(decision.items, 'approved')}.`,
          `Rejected: ${keyList(decision.items, 'rejected')}.`,
          `Deferred: ${keyList(decision.items, 'deferred')}.`,
          `Added by the user: ${added}.`,
        ],
        brief: `${approved} approved, ${rejected} rejected${added === 0 ? '' : `, ${added} added`}`,
      }
    }
    case 'retry':
      return {
        lines: [
          `Retry from: ${decision.from}.`,
          ...(decision.hint === undefined ? [] : [`Hint for the retried stage: ${decision.hint}`]),
          ...(decision.overrides === undefined ? [] : [`For this attempt: ${overrideList(decision.overrides)}.`]),
        ],
        brief: `retry from ${decision.from}`,
      }
    case 'skip':
      return { lines: ['End this round and continue the campaign.'], brief: 'skip this round' }
    case 'stop':
      return { lines: ['End this round and stop the campaign.'], brief: 'stop the campaign' }
  }
}

/**
 * Describe a decision the Host recorded with `sagent review decide`.
 * @param review - the open review the decision answers.
 * @param roundId - the paused round, when the log names it.
 * @param decision - the decision as recorded.
 * @returns the follow-up text and its notice summary.
 */
export function describeDecision(review: LoopReview, roundId: string | undefined, decision: AnyReviewDecision): DecisionMessage {
  const { lines, brief } = decisionLines(decision)
  const round = roundId === undefined ? '' : ` of round ${roundId}`
  const text = [
    `The user decided review ${review.reviewId}${round} (${review.gate} gate): ${decision.action}.`,
    ...lines,
    ...(decision.note === undefined ? [] : [`Note: ${decision.note}`]),
    'This decision is already recorded in the workspace ledger; do not record it again.',
    `Resume now: call the workflow that paused with the same name and args, plus resume: {reviewId: "${review.reviewId}"}.`,
  ].join('\n')
  return { text, summary: `Review ${summaryId(review.reviewId)}: ${brief}` }
}

function summaryId(reviewId: string): string {
  return reviewId.length <= MAX_SUMMARY_ID_CHARS ? reviewId : `${reviewId.slice(0, MAX_SUMMARY_ID_CHARS - 1)}…`
}

/** A single quote inside a single-quoted shell word: close the quote, escape one, reopen. */
const ESCAPED_QUOTE = '\'\\\'\''

/** Quote one shell word so the model can paste the command unchanged. */
function shellWord(value: string): string {
  return /^[\w./:@%+=-]+$/u.test(value) ? value : `'${value.replaceAll('\'', ESCAPED_QUOTE)}'`
}

/** The suggestion JSON the model writes for this gate, with the values this review accepts. */
function suggestionExample(review: LoopReview): string {
  switch (review.gate) {
    case 'hypotheses':
      return '{"items": [{"key": "p1", "status": "approved", "fields": {"statement": "<revised statement>"}}], '
        + '"added": [{"statement": "<new hypothesis>", "falsifiable_prediction": "<prediction>"}], "note": "<your answer>"}'
    case 'plan': {
      const plan = review.plan
      const runs = plan === undefined ? '<runs>' : `<1-${plan.maxRuns}>`
      const timeout = plan === undefined ? '<seconds>' : `<60-${plan.runTimeoutS}>`
      return `{"plan": {"strategy": "<exploit|explore>", "max_hypotheses": <1-10>, "max_runs": ${runs}, "run_timeout_s": ${timeout}}, `
        + '"hint": "<note for the scout and proposers>", "note": "<your answer>"}'
    }
    case 'results':
      return '{"exclude": [{"run_id": "<a listed candidate>", "reason": "<why it should not be chosen>"}], "note": "<your answer>"}'
    case 'failure':
      return failureExample(review)
    case 'experiments':
      return '{"items": [{"key": "<experiment id>", "status": "<approved|rejected>", "fields": {"title": "<revised title>", '
        + '"hypothesis": "<revised hypothesis>", "role": "<confirmatory|exploratory>"}}], '
        + '"added": [{"title": "<new experiment>", "question": "<question>", "role": "exploratory"}], '
        + '"hint": "<note for the round\'s nodes>", "note": "<your answer>"}'
    case 'outline':
      return '{"title": "<revised title>", "thesis": "<revised thesis>", '
        + '"items": [{"key": "<item id>", "status": "<approved|rejected>", "fields": {"title": "<revised title>", "section": "<section>"}}], '
        + '"added": [{"kind": "<figure|table>", "title": "<title>", "section": "<section>"}], "hint": "<note for the writers>", "note": "<your answer>"}'
    default:
      return assertNever(review.gate, 'review gate')
  }
}

function failureExample(review: LoopReview): string {
  const from = review.failure?.retryFrom.join('|') || 'scout'
  const tune = review.failure?.tune
  const overrides = [
    ...(tune?.maxHypotheses === undefined ? [] : ['"max_hypotheses": <1-10>']),
    ...(tune?.lenses === undefined ? [] : [`"lenses": <subset of ${JSON.stringify(tune.lenses)}>`]),
  ]
  return `{"action": "retry", "from": "<${from}>", "hint": "<what the retried stage should change>", `
    + `${overrides.length === 0 ? '' : `"overrides": {${overrides.join(', ')}}, `}"note": "<your answer>"}`
}

/** Where the paused workflow's `sagent` runs: the round it paused, and the executable and workspace its call named. */
export interface ReviewWorkspace {
  readonly roundId?: string | undefined
  readonly workspace?: string | undefined
  readonly saBin: string
}

/**
 * Describe the user's question about an open review for a follow-up turn: the question, the card's unsubmitted
 * draft as sagent decision JSON, and the `sagent review suggest` call that records proposed changes.
 * @param review - the open review the question is about.
 * @param where - the paused round's id when a round paused, the workspace, and the `sagent` executable.
 * @param question - the user's question.
 * @param draft - the card's unsubmitted decision JSON under sagent's field names, when the user changed anything.
 * @returns the follow-up text and its notice summary.
 */
export function describeQuestion(review: LoopReview, where: ReviewWorkspace, question: string, draft: string | undefined): DecisionMessage {
  const round = where.roundId === undefined ? '' : ` of round ${where.roundId}`
  const workspace = where.workspace === undefined ? '' : ` -w ${shellWord(where.workspace)}`
  const text = [
    `The user asks about open review ${review.reviewId}${round} (${review.gate} gate):`,
    question,
    ...(draft === undefined ? [] : ['', 'The review card holds this unsubmitted draft (sagent decision JSON):', draft]),
    '',
    'Answer the user. To propose changes, record them in one call; the review card shows them and the user decides:',
    `${shellWord(where.saBin)}${workspace} review suggest ${shellWord(review.reviewId)} --file - --json <<'SA_JSON'`,
    suggestionExample(review),
    'SA_JSON',
    ...(review.gate === 'hypotheses' ? ['The card can accept a verdict, a statement, or a falsifiable_prediction; put other advice in the note.'] : []),
    ...(review.gate === 'plan' ? ['List only the plan fields you would change; the run budget and timeout cannot exceed the plan.'] : []),
    ...(review.gate === 'results' ? ['Exclusion only removes candidates: a run that failed verification is never a candidate.'] : []),
    ...(review.gate === 'experiments'
      ? ['The card can accept a verdict, title, question, hypothesis, or role per experiment, added experiments, and a hint. '
        + 'The plan freezes once a run starts.']
      : []),
    ...(review.gate === 'outline'
      ? ['The card can accept a title, a thesis, a verdict, title, or section per figure or table, added figures and tables, '
        + 'and a hint.']
      : []),
    'List only what you would change. A suggestion changes nothing by itself. Do not decide the review, and do not resume the paused workflow.',
  ].join('\n')
  const asked = question.length <= MAX_SUMMARY_QUESTION_CHARS ? question : `${question.slice(0, MAX_SUMMARY_QUESTION_CHARS - 1)}…`
  return { text, summary: `Asked about review ${summaryId(review.reviewId)}: ${asked}` }
}
