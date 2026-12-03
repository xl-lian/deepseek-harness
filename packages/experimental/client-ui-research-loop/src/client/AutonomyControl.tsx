/**
 * Autonomy selector of a Session's science-agent workspace: whether attended workflows pause nowhere; at hypotheses,
 * failures, research plans, and paper outlines; or at every gate. The level lives in the workspace ledger; the next
 * attended call or resume reads it.
 */

import { useEffect, useState } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { AUTONOMY_LEVELS, type AutonomyLevel } from '../shared/review.ts'
import type { AutonomyRefusal, AutonomyResult } from '../types.ts'
import type { ResearchTranslate } from './parts.tsx'
import { RefusedAlert } from './review-parts.tsx'

/**
 * Reads and sets the autonomy level of any Session's science-agent workspace. Calls refuse as `unavailable` while the
 * plugin's Remote is not mounted.
 */
export interface SessionAutonomyActions {
  /** The level the workspace holds; repeated reads answer from the client's copy. */
  readonly read: (sessionId: SessionId) => Promise<AutonomyResult>
  readonly set: (sessionId: SessionId, level: AutonomyLevel) => Promise<AutonomyResult>
  /**
   * Call `listener` with each level a later `set` records for the Session.
   * @returns the disposer that stops the calls.
   */
  readonly watch: (sessionId: SessionId, listener: (result: AutonomyResult) => void) => () => void
}

/** {@link SessionAutonomyActions} that keep each Session's newest level. */
export interface CachedAutonomy extends SessionAutonomyActions {
  /**
   * Drop every kept level and read each watched Session again, handing the answer to its watchers. The plugin calls
   * it when its Remote mounts, because a selector that mounted earlier read while every call refused.
   */
  readonly refresh: () => void
}

/**
 * Autonomy actions that read each Session's level once and keep the newest answer, so every card and the notebook
 * of one Session share one `sagent` call and show the same level after a change. A refused read is not kept, so a
 * later read calls again.
 * @param call - the Remote call: read without a level, set with one.
 * @returns cached actions for any Session.
 */
export function cachedAutonomy(call: (sessionId: SessionId, level?: AutonomyLevel) => Promise<AutonomyResult>): CachedAutonomy {
  const known = new Map<SessionId, Promise<AutonomyResult>>()
  const listeners = new Map<SessionId, Set<(result: AutonomyResult) => void>>()
  const forgetRefused = (sessionId: SessionId, pending: Promise<AutonomyResult>): void => {
    pending.then(
      (result) => { if (result.status !== 'ok' && known.get(sessionId) === pending) known.delete(sessionId) },
      () => { if (known.get(sessionId) === pending) known.delete(sessionId) },
    )
  }
  const deliver = (sessionId: SessionId, result: AutonomyResult): void => {
    for (const listener of listeners.get(sessionId) ?? []) listener(result)
  }
  const read = (sessionId: SessionId): Promise<AutonomyResult> => {
    const existing = known.get(sessionId)
    if (existing !== undefined) return existing
    const pending = call(sessionId)
    known.set(sessionId, pending)
    forgetRefused(sessionId, pending)
    return pending
  }
  return {
    read,
    set: async (sessionId, level) => {
      const result = await call(sessionId, level)
      if (result.status === 'ok') {
        known.set(sessionId, Promise.resolve(result))
        deliver(sessionId, result)
      }
      return result
    },
    refresh: () => {
      known.clear()
      for (const sessionId of listeners.keys()) {
        read(sessionId).then(
          (result) => { deliver(sessionId, result) },
          () => { deliver(sessionId, { status: 'refused', reason: 'unavailable' }) },
        )
      }
    },
    watch: (sessionId, listener) => {
      const own = listeners.get(sessionId) ?? new Set()
      own.add(listener)
      listeners.set(sessionId, own)
      return () => {
        own.delete(listener)
        if (own.size === 0) listeners.delete(sessionId)
      }
    },
  }
}

type State =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly level: AutonomyLevel; readonly isDefault: boolean; readonly saving?: AutonomyLevel | undefined }
  | { readonly kind: 'refused'; readonly reason: AutonomyRefusal; readonly message?: string | undefined; readonly level?: AutonomyLevel | undefined }

function stateOf(result: AutonomyResult, previous?: AutonomyLevel): State {
  return result.status === 'ok'
    ? { kind: 'ready', level: result.level, isDefault: result.isDefault }
    : { kind: 'refused', reason: result.reason, message: result.message, level: previous }
}

/** Props of {@link AutonomyControl}. */
export interface AutonomyControlProps {
  /** The plugin's actions; one object for the plugin's lifetime. */
  readonly actions: SessionAutonomyActions
  readonly sessionId: SessionId
  readonly t: ResearchTranslate
}

/** The level selector; nothing while the Session's log names no workspace. A refused read offers a retry. */
export function AutonomyControl({ actions, sessionId, t }: AutonomyControlProps): React.JSX.Element | null {
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    actions.read(sessionId).then(
      (result) => { if (live) setState(stateOf(result)) },
      () => { if (live) setState({ kind: 'refused', reason: 'unavailable' }) },
    )
    const unwatch = actions.watch(sessionId, (result) => { if (live) setState(stateOf(result)) })
    return () => {
      live = false
      unwatch()
    }
  }, [actions, sessionId, attempt])
  if (state.kind === 'refused' && state.reason === 'no-workspace') return null
  const level = state.kind === 'loading' ? undefined : state.level
  const saving = state.kind === 'ready' ? state.saving : undefined
  const choose = (next: AutonomyLevel): void => {
    if (state.kind !== 'ready' || saving !== undefined || next === state.level) return
    setState({ ...state, saving: next })
    actions.set(sessionId, next).then(
      (result) => { setState(stateOf(result, state.level)) },
      () => { setState({ kind: 'refused', reason: 'unavailable', level: state.level }) },
    )
  }
  const shown = saving ?? level
  return (
    <div className="rlr-autonomy" data-state={state.kind}>
      <span className="rlr-autonomy-label">{t('autonomy.label')}</span>
      <div className="rlr-verdicts" role="radiogroup" aria-label={t('autonomy.label')}>
        {AUTONOMY_LEVELS.map(option => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={shown === option}
            data-verdict={option === 'auto' ? 'deferred' : 'approved'}
            disabled={state.kind !== 'ready' || saving !== undefined}
            onClick={() => { choose(option) }}
          >
            {t(`autonomy.level.${option}`)}
          </button>
        ))}
      </div>
      {shown === undefined ? null : <span className="rlr-hint">{t(`autonomy.hint.${shown}`)}</span>}
      {state.kind === 'refused'
        ? (
          <RefusedAlert
            text={t(`autonomy.refused.${state.reason}`)}
            message={state.message}
            onRetry={() => {
              setState({ kind: 'loading' })
              setAttempt(count => count + 1)
            }}
            t={t}
          />
        )
        : null}
    </div>
  )
}
