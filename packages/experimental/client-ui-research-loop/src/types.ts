/**
 * Wire types of the review Remote: the user's decision on or question about a paused review, the workspace's autonomy
 * level and standing guidance, and the Host's answers.
 */

import type { AutonomyLevel } from './shared/review.ts'

export type { AutonomyLevel }

/** Proposal fields the review card edits; the Host passes them to `sagent review decide` under sagent's field names. */
export interface ProposalEdits {
  readonly statement?: string
  readonly prediction?: string
  readonly rationale?: string
  readonly design?: string
}

/** The user's verdict on one listed proposal. */
export interface ProposalDecision {
  /** Proposal key from the review, such as `p1`. */
  readonly key: string
  readonly status: 'approved' | 'rejected' | 'deferred'
  /** Changed fields only; an approved proposal runs with them. */
  readonly edits?: ProposalEdits
}

/** A hypothesis the user writes into the pool; it runs after the approved proposals. */
export interface AddedProposal {
  readonly statement: string
  readonly prediction?: string
  readonly design?: string
}

/** What a retried attempt changes; a failure review's tuning offers each field, and sagent validates the values. */
export interface RetryOverrides {
  /** Proposals the retried round asks for. */
  readonly maxHypotheses?: number
  /** Lenses the retried proposers use; only a retry from scout or hypotheses proposes again. */
  readonly lenses?: readonly string[]
}

/**
 * One decision on an open hypotheses or failure review. A hypotheses review takes `approve` (every proposal listed
 * once) or `stop`; a failure review takes `retry` (from one of the review's retry stages), `skip`, or `stop`.
 */
export type ReviewDecision =
  | {
    readonly gate: 'hypotheses'
    readonly action: 'approve'
    readonly items: readonly ProposalDecision[]
    readonly added?: readonly AddedProposal[]
    readonly note?: string
  }
  | {
    readonly gate: 'failure'
    readonly action: 'retry'
    readonly from: string
    readonly hint?: string
    readonly overrides?: RetryOverrides
    readonly note?: string
  }
  | { readonly gate: 'failure'; readonly action: 'skip'; readonly note?: string }
  | { readonly gate: 'hypotheses' | 'failure'; readonly action: 'stop'; readonly note?: string }

/** Plan fields a plan review changes: exploit or explore, the proposal count, and a budget no larger than the plan's. */
export interface PlanChanges {
  readonly strategy?: 'exploit' | 'explore'
  readonly maxHypotheses?: number
  readonly maxRuns?: number
  readonly runTimeoutS?: number
}

/** A verified candidate the user leaves out of the round's decision, with why. */
export interface CandidateExclusion {
  readonly runId: string
  readonly reason: string
}

/**
 * A decision on a plan review: run the round, with plan changes and a note the scout and proposers read, or stop
 * the campaign.
 */
export type PlanDecision =
  | {
    readonly gate: 'plan'
    readonly action: 'approve'
    readonly plan?: PlanChanges
    /** A note for the round's scout and proposers. */
    readonly hint?: string
    readonly note?: string
  }
  | { readonly gate: 'plan'; readonly action: 'stop'; readonly note?: string }

/**
 * A decision on a results review: close the round and continue (`approve`) or close it and stop the campaign
 * (`stop`). Either may exclude candidates; exclusion only removes candidates from the round's decision.
 */
export interface ResultsDecision {
  readonly gate: 'results'
  readonly action: 'approve' | 'stop'
  readonly exclude?: readonly CandidateExclusion[]
  readonly note?: string
}

/** A planned experiment's fields an experiments review changes. */
export interface ExperimentEdits {
  readonly title?: string
  readonly question?: string
  readonly hypothesis?: string
  readonly role?: 'confirmatory' | 'exploratory'
}

/** A planned experiment the user writes into a round's plan; it runs with the approved ones. */
export interface AddedExperiment extends ExperimentEdits {
  readonly title: string
}

/** The user's verdict on one listed item of an experiments or outline review, with changed fields only. */
export interface ItemDecision<Edits> {
  /** Item key from the review: an experiment id, or a figure or table id. */
  readonly key: string
  readonly status: 'approved' | 'rejected'
  readonly edits?: Edits
}

/**
 * A decision on a research round's plan before any run: run the approved and added experiments, with a note the
 * round's nodes read, or stop the loop. An approval lists every planned experiment once and runs at least one.
 */
export type ExperimentsDecision =
  | {
    readonly gate: 'experiments'
    readonly action: 'approve'
    readonly items: readonly ItemDecision<ExperimentEdits>[]
    readonly added?: readonly AddedExperiment[]
    /** A note for the round's nodes. */
    readonly hint?: string
    readonly note?: string
  }
  | { readonly gate: 'experiments'; readonly action: 'stop'; readonly note?: string }

/** A figure or table's fields an outline review changes. */
export interface OutlineItemEdits {
  readonly title?: string
  readonly section?: string
}

/** A figure or table the user adds to the outline. */
export interface AddedOutlineItem {
  readonly kind: 'figure' | 'table'
  readonly title: string
  readonly section: string
}

/**
 * A decision on a paper's outline before any section is drafted: write the paper with a changed title or thesis,
 * kept and added figures and tables, and a note for the writers, or stop the paper.
 */
export type OutlineDecision =
  | {
    readonly gate: 'outline'
    readonly action: 'approve'
    readonly title?: string
    readonly thesis?: string
    readonly items: readonly ItemDecision<OutlineItemEdits>[]
    readonly added?: readonly AddedOutlineItem[]
    /** A note for the paper's writers. */
    readonly hint?: string
    readonly note?: string
  }
  | { readonly gate: 'outline'; readonly action: 'stop'; readonly note?: string }

/** A decision on a review whose gate the decision names: a campaign plan or results, a research plan, or an outline. */
export type StageDecision = PlanDecision | ResultsDecision | ExperimentsDecision | OutlineDecision

/**
 * Any decision the review Remote accepts. Every member names its gate: the Remote's codec strips undeclared fields and
 * takes the first union member that parses, so members that share fields stay distinct only through the gate.
 */
export type AnyReviewDecision = ReviewDecision | StageDecision

/**
 * Why a decision was not recorded: the Session is not live here, the review is unknown or no longer open (here or in
 * the workspace, where another decision came first), its round already ended in the workspace (`expired`), another
 * decision on it is in flight, the action does not fit the gate, sagent rejected the decision (`message` says why),
 * or sagent could not run.
 */
export type ReviewRefusal = 'not-live-root' | 'unknown-review' | 'not-open' | 'expired' | 'busy' | 'wrong-action' | 'invalid' | 'unavailable'

/** Result of {@link ReviewDecision} delivery: recorded in the workspace ledger and reported to the model, or refused. */
export type ReviewDecisionResult =
  | { readonly status: 'recorded' }
  | { readonly status: 'refused'; readonly reason: ReviewRefusal; readonly message?: string }

/**
 * Why a question was not sent: the Session is not live here, the review is unknown or no longer open, a decision on
 * it is in flight, the question or draft is empty or over its limit (`message` says which), or the client could not
 * reach the Host.
 */
export type ReviewQuestionRefusal = 'not-live-root' | 'unknown-review' | 'not-open' | 'busy' | 'invalid' | 'unavailable'

/** Result of a question about an open review: queued for the model, or refused. */
export type ReviewQuestionResult =
  | { readonly status: 'sent' }
  | { readonly status: 'refused'; readonly reason: ReviewQuestionRefusal; readonly message?: string }

/**
 * Why the autonomy level could not be read or set: the Session is not live here, its log names no science-agent
 * workspace yet, sagent rejected the call (`message` says why), or sagent could not run.
 */
export type AutonomyRefusal = 'not-live-root' | 'no-workspace' | 'invalid' | 'unavailable'

/** Where adopted guidance applies: every workflow, campaign rounds only, or research rounds only. */
export type GuidanceScope = 'all' | 'campaign' | 'research'

/** Standing guidance the user adopted; workflows read the active entries for their scope. */
export interface StandingGuidance {
  readonly guidanceId: string
  readonly text: string
  readonly scope: GuidanceScope
  /** The pattern it was adopted from, when it was one. */
  readonly patternId?: string | undefined
  /** Reviews whose decisions the pattern came from. */
  readonly fromReviews: readonly string[]
  readonly adoptedAt?: string | undefined
  /** Absent while the entry is active. */
  readonly retiredAt?: string | undefined
}

/** A pattern in the user's review decisions that sagent proposes as standing guidance. */
export interface GuidancePattern {
  readonly patternId: string
  readonly scope: GuidanceScope
  /** The guidance text sagent proposes; the user may reword it when adopting. */
  readonly text: string
  /** What the user did, such as how often they rejected one kind of proposal. */
  readonly summary: string
  readonly count: number
  readonly reviews: readonly string[]
  /** Short examples from the decisions, as text. */
  readonly examples: readonly string[]
}

/**
 * A change to the workspace's standing guidance: adopt a proposed pattern (with its text or the user's rewording) or
 * the user's own text, stop proposing a pattern, or retire adopted guidance. Each is recorded with actor `human`.
 */
export type GuidanceChange =
  | { readonly action: 'adopt'; readonly patternId?: string; readonly text?: string; readonly scope?: GuidanceScope }
  | { readonly action: 'dismiss'; readonly patternId: string }
  | { readonly action: 'retire'; readonly guidanceId: string }

/**
 * Why guidance could not be read or changed: the Session is not live here, its log names no science-agent workspace
 * yet, sagent rejected the call (`message` says why), or sagent could not run.
 */
export type GuidanceRefusal = 'not-live-root' | 'no-workspace' | 'invalid' | 'unavailable'

/** The workspace's guidance and proposed patterns after a read or a change, or why they are unknown. */
export type GuidanceResult =
  | { readonly status: 'ok'; readonly guidance: readonly StandingGuidance[]; readonly patterns: readonly GuidancePattern[] }
  | { readonly status: 'refused'; readonly reason: GuidanceRefusal; readonly message?: string }

/** The workspace's autonomy level and the gates attended workflows pause on, or why it is unknown. */
export type AutonomyResult =
  | {
    readonly status: 'ok'
    readonly level: AutonomyLevel
    readonly gates: readonly string[]
    /** No one set a level yet; sagent's default applies. */
    readonly isDefault: boolean
  }
  | { readonly status: 'refused'; readonly reason: AutonomyRefusal; readonly message?: string }
