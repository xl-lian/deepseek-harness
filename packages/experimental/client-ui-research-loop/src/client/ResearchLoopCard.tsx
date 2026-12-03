/**
 * Chat card at a `research-loop` run start: each round's stage rail with its
 * experiments' verdicts, the review card of a round paused on its plan, and the
 * write-up answer.
 */

import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from './definition.ts'
import { ledgerRound, pausedOnReview } from './model.ts'
import type { ResearchView } from '../shared/schema.ts'
import { runHeaderStatus, StageRail, StatusMark, VerdictBadge, type ResearchTranslate } from './parts.tsx'
import { ReviewPanel, sessionReviewActions, type ReviewActions, type SessionReviewActions } from './ReviewPanel.tsx'

/** Actions injected for the card. */
export interface ResearchLoopCardInjected {
  /** Select the notebook view tab. */
  readonly openNotebook: () => void
  /** Decide or ask about a round's plan review. */
  readonly reviewActions: SessionReviewActions
}

/** Complete keyed Chat renderer props for the card. */
export type ResearchLoopCardProps =
  & PropsRuntime<'conversation.chat.node', 'research-loop'>
  & PropsLocale<'researchLoop'>
  & ResearchLoopCardInjected

/** Chat node slot occupant: reads the projection and renders {@link CardBody} for its run. */
export function ResearchLoopCard(
  { node, useProjection, openNotebook, reviewActions, sessionId, t }: ResearchLoopCardProps,
): React.JSX.Element | null {
  return (
    <CardBody
      view={useProjection('scienceResearchLoop')}
      runId={node.data.runId}
      openNotebook={openNotebook}
      reviewActions={sessionReviewActions(reviewActions, sessionId)}
      t={t}
    />
  )
}

/** Render one loop run's compact card. */
export function CardBody({ view, runId, openNotebook, reviewActions, t }: Pick<ResearchLoopCardInjected, 'openNotebook'> & {
  readonly view: ResearchView | undefined
  readonly runId: string
  /** Decide or ask about the run's plan review; absent where neither can be sent. */
  readonly reviewActions?: ReviewActions | undefined
  readonly t: ResearchTranslate
}): React.JSX.Element | null {
  const run = view?.runs.find(candidate => candidate.runId === runId)
  if (view === undefined || run === undefined) return null
  const shown = runHeaderStatus(run)
  return (
    <article className="rl-card" data-status={shown}>
      <header className="rl-card-head">
        <StatusMark status={shown} t={t} />
        <span className="rl-card-title">{t('title')}</span>
        <span className="rl-muted">{t(`status.${shown}`)}</span>
        <button type="button" className="rl-link rl-card-open" onClick={openNotebook}>{t('card.open')}</button>
      </header>
      {run.rounds.map((round) => {
        const ledger = ledgerRound(view, round)
        return (
          <div key={round.number} className="rl-card-round">
            <span className="rl-card-round-title">{t('round.title', { number: round.number })}</span>
            <StageRail round={round} t={t} compact paused={pausedOnReview(run.gateReview, round)} />
            <div className="rl-chips">
              {round.experiments.map(experiment => (
                <span key={experiment.id} className="rl-card-exp">
                  <code>{experiment.id}</code>
                  {experiment.verdict === undefined ? null : <VerdictBadge verdict={experiment.verdict} t={t} />}
                  {ledger?.experiments.find(entry => entry.id === experiment.id)?.evidenceClass === 'exploratory'
                    ? <span className="rl-evidence" data-evidence="exploratory">{t('evidence.exploratory')}</span>
                    : null}
                </span>
              ))}
            </div>
          </div>
        )
      })}
      {run.gateReview === undefined ? null : <ReviewPanel review={run.gateReview} actions={reviewActions} t={t} />}
      {run.answer === undefined ? null : <p className="rl-card-answer">{run.answer}</p>}
    </article>
  )
}
