/**
 * Campaign round model shared by the host fold and the notebook client.
 *
 * The projection state must stay plain JSON (the persisted-cache contract),
 * so every structure here is an object, array, string, number, or boolean.
 */

/** Lifecycle of a loop, round, stage, or member. */
export type LoopStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted'
  | 'blocked'

/** The seven stages rendered by the loop card, in order. */
export type StageId =
  | 'scout'
  | 'hypotheses'
  | 'engineer'
  | 'verifier'
  | 'statistician'
  | 'decide'
  | 'report'

/** Ordered stage ids used by the card and the reducer. */
export const STAGES: readonly StageId[] = [
  'scout',
  'hypotheses',
  'engineer',
  'verifier',
  'statistician',
  'decide',
  'report',
]

/** Default role label for each stage when a member has no more specific role. */
export const STAGE_ROLE: Readonly<Record<StageId, string>> = {
  scout: 'sa-scout',
  hypotheses: 'sa-hypothesis',
  engineer: 'sa-engineer',
  verifier: 'sa-verifier',
  statistician: 'sa-statistician',
  decide: 'orchestrator',
  report: 'orchestrator',
}

/** Where a round's card is anchored in the transcript. */
export interface LoopAnchor {
  readonly kind: 'workflow' | 'direct'
  /** Anchor id shared with the client Definition (`run:<id>` or `call:<id>`). */
  readonly id: string
}

/** Verification verdict values used by stages and members. */
export type LoopVerdict = 'pass' | 'warn' | 'fail'

/** One verifier check (L0–L4) copied from the CLI verdict. */
export interface LoopCheck {
  readonly layer: string
  readonly checkId: string
  readonly status: 'pass' | 'warn' | 'fail' | 'skip'
  readonly severity?: string | undefined
  readonly summary?: string | undefined
}

/** One scout evidence card. */
export interface LoopEvidence {
  readonly sourceType?: string | undefined
  readonly url?: string | undefined
  readonly quote?: string | undefined
  readonly claim?: string | undefined
  readonly support?: string | undefined
}

/** CV recommendation carried by the scout report. */
export interface LoopCv {
  readonly strategy?: string | undefined
  readonly groupColumn?: string | undefined
  readonly timeColumn?: string | undefined
  readonly reason?: string | undefined
}

/** One decision candidate. */
export interface LoopCandidate {
  readonly runId: string
  readonly verifiedMean?: number | undefined
  readonly verifiedSd?: number | undefined
  readonly seeds?: number | undefined
  readonly distinctPredictions?: number | undefined
  readonly note?: string | undefined
  readonly costUsd?: number | undefined
  readonly rank?: number | undefined
}

/** One verified run from `sagent verify design`. */
export interface LoopVerifiedRun {
  readonly runId: string
  readonly label?: string | undefined
  readonly value?: number | undefined
  readonly seed?: number | undefined
}

/** Round-level design review recorded by `sagent verify design`. */
export interface LoopDesign {
  readonly baselineRunId?: string | undefined
  readonly baselineValue?: number | undefined
  readonly best?: LoopVerifiedRun | undefined
  readonly delta?: number | undefined
  readonly multipleComparisons?: number | undefined
  readonly distinctOofTotal?: number | undefined
  readonly verifiedRuns: readonly LoopVerifiedRun[]
}

/** One report strict-check issue. */
export interface LoopReportIssue {
  readonly line?: number | undefined
  readonly token?: string | undefined
  readonly text?: string | undefined
  readonly kind?: string | undefined
}

/** One workflow member, direct subagent call, or orchestrator CLI step. */
export interface LoopMember {
  readonly id: string
  readonly label: string
  readonly role: string
  readonly agent: string
  readonly kind: 'workflow' | 'tool' | 'command'
  readonly status: LoopStatus
  readonly startedAt?: number | undefined
  readonly endedAt?: number | undefined
  readonly outcome?: string | undefined
  readonly childId?: string | undefined
  readonly callId?: string | undefined
  readonly summary?: string | undefined
  readonly output?: string | undefined
  readonly verdict?: LoopVerdict | undefined
  readonly repairable?: boolean | undefined
  readonly runIds?: readonly string[] | undefined
  readonly metrics?: Readonly<Record<string, number>> | undefined
  /** Engineer/repair implementation summary. */
  readonly plan?: string | undefined
  /** Files created or edited by the engineer. */
  readonly files?: readonly string[] | undefined
  /** Verifier trust level. */
  readonly trust?: string | undefined
  readonly blockingFailures?: readonly string[] | undefined
  readonly warnings?: readonly string[] | undefined
  readonly checks?: readonly LoopCheck[] | undefined
  readonly metricsVerified?: Readonly<Record<string, number>> | undefined
  /** Engine run status or verifier verdict/trust line. */
  readonly statusDetail?: string | undefined
  readonly notes?: string | undefined
  readonly repaired?: boolean | undefined
}

/** One stage of a round and the members that ran inside it. */
export interface LoopStage {
  readonly id: StageId
  readonly status: LoopStatus
  readonly startedAt?: number | undefined
  readonly endedAt?: number | undefined
  readonly summary?: string | undefined
  readonly verdict?: 'pass' | 'warn' | 'fail' | undefined
  readonly members: readonly LoopMember[]
  /** Last explicit `sagent round stage` mark, applied only when no later member started. */
  readonly explicit?: { readonly status: LoopStatus; readonly seq: number } | undefined
}

/** Scout output carried by the workflow's structured return. */
export interface LoopScout {
  readonly summary: string
  readonly metric?: string | undefined
  readonly taskType?: string | undefined
  readonly rowsTrain?: number | undefined
  readonly columns?: number | undefined
  readonly cv?: LoopCv | undefined
  readonly baselinePresent?: boolean | undefined
  readonly risks: readonly string[]
  readonly evidence: readonly LoopEvidence[]
}

/** One registered hypothesis carried by the workflow's structured return. */
export interface LoopHypothesis {
  readonly hypothesisId?: string | undefined
  readonly experimentId?: string | undefined
  readonly statement: string
  readonly prediction?: string | undefined
  readonly rationale?: string | undefined
  readonly design?: string | undefined
  readonly seeds?: readonly number[] | undefined
  readonly expectedDelta?: number | undefined
  readonly cost?: string | undefined
  readonly leakageRisk?: string | undefined
  readonly cvDesign?: string | undefined
  /** Search operator: draft, improve, debug, ablate, tune, or merge. */
  readonly operator?: string | undefined
  /** Idea family the hypothesis belongs to (`gbdt`, `target-encoding`, ...). */
  readonly family?: string | undefined
}

/** Statistician (L3 design) output carried by the workflow's structured return. */
export interface LoopL3 {
  readonly roundSummary?: string | undefined
  readonly seedVariance?: string | undefined
  readonly multipleComparisons?: string | undefined
  readonly budgetFairness?: string | undefined
  readonly stopRecommended?: boolean | undefined
  readonly notes?: string | undefined
}

/** Deterministic decision recorded by `sagent decide`. */
export interface LoopDecision {
  readonly chosenRunId?: string | undefined
  readonly rationaleCode?: string | undefined
  readonly eliminated: readonly { readonly runId: string; readonly reason: string }[]
  readonly candidates: readonly LoopCandidate[]
  readonly budgetUsed?: Readonly<Record<string, number | string>> | undefined
}

/** Report build/check result recorded by `sagent report`. */
export interface LoopReport {
  readonly path?: string | undefined
  /** Whether the last strict check passed. */
  readonly ok?: boolean | undefined
  /** Whether strict mode was requested. */
  readonly strict?: boolean | undefined
  readonly issues: readonly LoopReportIssue[]
}

/** The code-owned blend a full round asked `sagent ensemble build` for. */
export interface LoopEnsemble {
  readonly built: boolean
  /** Candidates blended, when built. */
  readonly members?: number | undefined
  /** Blend runs (one per shared seed), when built. */
  readonly runs?: number | undefined
  /** Nested out-of-fold score of each blend run. */
  readonly scores?: readonly number[] | undefined
  /** Why no blend was built. */
  readonly reason?: string | undefined
}

/** Outcome `sagent round close` computes for a campaign round (`aborted` for a round ended without one). */
export type RoundOutcome = 'improved' | 'no_change' | 'failed' | 'blocked' | 'aborted'

/** Round outcomes in display order. */
export const ROUND_OUTCOMES: readonly RoundOutcome[] = ['improved', 'no_change', 'failed', 'blocked', 'aborted']

/** One auditable round and its seven-stage trajectory. */
export interface LoopRound {
  /** Projection-local stable identity (`round-<startedSeq>`). */
  readonly id: string
  /** sagent round id (`rd-...`) once observed. */
  readonly roundId?: string | undefined
  readonly mode?: string | undefined
  /** `explore` when the campaign switched to new idea families after a plateau. */
  readonly strategy?: 'exploit' | 'explore' | undefined
  readonly strategyReason?: string | undefined
  /** Recorded outcome, from the round close result, `round end --outcome`, or the campaign's round log. */
  readonly outcome?: RoundOutcome | undefined
  /** Why the round has that outcome, when the close result says. */
  readonly outcomeReason?: string | undefined
  readonly ensemble?: LoopEnsemble | undefined
  readonly status: LoopStatus
  readonly startedAt?: number | undefined
  readonly endedAt?: number | undefined
  readonly anchor: LoopAnchor
  /** Candidate anchors that map to this round but must not render a card. */
  readonly suppressedAnchors: readonly string[]
  readonly stages: Readonly<Record<StageId, LoopStage>>
  readonly workflow?: {
    readonly callId?: string | undefined
    readonly runId?: string | undefined
    readonly stopReason?: string | undefined
    readonly error?: string | undefined
    readonly startedAt?: number | undefined
    /** Workspace and `sagent` executable named in the workflow call's args; the Host records review decisions there. */
    readonly workspace?: string | undefined
    readonly saBin?: string | undefined
  } | undefined
  /** The review gate this round paused on, from the workflow result. */
  readonly review?: LoopReview | undefined
  readonly scout?: LoopScout | undefined
  readonly hypotheses?: readonly LoopHypothesis[] | undefined
  readonly l3?: LoopL3 | undefined
  readonly decision?: LoopDecision | undefined
  readonly report?: LoopReport | undefined
  readonly design?: LoopDesign | undefined
}

/**
 * Review gates a workflow may pause on. A campaign round pauses before it runs, after its proposers, after
 * verification, or when it could not start; a research-loop round pauses after its plan (`experiments`); a paper
 * pauses after its outline (`outline`).
 */
export type ReviewGate = 'plan' | 'hypotheses' | 'results' | 'failure' | 'experiments' | 'outline'

/** Whether a research experiment tests a stated prediction (`confirmatory`) or explores (`exploratory`). */
export type ExperimentRole = 'confirmatory' | 'exploratory'

/** One planned experiment of an experiments review, keyed by its experiment id. */
export interface LoopPlannedExperiment {
  readonly key: string
  readonly title: string
  readonly question?: string | undefined
  readonly hypothesis?: string | undefined
  readonly role: ExperimentRole
}

/** An experiments review: a research round's plan before any of its runs, which freezes the plan. */
export interface LoopExperimentsReview {
  readonly roundId?: string | undefined
  readonly number?: number | undefined
  readonly summary?: string | undefined
  /** What the plan node said needs a person, if anything. */
  readonly needsHuman?: string | undefined
  readonly items: readonly LoopPlannedExperiment[]
}

/** A figure or a table of the paper. */
export type OutlineItemKind = 'figure' | 'table'

/** One figure or table of an outline review, keyed by its item id. */
export interface LoopOutlineItem {
  readonly key: string
  readonly kind: OutlineItemKind
  readonly title: string
  /** The paper section that includes it, such as `results`. */
  readonly section: string
}

/** An outline review: the paper's title, thesis, figures, and tables before any section is drafted. */
export interface LoopOutlineReview {
  readonly title: string
  readonly thesis?: string | undefined
  readonly summary?: string | undefined
  readonly items: readonly LoopOutlineItem[]
}

/** Exploit improves the best verified runs; explore tries idea families not tested yet. */
export type RoundStrategy = 'exploit' | 'explore'

/** One work slot the controller planned for a round: an operator on parent runs, in an idea family. */
export interface LoopPlanSlot {
  readonly slot?: number | undefined
  readonly operator?: string | undefined
  readonly parents: readonly string[]
  readonly family?: string | undefined
  readonly reason?: string | undefined
}

/** The campaign's newest ended round before a planned one: its outcome and best run. */
export interface LoopPreviousRound {
  readonly roundId: string
  readonly outcome?: string | undefined
  readonly bestRunId?: string | undefined
}

/** A plan review: the round's mode, strategy, and budget before anything runs, and how the previous round ended. */
export interface LoopPlanReview {
  readonly mode: string
  readonly modeReason?: string | undefined
  readonly strategy: RoundStrategy
  readonly strategyReason?: string | undefined
  readonly maxHypotheses: number
  /** The run budget the user may lower but not raise. */
  readonly maxRuns: number
  readonly runTimeoutS: number
  readonly slots: readonly LoopPlanSlot[]
  readonly previous?: LoopPreviousRound | undefined
}

/** A check that passed with a warning on a candidate's latest verdict. */
export interface LoopVerifyWarning {
  readonly layer?: string | undefined
  readonly checkId?: string | undefined
  readonly summary?: string | undefined
}

/** One verified candidate of a results review, in code's rank order. */
export interface LoopResultCandidate {
  readonly runId: string
  readonly rank?: number | undefined
  readonly label?: string | undefined
  readonly statement?: string | undefined
  readonly mean?: number | undefined
  readonly sd?: number | undefined
  readonly seeds?: number | undefined
  readonly note?: string | undefined
  /** `pass` or `warn`; a failed run is never a candidate. */
  readonly verdict?: string | undefined
  readonly trust?: string | undefined
  /** Verification levels the verdict covers, such as `L0` to `L3`. */
  readonly levels: readonly string[]
  readonly warnings: readonly LoopVerifyWarning[]
}

/** A results review: the verified candidates code would choose from before the round closes, and the runs it eliminated. */
export interface LoopResultsReview {
  readonly metric?: string | undefined
  readonly direction?: string | undefined
  readonly chosenRunId?: string | undefined
  readonly rationale?: string | undefined
  readonly reference?: {
    readonly runId?: string | undefined
    readonly mean?: number | undefined
    readonly delta?: number | undefined
    readonly threshold?: number | undefined
    readonly beyondNoise?: boolean | undefined
  } | undefined
  readonly candidates: readonly LoopResultCandidate[]
  readonly eliminated: readonly { readonly runId: string; readonly reason: string }[]
}

/** Plan fields a plan review's decision or suggestion changes. */
export interface LoopPlanChanges {
  readonly strategy?: RoundStrategy | undefined
  readonly maxHypotheses?: number | undefined
  readonly maxRuns?: number | undefined
  readonly runTimeoutS?: number | undefined
}

/** A candidate left out of a round's decision, with why. */
export interface LoopExclusion {
  readonly runId: string
  readonly reason: string
}

/**
 * Where a paused review stands in the Session log: `open` waits for the user, `decided` once the user's decision
 * message is logged, `resumed` once a later call of the paused workflow resumes it.
 */
export type ReviewStatus = 'open' | 'decided' | 'resumed'

/** One proposal of a hypotheses review, as the paused round recorded it. */
export interface LoopProposal {
  /** Key the decision names the proposal by (`p1`, `p2`, …). */
  readonly key: string
  readonly statement: string
  readonly prediction?: string | undefined
  readonly rationale?: string | undefined
  readonly design?: string | undefined
  readonly expectedDelta?: number | undefined
  readonly cost?: string | undefined
  readonly leakageRisk?: string | undefined
  readonly independentVariable?: string | undefined
  readonly lens?: string | undefined
  /** Whether code's ranking would run it without a review. */
  readonly codeSelected: boolean
  readonly score?: number | undefined
  /** Why code would not run it (over budget, repeat of a tested idea). */
  readonly note?: string | undefined
}

/** The stage that failed in a failure review and where it may be retried from. */
export interface LoopFailure {
  readonly stage: string
  readonly reason: string
  readonly detail?: string | undefined
  readonly retryFrom: readonly string[]
  /** What a retry may change: the lenses it may propose from and the round's current proposal count. */
  readonly tune?: LoopOverrides | undefined
}

/** Retry overrides, or a failure review's tuning: the proposal count and lenses of one attempt. */
export interface LoopOverrides {
  readonly maxHypotheses?: number | undefined
  readonly lenses?: readonly string[] | undefined
}

/** The verdict a review decision or suggestion gives one listed proposal. */
export type ProposalVerdict = 'approved' | 'rejected' | 'deferred'

/**
 * The assistant's proposed verdict and field values for one listed item; the card edits these fields. A proposal
 * takes a statement and prediction, a planned experiment its title, question, hypothesis, and role, and an outline
 * item its title and section.
 */
export interface LoopSuggestedItem {
  readonly key: string
  readonly status?: ProposalVerdict | undefined
  readonly statement?: string | undefined
  readonly prediction?: string | undefined
  readonly title?: string | undefined
  readonly question?: string | undefined
  readonly hypothesis?: string | undefined
  readonly role?: ExperimentRole | undefined
  readonly section?: string | undefined
}

/** A planned experiment the assistant suggests adding to a round's plan. */
export interface LoopSuggestedExperiment {
  readonly title: string
  readonly question?: string | undefined
  readonly hypothesis?: string | undefined
  readonly role: ExperimentRole
}

/** A figure or table the assistant suggests adding to the outline. */
export interface LoopSuggestedOutlineItem {
  readonly kind: OutlineItemKind
  readonly title: string
  readonly section: string
}

/** A proposal the assistant suggests adding to the pool. */
export interface LoopSuggestedProposal {
  readonly statement: string
  readonly prediction?: string | undefined
  readonly design?: string | undefined
}

/**
 * The newest suggestion the assistant recorded with `sagent review suggest`. It changes nothing until the user
 * decides; a decision equal to it names it in the ledger.
 */
export interface LoopSuggestion {
  readonly suggestionId: string
  readonly at: number
  readonly note?: string | undefined
  /** Hypotheses, experiments, and outline gates: changes to listed items. */
  readonly items?: readonly LoopSuggestedItem[] | undefined
  /** Hypotheses gate: proposals to add. */
  readonly added?: readonly LoopSuggestedProposal[] | undefined
  /** Experiments gate: planned experiments to add. */
  readonly addedExperiments?: readonly LoopSuggestedExperiment[] | undefined
  /** Outline gate: figures and tables to add. */
  readonly addedOutlineItems?: readonly LoopSuggestedOutlineItem[] | undefined
  /** Outline gate: a changed title or thesis. */
  readonly outline?: { readonly title?: string | undefined; readonly thesis?: string | undefined } | undefined
  /** Failure, plan, and results gates: the proposed action. */
  readonly action?: ReviewAction | undefined
  readonly from?: string | undefined
  /**
   * Failure gate: the retried stage's hint; plan gate: the note for the scout and proposers; experiments and outline
   * gates: the note for the resumed nodes.
   */
  readonly hint?: string | undefined
  readonly overrides?: LoopOverrides | undefined
  /** Plan gate: proposed plan changes. */
  readonly plan?: LoopPlanChanges | undefined
  /** Results gate: candidates the assistant suggests excluding. */
  readonly exclude?: readonly LoopExclusion[] | undefined
}

/** A review gate a campaign round, a research-loop round, or a paper paused on. */
export interface LoopReview {
  readonly reviewId: string
  readonly gate: ReviewGate
  readonly status: ReviewStatus
  /** Hypotheses gate: how many proposals this round's run budget fits. */
  readonly maxCandidates?: number | undefined
  readonly proposals?: readonly LoopProposal[] | undefined
  readonly failure?: LoopFailure | undefined
  readonly plan?: LoopPlanReview | undefined
  readonly results?: LoopResultsReview | undefined
  readonly experiments?: LoopExperimentsReview | undefined
  readonly outline?: LoopOutlineReview | undefined
  /** The action the user chose, once decided. */
  readonly action?: ReviewAction | undefined
  readonly suggestion?: LoopSuggestion | undefined
  /** When the user's newest question was logged; cleared when the turn that answers it ends. */
  readonly askedAt?: number | undefined
}

/** Actions a review decision takes; `REVIEW_ACTIONS` in `review.ts` maps each gate to its own. */
export type ReviewAction = 'approve' | 'retry' | 'skip' | 'stop'

/** One in-flight tool call and the round it belongs to. */
export interface LoopCallBinding {
  readonly roundId: string
  readonly purposes: readonly CallPurpose[]
  /** Stage name captured from a `round stage` call, used when its result omits it. */
  readonly stageName?: string | undefined
  /** Outcome captured from a `round end` call, used when its result is not JSON. */
  readonly roundOutcome?: string | undefined
}

/** What a tool call contributes to the loop. */
export type CallPurpose =
  | 'workflow'
  | 'round-begin'
  | 'round-stage'
  | 'round-end'
  | 'decide'
  | 'report'
  | 'scout'
  | 'hypothesis'
  | 'engineer'
  | 'verifier'
  | 'statistician'
  | 'review-suggest'
  | 'review-decide'
  | 'ignore'

/** Campaign fold state, nested in the notebook projection's persisted state. */
export interface CampaignState {
  readonly rounds: readonly LoopRound[]
  /** callId -> binding, removed when the result settles. */
  readonly calls: Readonly<Record<string, LoopCallBinding>>
  /** workflow runId -> round id. */
  readonly runs: Readonly<Record<string, string>>
  readonly activeRoundId?: string | undefined
}

/** Campaign rounds sent to the browser: the last rounds without call or run bindings. */
export interface CampaignView {
  readonly rounds: readonly LoopRound[]
  readonly activeRoundId?: string | undefined
}
