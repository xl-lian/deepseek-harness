/**
 * Review card of a paused campaign round, research round, or paper. The hypotheses card lets the user approve, edit,
 * reject, or add hypotheses; the failure card chooses how a round that could not start is retried and with which
 * proposal count and lenses; the plan and results cards live in `StageReview.tsx`, and the experiments and outline
 * cards in `GateReview.tsx`. The user may ask the assistant about the review; the assistant
 * answers in the chat and records proposed changes, which the card shows beside the user's draft until the user
 * accepts or dismisses them. The draft outlives the card while the page stays loaded, so a user who reads the answer
 * in another view returns to it. The Host records the decision and asks the agent to resume.
 */

import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { LoopProposal, LoopReview, LoopSuggestedItem, LoopSuggestedProposal, LoopSuggestion } from '../shared/campaign-types.ts'
import type { AddedProposal, ProposalDecision, RetryOverrides, ReviewDecision } from '../types.ts'
import type { ResearchTranslate } from './parts.tsx'
import {
  AddedRows,
  AddOwnForm,
  Diff,
  EditToggle,
  MAX_PROPOSALS_PER_ROUND,
  optionalNote,
  ReviewEnd,
  SuggestedChange,
  SuggestionNote,
  TextField,
  useDraftField,
  useReviewCard,
  VerdictRadios,
  wholeNumber,
  type ProposalDraft,
  type ReviewPanelProps,
} from './review-parts.tsx'
import { ExperimentsReview, OutlineReview } from './GateReview.tsx'
import { PlanReview, ResultsReview } from './StageReview.tsx'

export {
  reviewDraftStore,
  sessionReviewActions,
  type ProposalDraft,
  type ReviewActions,
  type ReviewCardDraft,
  type ReviewDraft,
  type ReviewPanelProps,
  type SessionReviewActions,
} from './review-parts.tsx'

type Verdict = ProposalDecision['status']

const VERDICTS: readonly Verdict[] = ['approved', 'rejected', 'deferred']

function initialDraft(proposal: LoopProposal): ProposalDraft {
  return { status: proposal.codeSelected ? 'approved' : 'deferred', statement: proposal.statement, prediction: proposal.prediction ?? '', editing: false }
}

function edits(proposal: LoopProposal, draft: ProposalDraft): ProposalDecision['edits'] {
  const statement = draft.statement.trim()
  const prediction = draft.prediction.trim()
  const changed = {
    ...(statement !== '' && statement !== proposal.statement ? { statement } : {}),
    ...(prediction !== (proposal.prediction ?? '') ? { prediction } : {}),
  }
  return Object.keys(changed).length === 0 ? undefined : changed
}

/** What accepting `item` would change in `draft`; empty when the draft already matches it. */
function pendingChanges(item: LoopSuggestedItem | undefined, draft: ProposalDraft): Partial<Pick<ProposalDraft, 'status' | 'statement' | 'prediction'>> {
  if (item === undefined) return {}
  return {
    ...(item.status !== undefined && item.status !== draft.status ? { status: item.status } : {}),
    ...(item.statement !== undefined && item.statement !== draft.statement.trim() ? { statement: item.statement } : {}),
    ...(item.prediction !== undefined && item.prediction !== draft.prediction.trim() ? { prediction: item.prediction } : {}),
  }
}

function asAdded(proposal: LoopSuggestedProposal): AddedProposal {
  return {
    statement: proposal.statement,
    ...(proposal.prediction === undefined ? {} : { prediction: proposal.prediction }),
    ...(proposal.design === undefined ? {} : { design: proposal.design }),
  }
}

/** What stopping ends at a research plan or an outline; other gates stop the campaign. */
const STOP_ACTION = { experiments: 'review.closedAction.stopLoop', outline: 'review.closedAction.stopPaper' } as const

function closedAction(review: LoopReview, t: ResearchTranslate): string {
  if (review.action === undefined) return ''
  if (review.action === 'stop' && (review.gate === 'experiments' || review.gate === 'outline')) return t(STOP_ACTION[review.gate])
  return t(`campaign.review.action.${review.action}`)
}

function ClosedReview({ review, t }: { readonly review: LoopReview; readonly t: ResearchTranslate }): React.JSX.Element {
  const action = closedAction(review, t)
  const line = review.status !== 'resumed'
    ? 'campaign.review.closed.decided'
    : review.gate === 'outline' ? 'review.closed.resumedPaper' : 'campaign.review.closed.resumed'
  return (
    <section className="rlr-review" data-gate={review.gate} data-status={review.status} aria-label={t(`campaign.review.gate.${review.gate}`)}>
      <p className="rlr-status">{t(line, { action })}</p>
    </section>
  )
}

/** The review a paused workflow waits on; decided and resumed reviews collapse to one line. */
export function ReviewPanel({ review, actions, t }: ReviewPanelProps): React.JSX.Element {
  if (review.status !== 'open') return <ClosedReview review={review} t={t} />
  switch (review.gate) {
    case 'plan':
      return <PlanReview key={review.reviewId} review={review} actions={actions} t={t} />
    case 'hypotheses':
      return <HypothesesReview key={review.reviewId} review={review} actions={actions} t={t} />
    case 'results':
      return <ResultsReview key={review.reviewId} review={review} actions={actions} t={t} />
    case 'failure':
      return <FailureReview key={review.reviewId} review={review} actions={actions} t={t} />
    case 'experiments':
      return <ExperimentsReview key={review.reviewId} review={review} actions={actions} t={t} />
    case 'outline':
      return <OutlineReview key={review.reviewId} review={review} actions={actions} t={t} />
    default:
      return assertNever(review.gate, 'review gate')
  }
}

function ProposalRow({ proposal, draft, suggested, locked, onChange, onDismiss, t }: {
  readonly proposal: LoopProposal
  readonly draft: ProposalDraft
  readonly suggested: LoopSuggestedItem | undefined
  readonly locked: boolean
  readonly onChange: (draft: ProposalDraft) => void
  readonly onDismiss: () => void
  readonly t: ResearchTranslate
}): React.JSX.Element {
  const edited = edits(proposal, draft) !== undefined
  const pending = pendingChanges(suggested, draft)
  return (
    <li className="rlr-proposal" data-status={draft.status}>
      <div className="rlr-proposal-head">
        <code className="rlr-key">{proposal.key}</code>
        {proposal.codeSelected ? <span className="rlr-tag">{t('campaign.review.codePick')}</span> : null}
        {proposal.lens === undefined ? null : <span className="rlr-tag">{proposal.lens}</span>}
        {edited ? <span className="rlr-tag" data-kind="edited">{t('campaign.review.edited')}</span> : null}
        <VerdictRadios
          itemKey={proposal.key}
          verdicts={VERDICTS}
          current={draft.status}
          locked={locked}
          label={verdict => t(`campaign.review.verdict.${verdict}`)}
          onPick={(status) => { onChange({ ...draft, status }) }}
          t={t}
        />
      </div>
      {draft.editing
        ? (
          <div className="rlr-fields">
            <TextField
              label={t('campaign.review.statement')}
              value={draft.statement}
              multiline
              disabled={locked}
              onChange={(statement) => { onChange({ ...draft, statement }) }}
            />
            <TextField
              label={t('campaign.detail.prediction')}
              value={draft.prediction}
              multiline
              disabled={locked}
              onChange={(prediction) => { onChange({ ...draft, prediction }) }}
            />
          </div>
        )
        : (
          <>
            <p className="rlr-statement">{draft.statement}</p>
            {draft.prediction === '' ? null : <p className="rlr-meta">{t('campaign.detail.prediction')}: {draft.prediction}</p>}
          </>
        )}
      {Object.keys(pending).length === 0
        ? null
        : (
          <SuggestedChange
            itemKey={proposal.key}
            verdict={pending.status === undefined
              ? undefined
              : t('campaign.review.suggestion.verdict', { verdict: t(`campaign.review.verdict.${pending.status}`) })}
            locked={locked}
            onAccept={() => { onChange({ ...draft, ...pending, editing: false }) }}
            onKeep={onDismiss}
            t={t}
          >
            {pending.statement === undefined ? null : <Diff label={t('campaign.review.statement')} from={draft.statement} to={pending.statement} />}
            {pending.prediction === undefined ? null : <Diff label={t('campaign.detail.prediction')} from={draft.prediction} to={pending.prediction} />}
          </SuggestedChange>
        )}
      <p className="rlr-meta">
        {proposal.expectedDelta === undefined ? null : <span>{t('campaign.detail.expectedDelta')} {String(proposal.expectedDelta)}</span>}
        {proposal.cost === undefined ? null : <span>{t('campaign.detail.cost')} {proposal.cost}</span>}
        {proposal.leakageRisk === undefined ? null : <span>{t('campaign.detail.leakage')} {proposal.leakageRisk}</span>}
        {proposal.note === undefined ? null : <span>{proposal.note}</span>}
        <EditToggle editing={draft.editing} locked={locked} onToggle={() => { onChange({ ...draft, editing: !draft.editing }) }} t={t} />
      </p>
    </li>
  )
}

function HypothesesReview({ review, actions, t }: ReviewPanelProps): React.JSX.Element {
  const proposals = review.proposals ?? []
  const card = useReviewCard(review, actions)
  const { record, locked, send, suggestion, dismiss } = card
  const [drafts, setDrafts] = useDraftField(record, 'proposals', () => proposals.map(initialDraft))
  const [added, setAdded] = useDraftField(record, 'added', () => [])
  const [newStatement, setNewStatement] = useDraftField(record, 'newStatement', () => '')
  const [newPrediction, setNewPrediction] = useDraftField(record, 'newPrediction', () => '')
  const [note, setNote] = useDraftField(record, 'note', () => '')
  const [kept, setKept] = useDraftField(record, 'kept', () => [])
  const selected = drafts.filter(draft => draft.status === 'approved').length + added.length
  const limit = review.maxCandidates
  const overBudget = limit !== undefined && selected > limit
  const draftOf = (index: number, proposal: LoopProposal): ProposalDraft => drafts[index] ?? initialDraft(proposal)
  const suggestedFor = (key: string): LoopSuggestedItem | undefined => (
    suggestion === undefined || kept.includes(`${suggestion.suggestionId}:${key}`) ? undefined : suggestion.items?.find(item => item.key === key)
  )
  const suggestedAdded = (suggestion?.added ?? []).filter(proposal => !added.some(own => own.statement === proposal.statement))

  const addOwn = (): void => {
    const statement = newStatement.trim()
    if (statement === '') return
    const prediction = newPrediction.trim()
    setAdded([...added, prediction === '' ? { statement } : { statement, prediction }])
    setNewStatement('')
    setNewPrediction('')
  }
  const decision = (): ReviewDecision => ({
    gate: 'hypotheses',
    action: 'approve',
    items: proposals.map((proposal, index) => {
      const changed = edits(proposal, draftOf(index, proposal))
      const verdict = { key: proposal.key, status: draftOf(index, proposal).status }
      return changed === undefined ? verdict : { ...verdict, edits: changed }
    }),
    ...(added.length === 0 ? {} : { added }),
    ...optionalNote(note),
  })
  const changedDraft = (): ReviewDecision | undefined => {
    const untouched = proposals.every((proposal, index) => {
      const draft = draftOf(index, proposal)
      return draft.status === initialDraft(proposal).status && edits(proposal, draft) === undefined
    })
    return untouched && added.length === 0 && note.trim() === '' ? undefined : decision()
  }
  const acceptAll = (): void => {
    setDrafts(proposals.map((proposal, index) => {
      const draft = draftOf(index, proposal)
      return { ...draft, ...pendingChanges(suggestedFor(proposal.key), draft), editing: false }
    }))
    setAdded([...added, ...suggestedAdded.map(asAdded)])
  }

  return (
    <section className="rlr-review" data-gate="hypotheses" data-status="open" aria-label={t('campaign.review.gate.hypotheses')}>
      <header className="rlr-head">
        <span className="rlr-title">{t('campaign.review.gate.hypotheses')}</span>
        <span className="rlr-hint">{t('campaign.review.hypotheses.hint')}</span>
      </header>
      {suggestion === undefined
        ? null
        : <SuggestionNote suggestion={suggestion} locked={locked} onAcceptAll={acceptAll} onDismiss={dismiss} t={t} />}
      <ol className="rlr-proposals">
        {proposals.map((proposal, index) => (
          <ProposalRow
            key={proposal.key}
            proposal={proposal}
            draft={draftOf(index, proposal)}
            suggested={suggestedFor(proposal.key)}
            locked={locked}
            onChange={(draft) => { setDrafts(proposals.map((current, at) => (at === index ? draft : draftOf(at, current)))) }}
            onDismiss={() => { if (suggestion !== undefined) setKept([...kept, `${suggestion.suggestionId}:${proposal.key}`]) }}
            t={t}
          />
        ))}
        <AddedRows
          added={added}
          suggested={suggestedAdded}
          titleOf={proposal => proposal.statement}
          metaOf={proposal => (proposal.prediction === undefined ? [] : [`${t('campaign.detail.prediction')}: ${proposal.prediction}`])}
          locked={locked}
          full={false}
          onRemove={(index) => { setAdded(added.filter((_, at) => at !== index)) }}
          onAdd={(proposal) => { setAdded([...added, asAdded(proposal)]) }}
          t={t}
        />
      </ol>
      <AddOwnForm summary={t('campaign.review.addOwn')} canAdd={newStatement.trim() !== ''} locked={locked} onAdd={addOwn} t={t}>
        <TextField label={t('campaign.review.statement')} value={newStatement} multiline disabled={locked} onChange={setNewStatement} />
        <TextField label={t('campaign.detail.prediction')} value={newPrediction} multiline disabled={locked} onChange={setNewPrediction} />
      </AddOwnForm>
      <TextField label={t('campaign.review.note')} value={note} disabled={locked} onChange={setNote} />
      <ReviewEnd card={card} stop={() => ({ gate: 'hypotheses', action: 'stop', ...optionalNote(note) })} draft={changedDraft} t={t}>
        <span className="rlr-count" data-over={overBudget}>
          {limit === undefined
            ? t('campaign.review.selected', { count: String(selected) })
            : t('campaign.review.selectedOf', { count: String(selected), limit: String(limit) })}
        </span>
        <button type="button" className="rlr-button" data-kind="primary" disabled={locked || selected === 0 || overBudget} onClick={() => { send(decision()) }}>
          {t('campaign.review.approveRun')}
        </button>
      </ReviewEnd>
    </section>
  )
}

function sameLenses(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every(lens => right.includes(lens))
}

function FailureReview({ review, actions, t }: ReviewPanelProps): React.JSX.Element {
  const failure = review.failure
  const retryFrom = failure?.retryFrom ?? []
  const tune = failure?.tune
  const card = useReviewCard(review, actions)
  const { record, locked, send, suggestion, dismiss } = card
  const [from, setFrom] = useDraftField(record, 'from', () => retryFrom[0] ?? '')
  const [hint, setHint] = useDraftField(record, 'hint', () => '')
  const [note, setNote] = useDraftField(record, 'note', () => '')
  const [count, setCount] = useDraftField(record, 'count', () => (tune?.maxHypotheses === undefined ? '' : String(tune.maxHypotheses)))
  const [lenses, setLenses] = useDraftField(record, 'lenses', () => tune?.lenses ?? [])
  const offered = tune?.lenses
  // Lenses shape the proposers, so they apply only when a retry proposes hypotheses again.
  const lensesApply = offered !== undefined && from !== 'select'
  const parsedCount = wholeNumber(count)
  const countValid = tune?.maxHypotheses === undefined
    || (parsedCount !== undefined && parsedCount >= 1 && parsedCount <= MAX_PROPOSALS_PER_ROUND)
  const lensesValid = !lensesApply || lenses.length > 0
  const overrides = (): RetryOverrides | undefined => {
    const changed: RetryOverrides = {
      ...(parsedCount === undefined || parsedCount === tune?.maxHypotheses ? {} : { maxHypotheses: parsedCount }),
      ...(offered === undefined || from === 'select' || sameLenses(lenses, offered) ? {} : { lenses: offered.filter(lens => lenses.includes(lens)) }),
    }
    return Object.keys(changed).length === 0 ? undefined : changed
  }
  const retryDecision = (): ReviewDecision => {
    const trimmed = hint.trim()
    const tuned = overrides()
    return { gate: 'failure', action: 'retry', from, ...(trimmed === '' ? {} : { hint: trimmed }), ...(tuned === undefined ? {} : { overrides: tuned }), ...optionalNote(note) }
  }
  const changedDraft = (): ReviewDecision | undefined => (
    from === (retryFrom[0] ?? '') && hint.trim() === '' && note.trim() === '' && overrides() === undefined ? undefined : retryDecision()
  )
  const applySuggested = (proposed: LoopSuggestion): void => {
    if (proposed.from !== undefined && retryFrom.includes(proposed.from)) setFrom(proposed.from)
    setHint(proposed.hint ?? '')
    setCount(String(proposed.overrides?.maxHypotheses ?? tune?.maxHypotheses ?? ''))
    setLenses(proposed.overrides?.lenses ?? offered ?? [])
  }

  return (
    <section className="rlr-review" data-gate="failure" data-status="open" aria-label={t('campaign.review.gate.failure')}>
      <header className="rlr-head">
        <span className="rlr-title">{t('campaign.review.gate.failure')}</span>
        {failure === undefined ? null : <span className="rlr-tag" data-kind="failed">{t('campaign.review.failedAt', { stage: failure.stage, reason: failure.reason })}</span>}
      </header>
      {failure?.detail === undefined ? null : <p className="rlr-detail">{failure.detail}</p>}
      {suggestion === undefined
        ? null
        : (
          <>
            <SuggestionNote suggestion={suggestion} locked={locked} onAcceptAll={undefined} onDismiss={dismiss} t={t} />
            {suggestion.action === undefined
              ? null
              : (
                <div className="rlr-suggested">
                  <p className="rlr-diff">
                    {suggestion.action === 'retry'
                      ? t('campaign.review.suggestion.retry', { stage: suggestion.from ?? retryFrom[0] ?? '' })
                      : t('campaign.review.suggestion.action', { action: t(`campaign.review.action.${suggestion.action}`) })}
                  </p>
                  {suggestion.hint === undefined ? null : <Diff label={t('campaign.review.hint')} from="" to={suggestion.hint} />}
                  {suggestion.overrides?.maxHypotheses === undefined
                    ? null
                    : <Diff label={t('campaign.review.tune.count')} from="" to={String(suggestion.overrides.maxHypotheses)} />}
                  {suggestion.overrides?.lenses === undefined
                    ? null
                    : <Diff label={t('campaign.review.tune.lenses')} from="" to={suggestion.overrides.lenses.join(', ')} />}
                  {suggestion.action === 'retry'
                    ? (
                      <div className="rlr-actions">
                        <button type="button" className="rlr-button" disabled={locked} onClick={() => { applySuggested(suggestion) }}>
                          {t('campaign.review.suggestion.use')}
                        </button>
                      </div>
                    )
                    : null}
                </div>
              )}
          </>
        )}
      {retryFrom.length === 0
        ? null
        : (
          <fieldset className="rlr-retry" disabled={locked}>
            <legend>{t('campaign.review.retryFrom')}</legend>
            {retryFrom.map(stage => (
              <label key={stage} className="rlr-choice">
                <input type="radio" name={`retry-${review.reviewId}`} value={stage} checked={from === stage} onChange={() => { setFrom(stage) }} />
                {stage}
              </label>
            ))}
          </fieldset>
        )}
      {tune === undefined
        ? null
        : (
          <fieldset className="rlr-tune" disabled={locked}>
            <legend>{t('campaign.review.tune.title')}</legend>
            {tune.maxHypotheses === undefined
              ? null
              : (
                <label className="rlr-field" data-invalid={!countValid}>
                  <span>{t('campaign.review.tune.count')}</span>
                  <input
                    type="number"
                    min={1}
                    max={MAX_PROPOSALS_PER_ROUND}
                    step={1}
                    value={count}
                    onChange={(event) => { setCount(event.target.value) }}
                  />
                </label>
              )}
            {tune.lenses === undefined
              ? null
              : (
                <div className="rlr-lenses" role="group" aria-label={t('campaign.review.tune.lenses')}>
                  <span className="rlr-field">{t('campaign.review.tune.lenses')}</span>
                  {tune.lenses.map(lens => (
                    <label key={lens} className="rlr-choice">
                      <input
                        type="checkbox"
                        checked={lenses.includes(lens)}
                        disabled={!lensesApply}
                        onChange={(event) => { setLenses(event.target.checked ? [...lenses, lens] : lenses.filter(own => own !== lens)) }}
                      />
                      {lens}
                    </label>
                  ))}
                  {lensesApply ? null : <span className="rlr-hint">{t('campaign.review.tune.lensesNeedProposals')}</span>}
                </div>
              )}
          </fieldset>
        )}
      <TextField
        label={t('campaign.review.hint')}
        value={hint}
        multiline
        disabled={locked}
        placeholder={t('campaign.review.hintPlaceholder')}
        onChange={setHint}
      />
      <TextField label={t('campaign.review.note')} value={note} disabled={locked} onChange={setNote} />
      <ReviewEnd card={card} stop={() => ({ gate: 'failure', action: 'stop', ...optionalNote(note) })} draft={changedDraft} t={t}>
        <button type="button" className="rlr-button" data-kind="primary" disabled={locked || from === '' || !countValid || !lensesValid} onClick={() => { send(retryDecision()) }}>
          {t('campaign.review.retry')}
        </button>
        <button type="button" className="rlr-button" disabled={locked} onClick={() => { send({ gate: 'failure', action: 'skip', ...optionalNote(note) }) }}>{t('campaign.review.skip')}</button>
      </ReviewEnd>
    </section>
  )
}
