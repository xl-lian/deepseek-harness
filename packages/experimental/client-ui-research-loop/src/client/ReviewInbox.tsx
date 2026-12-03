/**
 * Review inbox above the composer: how many review cards wait for the user across every listed Session, and a button
 * per Session that opens it, or the notebook when the card belongs to the current Session.
 */

import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { UseSessions } from '@deepseek-ai/dsh-client-ui-session/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ReviewGate } from '../shared/campaign-types.ts'
import type {} from './definition.ts'
import type { ResearchTranslate } from './parts.tsx'

/** One open review of a listed Session. */
export interface WaitingReview {
  readonly sessionId: SessionId
  readonly title: string
  readonly reviewId: string
  readonly gate: ReviewGate
}

/** Sessions the inbox names before it shows only a count of the rest. */
const MAX_SESSIONS_SHOWN = 3

/**
 * The open reviews of every Session the list holds, in list order.
 * @param state - the Session list with each Session's shared projection values.
 * @returns one entry per open review.
 */
export function waitingReviews(state: SessionListState): readonly WaitingReview[] {
  const waiting: WaitingReview[] = []
  for (const sessionId of state.ids) {
    const view = state.projectionsBySession[sessionId]?.values.scienceResearchLoop
    const reviews = [
      ...(view?.campaign.rounds ?? []).map(round => round.review),
      ...(view?.runs ?? []).map(run => run.gateReview),
      ...(view?.papers ?? []).map(run => run.gateReview),
    ]
    for (const review of reviews) {
      if (review?.status !== 'open') continue
      waiting.push({ sessionId, title: state.byId[sessionId]?.displayTitle ?? sessionId, reviewId: review.reviewId, gate: review.gate })
    }
  }
  return waiting
}

function sameWaiting(left: readonly WaitingReview[], right: readonly WaitingReview[]): boolean {
  return left.length === right.length && left.every((entry, index) => {
    const other = right[index]
    return other !== undefined && entry.sessionId === other.sessionId && entry.reviewId === other.reviewId
      && entry.title === other.title && entry.gate === other.gate
  })
}

/** Props of {@link ReviewInbox}. */
export interface ReviewInboxProps {
  readonly useSessions: UseSessions
  /** The Session whose composer shows the inbox, if any. */
  readonly sessionId: SessionId | undefined
  readonly openSession: (sessionId: SessionId) => void
  readonly openNotebook: () => void
  readonly t: ResearchTranslate
}

/** The inbox strip; nothing while no review waits. */
export function ReviewInbox({ useSessions, sessionId, openSession, openNotebook, t }: ReviewInboxProps): React.JSX.Element | null {
  const waiting = useSessions(waitingReviews, sameWaiting)
  if (waiting.length === 0) return null
  const bySession = new Map<SessionId, WaitingReview[]>()
  for (const entry of waiting) bySession.set(entry.sessionId, [...(bySession.get(entry.sessionId) ?? []), entry])
  const sessions = [...bySession.entries()]
  const hidden = sessions.length - MAX_SESSIONS_SHOWN
  return (
    <div className="rl-inbox" role="status" aria-label={t('inbox.label')}>
      <span className="rl-dot" data-status="paused" aria-hidden="true" />
      <span className="rl-inbox-count">{t(`inbox.count.${waiting.length === 1 ? 'one' : 'other'}`, { count: String(waiting.length) })}</span>
      {sessions.slice(0, MAX_SESSIONS_SHOWN).map(([id, reviews]) => {
        const here = id === sessionId
        const first = reviews[0]
        return (
          <button
            key={id}
            type="button"
            className="rl-inbox-session"
            data-here={here}
            onClick={() => { if (here) openNotebook(); else openSession(id) }}
          >
            <span className="rl-inbox-title">{here ? t('inbox.here') : (first?.title ?? id)}</span>
            {first === undefined ? null : <span className="rl-inbox-gate">{t(`campaign.review.gate.${first.gate}`)}</span>}
            {reviews.length > 1 ? <span className="rl-inbox-gate">+{reviews.length - 1}</span> : null}
          </button>
        )
      })}
      {hidden > 0 ? <span className="rl-inbox-more">{t(`inbox.more.${hidden === 1 ? 'one' : 'other'}`, { count: String(hidden) })}</span> : null}
    </div>
  )
}
