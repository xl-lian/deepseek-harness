import { describe, expect, it } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { remoteReviewCalls, type ResearchLoopRemote } from '../src/client/remote-calls.ts'

const SESSION = 's-1' as SessionId

type Method = 'decideReview' | 'askReview' | 'autonomy' | 'guidance'

/** A Remote that, like the gateway client, rejects a call that does not pass every declared parameter. */
function exactRemote(arity: Readonly<Record<Method, number>>): { remote: ResearchLoopRemote; calls: unknown[][] } {
  const calls: unknown[][] = []
  const check = (method: Method, args: readonly unknown[]): void => {
    if (args.length !== arity[method]) throw new Error(`client api: researchLoop/${method} expected ${String(arity[method])} argument(s), got ${String(args.length)}`)
    calls.push([...args])
  }
  return {
    calls,
    remote: {
      decideReview: async (...args: Parameters<ResearchLoopRemote['decideReview']>) => {
        check('decideReview', args)
        return { ok: true, value: { status: 'recorded' } }
      },
      askReview: async (...args: Parameters<ResearchLoopRemote['askReview']>) => {
        check('askReview', args)
        return { ok: true, value: { status: 'sent' } }
      },
      autonomy: async (...args: Parameters<ResearchLoopRemote['autonomy']>) => {
        check('autonomy', args)
        return { ok: true, value: { status: 'ok', level: 'checkpoints', gates: ['hypotheses', 'failure'], isDefault: true } }
      },
      guidance: async (...args: Parameters<ResearchLoopRemote['guidance']>) => {
        check('guidance', args)
        return { ok: true, value: { status: 'ok', guidance: [], patterns: [] } }
      },
    },
  }
}

describe('remote review calls', () => {
  it('passes every declared parameter, leaving an absent draft, level, or guidance change undefined', async () => {
    const { remote, calls } = exactRemote({ decideReview: 3, askReview: 4, autonomy: 2, guidance: 2 })
    const bound = remoteReviewCalls(remote)
    expect(await bound.ask(SESSION, 'rv-1', 'why?', undefined)).toEqual({ status: 'sent' })
    expect(await bound.autonomy(SESSION)).toEqual({ status: 'ok', level: 'checkpoints', gates: ['hypotheses', 'failure'], isDefault: true })
    expect(await bound.autonomy(SESSION, 'auto')).toMatchObject({ status: 'ok' })
    expect(await bound.decide(SESSION, 'rv-1', { gate: 'hypotheses', action: 'stop' })).toEqual({ status: 'recorded' })
    expect(await bound.guidance(SESSION, undefined)).toEqual({ status: 'ok', guidance: [], patterns: [] })
    expect(await bound.guidance(SESSION, { action: 'retire', guidanceId: 'g-1' })).toMatchObject({ status: 'ok' })
    expect(calls).toEqual([
      [SESSION, 'rv-1', 'why?', undefined],
      [SESSION, undefined],
      [SESSION, 'auto'],
      [SESSION, 'rv-1', { gate: 'hypotheses', action: 'stop' }],
      [SESSION, undefined],
      [SESSION, { action: 'retire', guidanceId: 'g-1' }],
    ])
  })

  it('refuses as unavailable with the message of a failed or rejected call', async () => {
    const failing: ResearchLoopRemote = {
      decideReview: async () => ({ ok: false, error: new RemoteError('gateway/internal', 'Host restarting', {}) }),
      askReview: async () => { throw new Error('client api: researchLoop/askReview has no active Connection') },
      autonomy: async () => ({ ok: false, error: new RemoteError('gateway/internal', 'Host restarting', {}) }),
      guidance: async () => { throw new Error('client api: researchLoop/guidance has no active Connection') },
    }
    const bound = remoteReviewCalls(failing)
    expect(await bound.decide(SESSION, 'rv-1', { gate: 'hypotheses', action: 'stop' })).toEqual({ status: 'refused', reason: 'unavailable', message: 'Host restarting' })
    expect(await bound.ask(SESSION, 'rv-1', 'why?', undefined))
      .toEqual({ status: 'refused', reason: 'unavailable', message: 'client api: researchLoop/askReview has no active Connection' })
    expect(await bound.autonomy(SESSION)).toEqual({ status: 'refused', reason: 'unavailable', message: 'Host restarting' })
    expect(await bound.guidance(SESSION, undefined))
      .toEqual({ status: 'refused', reason: 'unavailable', message: 'client api: researchLoop/guidance has no active Connection' })
  })
})
