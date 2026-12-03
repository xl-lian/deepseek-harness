/** A real Agent with the research-loop service mounted; `sagent` runs through a scripted subprocess and sandbox. */

import { Writable } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import { createToolResultMessage, ToolCallId, type UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import type {} from '@deepseek-ai/dsh-tool-workflow/types'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { onTestFinished, vi } from 'vitest'
import ResearchLoopService from '../src/index.ts'

/** One scripted `sagent` spawn: its confined argv, working directory, and what was written to its stdin. */
export interface SpawnCall { readonly argv: readonly string[]; readonly cwd: string; stdin: string }

/** How the scripted subprocess and sandbox behave. */
export interface ServiceFixtureOptions {
  /** Sandbox mode the policy resolves; `danger-full-access` runs sagent unconfined. */
  readonly mode?: string
  /** What every spawn prints; defaults to a decided review envelope. */
  readonly stdout?: string
  readonly exitCode?: number
  /** Executable resolution fails, as when sagent is not installed. */
  readonly missingExecutable?: boolean
}

/**
 * Mount the service on a real Agent whose follow-ups are captured instead of run.
 * @param options - scripted subprocess and sandbox behavior.
 * @returns the context, service, live root Agent, recorded spawns, and queued follow-ups.
 */
export async function serviceFixture(options: ServiceFixtureOptions = {}) {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await mountAgentLoopTestDependencies(ctx)
  await mountAgentLoopTestHarness(ctx)
  const spawns: SpawnCall[] = []
  const stdout = options.stdout ?? JSON.stringify({ ok: true, data: { review_id: 'rv-1', status: 'decided' } })
  ctx.provide('subprocess', {
    resolveExecutable: vi.fn(async (name: string) => {
      if (options.missingExecutable === true) throw new Error(`${name}: command not found`)
      return name.startsWith('/') ? name : `/usr/bin/${name}`
    }),
    spawn: vi.fn((spec: { argv: readonly string[]; cwd: string }) => {
      const record: SpawnCall = { argv: spec.argv, cwd: spec.cwd, stdin: '' }
      spawns.push(record)
      const stdin = new Writable({ write(chunk: Buffer, _encoding, done) { record.stdin += chunk.toString(); done() } })
      return {
        stdin,
        done: Promise.resolve({ exitCode: options.exitCode ?? 0, signal: null }),
        collected: {
          stdout: { readFrom: () => ({ text: stdout, lossy: false }) },
          stderr: { readFrom: () => ({ text: 'Traceback: boom', lossy: false }) },
        },
        terminate: vi.fn(),
        waitForExit: vi.fn(async () => {}),
      }
    }),
  } as never)
  ctx.provide('sandbox', { confine: vi.fn(async (argv: readonly string[]) => ({ argv: ['/usr/bin/confine', ...argv] })) } as never)
  ctx.provide('sandboxPolicy', { resolve: vi.fn(() => ({ mode: options.mode ?? 'workspace-write', workspaceRoot: '/ws' })) } as never)
  const fiber = ctx.plugin(ResearchLoopService)
  await fiber
  const service = ctx.researchLoop
  const agent = (await ctx.agents.create({ sessionId: SessionId('review-root') })).agent
  const followups: UserMessage[] = []
  vi.spyOn(agent, 'followup').mockImplementation((message) => { followups.push(message) })
  return { ctx, fiber, service, agent, spawns, followups }
}

/** One workflow call the test logs, from its call through its return value. */
export interface LoggedWorkflow {
  readonly callId: string
  readonly runId: string
  readonly name: string
  readonly args: object
  /** Narration lines logged between the run start and the result. */
  readonly logs?: readonly string[]
  readonly payload: object
}

/**
 * Append a workflow call, its run start and narration, and its return value to the Agent's Session.
 * @param agent - the Agent whose Session logs the call.
 * @param workflow - the call to log.
 */
export function logWorkflow(agent: Agent, workflow: LoggedWorkflow): void {
  const callId = ToolCallId(workflow.callId)
  const { session } = agent
  session.append('tool/call', { turn: 1, step: 1, callId, name: 'workflow', arguments: JSON.stringify({ name: workflow.name, args: workflow.args }) })
  session.append('tool-workflow/run-start', { runId: workflow.runId, name: workflow.name } as never)
  for (const message of workflow.logs ?? []) session.append('tool-workflow/log', { runId: workflow.runId, message } as never)
  session.append('tool/result', {
    turn: 1,
    step: 1,
    message: createToolResultMessage({ callId, content: [{ type: 'text', text: JSON.stringify(workflow.payload) }], isError: false }),
  }, { surfaceOp: 'append' })
}
