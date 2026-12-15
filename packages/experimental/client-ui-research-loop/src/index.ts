/**
 * Host half of the notebook UI: registers the folds that turn the durable
 * Session log into research runs, campaign rounds, paper runs, and activity
 * outside a loop for the web client, records the user's decisions on and
 * questions about review cards of paused campaign rounds, research rounds, and
 * papers, and reads and changes the workspace's autonomy level and standing
 * guidance.
 *
 * @module @deepseek-ai/dsh-experimental-client-ui-research-loop
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { MessageId, UserMessage } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import { activityProjection } from './projection/activity.ts'
import { researchLoopProjection } from './projection/definition.ts'
import { describeDecision, describeQuestion } from './review/message.ts'
import { runSagent, SagentUnavailableError, toSagentDecision, type SagentSpec } from './review/sagent.ts'
import type { LoopReview } from './shared/campaign-types.ts'
import { AUTONOMY_LEVELS, REVIEW_ACTIONS, type AutonomyLevel } from './shared/review.ts'
import { guidanceArgs, guidanceOf } from './review/guidance.ts'
import type {
  AnyReviewDecision,
  AutonomyRefusal,
  AutonomyResult,
  GuidanceChange,
  GuidanceRefusal,
  GuidanceResult,
  ReviewDecisionResult,
  ReviewQuestionResult,
  ReviewRefusal,
} from './types.ts'
import type { ResearchState } from './shared/schema.ts'

export type * from './types.ts'

/** Subprocess limits and the fallback executable for recording review decisions. */
export const Config = z.object({
  /** Executable used when the paused workflow call named no `saBin`. */
  sagentCommand: z.string().min(1).default('sagent'),
  /** Deadline in milliseconds for one `sagent` command, including executable lookup and confinement. */
  timeoutMs: z.number().int().positive().default(30_000),
  /** Subprocess termination grace in milliseconds. */
  graceMs: z.number().int().nonnegative().default(3_000),
  /** Maximum captured bytes per subprocess output stream; the command prints the decided review. */
  maxOutputBytes: z.number().int().positive().default(1_048_576),
  /** Maximum UTF-8 bytes of one decision as sagent reads it, and of the draft a question carries. */
  maxDecisionBytes: z.number().int().positive().default(65_536),
  /** Maximum characters of one question about an open review. */
  maxQuestionChars: z.number().int().positive().default(2_000),
}).prefault({})
/** Validated limits after schema defaults. */
export type Config = z.infer<typeof Config>

declare module '@deepseek-ai/cordis' {
  interface Context { researchLoop: ResearchLoopService }
}

const MAX_MESSAGE_CHARS = 400

function refused(reason: ReviewRefusal, message?: string): ReviewDecisionResult {
  return message === undefined ? { status: 'refused', reason } : { status: 'refused', reason, message: message.slice(0, MAX_MESSAGE_CHARS) }
}

/**
 * The refusal a `STATE_CONFLICT` from `sagent review decide` names through its `details.status`: the review's round
 * ended in the workspace, or another decision came first.
 * @param code - the error code sagent reported.
 * @param details - the error's structured details.
 * @returns `expired` or `not-open`, or undefined for any other error.
 */
function conflictRefusal(code: string, details: unknown): 'expired' | 'not-open' | undefined {
  if (code !== 'STATE_CONFLICT' || typeof details !== 'object' || details === null || !('status' in details)) return undefined
  if (details.status === 'expired') return 'expired'
  return details.status === 'decided' || details.status === 'applied' ? 'not-open' : undefined
}

/**
 * A new frozen user message. dsh-llm's `createUserMessage` is a runtime export this Client/Host package may import
 * only after a reviewed dependency classification, so the message is built here the same way.
 */
function decisionMessage(text: string, source: UserMessage['source']): UserMessage {
  return Object.freeze({
    role: 'user',
    id: brandString<MessageId>(randomUUID()),
    content: Object.freeze([Object.freeze({ type: 'text' as const, text })]),
    source: Object.freeze(source),
  })
}

/** A review in the Session log and where its `sagent` runs: the paused round, and the workspace and executable its call named. */
interface FoundReview {
  readonly review: LoopReview
  readonly roundId?: string | undefined
  readonly workspace?: string | undefined
  readonly saBin?: string | undefined
}

/** The newest campaign round, research run, or paper that paused on the review. */
function findReview(state: ResearchState, reviewId: string): FoundReview | undefined {
  const round = state.campaign.rounds.findLast(candidate => candidate.review?.reviewId === reviewId)
  if (round?.review !== undefined) {
    return { review: round.review, roundId: round.roundId, workspace: round.workflow?.workspace, saBin: round.workflow?.saBin }
  }
  const run = [...state.runs, ...state.papers].findLast(candidate => candidate.gateReview?.reviewId === reviewId)
  if (run?.gateReview === undefined) return undefined
  return { review: run.gateReview, roundId: run.gateReview.experiments?.roundId, workspace: run.workspace, saBin: run.saBin }
}

/** The newest workspace a campaign round, research run, or paper named, with the `sagent` executable its call named. */
function newestWorkspace(state: ResearchState): { readonly workspace: string; readonly saBin?: string | undefined } | undefined {
  const named = [
    ...state.campaign.rounds.flatMap(round => (round.workflow?.workspace === undefined
      ? []
      : [{ at: round.workflow.startedAt ?? round.startedAt ?? 0, workspace: round.workflow.workspace, saBin: round.workflow.saBin }])),
    ...[...state.runs, ...state.papers].flatMap(run => (run.workspace === undefined
      ? []
      : [{ at: run.startedAt, workspace: run.workspace, saBin: run.saBin }])),
  ]
  const newest = named.reduce<(typeof named)[number] | undefined>(
    (best, entry) => (best === undefined || entry.at >= best.at ? entry : best),
    undefined,
  )
  return newest === undefined ? undefined : { workspace: newest.workspace, saBin: newest.saBin }
}

/** Whether a decision or draft fits the review's gate. */
function fitsGate(review: LoopReview, decision: AnyReviewDecision): boolean {
  return decision.gate === review.gate
}

function refusedAutonomy(reason: AutonomyRefusal, message?: string): AutonomyResult {
  return message === undefined ? { status: 'refused', reason } : { status: 'refused', reason, message: message.slice(0, MAX_MESSAGE_CHARS) }
}

function refusedGuidance(reason: GuidanceRefusal, message?: string): GuidanceResult {
  return message === undefined ? { status: 'refused', reason } : { status: 'refused', reason, message: message.slice(0, MAX_MESSAGE_CHARS) }
}

function isAutonomyLevel(value: unknown): value is AutonomyLevel {
  return (AUTONOMY_LEVELS as readonly unknown[]).includes(value)
}

/** The level `sagent campaign autonomy --json` reported, or undefined when its data names none. */
function autonomyOf(data: unknown): AutonomyResult | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const level = 'level' in data ? data.level : undefined
  const gates = 'gates' in data && Array.isArray(data.gates) ? data.gates.filter((gate): gate is string => typeof gate === 'string') : undefined
  if (!isAutonomyLevel(level) || gates === undefined) return undefined
  return { status: 'ok', level, gates, isDefault: 'default' in data && data.default === true }
}

/**
 * Notebook projections and the Remote that records review decisions, sends review questions, and reads and changes the
 * autonomy level and standing guidance.
 */
export default class ResearchLoopService extends TypertRemoteService {
  static inject = ['sessionProjections', 'agents', 'subprocess', 'sandbox', 'sandboxPolicy']
  static Config = Config
  private projection!: ProjectionHandle<ResearchState>
  /** Decisions in flight, by Session and review. */
  private readonly pending = new Map<string, Promise<ReviewDecisionResult>>()
  /** Autonomy and guidance reads and writes in flight; disposal waits for them like decisions. */
  private readonly workspaceCalls = new Set<Promise<AutonomyResult | GuidanceResult>>()
  private readonly lifetime = new AbortController()

  /**
   * @param ctx - Cordis context of the research profile composition.
   * @param config - validated limits; direct composition without a config gets the schema defaults.
   */
  constructor(ctx: Context, private readonly config: Config = Config.parse({})) {
    super(ctx, 'researchLoop', { namespace: 'researchLoop' })
    ctx.effect(() => async () => {
      this.lifetime.abort()
      await Promise.allSettled([...this.pending.values(), ...this.workspaceCalls])
    }, 'research-loop: review decisions')
  }

  protected async [Service.init](): Promise<void> {
    this.projection = await this.ctx.sessionProjections.register(researchLoopProjection)
    await this.ctx.sessionProjections.register(activityProjection)
  }

  /**
   * Record the user's decision on an open review of a paused campaign round, research round, or paper with
   * `sagent review decide`, under the Session's sandbox policy, then queue a follow-up turn that tells the model to
   * resume the paused workflow.
   * @param agent - live root of the Session whose log holds the review.
   * @param reviewId - review id from the review card.
   * @param decision - the user's decision; a plan, results, experiments, or outline decision names the review's gate.
   * @returns `recorded` once sagent accepted the decision and the follow-up is queued; otherwise why nothing was
   * recorded, including `expired` when the review's round ended in the workspace and `not-open` when the workspace
   * already holds a decision on it.
   */
  @Remote
  decideReview(agent: Agent, reviewId: string, decision: AnyReviewDecision): Promise<ReviewDecisionResult> {
    if (this.lifetime.signal.aborted || !this.ctx.agents.roots().includes(agent)) return Promise.resolve(refused('not-live-root'))
    const found = findReview(this.projection.stateOf(agent.session), reviewId)
    if (found === undefined) return Promise.resolve(refused('unknown-review'))
    if (found.review.status !== 'open') return Promise.resolve(refused('not-open'))
    const fits = fitsGate(found.review, decision) && (REVIEW_ACTIONS[found.review.gate] as readonly string[]).includes(decision.action)
    if (!fits) return Promise.resolve(refused('wrong-action'))
    const key = JSON.stringify([agent.id, reviewId])
    if (this.pending.has(key)) return Promise.resolve(refused('busy'))
    const operation = this.record(agent, found, decision).finally(() => { this.pending.delete(key) })
    this.pending.set(key, operation)
    return operation
  }

  private async record(agent: Agent, found: FoundReview, decision: AnyReviewDecision): Promise<ReviewDecisionResult> {
    const { review, workspace } = found
    if (workspace === undefined) return refused('unavailable', 'the paused workflow call named no workspace')
    const payload = JSON.stringify(toSagentDecision(decision))
    if (Buffer.byteLength(payload, 'utf8') > this.config.maxDecisionBytes) {
      return refused('invalid', `the decision exceeds ${this.config.maxDecisionBytes} bytes`)
    }
    const policy = this.ctx.sandboxPolicy.resolve({ session: agent.session })
    const command = found.saBin ?? this.config.sagentCommand
    let outcome
    try {
      const spec = { command, workspace, args: ['review', 'decide', review.reviewId, '--file', '-'], stdin: payload }
      outcome = await runSagent(this.ctx, this.config, policy, spec, this.lifetime.signal)
    } catch (error) {
      if (this.lifetime.signal.aborted) return refused('not-live-root')
      this.ctx.logger.warn('Cannot record review %s: %s', review.reviewId, String(error))
      return refused('unavailable', error instanceof SagentUnavailableError ? error.message : 'sagent could not run')
    }
    if (!outcome.ok) return refused(conflictRefusal(outcome.code, outcome.details) ?? 'invalid', outcome.message)
    // sagent recorded the decision; a Session that closed meanwhile shows the review open until its model resumes it.
    if (!this.ctx.agents.roots().includes(agent)) return refused('not-live-root', 'the decision is recorded; the Session closed before the model was told')
    const { text, summary } = describeDecision(review, found.roundId, decision)
    agent.followup(decisionMessage(text, { kind: 'research-review', reviewId: review.reviewId, action: decision.action, form: 'notice', summary }))
    return { status: 'recorded' }
  }

  /**
   * Queue the user's question about an open review for the model, with the card's unsubmitted draft. The model
   * answers and may record proposed changes with `sagent review suggest`; the question decides nothing.
   * @param agent - live root of the Session whose log holds the review.
   * @param reviewId - review id from the review card.
   * @param question - the user's question.
   * @param draft - the card's unsubmitted decision, when the user changed anything.
   * @returns `sent` once the follow-up is queued; otherwise why nothing was sent.
   */
  @Remote
  askReview(agent: Agent, reviewId: string, question: string, draft?: AnyReviewDecision): ReviewQuestionResult {
    if (this.lifetime.signal.aborted || !this.ctx.agents.roots().includes(agent)) return { status: 'refused', reason: 'not-live-root' }
    const found = findReview(this.projection.stateOf(agent.session), reviewId)
    if (found === undefined) return { status: 'refused', reason: 'unknown-review' }
    if (found.review.status !== 'open') return { status: 'refused', reason: 'not-open' }
    if (this.pending.has(JSON.stringify([agent.id, reviewId]))) return { status: 'refused', reason: 'busy' }
    const asked = question.trim()
    if (asked === '') return { status: 'refused', reason: 'invalid', message: 'the question is empty' }
    if (asked.length > this.config.maxQuestionChars) {
      return { status: 'refused', reason: 'invalid', message: `the question exceeds ${this.config.maxQuestionChars} characters` }
    }
    if (draft !== undefined && !fitsGate(found.review, draft)) {
      return { status: 'refused', reason: 'invalid', message: `the draft does not decide the ${found.review.gate} gate` }
    }
    const payload = draft === undefined ? undefined : JSON.stringify(toSagentDecision(draft))
    if (payload !== undefined && Buffer.byteLength(payload, 'utf8') > this.config.maxDecisionBytes) {
      return { status: 'refused', reason: 'invalid', message: `the draft exceeds ${this.config.maxDecisionBytes} bytes` }
    }
    const where = { roundId: found.roundId, workspace: found.workspace, saBin: found.saBin ?? this.config.sagentCommand }
    const { text, summary } = describeQuestion(found.review, where, asked, payload)
    agent.followup(decisionMessage(text, { kind: 'research-review-question', reviewId, form: 'notice', summary }))
    return { status: 'sent' }
  }

  /**
   * Read the autonomy level of the newest workspace this Session's campaign, research, or paper calls named, or set it
   * with `sagent campaign autonomy --set` (recorded with actor `human`). The next attended call or resume reads it.
   * @param agent - live root of the Session whose log names the workspace.
   * @param level - the level to set; absent to read the current one.
   * @returns the level and the gates it pauses on, or why it could not be read or set.
   */
  @Remote
  autonomy(agent: Agent, level?: AutonomyLevel): Promise<AutonomyResult> {
    if (this.lifetime.signal.aborted || !this.ctx.agents.roots().includes(agent)) return Promise.resolve(refusedAutonomy('not-live-root'))
    const named = newestWorkspace(this.projection.stateOf(agent.session))
    if (named === undefined) return Promise.resolve(refusedAutonomy('no-workspace'))
    const args = ['campaign', 'autonomy', ...(level === undefined ? [] : ['--set', level])]
    return this.track(this.runWorkspaceCall(agent, this.spec(named, args), refusedAutonomy, (data) => {
      return autonomyOf(data) ?? refusedAutonomy('unavailable', 'sagent reported no autonomy level')
    }))
  }

  /**
   * Read the standing guidance of the newest workspace this Session's calls named and the patterns sagent proposes
   * from the user's review decisions, after applying `change` with `sagent guidance` (recorded with actor `human`).
   * Workflows started afterwards read the active guidance.
   * @param agent - live root of the Session whose log names the workspace.
   * @param change - the change to make; absent to only read.
   * @returns the guidance and proposed patterns, or why they could not be read or changed.
   */
  @Remote
  guidance(agent: Agent, change?: GuidanceChange): Promise<GuidanceResult> {
    if (this.lifetime.signal.aborted || !this.ctx.agents.roots().includes(agent)) return Promise.resolve(refusedGuidance('not-live-root'))
    const named = newestWorkspace(this.projection.stateOf(agent.session))
    if (named === undefined) return Promise.resolve(refusedGuidance('no-workspace'))
    const show = (): Promise<GuidanceResult> => this.runWorkspaceCall(agent, this.spec(named, ['guidance', 'show']), refusedGuidance, (data) => {
      return guidanceOf(data) ?? refusedGuidance('unavailable', 'sagent reported no guidance')
    })
    if (change === undefined) return this.track(show())
    const changed = this.runWorkspaceCall(agent, this.spec(named, guidanceArgs(change)), refusedGuidance, () => undefined)
    return this.track(changed.then(refusal => refusal ?? show()))
  }

  private spec(named: { readonly workspace: string; readonly saBin?: string | undefined }, args: readonly string[]): SagentSpec {
    return { command: named.saBin ?? this.config.sagentCommand, workspace: named.workspace, args }
  }

  private track<T extends AutonomyResult | GuidanceResult>(operation: Promise<T>): Promise<T> {
    const tracked = operation.finally(() => { this.workspaceCalls.delete(tracked) })
    this.workspaceCalls.add(tracked)
    return tracked
  }

  /** Run one workspace command; `read` maps sagent's data, and a refusal reports why the command did not succeed. */
  private async runWorkspaceCall<T, R extends AutonomyResult | GuidanceResult>(
    agent: Agent,
    spec: SagentSpec,
    refuse: (reason: 'not-live-root' | 'invalid' | 'unavailable', message?: string) => R,
    read: (data: unknown) => T,
  ): Promise<T | R> {
    const policy = this.ctx.sandboxPolicy.resolve({ session: agent.session })
    let outcome
    try {
      outcome = await runSagent(this.ctx, this.config, policy, spec, this.lifetime.signal)
    } catch (error) {
      if (this.lifetime.signal.aborted) return refuse('not-live-root')
      this.ctx.logger.warn('Cannot run sagent %s: %s', spec.args.slice(0, 2).join(' '), String(error))
      return refuse('unavailable', error instanceof SagentUnavailableError ? error.message : 'sagent could not run')
    }
    if (!outcome.ok) return refuse('invalid', outcome.message)
    return read(outcome.data)
  }
}
