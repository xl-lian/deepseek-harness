/** Actions each review gate accepts, and the Session messages that report a decision or a question to the model. */

import type { ReviewAction, ReviewGate } from './campaign-types.ts'
import type { AnyReviewDecision, StageDecision } from '../types.ts'

/** Actions each gate accepts, matching `sagent review decide`. */
export const REVIEW_ACTIONS = {
  plan: ['approve', 'stop'],
  hypotheses: ['approve', 'stop'],
  results: ['approve', 'stop'],
  failure: ['retry', 'skip', 'stop'],
  experiments: ['approve', 'stop'],
  outline: ['approve', 'stop'],
} as const satisfies Record<ReviewGate, readonly ReviewAction[]>

/**
 * Whether a decision answers a campaign plan or results review, a research round's plan, or a paper's outline.
 * @param decision - a decision from a review card.
 * @returns false for a hypotheses or failure decision.
 */
export function isStageDecision(decision: AnyReviewDecision): decision is StageDecision {
  return decision.gate !== 'hypotheses' && decision.gate !== 'failure'
}

/**
 * How much attended workflows pause for the user: never; at hypotheses, failures, a research round's plan, and a
 * paper's outline; or at every gate.
 */
export const AUTONOMY_LEVELS = ['auto', 'checkpoints', 'every-stage'] as const

/** One autonomy level, as `sagent campaign autonomy --set` takes it. */
export type AutonomyLevel = (typeof AUTONOMY_LEVELS)[number]

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /**
     * A review card decision the Host recorded with `sagent review decide`; the text asks the model to resume the
     * paused workflow. Readers without this plugin keep the recorded text and summary.
     * @persistenceAttribution
     */
    'research-review': {
      readonly kind: 'research-review'
      readonly reviewId: string
      readonly action: ReviewAction
      readonly form: 'notice'
      readonly summary: string
    }
    /**
     * The user's question about an open review, with the card's unsubmitted draft; the text asks the model to answer
     * and record proposed changes with `sagent review suggest`. Readers without this plugin keep the recorded text
     * and summary.
     * @persistenceAttribution
     */
    'research-review-question': {
      readonly kind: 'research-review-question'
      readonly reviewId: string
      readonly form: 'notice'
      readonly summary: string
    }
  }
}
