/** Running `sagent review decide`, `sagent campaign autonomy`, and `sagent guidance` under the calling Session's sandbox policy. */

import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import type { SubprocessCollectedOutputs } from '@deepseek-ai/dsh-subprocess'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { isStageDecision } from '../shared/review.ts'
import type { AnyReviewDecision, ItemDecision, PlanChanges, ProposalEdits, RetryOverrides, StageDecision } from '../types.ts'

/** Resolved subprocess limits for one `sagent` command. */
export interface SagentProcessConfig {
  /** Deadline for one command, including executable lookup and confinement. */
  readonly timeoutMs: number
  /** Termination grace period for the subprocess. */
  readonly graceMs: number
  /** Maximum captured bytes per output stream. */
  readonly maxOutputBytes: number
}

/** One `sagent` call: the executable and workspace the campaign's workflow call named, and what to run there. */
export interface SagentSpec {
  readonly command: string
  /** Absolute workspace path; it is also the working directory. */
  readonly workspace: string
  /** Arguments after `-w <workspace>`, without `--json`. */
  readonly args: readonly string[]
  /** Text written to stdin, such as the decision JSON `--file -` reads. */
  readonly stdin?: string
}

/** What `sagent --json` printed: its data, or the error it reported with its structured details. */
export type SagentOutcome =
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly code: string; readonly message: string; readonly details?: unknown }

/** A command that did not produce a `sagent --json` envelope. */
export class SagentUnavailableError extends Error {}

/** sagent's names for the fields the review card edits. */
const SAGENT_FIELDS = {
  statement: 'statement',
  prediction: 'falsifiable_prediction',
  rationale: 'rationale',
  design: 'design',
} as const satisfies Record<keyof ProposalEdits, string>

function sagentFields(edits: ProposalEdits | undefined): Record<string, JsonValue> {
  const fields: Record<string, JsonValue> = {}
  if (edits === undefined) return fields
  for (const [field, name] of Object.entries(SAGENT_FIELDS)) {
    const value = edits[field as keyof ProposalEdits]
    if (value !== undefined) fields[name] = value
  }
  return fields
}

function sagentOverrides(overrides: RetryOverrides): Record<string, JsonValue> {
  return {
    ...(overrides.maxHypotheses === undefined ? {} : { max_hypotheses: overrides.maxHypotheses }),
    ...(overrides.lenses === undefined ? {} : { lenses: [...overrides.lenses] }),
  }
}

function withNote(body: Record<string, JsonValue>, note: string | undefined): Record<string, JsonValue> {
  return note === undefined ? body : { ...body, note }
}

function sagentPlan(plan: PlanChanges): Record<string, JsonValue> {
  return {
    ...(plan.strategy === undefined ? {} : { strategy: plan.strategy }),
    ...(plan.maxHypotheses === undefined ? {} : { max_hypotheses: plan.maxHypotheses }),
    ...(plan.maxRuns === undefined ? {} : { max_runs: plan.maxRuns }),
    ...(plan.runTimeoutS === undefined ? {} : { run_timeout_s: plan.runTimeoutS }),
  }
}

/** Listed items under sagent's names: each verdict with its changed fields, which share sagent's names. */
function listedItems(items: readonly ItemDecision<object>[]): JsonValue[] {
  return items.map(item => ({ key: item.key, status: item.status, fields: definedFields(item.edits) }))
}

/** The string fields of an edit or added item; every field the cards edit is text. */
function definedFields(fields: object | undefined): Record<string, JsonValue> {
  const out: Record<string, JsonValue> = {}
  for (const [name, value] of Object.entries(fields ?? {})) if (typeof value === 'string') out[name] = value
  return out
}

function withHint(hint: string | undefined): Record<string, JsonValue> {
  return hint === undefined ? {} : { hint }
}

function stageDecision(decision: StageDecision): Record<string, JsonValue> {
  switch (decision.gate) {
    case 'plan':
      return decision.action === 'stop'
        ? withNote({ action: 'stop' }, decision.note)
        : withNote({
          action: 'approve',
          ...(decision.plan === undefined ? {} : { plan: sagentPlan(decision.plan) }),
          ...(decision.hint === undefined ? {} : { hint: decision.hint }),
        }, decision.note)
    case 'results':
      return withNote({
        action: decision.action,
        exclude: (decision.exclude ?? []).map(entry => ({ run_id: entry.runId, reason: entry.reason })),
      }, decision.note)
    case 'experiments':
      return decision.action === 'stop'
        ? withNote({ action: 'stop' }, decision.note)
        : withNote({
          action: 'approve',
          items: listedItems(decision.items),
          added: (decision.added ?? []).map(added => definedFields(added)),
          ...withHint(decision.hint),
        }, decision.note)
    case 'outline':
      return decision.action === 'stop'
        ? withNote({ action: 'stop' }, decision.note)
        : withNote({
          action: 'approve',
          ...(decision.title === undefined ? {} : { title: decision.title }),
          ...(decision.thesis === undefined ? {} : { thesis: decision.thesis }),
          items: listedItems(decision.items),
          added: (decision.added ?? []).map(added => ({ kind: added.kind, title: added.title, section: added.section })),
          ...withHint(decision.hint),
        }, decision.note)
    default:
      return assertNever(decision, 'stage review decision')
  }
}

/**
 * The JSON object `sagent review decide --file -` reads.
 * @param decision - the user's decision from the review card.
 * @returns the decision under sagent's field names.
 */
export function toSagentDecision(decision: AnyReviewDecision): Record<string, JsonValue> {
  if (isStageDecision(decision)) return stageDecision(decision)
  switch (decision.action) {
    case 'approve':
      return withNote({
        action: 'approve',
        items: decision.items.map(item => ({ key: item.key, status: item.status, fields: sagentFields(item.edits) })),
        added: (decision.added ?? []).map(added => sagentFields(added)),
      }, decision.note)
    case 'retry':
      return withNote({
        action: 'retry',
        from: decision.from,
        ...(decision.hint === undefined ? {} : { hint: decision.hint }),
        ...(decision.overrides === undefined ? {} : { overrides: sagentOverrides(decision.overrides) }),
      }, decision.note)
    case 'skip':
    case 'stop':
      return withNote({ action: decision.action }, decision.note)
  }
}

function parseEnvelope(text: string): SagentOutcome | undefined {
  let parsed: unknown
  try { parsed = JSON.parse(text) }
  catch { return undefined } // Not an envelope: the caller reports the command as unavailable.
  if (typeof parsed !== 'object' || parsed === null || !('ok' in parsed)) return undefined
  if (parsed.ok === true) return { ok: true, data: 'data' in parsed ? parsed.data : undefined }
  const error = 'error' in parsed && typeof parsed.error === 'object' && parsed.error !== null ? parsed.error : {}
  const code = 'code' in error && typeof error.code === 'string' ? error.code : 'UNKNOWN'
  const message = 'message' in error && typeof error.message === 'string' ? error.message : 'sagent rejected the decision'
  return 'details' in error ? { ok: false, code, message, details: error.details } : { ok: false, code, message }
}

/**
 * Run `<command> -w <workspace> <args> --json` without a shell, confined by the Session's sandbox policy unless that
 * policy is `danger-full-access`, and await its exit.
 * @param ctx - subprocess and sandbox providers.
 * @param config - subprocess limits.
 * @param policy - the calling Session's execution policy.
 * @param spec - executable, workspace, arguments, and stdin.
 * @param signal - service lifetime.
 * @returns sagent's data or the error it reported.
 * @throws SagentUnavailableError when the workspace is not absolute or the command printed no `--json` envelope;
 * cancellation, timeout, and spawn failures propagate.
 */
export async function runSagent(
  ctx: Context, config: SagentProcessConfig, policy: SandboxExecutionPolicy, spec: SagentSpec, signal: AbortSignal,
): Promise<SagentOutcome> {
  if (!isAbsolute(spec.workspace)) throw new SagentUnavailableError(`workspace ${spec.workspace} is not an absolute path`)
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs)])
  const program = await ctx.subprocess.resolveExecutable(spec.command, undefined, bounded)
  const command = [program, '-w', spec.workspace, ...spec.args, '--json']
  const argv = policy.mode === 'danger-full-access'
    ? command
    : (await ctx.sandbox.confine(command, { ...policy, mode: policy.mode }, bounded)).argv
  bounded.throwIfAborted()
  const child = ctx.subprocess.spawn({
    argv,
    cwd: spec.workspace,
    signal: bounded,
    graceMs: config.graceMs,
    stdio: { stdin: 'pipe', stdout: { maxBytes: config.maxOutputBytes }, stderr: { maxBytes: config.maxOutputBytes } },
  })
  try {
    // A child that exits before reading stdin reports EPIPE here; its exit status and output say what happened.
    child.stdin?.on('error', () => {})
    child.stdin?.end(spec.stdin ?? '')
    const outcome = await child.done
    bounded.throwIfAborted()
    // The spawn spec above collects both streams.
    const captured = child.collected as Required<SubprocessCollectedOutputs>
    const stdout = captured.stdout.readFrom(0)
    const envelope = stdout.lossy ? undefined : parseEnvelope(stdout.text.trim())
    if (envelope !== undefined) return envelope
    const stderr = captured.stderr.readFrom(0).text.trim()
    throw new SagentUnavailableError(`sagent exited ${outcome.signal ?? outcome.exitCode} without a JSON result${stderr === '' ? '' : `: ${stderr.slice(-400)}`}`)
  } finally {
    child.terminate()
    await child.waitForExit()
  }
}
