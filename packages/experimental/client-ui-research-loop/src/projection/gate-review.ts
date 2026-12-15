/**
 * Pure fold of the reviews a research-loop round pauses on after its plan (the experiments gate) and a paper pauses
 * on after its outline (the outline gate). The research and paper folds record the review a paused call returns on
 * its run with {@link mapGateReview}; this fold follows the review through the user's decision and questions, the
 * assistant's suggestions, and the call that resumes it. It returns the same state reference for every other event.
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { LoopOutlineItem, LoopPlannedExperiment, LoopReview, ReviewAction } from '../shared/campaign-types.ts'
import { classifyToolCall } from '../shared/classify.ts'
import { PAPER_WORKFLOW, RESEARCH_WORKFLOW } from '../shared/constants.ts'
import type {} from '../shared/review.ts'
import type { PaperRun, ResearchRun, ResearchState } from '../shared/schema.ts'
import { experimentRole, decidedReview, mapSuggestion, outlineKind } from './campaign.ts'
import { SHORT_TEXT, compact, isRecord, num, payloadsOf, str, textOf, workflowCall } from './fold-util.ts'

/** A review lists at most this many planned experiments or outline items, as `sagent review open` accepts. */
const MAX_ITEMS = 12
/** Clip length of an item's title. */
const TITLE_TEXT = 300
/** Clip length of a question, hypothesis, thesis, or summary, as the paused workflows send them. */
const LONG_TEXT = 1500

/**
 * The open review a paused research-loop or paper-writing result names.
 * @param payload - the workflow's return value.
 * @returns an open experiments or outline review, or undefined when the result is not paused on one.
 */
export function mapGateReview(payload: Record<string, unknown>): LoopReview | undefined {
  if (payload['paused'] !== true || !isRecord(payload['review'])) return undefined
  const paused = payload['review']
  const reviewId = str(paused['reviewId'], SHORT_TEXT)
  if (reviewId === undefined) return undefined
  switch (paused['gate']) {
    case 'experiments': {
      const items = plannedExperiments(paused['experiments'])
      if (items.length === 0) return undefined
      const experiments = compact({
        roundId: str(paused['roundId'], SHORT_TEXT),
        number: num(paused['number']),
        summary: str(paused['summary'], LONG_TEXT),
        needsHuman: str(paused['needsHuman']),
        items,
      })
      return { reviewId, gate: 'experiments', status: 'open', experiments }
    }
    case 'outline': {
      const outline = isRecord(paused['outline']) ? paused['outline'] : undefined
      const title = str(outline?.['title'], TITLE_TEXT)
      if (outline === undefined || title === undefined) return undefined
      const items = outlineItems(outline['items'])
      return {
        reviewId,
        gate: 'outline',
        status: 'open',
        outline: compact({ title, thesis: str(outline['thesis'], LONG_TEXT), summary: str(paused['summary'], LONG_TEXT), items }),
      }
    }
    default:
      // A gate this fold does not know (a newer sagent) leaves the run without a review card.
      return undefined
  }
}

function plannedExperiments(value: unknown): LoopPlannedExperiment[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).slice(0, MAX_ITEMS).flatMap((item) => {
    const key = str(item['key'], SHORT_TEXT)
    const title = str(item['title'], TITLE_TEXT)
    if (key === undefined || title === undefined) return []
    const role = experimentRole(item['role']) ?? 'exploratory'
    return [compact({ key, title, question: str(item['question'], LONG_TEXT), hypothesis: str(item['hypothesis'], LONG_TEXT), role })]
  })
}

function outlineItems(value: unknown): LoopOutlineItem[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).slice(0, MAX_ITEMS).flatMap((item) => {
    const key = str(item['key'], SHORT_TEXT)
    const kind = outlineKind(item['kind'])
    const title = str(item['title'], TITLE_TEXT)
    const section = str(item['section'], SHORT_TEXT)
    return key === undefined || kind === undefined || title === undefined || section === undefined ? [] : [{ key, kind, title, section }]
  })
}

/**
 * Fold one committed event into the experiments and outline reviews of the Session's runs.
 * @param state - current state.
 * @param event - the next committed Session event.
 * @returns the next state, or `state` itself when the event concerns no such review.
 */
export function reduceGateReviewEvent(state: ResearchState, event: SessionEvent): ResearchState {
  switch (event.type) {
    case 'tool/call':
      return onToolCall(state, event.data.callId, event.data.name, event.data.arguments)
    case 'tool/result': {
      const { message } = event.data
      return onCommandResult(state, message.toolCallId, textOf(message.content), message.isError === true, event.time)
    }
    case 'user/message': {
      const source = event.data.source
      if (source.kind === 'research-review') return onDecided(state, source.reviewId, source.action)
      if (source.kind === 'research-review-question') {
        return updateGateReviews(state, source.reviewId, review => (review.status === 'open' ? { ...review, askedAt: event.time } : review))
      }
      return state
    }
    case 'turn/end':
      return clearQuestions(state)
    default:
      return state
  }
}

/**
 * A call that resumes a review marks it resumed; a `sagent review suggest` or `sagent review decide` call for an open
 * review binds its result.
 */
function onToolCall(state: ResearchState, callId: string, name: string, argumentsJson: string): ResearchState {
  const resumed = workflowCall(name, argumentsJson, RESEARCH_WORKFLOW)?.resumeReviewId
    ?? workflowCall(name, argumentsJson, PAPER_WORKFLOW)?.resumeReviewId
  if (resumed !== undefined) {
    return updateGateReviews(state, resumed, review => (review.status === 'resumed' ? review : { ...review, status: 'resumed' }))
  }
  if (state.calls[callId] !== undefined) return state
  const command = classifyToolCall(name, argumentsJson).find(entry => entry.purpose === 'review-suggest' || entry.purpose === 'review-decide')
  const reviewId = command?.reviewId
  if (command === undefined || reviewId === undefined || !gateReviews(state).some(review => review.reviewId === reviewId && review.status === 'open')) {
    return state
  }
  const purpose = command.purpose === 'review-decide' ? 'decide' as const : 'suggest' as const
  return { ...state, calls: { ...state.calls, [callId]: { purpose, reviewId } } }
}

function onCommandResult(state: ResearchState, callId: string, text: string, failed: boolean, time: number): ResearchState {
  const binding = state.calls[callId]
  if (binding?.purpose !== 'suggest' && binding?.purpose !== 'decide') return state
  const { [callId]: _settled, ...calls } = state.calls
  const next: ResearchState = { ...state, calls }
  const reviewId = binding.reviewId
  const payloads = failed ? [] : payloadsOf(text)
  if (binding.purpose === 'decide') {
    const decided = payloads.map(decidedReview).find(value => value !== undefined && value.reviewId === reviewId)
    return decided === undefined ? next : onDecided(next, decided.reviewId, decided.action)
  }
  const suggestion = payloads.map(payload => mapSuggestion(payload, time)).find(value => value !== undefined)
  if (suggestion === undefined || reviewId === undefined) return next
  return updateGateReviews(next, reviewId, review => (review.status === 'open' ? { ...review, suggestion } : review))
}

/** The user's decision message is logged: the review card stops offering actions. */
function onDecided(state: ResearchState, reviewId: string, action: ReviewAction): ResearchState {
  return updateGateReviews(state, reviewId, review => (review.status === 'open' ? { ...review, status: 'decided', action } : review))
}

/** A turn ended, so every question asked before it is answered. */
function clearQuestions(state: ResearchState): ResearchState {
  if (!gateReviews(state).some(review => review.askedAt !== undefined)) return state
  const answer = (review: LoopReview): LoopReview => {
    if (review.askedAt === undefined) return review
    const { askedAt: _answered, ...rest } = review
    return rest
  }
  return withGateReviews(state, answer)
}

function gateReviews(state: ResearchState): LoopReview[] {
  return [...state.runs, ...state.papers].flatMap(run => (run.gateReview === undefined ? [] : [run.gateReview]))
}

function updateGateReviews(state: ResearchState, reviewId: string, update: (review: LoopReview) => LoopReview): ResearchState {
  return withGateReviews(state, review => (review.reviewId === reviewId ? update(review) : review))
}

/** Apply `update` to every run's review; the same state when nothing changes. */
function withGateReviews(state: ResearchState, update: (review: LoopReview) => LoopReview): ResearchState {
  const apply = <T extends ResearchRun | PaperRun>(run: T): T => {
    if (run.gateReview === undefined) return run
    const gateReview = update(run.gateReview)
    return gateReview === run.gateReview ? run : { ...run, gateReview }
  }
  const runs = state.runs.map(apply)
  const papers = state.papers.map(apply)
  const changed = runs.some((run, at) => run !== state.runs[at]) || papers.some((run, at) => run !== state.papers[at])
  return changed ? { ...state, runs, papers } : state
}
