/**
 * Standing guidance of a Session's science-agent workspace: the entries the user adopted, which later campaign and
 * research workflows read, and the patterns sagent proposes from the user's repeated review decisions. The user
 * adopts a pattern (rewording it if they like), dismisses it, writes their own guidance, or retires an entry; sagent
 * records each change with actor `human`. Nothing here changes a paused review or a running workflow.
 */

import { useEffect, useState } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { GuidanceChange, GuidancePattern, GuidanceRefusal, GuidanceResult, GuidanceScope, StandingGuidance } from '../types.ts'
import type { ResearchTranslate } from './parts.tsx'
import { RefusedAlert, TextField } from './review-parts.tsx'

/** Reads and changes any Session's guidance; calls refuse as `unavailable` while the plugin's Remote is not mounted. */
export type SessionGuidanceActions = (sessionId: SessionId, change: GuidanceChange | undefined) => Promise<GuidanceResult>

const SCOPES: readonly GuidanceScope[] = ['all', 'campaign', 'research']

type State =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly guidance: readonly StandingGuidance[]; readonly patterns: readonly GuidancePattern[] }
  | { readonly kind: 'refused'; readonly reason: GuidanceRefusal; readonly message?: string | undefined }

function stateOf(result: GuidanceResult): State {
  return result.status === 'ok'
    ? { kind: 'ready', guidance: result.guidance, patterns: result.patterns }
    : { kind: 'refused', reason: result.reason, message: result.message }
}

/** Props of {@link GuidanceSection}. */
export interface GuidanceSectionProps {
  readonly actions: SessionGuidanceActions
  readonly sessionId: SessionId
  /** Changes when the Session records another review decision, so the proposed patterns are read again. */
  readonly revision: number
  readonly t: ResearchTranslate
}

function ScopeSelect({ value, disabled, onChange, t }: {
  readonly value: GuidanceScope
  readonly disabled: boolean
  readonly onChange: (scope: GuidanceScope) => void
  readonly t: ResearchTranslate
}): React.JSX.Element {
  return (
    <label className="rlr-field">
      <span>{t('guidance.scope')}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => { onChange(SCOPES.find(scope => scope === event.target.value) ?? 'all') }}
      >
        {SCOPES.map(scope => <option key={scope} value={scope}>{t(`guidance.scope.${scope}`)}</option>)}
      </select>
    </label>
  )
}

/** One proposed pattern: what the user did, the proposed text they may reword, and adopt or dismiss. */
function PatternRow({ pattern, busy, change, t }: {
  readonly pattern: GuidancePattern
  readonly busy: boolean
  readonly change: (change: GuidanceChange) => void
  readonly t: ResearchTranslate
}): React.JSX.Element {
  const [text, setText] = useState(pattern.text)
  const [scope, setScope] = useState(pattern.scope)
  const reworded = text.trim() !== pattern.text
  const adopt = (): void => {
    change({
      action: 'adopt',
      patternId: pattern.patternId,
      ...(reworded && text.trim() !== '' ? { text: text.trim() } : {}),
      ...(scope === pattern.scope ? {} : { scope }),
    })
  }
  return (
    <li data-kind="pattern">
      <span className="rlr-tag" data-kind="suggested">{t('guidance.proposed')}</span>
      <p className="rlr-statement">{pattern.summary}</p>
      {pattern.examples.length === 0
        ? null
        : <p className="rlr-meta">{t('guidance.examples', { examples: pattern.examples.join(' · ') })}</p>}
      <TextField label={t('guidance.text')} value={text} multiline disabled={busy} onChange={setText} />
      <ScopeSelect value={scope} disabled={busy} onChange={setScope} t={t} />
      <div className="rlr-actions">
        <button type="button" className="rlr-button" data-kind="primary" disabled={busy || text.trim() === ''} onClick={adopt}>{t('guidance.adopt')}</button>
        <button type="button" className="rlr-link" disabled={busy} onClick={() => { change({ action: 'dismiss', patternId: pattern.patternId }) }}>
          {t('guidance.dismiss')}
        </button>
      </div>
    </li>
  )
}

function EntryRow({ entry, busy, change, t }: {
  readonly entry: StandingGuidance
  readonly busy: boolean
  readonly change: (change: GuidanceChange) => void
  readonly t: ResearchTranslate
}): React.JSX.Element {
  const retired = entry.retiredAt !== undefined
  return (
    <li data-retired={retired}>
      <div className="rlr-guidance-row">
        <span className="rlr-tag">{t(`guidance.scope.${entry.scope}`)}</span>
        {entry.fromReviews.length === 0 ? null : <span className="rlr-hint">{t('guidance.fromReviews', { count: String(entry.fromReviews.length) })}</span>}
        {retired
          ? <span className="rlr-hint">{t('guidance.retired')}</span>
          : (
            <button type="button" className="rlr-link" disabled={busy} onClick={() => { change({ action: 'retire', guidanceId: entry.guidanceId }) }}>
              {t('guidance.retire')}
            </button>
          )}
      </div>
      <p className="rlr-statement">{entry.text}</p>
    </li>
  )
}

/** The guidance section; nothing while the Session's log names no workspace. A refused read offers a retry. */
export function GuidanceSection({ actions, sessionId, revision, t }: GuidanceSectionProps): React.JSX.Element | null {
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  /** Why the newest change was not recorded; the lists keep showing the last read. */
  const [changeError, setChangeError] = useState<{ readonly reason: GuidanceRefusal; readonly message?: string | undefined } | undefined>()
  const [own, setOwn] = useState('')
  const [ownScope, setOwnScope] = useState<GuidanceScope>('all')
  useEffect(() => {
    let live = true
    actions(sessionId, undefined).then(
      (result) => { if (live) setState(stateOf(result)) },
      () => { if (live) setState({ kind: 'refused', reason: 'unavailable' }) },
    )
    return () => { live = false }
  }, [actions, sessionId, attempt, revision])
  if (state.kind === 'refused' && state.reason === 'no-workspace') return null
  const change = (next: GuidanceChange): void => {
    if (busy) return
    setBusy(true)
    actions(sessionId, next).then(
      (result) => {
        setBusy(false)
        if (result.status !== 'ok') {
          setChangeError({ reason: result.reason, message: result.message })
          return
        }
        setChangeError(undefined)
        setState(stateOf(result))
        if (next.action === 'adopt' && next.patternId === undefined) setOwn('')
      },
      () => {
        setBusy(false)
        setChangeError({ reason: 'unavailable' })
      },
    )
  }
  const active = state.kind === 'ready' ? state.guidance.filter(entry => entry.retiredAt === undefined) : []
  const retired = state.kind === 'ready' ? state.guidance.filter(entry => entry.retiredAt !== undefined) : []
  const patterns = state.kind === 'ready' ? state.patterns : []
  return (
    <section className="rlr-guidance" data-state={state.kind} aria-label={t('guidance.title')}>
      <header className="rlr-guidance-head">
        <span className="rlr-guidance-title">{t('guidance.title')}</span>
        <span className="rlr-hint">{t('guidance.hint')}</span>
      </header>
      {state.kind === 'loading' ? <p className="rlr-status">{t('guidance.loading')}</p> : null}
      {state.kind === 'ready' && active.length === 0 && patterns.length === 0 ? <p className="rlr-hint">{t('guidance.empty')}</p> : null}
      {patterns.length === 0
        ? null
        : <ul>{patterns.map(pattern => <PatternRow key={pattern.patternId} pattern={pattern} busy={busy} change={change} t={t} />)}</ul>}
      {active.length === 0
        ? null
        : <ul>{active.map(entry => <EntryRow key={entry.guidanceId} entry={entry} busy={busy} change={change} t={t} />)}</ul>}
      {state.kind !== 'ready'
        ? null
        : (
          <details className="rlr-add">
            <summary>{t('guidance.addOwn')}</summary>
            <div className="rlr-fields">
              <TextField label={t('guidance.text')} value={own} multiline disabled={busy} onChange={setOwn} />
              <ScopeSelect value={ownScope} disabled={busy} onChange={setOwnScope} t={t} />
              <button
                type="button"
                className="rlr-button"
                disabled={busy || own.trim() === ''}
                onClick={() => { change({ action: 'adopt', text: own.trim(), scope: ownScope }) }}
              >
                {t('guidance.adopt')}
              </button>
            </div>
          </details>
        )}
      {retired.length === 0
        ? null
        : (
          <details>
            <summary>{t('guidance.retiredList', { count: String(retired.length) })}</summary>
            <ul>{retired.map(entry => <EntryRow key={entry.guidanceId} entry={entry} busy={busy} change={change} t={t} />)}</ul>
          </details>
        )}
      {changeError === undefined ? null : <RefusedAlert text={t(`guidance.refused.${changeError.reason}`)} message={changeError.message} t={t} />}
      {state.kind === 'refused'
        ? (
          <RefusedAlert
            text={t(`guidance.refused.${state.reason}`)}
            message={state.message}
            onRetry={() => {
              setState({ kind: 'loading' })
              setAttempt(count => count + 1)
            }}
            t={t}
          />
        )
        : null}
    </section>
  )
}
