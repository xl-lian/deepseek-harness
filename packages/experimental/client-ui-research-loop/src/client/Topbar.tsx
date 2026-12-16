/**
 * Floating Liquid-Glass top bar for Foliome, registered on `shell.overlay`:
 * left capsule with the Foliome mark and active scenario badge, center dynamic
 * status island (waiting reviews, live research/campaign/paper run with elapsed
 * time, or current session title), and right capsule with the holiday switcher,
 * celebratory trigger, and Notebook shortcut. Renders alongside the
 * non-interactive holiday stage.
 */

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { STAGES, type ReviewGate, type StageId } from '../shared/campaign-types.ts'
import type { ResearchView } from '../shared/schema.ts'
import { NotebookGuideIcon } from './brand.tsx'
import {
  FirecrackerIcon,
  HolidayStage,
  ReindeerIcon,
  SantaHatIcon,
  SparkIcon,
  useHolidayState,
} from './holiday.tsx'
import type {} from './locales.ts'
import {
  activeStage,
  currentPaper,
  currentRun,
  elapsed,
  formatDuration,
  liveCampaignRound,
  scenarioOf,
  type NotebookScenario,
} from './model.ts'

type ResearchStage = Exclude<ReturnType<typeof activeStage>, undefined>
type TopbarPaperStage = 'outline' | 'figures' | 'draft' | 'audit' | 'revise' | 'compile'
import { waitingReviews, type WaitingReview } from './ReviewInbox.tsx'
import type { ScenarioObservable } from './theme.ts'

/** Live topbar snapshot derived from the main Session's scenario and projection. */
export type TopbarStatus =
  | {
    readonly kind: 'review'
    readonly count: number
    readonly sessionId: SessionId
    readonly gate: ReviewGate
    readonly title: string
  }
  | {
    readonly kind: 'research'
    readonly roundNumber: number | undefined
    readonly stage: ResearchStage | undefined
    readonly startedAt: number | undefined
  }
  | {
    readonly kind: 'campaign'
    readonly roundId: string
    readonly stage: StageId | undefined
    readonly startedAt: number | undefined
  }
  | {
    readonly kind: 'paper'
    readonly stage: TopbarPaperStage | undefined
    readonly startedAt: number | undefined
  }
  | {
    readonly kind: 'idle'
    readonly title: string | undefined
  }

/** Observable live Session facts injected by `index.ts` for the topbar. */
export interface TopbarSessionSource {
  readonly currentSessionId: ScenarioObservable<SessionId | undefined>
  readonly currentView: (id: SessionId) => ScenarioObservable<unknown> | undefined
  readonly openNotebook: () => void
  readonly openSession: (sessionId: SessionId) => void
}

/** Props delivered to {@link FoliomeTopbar}. */
export type FoliomeTopbarProps = PropsRuntime<'shell.overlay'> & PropsLocale<'researchLoop'> & TopbarSessionSource

function activeCampaignStage(stages: Readonly<Record<StageId, { readonly status: string }>>): StageId | undefined {
  for (const id of STAGES) if (stages[id].status === 'running') return id
  for (let i = STAGES.length - 1; i >= 0; i--) {
    const id = STAGES[i]
    if (id !== undefined && stages[id].status !== 'pending') return id
  }
  return undefined
}

function activePaperStage(phase: string | undefined): TopbarPaperStage | undefined {
  if (phase === undefined) return undefined
  const lower = phase.toLowerCase()
  if (lower.includes('outline')) return 'outline'
  if (lower.includes('item') || lower.includes('figure') || lower.includes('table')) return 'figures'
  if (lower.includes('draft') || lower.includes('section')) return 'draft'
  if (lower.includes('audit')) return 'audit'
  if (lower.includes('revis')) return 'revise'
  if (lower.includes('compil')) return 'compile'
  return undefined
}

/**
 * Pick the highest-priority status for the center Liquid-Glass island: waiting
 * reviews first, then a live research/campaign/paper run, else the idle Session.
 * @param waiting - open reviews across listed Sessions.
 * @param view - current main Session's research projection, if any.
 * @param title - current main Session's display title, if any.
 * @returns status descriptor for the center pill.
 */
export function deriveTopbarStatus(
  waiting: readonly WaitingReview[],
  view: ResearchView | undefined,
  title: string | undefined,
): TopbarStatus {
  const firstReview = waiting[0]
  if (firstReview !== undefined) {
    return {
      kind: 'review',
      count: waiting.length,
      sessionId: firstReview.sessionId,
      gate: firstReview.gate,
      title: firstReview.title,
    }
  }
  const run = currentRun(view)
  if (run?.status === 'running') {
    const round = run.rounds[run.rounds.length - 1]
    return {
      kind: 'research',
      roundNumber: round?.number,
      stage: round === undefined ? undefined : activeStage(round),
      startedAt: run.startedAt,
    }
  }
  const round = liveCampaignRound(view)
  if (round !== undefined) {
    return {
      kind: 'campaign',
      roundId: round.id,
      stage: activeCampaignStage(round.stages),
      startedAt: round.startedAt,
    }
  }
  const paper = currentPaper(view)
  if (paper?.status === 'running') {
    return {
      kind: 'paper',
      stage: activePaperStage(paper.phase),
      startedAt: paper.startedAt,
    }
  }
  return { kind: 'idle', title }
}

function sameWaiting(left: readonly WaitingReview[], right: readonly WaitingReview[]): boolean {
  return left.length === right.length && left.every((entry, index) => {
    const other = right[index]
    return other !== undefined && entry.sessionId === other.sessionId && entry.reviewId === other.reviewId
      && entry.title === other.title && entry.gate === other.gate
  })
}

function NotebookMiniIcon(): ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="4" y="3" width="12" height="14" rx="2.2" stroke="currentColor" strokeWidth="1.5" />
      <path d="M7.5 3v14M10.5 7.5h3M10.5 11h3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

const EMPTY_SUB = (): (() => void) => () => {}

/**
 * Floating Liquid-Glass top bar plus full-viewport seasonal holiday stage.
 * @param props - shell overlay runtime, locale, and Session hooks.
 * @returns topbar and holiday stage elements.
 */
export function FoliomeTopbar({
  useSessions,
  currentSessionId,
  currentView,
  openNotebook,
  openSession,
  t,
}: FoliomeTopbarProps): ReactNode {
  const holiday = useHolidayState()
  const subscribeSession = useCallback(
    (listener: () => void) => currentSessionId.subscribe(listener),
    [currentSessionId],
  )
  const getSession = useCallback(() => currentSessionId.getSnapshot(), [currentSessionId])
  const sessionId = useSyncExternalStore(subscribeSession, getSession, getSession)
  const projectionFace = sessionId === undefined ? undefined : currentView(sessionId)
  const subscribeProjection = useCallback(
    (listener: () => void) => (projectionFace === undefined ? EMPTY_SUB() : projectionFace.subscribe(listener)),
    [projectionFace],
  )
  const getProjection = useCallback(
    () => (projectionFace === undefined ? undefined : projectionFace.getSnapshot()),
    [projectionFace],
  )
  const view = useSyncExternalStore(subscribeProjection, getProjection, getProjection) as ResearchView | undefined
  const waiting = useSessions(waitingReviews, sameWaiting)
  const title = useSessions(state => (sessionId === undefined ? undefined : state.byId[sessionId]?.displayTitle))

  const scenario: NotebookScenario = view === undefined ? 'general' : scenarioOf(view)
  const status = deriveTopbarStatus(waiting, view, title)
  const liveStartedAt = status.kind === 'research' || status.kind === 'campaign' || status.kind === 'paper'
    ? status.startedAt
    : undefined

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (liveStartedAt === undefined) return
    setNow(Date.now())
    const timer = window.setInterval(() => { setNow(Date.now()) }, 1000)
    return () => { window.clearInterval(timer) }
  }, [liveStartedAt])

  const elapsedMs = liveStartedAt === undefined ? undefined : elapsed(liveStartedAt, undefined, now)

  const holidayLabel = holiday.active === 'christmas'
    ? t('holiday.christmas')
    : holiday.active === 'spring-festival'
      ? t('holiday.springFestival')
      : t('holiday.off')

  const switchHint = holiday.active === 'christmas'
    ? t('holiday.switchToSpring')
    : holiday.active === 'spring-festival'
      ? t('holiday.switchToOff')
      : t('holiday.switchToChristmas')

  const burstLabel = holiday.active === 'christmas' ? t('holiday.dropHats') : t('holiday.launchFireworks')

  const onStatusClick = (): void => {
    if (status.kind === 'review') {
      if (status.sessionId === sessionId) openNotebook()
      else openSession(status.sessionId)
      return
    }
    if (status.kind !== 'idle') openNotebook()
  }

  return (
    <>
      <HolidayStage theme={holiday.active} burst={holiday.burst} />
      <header className="rl-topbar" data-scenario={scenario}>
        <div className="rl-tb-left">
          <div className="rl-tb-pill rl-tb-brand">
            <NotebookGuideIcon />
            <span className="rl-tb-name">{t('brand.name')}</span>
            <span className="rl-tb-sep" aria-hidden="true" />
            <span className="rl-tb-scenario" data-scenario={scenario}>
              <span className="rl-tb-scenario-dot" aria-hidden="true" />
              {t(`topbar.scenario.${scenario}`)}
            </span>
          </div>
        </div>

        <div className="rl-tb-center">
          {status.kind === 'idle' ? (
            <div className="rl-tb-pill rl-tb-status" data-kind="idle">
              <span className="rl-tb-idle-dot" aria-hidden="true" />
              <span className="rl-tb-status-text">{status.title ?? t('topbar.idle')}</span>
            </div>
          ) : (
            <button
              type="button"
              className="rl-tb-pill rl-tb-status rl-tb-status-action"
              data-kind={status.kind}
              onClick={onStatusClick}
              title={status.kind === 'review' ? status.title : t('dock.open')}
            >
              <span className="rl-tb-pulse" data-kind={status.kind} aria-hidden="true" />
              <span className="rl-tb-status-text">
                {status.kind === 'review' && t('topbar.reviewWaiting', { count: status.count })}
                {status.kind === 'research' && (
                  status.roundNumber === undefined
                    ? t('topbar.scenario.research')
                    : status.stage === undefined
                      ? t('round.title', { number: status.roundNumber })
                      : `${t('round.title', { number: status.roundNumber })} · ${t(`stage.${status.stage}`)}`
                )}
                {status.kind === 'campaign' && (
                  status.stage === undefined
                    ? status.roundId
                    : `${status.roundId} · ${t(`campaign.stage.${status.stage}`)}`
                )}
                {status.kind === 'paper' && (
                  status.stage === undefined
                    ? t('topbar.scenario.paper')
                    : `${t('topbar.scenario.paper')} · ${t(`paper.stage.${status.stage}`)}`
                )}
              </span>
              {elapsedMs !== undefined && <span className="rl-tb-time">{formatDuration(elapsedMs)}</span>}
            </button>
          )}
        </div>

        <div className="rl-tb-right">
          <div className="rl-tb-pill rl-tb-actions">
            <button
              type="button"
              className="rl-holiday-btn"
              onClick={holiday.cycleMode}
              title={switchHint}
              aria-label={switchHint}
            >
              <span className="rl-holiday-icon">
                {holiday.active === 'christmas'
                  ? <ReindeerIcon />
                  : holiday.active === 'spring-festival'
                    ? <FirecrackerIcon />
                    : <SparkIcon />}
              </span>
              <span>{holidayLabel}</span>
              {holiday.mode === 'auto' && holiday.detected !== 'none' && (
                <span className="rl-holiday-dot" aria-hidden="true" />
              )}
            </button>
            {holiday.active !== 'none' && (
              <button
                type="button"
                className="rl-holiday-burst"
                onClick={holiday.triggerBurst}
                title={burstLabel}
                aria-label={burstLabel}
              >
                {holiday.active === 'christmas' ? <SantaHatIcon /> : <SparkIcon />}
              </button>
            )}
            <span className="rl-tb-sep" aria-hidden="true" />
            <button
              type="button"
              className="rl-holiday-burst"
              onClick={openNotebook}
              title={t('topbar.openNotebook')}
              aria-label={t('topbar.openNotebook')}
            >
              <NotebookMiniIcon />
            </button>
          </div>
        </div>
      </header>
    </>
  )
}
