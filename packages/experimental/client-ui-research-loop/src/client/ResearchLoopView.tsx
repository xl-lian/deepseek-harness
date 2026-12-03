/**
 * Notebook view tab beside Chat: study-level notebook shortcuts, the workspace's
 * autonomy level and standing guidance, then one timeline of the Session's
 * research runs, campaign rounds, and paper runs, oldest first. A research round shows its stage rail, reading, pre-registered
 * plan, experiments, and next step, joined with the latest research status
 * ledger; a campaign round shows one stage ring per experiment.
 */

import type { ConversationViewDefinition, ConversationViewNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { notebookPaths } from '../shared/labels.ts'
import type { ResearchRun, ResearchView } from '../shared/schema.ts'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import type { ActivityView } from '../shared/activity-schema.ts'
import { ActivitySection, PANE_TURNS } from './ActivitySection.tsx'
import { AutonomyControl, type SessionAutonomyActions } from './AutonomyControl.tsx'
import { CampaignRoundSection } from './CampaignRounds.tsx'
import { GuidanceSection, type SessionGuidanceActions } from './GuidanceSection.tsx'
import { elapsed, formatDuration, ledgerRound, notebookTimeline, stopText, pausedOnReview } from './model.ts'
import { PaperRunSection } from './PaperSection.tsx'
import { FileLink, NotebookBar, RunNotes, ResearchEmpty, RoundBody, runHeaderStatus, StageRail, StatusMark, type ResearchTranslate } from './parts.tsx'
import { ReviewPanel, sessionReviewActions, type ReviewActions, type SessionReviewActions } from './ReviewPanel.tsx'

/** Empty snapshot for the target; the view reads the projection directly. */
const EMPTY_SNAPSHOT = { v: 1 } as const

/** Target registration so the shell can select the notebook tab. */
export const researchLoopViewDefinition: ConversationViewDefinition<ConversationViewNode, { readonly v: 1 }> = {
  target: 'research-loop',
  create: () => ({ empty: EMPTY_SNAPSHOT, replace: () => EMPTY_SNAPSHOT, apply: () => EMPTY_SNAPSHOT }),
}

/** Navigation actions injected from the plugin's client services. */
export interface ResearchNavigation {
  /** Open one member's child Session of `parentSessionId`. */
  readonly openChild: (parentSessionId: SessionId, childId: string) => void
  /** Open a file of `sessionId` by absolute or workspace-relative path in the right Sidebar. */
  readonly openFile: (sessionId: SessionId, path: string) => void
  /** Retain one member's child Session of `parentSessionId` until `signal` aborts; the caller releases the reference. */
  readonly retainChild: (parentSessionId: SessionId, childId: string, signal: AbortSignal) => SessionReference
}

/**
 * Injected props of the right-Sidebar notebook tab: navigation, deciding and asking about reviews, the autonomy level,
 * and standing guidance.
 */
export type ResearchLoopPaneInjected = ResearchNavigation & {
  /** Decide or ask about a campaign round's, research round's, or paper's review. */
  readonly reviewActions: SessionReviewActions
  /** Read and set the workspace's autonomy level. */
  readonly autonomy: SessionAutonomyActions
  /** Read and change the workspace's standing guidance. */
  readonly guidance: SessionGuidanceActions
}

/** Injected props of the notebook view tab: the right-Sidebar tab's props plus opening that tab. */
export type ResearchLoopViewInjected = ResearchLoopPaneInjected & {
  /** Open the notebook tab in the right Sidebar. */
  readonly openNotebook: () => void
}

/** Composed props of the notebook view tab. */
export type ResearchLoopViewProps =
  & PropsRuntime<'conversation.view'>
  & PropsLocale<'researchLoop'>
  & ResearchLoopViewInjected

/** The Chat view's id, selected when the notebook moves beside it. */
const CHAT_VIEW = 'chat'

/** One loop run: header, rounds, the review a round paused on, write-up. */
export function RunSection({ run, index, view, sessionId, openChild, openFile, reviewActions, t }: Pick<ResearchNavigation, 'openChild' | 'openFile'> & {
  readonly run: ResearchRun
  readonly index: number
  readonly view: ResearchView
  readonly sessionId: SessionId
  /** Decide or ask about the run's plan review; absent where neither can be sent. */
  readonly reviewActions?: ReviewActions | undefined
  readonly t: ResearchTranslate
}): React.JSX.Element {
  const openPath = (path: string): void => { openFile(sessionId, resolveWorkspacePath(run.workspace, path)) }
  const openRunChild = (childId: string): void => { openChild(sessionId, childId) }
  const time = elapsed(run.startedAt, run.endedAt, Date.now())
  const stopped = stopText(run)
  const shown = runHeaderStatus(run)
  return (
    <section className="rl-run" data-status={shown}>
      <header className="rl-run-head">
        <StatusMark status={shown} t={t} />
        <h3 className="rl-run-title">{t('run.title', { index: index + 1 })}</h3>
        <span className="rl-muted">{t(`status.${shown}`)}</span>
        {run.status === 'running' && run.phase !== undefined ? <span className="rl-phase">{t('run.phase', { phase: run.phase })}</span> : null}
        {time === undefined ? null : <span className="rl-elapsed">{t('run.elapsed', { time: formatDuration(time) })}</span>}
      </header>
      {run.rounds.map(round => (
        <article key={round.number} className="rl-round" data-status={round.status}>
          <header className="rl-round-head">
            <h4 className="rl-round-title">{t('round.title', { number: round.number })}</h4>
            {round.roundId === undefined ? null : <code className="rl-round-id">{round.roundId}</code>}
            {round.reused === true ? <span className="rl-tag">{t('round.resumed')}</span> : null}
            <StageRail round={round} t={t} paused={pausedOnReview(run.gateReview, round)} />
          </header>
          <RoundBody round={round} ledger={ledgerRound(view, round)} openPath={openPath} openChild={openRunChild} t={t} />
        </article>
      ))}
      {run.gateReview === undefined ? null : <ReviewPanel review={run.gateReview} actions={reviewActions} t={t} />}
      {stopped === undefined || run.stop?.reason === 'awaiting-review' ? null : <p className="rl-muted">{t('run.stopped', { reason: stopped })}</p>}
      {run.answer === undefined && run.writeUp === undefined
        ? null
        : (
          <section className="rl-writeup">
            <h4 className="rl-section-title">
              {run.writeUp === undefined ? null : <StatusMark status={run.writeUp.status} t={t} />}
              {t('writeUp.title')}
            </h4>
            {run.answer === undefined ? null : <blockquote className="rl-answer">{run.answer}</blockquote>}
            <FileLink path={notebookPaths().report} label={t('writeUp.open')} openPath={openPath} />
          </section>
        )}
      <RunNotes notes={run.notes} title={t('run.notes')} />
    </section>
  )
}

/** Props of the notebook body. */
export type NotebookContentProps = ResearchNavigation & {
  /** Projection view, or `undefined` before the first snapshot. */
  readonly view: ResearchView | undefined
  /** Activity outside loops, or `undefined` before the first snapshot. */
  readonly activity?: ActivityView | undefined
  /** Most activity turns to show; all when omitted. */
  readonly activityLimit?: number | undefined
  readonly sessionId: SessionId
  readonly t: ResearchTranslate
  /** Move the notebook beside Chat; omitted where it already sits beside Chat. */
  readonly openBeside?: (() => void) | undefined
  /** Decide or ask about a review; absent where neither can be sent. */
  readonly reviewActions?: SessionReviewActions | undefined
  /** Read and set the workspace's autonomy level; absent where it cannot be read. */
  readonly autonomy?: SessionAutonomyActions | undefined
  /** Read and change the workspace's standing guidance; absent where it cannot be read. */
  readonly guidance?: SessionGuidanceActions | undefined
}

/** Whether the Session's log names a science-agent workspace, so its autonomy level and guidance can be read. */
function namesWorkspace(view: ResearchView | undefined): boolean {
  if (view === undefined) return false
  return view.campaign.rounds.some(round => round.workflow?.workspace !== undefined)
    || [...view.runs, ...view.papers].some(run => run.workspace !== undefined)
}

/** How many reviews the user decided; each decision may add to the patterns sagent proposes as guidance. */
function decidedReviews(view: ResearchView | undefined): number {
  if (view === undefined) return 0
  const reviews = [...view.campaign.rounds.map(round => round.review), ...[...view.runs, ...view.papers].map(run => run.gateReview)]
  return reviews.filter(review => review !== undefined && review.status !== 'open').length
}

/** The notebook body shared by the view tab and the right-Sidebar tab. */
export function NotebookContent({
  view, activity, activityLimit, sessionId, openChild, openFile, retainChild, openBeside, reviewActions, autonomy, guidance, t,
}: NotebookContentProps): React.JSX.Element {
  const runs = view?.runs ?? []
  const papers = view?.papers ?? []
  const workspace = runs[runs.length - 1]?.workspace ?? view?.ledger?.workspace ?? papers[papers.length - 1]?.workspace
  const timeline = view === undefined ? [] : notebookTimeline(view)
  const campaign = {
    openSessionFor: (childId: string) => { openChild(sessionId, childId) },
    openFile: (path: string) => { openFile(sessionId, resolveWorkspacePath(workspace, path)) },
    retainChild: (childId: string, signal: AbortSignal) => retainChild(sessionId, childId, signal),
    reviewActions: reviewActions === undefined ? undefined : sessionReviewActions(reviewActions, sessionId),
  }
  return (
    <div className="rl-view">
      <NotebookBar
        workspace={workspace}
        ledger={view?.ledger}
        openPath={(path) => { openFile(sessionId, resolveWorkspacePath(workspace, path)) }}
        openBeside={openBeside}
        t={t}
      />
      {autonomy === undefined || !namesWorkspace(view) ? null : <AutonomyControl actions={autonomy} sessionId={sessionId} t={t} />}
      {guidance === undefined || !namesWorkspace(view)
        ? null
        : <GuidanceSection actions={guidance} sessionId={sessionId} revision={decidedReviews(view)} t={t} />}
      {timeline.length === 0 && (activity?.turns.length ?? 0) === 0
        ? <ResearchEmpty agentPreset={view?.agentPreset} skillLoaded={view?.skillLoaded ?? false} t={t} />
        : null}
      {view === undefined
        ? null
        : timeline.map((entry) => {
          switch (entry.kind) {
            case 'research':
              return (
                <RunSection
                  key={entry.key}
                  run={entry.run}
                  index={entry.index}
                  view={view}
                  sessionId={sessionId}
                  openChild={openChild}
                  openFile={openFile}
                  reviewActions={campaign.reviewActions}
                  t={t}
                />
              )
            case 'campaign':
              return (
                <CampaignRoundSection
                  key={entry.key}
                  round={entry.round}
                  index={entry.index}
                  hasNextRound={entry.hasNextRound}
                  {...campaign}
                  t={t}
                />
              )
            case 'paper':
              return (
                <PaperRunSection
                  key={entry.key}
                  run={entry.run}
                  index={entry.index}
                  openPath={(path) => { openFile(sessionId, resolveWorkspacePath(entry.run.workspace ?? workspace, path)) }}
                  openChild={(childId) => { openChild(sessionId, childId) }}
                  reviewActions={campaign.reviewActions}
                  t={t}
                />
              )
            default:
              return assertNever(entry, 'notebook entry')
          }
        })}
      <ActivitySection
        view={activity}
        secondary={timeline.length > 0}
        limit={activityLimit}
        openPath={(path) => { openFile(sessionId, resolveWorkspacePath(workspace, path)) }}
        t={t}
      />
    </div>
  )
}

/** Render the notebook view tab; its "Open beside chat" button opens the right-Sidebar notebook and selects Chat. */
export function ResearchLoopView({
  useProjection, sessionId, openChild, openFile, retainChild, reviewActions, autonomy, guidance, openNotebook, openView,
  completeViewRequest, t,
}: ResearchLoopViewProps): React.JSX.Element {
  const openBeside = (): void => {
    openNotebook()
    // `openView` is the only selection action a View receives; Chat takes no focus request, so clear it at once.
    openView(CHAT_VIEW, CHAT_VIEW)
    completeViewRequest()
  }
  return (
    <NotebookContent
      view={useProjection('scienceResearchLoop')}
      activity={useProjection('scienceResearchActivity')}
      sessionId={sessionId}
      openChild={openChild}
      openFile={openFile}
      retainChild={retainChild}
      openBeside={openBeside}
      reviewActions={reviewActions}
      autonomy={autonomy}
      guidance={guidance}
      t={t}
    />
  )
}

/** Composed props of the right-Sidebar notebook tab. */
export type ResearchLoopPaneProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & PropsLocale<'researchLoop'>
  & ResearchLoopPaneInjected

/** Render the notebook in the right Sidebar, opened from its guide card, the view tab, the dock, and the Chat card. */
export function ResearchLoopPane({ useProjection, ...rest }: ResearchLoopPaneProps): React.JSX.Element {
  return (
    <NotebookContent
      view={useProjection('scienceResearchLoop')}
      activity={useProjection('scienceResearchActivity')}
      activityLimit={PANE_TURNS}
      {...rest}
    />
  )
}

/** Title chip of the right-Sidebar notebook tab. */
export function ResearchLoopPaneTitle({ t }: PropsRuntime<'sidebar.right.pane.tab.title'> & PropsLocale<'researchLoop'>): React.JSX.Element {
  return <>{t('notebook.title')}</>
}
