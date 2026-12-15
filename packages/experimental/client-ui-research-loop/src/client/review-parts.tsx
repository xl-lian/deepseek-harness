/**
 * Parts every review card shares: the actions that reach the Host, the draft that outlives the card while the page
 * stays loaded, the decision in flight, the assistant's suggestion, the question box, and the closing action row.
 */

import { useCallback, useId, useState, useSyncExternalStore } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ExperimentRole, LoopReview, LoopSuggestion, OutlineItemKind, RoundStrategy } from '../shared/campaign-types.ts'
import type {
  AddedExperiment,
  AddedOutlineItem,
  AddedProposal,
  AnyReviewDecision,
  CandidateExclusion,
  ProposalDecision,
  ReviewDecisionResult,
  ReviewQuestionRefusal,
  ReviewQuestionResult,
  ReviewRefusal,
} from '../types.ts'
import type { ResearchTranslate } from './parts.tsx'

/** One original proposal as the card's draft holds it. */
export interface ProposalDraft {
  readonly status: ProposalDecision['status']
  readonly statement: string
  readonly prediction: string
  /** The proposal's text fields are open for editing. */
  readonly editing: boolean
}

/** A planned experiment's or an outline item's verdict and field values as the card's draft holds them. */
export interface ListedDraft<F extends string> {
  readonly status: 'approved' | 'rejected'
  readonly values: Readonly<Record<F, string>>
  /** The item's fields are open for editing. */
  readonly editing: boolean
}

/** Fields of a planned experiment the experiments card edits. */
export type ExperimentField = 'title' | 'question' | 'hypothesis' | 'role'

/** Fields of a figure or table the outline card edits. */
export type OutlineItemField = 'title' | 'section'

/** The item the experiments or outline card is adding, as typed. */
export interface NewItemDraft {
  readonly title: string
  readonly question: string
  readonly hypothesis: string
  readonly role: ExperimentRole
  readonly kind: OutlineItemKind
  readonly section: string
}

/**
 * Fields of a {@link ReviewDraft}. A card writes each field as the user changes it; an absent field starts from the
 * review.
 */
export interface ReviewCardDraft {
  /** Hypotheses gate: the original proposals, in review order. */
  proposals?: readonly ProposalDraft[]
  added?: readonly AddedProposal[]
  newStatement?: string
  newPrediction?: string
  /** Experiments gate: the planned experiments, in review order, and the user's added ones. */
  experiments?: readonly ListedDraft<ExperimentField>[]
  addedExperiments?: readonly AddedExperiment[]
  /** Outline gate: the figures and tables, in review order, the user's added ones, and the title and thesis. */
  outlineItems?: readonly ListedDraft<OutlineItemField>[]
  addedOutlineItems?: readonly AddedOutlineItem[]
  title?: string
  thesis?: string
  /** Experiments and outline gates: the item being added. */
  newItem?: NewItemDraft
  /** Listed-item gates: `<suggestionId>:<key>` of each suggested change the user kept their own version over. */
  kept?: readonly string[]
  /** The suggestion the user dismissed. */
  dismissed?: string
  /** Failure gate: the stage a retry starts from. */
  from?: string
  /**
   * Failure gate: the retried stage's hint; plan gate: the note for the scout and proposers; experiments and outline
   * gates: the note for the resumed nodes.
   */
  hint?: string
  /** Failure and plan gates: the proposal count as typed. */
  count?: string
  /** Failure gate: the lenses a retry proposes from. */
  lenses?: readonly string[]
  /** Plan gate: the strategy, the run budget, and the run timeout in minutes, as typed. */
  strategy?: RoundStrategy
  maxRuns?: string
  timeoutMin?: string
  /** Results gate: candidates left out, with the reason typed so far. */
  excluded?: readonly CandidateExclusion[]
  note?: string
  /** The question typed but not sent. */
  question?: string
}

/**
 * The unsubmitted edits of one review's card. Every mounted card of the review, such as the transcript's and the
 * notebook's, reads and writes the same draft, so each shows the other's edits at once.
 */
export class ReviewDraft {
  private readonly fields: ReviewCardDraft = {}
  private readonly listeners = new Set<() => void>()

  /**
   * @param field - the draft field to read.
   * @returns the field's value, or undefined while no card wrote it.
   */
  get<K extends keyof ReviewCardDraft>(field: K): ReviewCardDraft[K] {
    return this.fields[field]
  }

  /**
   * Write one field and re-render every mounted card of the review.
   * @param field - the draft field to write.
   * @param value - its new value.
   */
  set<K extends keyof ReviewCardDraft>(field: K, value: ReviewCardDraft[K]): void {
    this.fields[field] = value
    for (const listener of [...this.listeners]) listener()
  }

  /**
   * Call `listener` after each write.
   * @param listener - called with no arguments.
   * @returns the disposer that stops the calls.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
}

/** Decisions on and questions about the card's review, each resolving with the Host's answer, and the card's draft. */
export interface ReviewActions {
  readonly decide: (reviewId: string, decision: AnyReviewDecision) => Promise<ReviewDecisionResult>
  /** `draft` is the card's unsubmitted decision, when the user changed anything. */
  readonly ask: (reviewId: string, question: string, draft: AnyReviewDecision | undefined) => Promise<ReviewQuestionResult>
  /** The draft of a review's card; the same draft for every call until {@link ReviewActions.forget}. */
  readonly draft: (reviewId: string) => ReviewDraft
  /** Drop a review's draft, as once its decision is recorded. */
  readonly forget: (reviewId: string) => void
}

/**
 * {@link ReviewActions} for any Session. `decide` and `ask` refuse as `unavailable` while the plugin's Remote is not
 * mounted; drafts stay in the browser.
 */
export interface SessionReviewActions {
  readonly decide: (sessionId: SessionId, reviewId: string, decision: AnyReviewDecision) => Promise<ReviewDecisionResult>
  readonly ask: (
    sessionId: SessionId, reviewId: string, question: string, draft: AnyReviewDecision | undefined,
  ) => Promise<ReviewQuestionResult>
  readonly draft: (sessionId: SessionId, reviewId: string) => ReviewDraft
  readonly forget: (sessionId: SessionId, reviewId: string) => void
}

/**
 * Drafts of review cards by Session and review, for the lifetime of the store's owner.
 * @returns the draft half of {@link SessionReviewActions}.
 */
export function reviewDraftStore(): Pick<SessionReviewActions, 'draft' | 'forget'> {
  const drafts = new Map<string, ReviewDraft>()
  const keyOf = (sessionId: SessionId, reviewId: string): string => JSON.stringify([sessionId, reviewId])
  return {
    draft: (sessionId, reviewId) => {
      const key = keyOf(sessionId, reviewId)
      const existing = drafts.get(key)
      if (existing !== undefined) return existing
      const created = new ReviewDraft()
      drafts.set(key, created)
      return created
    },
    forget: (sessionId, reviewId) => { drafts.delete(keyOf(sessionId, reviewId)) },
  }
}

/**
 * Bind review actions to one Session.
 * @param actions - actions for any Session.
 * @param sessionId - the Session whose log holds the reviews.
 * @returns actions for that Session's review cards.
 */
export function sessionReviewActions(actions: SessionReviewActions, sessionId: SessionId): ReviewActions {
  return {
    decide: (reviewId, decision) => actions.decide(sessionId, reviewId, decision),
    ask: (reviewId, question, draft) => actions.ask(sessionId, reviewId, question, draft),
    draft: reviewId => actions.draft(sessionId, reviewId),
    forget: (reviewId) => { actions.forget(sessionId, reviewId) },
  }
}

/** Props of a review card. */
export interface ReviewPanelProps {
  readonly review: LoopReview
  /** Absent when the client has no Remote for reviews; the card then only shows the review. */
  readonly actions: ReviewActions | undefined
  readonly t: ResearchTranslate
}

type Phase =
  | { readonly kind: 'editing' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'recorded'; readonly action: AnyReviewDecision['action'] }
  | { readonly kind: 'refused'; readonly reason: ReviewRefusal; readonly message?: string | undefined }

type AskPhase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'sent' }
  | { readonly kind: 'refused'; readonly reason: ReviewQuestionRefusal; readonly message?: string | undefined }

/** `sagent review decide` accepts a proposal count from 1 to 10. */
export const MAX_PROPOSALS_PER_ROUND = 10

/**
 * The note field of a decision: absent when the trimmed note is empty.
 * @param note - the note as typed.
 * @returns an object to spread into the decision.
 */
export function optionalNote(note: string): { note?: string } {
  const trimmed = note.trim()
  return trimmed === '' ? {} : { note: trimmed }
}

/**
 * A whole number typed into a card field, or undefined when the text is not one.
 * @param text - the field's text.
 * @returns the number.
 */
export function wholeNumber(text: string): number | undefined {
  return /^\d+$/u.test(text.trim()) ? Number(text.trim()) : undefined
}

/** The card's draft; a card without actions keeps a draft of its own. */
function useDraftRecord(review: LoopReview, actions: ReviewActions | undefined): ReviewDraft {
  const [own] = useState(() => new ReviewDraft())
  return actions === undefined ? own : actions.draft(review.reviewId)
}

/**
 * One field of the card's draft: the written value, else `initial()`; a write shows in every mounted card of the review.
 * @param record - the card's draft.
 * @param field - the draft field.
 * @param initial - the value while no card wrote the field, computed once per mount.
 * @returns the value and its setter.
 */
export function useDraftField<K extends keyof ReviewCardDraft>(
  record: ReviewDraft,
  field: K,
  initial: () => NonNullable<ReviewCardDraft[K]>,
): [NonNullable<ReviewCardDraft[K]>, (value: NonNullable<ReviewCardDraft[K]>) => void] {
  const [fallback] = useState(initial)
  const subscribe = useCallback((listener: () => void) => record.subscribe(listener), [record])
  const written = useSyncExternalStore(subscribe, () => record.get(field))
  const set = (next: NonNullable<ReviewCardDraft[K]>): void => { record.set(field, next) }
  return [written ?? fallback, set]
}

/** Refusals after which the review cannot take any decision here: the workspace closed it or already decided it. */
const FINAL_REFUSALS: ReadonlySet<ReviewRefusal> = new Set(['expired', 'not-open'])

/**
 * Send a decision and keep the card's phase in step with the answer; a recorded decision, or a refusal that closes the
 * review for good, drops the draft.
 */
function useDecision(review: LoopReview, actions: ReviewActions | undefined): {
  phase: Phase
  send: (decision: AnyReviewDecision) => void
} {
  const [phase, setPhase] = useState<Phase>({ kind: 'editing' })
  const send = (decision: AnyReviewDecision): void => {
    if (actions === undefined || phase.kind === 'sending') return
    setPhase({ kind: 'sending' })
    actions.decide(review.reviewId, decision).then(
      (result) => {
        if (result.status === 'recorded' || FINAL_REFUSALS.has(result.reason)) actions.forget(review.reviewId)
        setPhase(result.status === 'recorded' ? { kind: 'recorded', action: decision.action } : { kind: 'refused', reason: result.reason, message: result.message })
      },
      () => { setPhase({ kind: 'refused', reason: 'unavailable' }) },
    )
  }
  return { phase, send }
}

/** State every review card shares: the draft, the decision in flight, and the suggestion on show. */
export interface ReviewCardState {
  readonly review: LoopReview
  readonly actions: ReviewActions | undefined
  readonly record: ReviewDraft
  readonly phase: Phase
  /** No decision can be sent: no Remote, one in flight, one recorded, or the workspace closed the review. */
  readonly locked: boolean
  readonly send: (decision: AnyReviewDecision) => void
  /** The newest suggestion unless the user dismissed it; a newer suggestion shows again. */
  readonly suggestion: LoopSuggestion | undefined
  readonly dismiss: (suggestionId: string) => void
}

/**
 * The state of one open review card.
 * @param review - the open review.
 * @param actions - the Session's review actions, when the client has the Remote.
 * @returns the card's draft, decision phase, and suggestion.
 */
export function useReviewCard(review: LoopReview, actions: ReviewActions | undefined): ReviewCardState {
  const record = useDraftRecord(review, actions)
  const { phase, send } = useDecision(review, actions)
  const [dismissed, setDismissed] = useDraftField(record, 'dismissed', () => '')
  return {
    review,
    actions,
    record,
    phase,
    locked: actions === undefined || phase.kind === 'sending' || phase.kind === 'recorded'
      || (phase.kind === 'refused' && FINAL_REFUSALS.has(phase.reason)),
    send,
    suggestion: review.suggestion?.suggestionId === dismissed ? undefined : review.suggestion,
    dismiss: setDismissed,
  }
}

function PhaseLine({ phase, t }: { readonly phase: Phase; readonly t: ResearchTranslate }): React.JSX.Element | null {
  if (phase.kind === 'recorded') {
    return <p className="rlr-status" role="status">{t('campaign.review.recorded', { action: t(`campaign.review.action.${phase.action}`) })}</p>
  }
  if (phase.kind !== 'refused') return null
  return (
    <p className="rlr-error" role="alert">
      {t(`campaign.review.refused.${phase.reason}`)}
      {phase.message === undefined ? null : <span className="rlr-error-detail">{phase.message}</span>}
    </p>
  )
}

/** One labelled text input of a review card; `multiline` renders a two-row text area. */
export function TextField({ label, value, onChange, disabled, multiline = false, placeholder }: {
  readonly label: string
  readonly value: string
  readonly onChange: (value: string) => void
  readonly disabled: boolean
  readonly multiline?: boolean
  readonly placeholder?: string | undefined
}): React.JSX.Element {
  const change = (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>): void => { onChange(event.target.value) }
  return (
    <label className="rlr-field">
      <span>{label}</span>
      {multiline
        ? <textarea value={value} rows={2} disabled={disabled} placeholder={placeholder} onChange={change} />
        : <input type="text" value={value} disabled={disabled} placeholder={placeholder} onChange={change} />}
    </label>
  )
}

/** One labelled number input of a review card, marked invalid when `valid` is false. */
export function NumberField({ label, value, onChange, min, max, step = 1, valid, hint }: {
  readonly label: string
  readonly value: string
  readonly onChange: (value: string) => void
  readonly min: number
  readonly max: number
  readonly step?: number | 'any'
  readonly valid: boolean
  /** A short line under the input, such as the allowed range. */
  readonly hint?: string | undefined
}): React.JSX.Element {
  const id = useId()
  return (
    <div className="rlr-field" data-invalid={!valid}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-invalid={!valid}
        aria-describedby={hint === undefined ? undefined : `${id}-hint`}
        onChange={(event) => { onChange(event.target.value) }}
      />
      {hint === undefined ? null : <span id={`${id}-hint`} className="rlr-range">{hint}</span>}
    </div>
  )
}

/** Old and new text of one suggested field. */
export function Diff({ label, from, to }: { readonly label: string; readonly from: string; readonly to: string }): React.JSX.Element {
  return (
    <p className="rlr-diff">
      <span className="rlr-diff-label">{label}</span>
      {from === '' ? null : <del>{from}</del>}
      <ins>{to}</ins>
    </p>
  )
}

/** Edit, or Done while the item's fields are open for editing. */
export function EditToggle({ editing, locked, onToggle, t }: {
  readonly editing: boolean
  readonly locked: boolean
  readonly onToggle: () => void
  readonly t: ResearchTranslate
}): React.JSX.Element {
  return (
    <button type="button" className="rlr-link" disabled={locked} onClick={onToggle}>
      {t(editing ? 'campaign.review.doneEditing' : 'campaign.review.edit')}
    </button>
  )
}

/** The verdict buttons of one listed item; `label` names each verdict as this card does. */
export function VerdictRadios<V extends string>({ itemKey, verdicts, current, locked, label, onPick, t }: {
  readonly itemKey: string
  readonly verdicts: readonly V[]
  readonly current: V
  readonly locked: boolean
  readonly label: (verdict: V) => string
  readonly onPick: (verdict: V) => void
  readonly t: ResearchTranslate
}): React.JSX.Element {
  return (
    <div className="rlr-verdicts" role="radiogroup" aria-label={t('campaign.review.verdictLabel', { key: itemKey })}>
      {verdicts.map(verdict => (
        <button
          key={verdict}
          type="button"
          role="radio"
          aria-checked={current === verdict}
          data-verdict={verdict}
          disabled={locked}
          onClick={() => { onPick(verdict) }}
        >
          {label(verdict)}
        </button>
      ))}
    </div>
  )
}

/** The assistant's suggested change to one listed item: its verdict line and field diffs, with Accept and Keep mine. */
export function SuggestedChange({ itemKey, verdict, locked, onAccept, onKeep, children, t }: {
  readonly itemKey: string
  /** The suggested verdict as a line, when it differs from the draft's. */
  readonly verdict: string | undefined
  readonly locked: boolean
  readonly onAccept: () => void
  readonly onKeep: () => void
  /** The suggested field changes as diffs. */
  readonly children: React.ReactNode
  readonly t: ResearchTranslate
}): React.JSX.Element {
  return (
    <div className="rlr-suggested" aria-label={t('campaign.review.suggestion.forKey', { key: itemKey })}>
      <span className="rlr-tag" data-kind="suggested">{t('campaign.review.suggestion.title')}</span>
      {verdict === undefined ? null : <p className="rlr-diff">{verdict}</p>}
      {children}
      <div className="rlr-actions">
        <button type="button" className="rlr-button" disabled={locked} onClick={onAccept}>{t('campaign.review.suggestion.accept')}</button>
        <button type="button" className="rlr-link" disabled={locked} onClick={onKeep}>{t('campaign.review.suggestion.keep')}</button>
      </div>
    </div>
  )
}

/** An item the user added, or one the assistant suggests adding, with its one action. */
function AddedRow({ title, meta, suggested, locked, action, onAction, t }: {
  readonly title: string
  readonly meta: readonly string[]
  readonly suggested: boolean
  readonly locked: boolean
  readonly action: string
  readonly onAction: () => void
  readonly t: ResearchTranslate
}): React.JSX.Element {
  return (
    <li className="rlr-proposal" data-status={suggested ? 'suggested' : 'approved'}>
      <div className="rlr-proposal-head">
        <span className="rlr-tag" data-kind={suggested ? 'suggested' : 'added'}>{t(suggested ? 'campaign.review.suggestion.added' : 'campaign.review.yours')}</span>
        <button type="button" className="rlr-link" disabled={locked} onClick={onAction}>{action}</button>
      </div>
      <p className="rlr-statement">{title}</p>
      {meta.map(line => <p key={line} className="rlr-meta">{line}</p>)}
    </li>
  )
}

/**
 * The items the user added, each with Remove, then the additions the assistant suggests, each with Add; `full` disables
 * Add once the card holds as many additions as sagent accepts. Suggested additions are keyed by title.
 */
export function AddedRows<A, S>({ added, suggested, titleOf, metaOf, locked, full, onRemove, onAdd, t }: {
  readonly added: readonly A[]
  readonly suggested: readonly S[]
  readonly titleOf: (item: A | S) => string
  readonly metaOf: (item: A | S) => readonly string[]
  readonly locked: boolean
  readonly full: boolean
  readonly onRemove: (index: number) => void
  readonly onAdd: (item: S) => void
  readonly t: ResearchTranslate
}): React.JSX.Element {
  return (
    <>
      {added.map((item, index) => (
        <AddedRow
          key={`added-${String(index)}`}
          title={titleOf(item)}
          meta={metaOf(item)}
          suggested={false}
          locked={locked}
          action={t('campaign.review.remove')}
          onAction={() => { onRemove(index) }}
          t={t}
        />
      ))}
      {suggested.map(item => (
        <AddedRow
          key={`suggested-${titleOf(item)}`}
          title={titleOf(item)}
          meta={metaOf(item)}
          suggested
          locked={locked || full}
          action={t('campaign.review.add')}
          onAction={() => { onAdd(item) }}
          t={t}
        />
      ))}
    </>
  )
}

/** The collapsed form that adds the user's own item; Add stays disabled until `canAdd`. */
export function AddOwnForm({ summary, canAdd, locked, onAdd, children, t }: {
  readonly summary: string
  readonly canAdd: boolean
  readonly locked: boolean
  readonly onAdd: () => void
  /** The form's fields. */
  readonly children: React.ReactNode
  readonly t: ResearchTranslate
}): React.JSX.Element {
  return (
    <details className="rlr-add">
      <summary>{summary}</summary>
      <div className="rlr-fields">
        {children}
        <button type="button" className="rlr-button" disabled={locked || !canAdd} onClick={onAdd}>{t('campaign.review.add')}</button>
      </div>
    </details>
  )
}

/** Why the Host refused a read or change, with its message, and Try again when the read can be retried. */
export function RefusedAlert({ text, message, onRetry, t }: {
  readonly text: string
  readonly message?: string | undefined
  readonly onRetry?: (() => void) | undefined
  readonly t: ResearchTranslate
}): React.JSX.Element {
  return (
    <p className="rlr-error" role="alert">
      {text}
      {message === undefined ? null : <span className="rlr-error-detail">{message}</span>}
      {onRetry === undefined ? null : <button type="button" className="rlr-link" onClick={onRetry}>{t('autonomy.retry')}</button>}
    </p>
  )
}

/** The question box: the assistant answers in the chat and records suggestions this card shows. */
function AskBox({ card, draft, t }: {
  readonly card: ReviewCardState
  readonly draft: () => AnyReviewDecision | undefined
  readonly t: ResearchTranslate
}): React.JSX.Element {
  const { review, actions, locked } = card
  const [question, setQuestion] = useDraftField(card.record, 'question', () => '')
  const [phase, setPhase] = useState<AskPhase>({ kind: 'idle' })
  const disabled = locked || actions === undefined || phase.kind === 'sending'
  const send = (): void => {
    const text = question.trim()
    if (actions === undefined || disabled || text === '') return
    setPhase({ kind: 'sending' })
    actions.ask(review.reviewId, text, draft()).then(
      (result) => {
        if (result.status === 'sent') {
          setQuestion('')
          setPhase({ kind: 'sent' })
        } else {
          setPhase({ kind: 'refused', reason: result.reason, message: result.message })
        }
      },
      () => { setPhase({ kind: 'refused', reason: 'unavailable' }) },
    )
  }
  return (
    <div className="rlr-ask">
      <TextField
        label={t('campaign.review.ask.label')}
        value={question}
        multiline
        disabled={disabled}
        placeholder={t(`campaign.review.ask.placeholder.${review.gate}`)}
        onChange={setQuestion}
      />
      <div className="rlr-actions">
        {review.askedAt !== undefined
          ? <span className="rlr-status" role="status">{t('campaign.review.ask.answering')}</span>
          : phase.kind === 'sent' ? <span className="rlr-status" role="status">{t('campaign.review.ask.sent')}</span> : null}
        <button type="button" className="rlr-button" data-kind="ask" disabled={disabled || question.trim() === ''} onClick={send}>
          {t('campaign.review.ask.send')}
        </button>
      </div>
      {phase.kind === 'refused' ? <RefusedAlert text={t(`campaign.review.ask.refused.${phase.reason}`)} message={phase.message} t={t} /> : null}
    </div>
  )
}

/** The assistant's note and the card-wide accept and dismiss controls of a suggestion. */
export function SuggestionNote({ suggestion, locked, onAcceptAll, onDismiss, t }: {
  readonly suggestion: LoopSuggestion
  readonly locked: boolean
  readonly onAcceptAll: (() => void) | undefined
  readonly onDismiss: (suggestionId: string) => void
  readonly t: ResearchTranslate
}): React.JSX.Element {
  return (
    <div className="rlr-suggestion" role="note" aria-label={t('campaign.review.suggestion.title')}>
      <div className="rlr-proposal-head">
        <span className="rlr-tag" data-kind="suggested">{t('campaign.review.suggestion.title')}</span>
        <span className="rlr-hint">{t('campaign.review.suggestion.hint')}</span>
      </div>
      {suggestion.note === undefined ? null : <p className="rlr-statement">{suggestion.note}</p>}
      <div className="rlr-actions">
        {onAcceptAll === undefined
          ? null
          : <button type="button" className="rlr-button" disabled={locked} onClick={onAcceptAll}>{t('campaign.review.suggestion.acceptAll')}</button>}
        <button type="button" className="rlr-link" disabled={locked} onClick={() => { onDismiss(suggestion.suggestionId) }}>
          {t('campaign.review.suggestion.dismiss')}
        </button>
      </div>
    </div>
  )
}

/** What the stop button of each gate ends. */
const STOP_LABEL = {
  plan: 'campaign.review.stop',
  hypotheses: 'campaign.review.stop',
  failure: 'campaign.review.stop',
  results: 'campaign.review.stopAfterClose',
  experiments: 'review.stopLoop',
  outline: 'review.stopPaper',
} as const satisfies Record<LoopReview['gate'], string>

/** The card's action row ending in its stop button, the decision's outcome, and the question box. */
export function ReviewEnd({ card, stop, stopBlocked = false, draft, children, t }: {
  readonly card: ReviewCardState
  /** The decision the stop button records. */
  readonly stop: () => AnyReviewDecision
  /** The draft cannot be recorded yet, so stopping with it is disabled too. */
  readonly stopBlocked?: boolean
  readonly draft: () => AnyReviewDecision | undefined
  readonly children: React.ReactNode
  readonly t: ResearchTranslate
}): React.JSX.Element {
  return (
    <>
      <footer className="rlr-actions">
        {children}
        <button type="button" className="rlr-button" data-kind="danger" disabled={card.locked || stopBlocked} onClick={() => { card.send(stop()) }}>
          {t(STOP_LABEL[card.review.gate])}
        </button>
      </footer>
      <PhaseLine phase={card.phase} t={t} />
      <AskBox card={card} draft={draft} t={t} />
    </>
  )
}
