/**
 * Plan and results review cards. The plan card shows what the next round will do before anything runs and lets the
 * user switch between exploiting and exploring, lower the run budget, change the proposal count, and leave a note
 * for the scout and proposers. The results card shows the verified candidates code ranked before the round closes
 * and lets the user leave candidates out with a reason; it cannot pass a run that failed verification.
 */

import type { LoopPlanReview, LoopResultCandidate, LoopResultsReview, LoopSuggestion, RoundStrategy } from '../shared/campaign-types.ts'
import type { CandidateExclusion, PlanChanges, PlanDecision, ResultsDecision } from '../types.ts'
import type { ResearchTranslate } from './parts.tsx'
import {
  Diff,
  MAX_PROPOSALS_PER_ROUND,
  NumberField,
  optionalNote,
  ReviewEnd,
  SuggestionNote,
  TextField,
  useDraftField,
  useReviewCard,
  wholeNumber,
  type ReviewPanelProps,
} from './review-parts.tsx'

const STRATEGIES: readonly RoundStrategy[] = ['exploit', 'explore']
/** `sagent review decide` accepts a run timeout of at least one minute. */
const MIN_TIMEOUT_S = 60
/** Slot operators, round modes, verification levels, and decision rationales the card explains; others show as recorded. */
const OPERATORS = ['draft', 'improve', 'debug', 'ablate', 'tune', 'merge'] as const
const MODES = ['quick', 'full', 'debug'] as const
const LEVELS = ['L0', 'L1', 'L2', 'L3', 'L4', 'L5'] as const
const RATIONALES = ['best_verified_mean', 'best_available_but_not_beyond_noise', 'insufficient_seeds', 'no_candidate_promoted'] as const

function isOneOf<T extends string>(values: readonly T[], value: string | undefined): value is T {
  return (values as readonly (string | undefined)[]).includes(value)
}

/** Minutes with one decimal, as the timeout field shows a timeout in seconds. */
function minutesText(seconds: number): string {
  return String(Math.round(seconds / 6) / 10)
}

function secondsOf(minutes: string): number | undefined {
  const text = minutes.trim()
  if (text === '' || !Number.isFinite(Number(text))) return undefined
  return Math.round(Number(text) * 60)
}

function formatNumber(value: number): string {
  return Math.abs(value) >= 100 ? value.toFixed(1) : String(Number(value.toPrecision(4)))
}

function PlanFacts({ plan, t }: { readonly plan: LoopPlanReview; readonly t: ResearchTranslate }): React.JSX.Element {
  const previous = plan.previous
  return (
    <div className="rlr-facts">
      {previous === undefined
        ? null
        : (
          <p className="rlr-meta">
            {t('campaign.review.plan.previous', { round: previous.roundId, outcome: previous.outcome ?? '—' })}
            {previous.bestRunId === undefined ? null : <span>{t('campaign.review.plan.previousBest', { run: previous.bestRunId })}</span>}
          </p>
        )}
      <p className="rlr-meta">
        <span>{isOneOf(MODES, plan.mode) ? t(`campaign.review.plan.mode.${plan.mode}`) : t('campaign.review.plan.modeOther', { mode: plan.mode })}</span>
        {plan.modeReason === undefined ? null : <span>{plan.modeReason}</span>}
      </p>
    </div>
  )
}

function SlotList({ plan, t }: { readonly plan: LoopPlanReview; readonly t: ResearchTranslate }): React.JSX.Element | null {
  if (plan.slots.length === 0) return null
  return (
    <details className="rlr-slots">
      <summary>{t('campaign.review.plan.slots', { count: String(plan.slots.length) })}</summary>
      <ol>
        {plan.slots.map((slot, index) => (
          <li key={slot.slot ?? index}>
            <span className="rlr-tag">{isOneOf(OPERATORS, slot.operator) ? t(`campaign.review.plan.operator.${slot.operator}`) : (slot.operator ?? '—')}</span>
            {slot.parents.length === 0 ? null : <span className="rlr-meta">{t('campaign.review.plan.parents', { runs: slot.parents.join(', ') })}</span>}
            {slot.family === undefined ? null : <span className="rlr-meta">{t('campaign.review.plan.family', { family: slot.family })}</span>}
            {slot.reason === undefined ? null : <span className="rlr-hint">{slot.reason}</span>}
          </li>
        ))}
      </ol>
    </details>
  )
}

function planSuggestionLines(suggestion: LoopSuggestion, plan: LoopPlanReview | undefined, t: ResearchTranslate): React.JSX.Element[] {
  const proposed = suggestion.plan
  const lines: React.JSX.Element[] = []
  if (proposed?.strategy !== undefined) {
    const from = plan === undefined ? '' : t(`campaign.review.plan.strategy.${plan.strategy}`)
    lines.push(<Diff key="strategy" label={t('campaign.review.plan.strategy')} from={from} to={t(`campaign.review.plan.strategy.${proposed.strategy}`)} />)
  }
  if (proposed?.maxHypotheses !== undefined) {
    lines.push(<Diff key="count" label={t('campaign.review.tune.count')} from={plan === undefined ? '' : String(plan.maxHypotheses)} to={String(proposed.maxHypotheses)} />)
  }
  if (proposed?.maxRuns !== undefined) {
    lines.push(<Diff key="runs" label={t('campaign.review.plan.maxRuns')} from={plan === undefined ? '' : String(plan.maxRuns)} to={String(proposed.maxRuns)} />)
  }
  if (proposed?.runTimeoutS !== undefined) {
    const from = plan === undefined ? '' : minutesText(plan.runTimeoutS)
    lines.push(<Diff key="timeout" label={t('campaign.review.plan.timeout')} from={from} to={minutesText(proposed.runTimeoutS)} />)
  }
  if (suggestion.hint !== undefined) lines.push(<Diff key="hint" label={t('campaign.review.plan.scoutNote')} from="" to={suggestion.hint} />)
  return lines
}

/** The plan card: the round's strategy, budget, and work slots before anything runs. */
export function PlanReview({ review, actions, t }: ReviewPanelProps): React.JSX.Element {
  const plan = review.plan
  const card = useReviewCard(review, actions)
  const { record, locked, send, suggestion, dismiss } = card
  const [strategy, setStrategy] = useDraftField(record, 'strategy', () => plan?.strategy ?? 'exploit')
  const [count, setCount] = useDraftField(record, 'count', () => (plan === undefined ? '' : String(plan.maxHypotheses)))
  const [maxRuns, setMaxRuns] = useDraftField(record, 'maxRuns', () => (plan === undefined ? '' : String(plan.maxRuns)))
  const [timeoutMin, setTimeoutMin] = useDraftField(record, 'timeoutMin', () => (plan === undefined ? '' : minutesText(plan.runTimeoutS)))
  const [hint, setHint] = useDraftField(record, 'hint', () => '')
  const [note, setNote] = useDraftField(record, 'note', () => '')
  const countN = wholeNumber(count)
  const runsN = wholeNumber(maxRuns)
  const seconds = secondsOf(timeoutMin)
  const timeoutUnchanged = plan === undefined || timeoutMin === minutesText(plan.runTimeoutS)
  const countValid = plan === undefined || (countN !== undefined && countN >= 1 && countN <= MAX_PROPOSALS_PER_ROUND)
  const runsValid = plan === undefined || (runsN !== undefined && runsN >= 1 && runsN <= plan.maxRuns)
  const timeoutValid = timeoutUnchanged || (seconds !== undefined && seconds >= MIN_TIMEOUT_S && seconds <= plan.runTimeoutS)

  const changes = (): PlanChanges | undefined => {
    if (plan === undefined) return undefined
    const changed: PlanChanges = {
      ...(strategy === plan.strategy ? {} : { strategy }),
      ...(countN === undefined || countN === plan.maxHypotheses ? {} : { maxHypotheses: countN }),
      ...(runsN === undefined || runsN === plan.maxRuns ? {} : { maxRuns: runsN }),
      ...(timeoutUnchanged || seconds === undefined || seconds === plan.runTimeoutS ? {} : { runTimeoutS: seconds }),
    }
    return Object.keys(changed).length === 0 ? undefined : changed
  }
  const approve = (): PlanDecision => {
    const changed = changes()
    const trimmed = hint.trim()
    return { gate: 'plan', action: 'approve', ...(changed === undefined ? {} : { plan: changed }), ...(trimmed === '' ? {} : { hint: trimmed }), ...optionalNote(note) }
  }
  const changedDraft = (): PlanDecision | undefined => (changes() === undefined && hint.trim() === '' && note.trim() === '' ? undefined : approve())
  const applySuggested = (proposed: LoopSuggestion): void => {
    if (proposed.plan?.strategy !== undefined) setStrategy(proposed.plan.strategy)
    if (proposed.plan?.maxHypotheses !== undefined) setCount(String(proposed.plan.maxHypotheses))
    if (proposed.plan?.maxRuns !== undefined) setMaxRuns(String(proposed.plan.maxRuns))
    if (proposed.plan?.runTimeoutS !== undefined) setTimeoutMin(minutesText(proposed.plan.runTimeoutS))
    if (proposed.hint !== undefined) setHint(proposed.hint)
  }
  const suggestedLines = suggestion === undefined ? [] : planSuggestionLines(suggestion, plan, t)

  return (
    <section className="rlr-review" data-gate="plan" data-status="open" aria-label={t('campaign.review.gate.plan')}>
      <header className="rlr-head">
        <span className="rlr-title">{t('campaign.review.gate.plan')}</span>
        <span className="rlr-hint">{t('campaign.review.plan.hint')}</span>
      </header>
      {plan === undefined ? null : <PlanFacts plan={plan} t={t} />}
      {suggestion === undefined
        ? null
        : (
          <>
            <SuggestionNote suggestion={suggestion} locked={locked} onAcceptAll={undefined} onDismiss={dismiss} t={t} />
            {suggestion.action === 'stop'
              ? <div className="rlr-suggested"><p className="rlr-diff">{t('campaign.review.suggestion.action', { action: t('campaign.review.action.stop') })}</p></div>
              : suggestedLines.length === 0
                ? null
                : (
                  <div className="rlr-suggested">
                    {suggestedLines}
                    <div className="rlr-actions">
                      <button type="button" className="rlr-button" disabled={locked} onClick={() => { applySuggested(suggestion) }}>
                        {t('campaign.review.suggestion.useChanges')}
                      </button>
                    </div>
                  </div>
                )}
          </>
        )}
      <fieldset className="rlr-strategy" disabled={locked}>
        <legend>{t('campaign.review.plan.strategy')}</legend>
        {STRATEGIES.map(option => (
          <label key={option} className="rlr-option" data-selected={strategy === option}>
            <input type="radio" name={`strategy-${review.reviewId}`} value={option} checked={strategy === option} onChange={() => { setStrategy(option) }} />
            <span className="rlr-option-text">
              <span>{t(`campaign.review.plan.strategy.${option}`)}</span>
              <span className="rlr-hint">{t(`campaign.review.plan.strategyHint.${option}`)}</span>
            </span>
          </label>
        ))}
        {plan?.strategyReason === undefined
          ? null
          : <p className="rlr-hint">{t('campaign.review.plan.why', { strategy: t(`campaign.review.plan.strategy.${plan.strategy}`), reason: plan.strategyReason })}</p>}
      </fieldset>
      {plan === undefined ? null : <SlotList plan={plan} t={t} />}
      {plan === undefined
        ? null
        : (
          <fieldset className="rlr-tune" disabled={locked}>
            <legend>{t('campaign.review.plan.budget')}</legend>
            <NumberField label={t('campaign.review.tune.count')} value={count} onChange={setCount} min={1} max={MAX_PROPOSALS_PER_ROUND} valid={countValid} />
            <NumberField
              label={t('campaign.review.plan.maxRuns')}
              value={maxRuns}
              onChange={setMaxRuns}
              min={1}
              max={plan.maxRuns}
              valid={runsValid}
              hint={t('campaign.review.plan.atMost', { value: String(plan.maxRuns) })}
            />
            <NumberField
              label={t('campaign.review.plan.timeout')}
              value={timeoutMin}
              onChange={setTimeoutMin}
              min={1}
              max={Number(minutesText(plan.runTimeoutS))}
              step="any"
              valid={timeoutValid}
              hint={t('campaign.review.plan.atMost', { value: minutesText(plan.runTimeoutS) })}
            />
          </fieldset>
        )}
      <TextField
        label={t('campaign.review.plan.scoutNote')}
        value={hint}
        multiline
        disabled={locked}
        placeholder={t('campaign.review.plan.scoutNotePlaceholder')}
        onChange={setHint}
      />
      <TextField label={t('campaign.review.note')} value={note} disabled={locked} onChange={setNote} />
      <ReviewEnd card={card} stop={() => ({ gate: 'plan', action: 'stop', ...optionalNote(note) })} draft={changedDraft} t={t}>
        <button type="button" className="rlr-button" data-kind="primary" disabled={locked || !countValid || !runsValid || !timeoutValid} onClick={() => { send(approve()) }}>
          {t('campaign.review.plan.run')}
        </button>
      </ReviewEnd>
    </section>
  )
}

function ReferenceLine({ results, t }: { readonly results: LoopResultsReview; readonly t: ResearchTranslate }): React.JSX.Element | null {
  const reference = results.reference
  if (reference?.runId === undefined || reference.delta === undefined) return null
  const beyond = reference.beyondNoise
  return (
    <p className="rlr-meta" data-beyond={beyond}>
      <span>{t('campaign.review.results.reference', { run: reference.runId, delta: formatNumber(reference.delta) })}</span>
      {reference.threshold === undefined ? null : <span>{t('campaign.review.results.threshold', { threshold: formatNumber(reference.threshold) })}</span>}
      {beyond === undefined ? null : <span className="rlr-tag" data-kind={beyond ? 'pass' : 'warn'}>{t(beyond ? 'campaign.review.results.beyondNoise' : 'campaign.review.results.withinNoise')}</span>}
    </p>
  )
}

function CandidateRow({ candidate, chosen, metric, exclusion, locked, onToggle, onReason, t }: {
  readonly candidate: LoopResultCandidate
  readonly chosen: boolean
  readonly metric: string | undefined
  readonly exclusion: CandidateExclusion | undefined
  readonly locked: boolean
  readonly onToggle: (excluded: boolean) => void
  readonly onReason: (reason: string) => void
  readonly t: ResearchTranslate
}): React.JSX.Element {
  const score = candidate.mean === undefined
    ? undefined
    : `${formatNumber(candidate.mean)}${candidate.sd === undefined ? '' : ` ± ${formatNumber(candidate.sd)}`}`
  return (
    <li className="rlr-proposal rlr-candidate" data-status={exclusion === undefined ? 'approved' : 'rejected'}>
      <div className="rlr-proposal-head">
        {candidate.rank === undefined ? null : <span className="rlr-rank">#{candidate.rank}</span>}
        <code className="rlr-key">{candidate.runId}</code>
        {chosen ? <span className="rlr-tag" data-kind="pass">{t('campaign.review.results.codePick')}</span> : null}
        {candidate.verdict === undefined ? null : <span className="rlr-tag" data-kind={candidate.verdict === 'pass' ? 'pass' : 'warn'}>{t(candidate.verdict === 'pass' ? 'campaign.review.results.passed' : 'campaign.review.results.warned')}</span>}
        <label className="rlr-choice rlr-exclude">
          <input type="checkbox" checked={exclusion !== undefined} disabled={locked} onChange={(event) => { onToggle(event.target.checked) }} />
          {t('campaign.review.results.exclude')}
        </label>
      </div>
      {candidate.statement === undefined && candidate.label === undefined ? null : <p className="rlr-statement">{candidate.statement ?? candidate.label}</p>}
      <p className="rlr-meta">
        {score === undefined ? null : <span>{t('campaign.review.results.score', { metric: metric ?? '', score })}</span>}
        {candidate.seeds === undefined ? null : <span>{t('campaign.review.results.seeds', { count: String(candidate.seeds) })}</span>}
        {candidate.trust === undefined ? null : <span>{t('campaign.review.results.trust', { trust: candidate.trust })}</span>}
        {candidate.note === undefined ? null : <span>{candidate.note}</span>}
      </p>
      {candidate.levels.length === 0
        ? null
        : (
          <ul className="rlr-levels" aria-label={t('campaign.review.results.levels')}>
            {candidate.levels.map(level => (
              <li key={level}>
                <span className="rlr-tag">{level}</span>
                {isOneOf(LEVELS, level) ? t(`campaign.review.results.level.${level}`) : null}
              </li>
            ))}
          </ul>
        )}
      {candidate.warnings.length === 0
        ? null
        : (
          <ul className="rlr-warnings" aria-label={t('campaign.review.results.warnings')}>
            {candidate.warnings.map((warning, index) => (
              <li key={`${warning.checkId ?? ''}-${String(index)}`}>
                {warning.layer === undefined ? null : <span className="rlr-tag" data-kind="warn">{warning.layer}</span>}
                {warning.summary ?? warning.checkId}
              </li>
            ))}
          </ul>
        )}
      {exclusion === undefined
        ? null
        : (
          <TextField
            label={t('campaign.review.results.reason')}
            value={exclusion.reason}
            disabled={locked}
            placeholder={t('campaign.review.results.reasonPlaceholder')}
            onChange={onReason}
          />
        )}
    </li>
  )
}

/** The results card: verified candidates in code's rank order before the round closes, and the runs code eliminated. */
export function ResultsReview({ review, actions, t }: ReviewPanelProps): React.JSX.Element {
  const results = review.results
  const candidates = results?.candidates ?? []
  const card = useReviewCard(review, actions)
  const { record, locked, send, suggestion, dismiss } = card
  const [excluded, setExcluded] = useDraftField(record, 'excluded', () => [])
  const [note, setNote] = useDraftField(record, 'note', () => '')
  const exclusionOf = (runId: string): CandidateExclusion | undefined => excluded.find(entry => entry.runId === runId)
  const reasonsMissing = excluded.some(entry => entry.reason.trim() === '')
  const allExcluded = candidates.length > 0 && candidates.every(candidate => exclusionOf(candidate.runId) !== undefined)
  const toggle = (runId: string, on: boolean): void => {
    setExcluded(on ? [...excluded, { runId, reason: '' }] : excluded.filter(entry => entry.runId !== runId))
  }
  const setReason = (runId: string, reason: string): void => {
    setExcluded(excluded.map(entry => (entry.runId === runId ? { runId, reason } : entry)))
  }
  const decision = (action: ResultsDecision['action']): ResultsDecision => {
    const exclude = excluded.map(entry => ({ runId: entry.runId, reason: entry.reason.trim() }))
    return { gate: 'results', action, ...(exclude.length === 0 ? {} : { exclude }), ...optionalNote(note) }
  }
  const changedDraft = (): ResultsDecision | undefined => (excluded.length === 0 && note.trim() === '' ? undefined : decision('approve'))
  const suggestedExclusions = (suggestion?.exclude ?? []).filter(entry => candidates.some(candidate => candidate.runId === entry.runId))
  const acceptSuggested = (): void => {
    const kept = excluded.filter(entry => !suggestedExclusions.some(proposed => proposed.runId === entry.runId))
    setExcluded([...kept, ...suggestedExclusions.map(entry => ({ runId: entry.runId, reason: entry.reason }))])
  }
  const rationale = results?.rationale

  return (
    <section className="rlr-review" data-gate="results" data-status="open" aria-label={t('campaign.review.gate.results')}>
      <header className="rlr-head">
        <span className="rlr-title">{t('campaign.review.gate.results')}</span>
        <span className="rlr-hint">{t('campaign.review.results.hint')}</span>
      </header>
      {results === undefined
        ? null
        : (
          <div className="rlr-facts">
            {results.metric === undefined
              ? null
              : <p className="rlr-meta">{t(results.direction === 'minimize' ? 'campaign.review.results.metricLower' : 'campaign.review.results.metricHigher', { metric: results.metric })}</p>}
            {rationale === undefined
              ? null
              : <p className="rlr-meta">{isOneOf(RATIONALES, rationale) ? t(`campaign.review.results.rationale.${rationale}`) : rationale}</p>}
            <ReferenceLine results={results} t={t} />
          </div>
        )}
      {suggestion === undefined
        ? null
        : (
          <>
            <SuggestionNote
              suggestion={suggestion}
              locked={locked}
              onAcceptAll={suggestedExclusions.length === 0 ? undefined : acceptSuggested}
              onDismiss={dismiss}
              t={t}
            />
            {suggestedExclusions.length === 0 && suggestion.action === undefined
              ? null
              : (
                <div className="rlr-suggested">
                  {suggestion.action === 'stop' ? <p className="rlr-diff">{t('campaign.review.suggestion.action', { action: t('campaign.review.action.stop') })}</p> : null}
                  {suggestedExclusions.map(entry => (
                    <Diff key={entry.runId} label={t('campaign.review.results.suggestExclude', { run: entry.runId })} from="" to={entry.reason} />
                  ))}
                </div>
              )}
          </>
        )}
      {candidates.length === 0
        ? <p className="rlr-hint">{t('campaign.review.results.none')}</p>
        : (
          <ol className="rlr-proposals">
            {candidates.map(candidate => (
              <CandidateRow
                key={candidate.runId}
                candidate={candidate}
                chosen={candidate.runId === results?.chosenRunId}
                metric={results?.metric}
                exclusion={exclusionOf(candidate.runId)}
                locked={locked}
                onToggle={(on) => { toggle(candidate.runId, on) }}
                onReason={(reason) => { setReason(candidate.runId, reason) }}
                t={t}
              />
            ))}
          </ol>
        )}
      {results === undefined || results.eliminated.length === 0
        ? null
        : (
          <details className="rlr-slots">
            <summary>{t('campaign.review.results.eliminated', { count: String(results.eliminated.length) })}</summary>
            <ul>
              {results.eliminated.map(entry => (
                <li key={entry.runId}><code className="rlr-key">{entry.runId}</code> <span className="rlr-hint">{entry.reason}</span></li>
              ))}
            </ul>
          </details>
        )}
      {allExcluded ? <p className="rlr-hint" role="status">{t('campaign.review.results.allExcluded')}</p> : null}
      <TextField label={t('campaign.review.note')} value={note} disabled={locked} onChange={setNote} />
      <ReviewEnd card={card} stop={() => decision('stop')} stopBlocked={reasonsMissing} draft={changedDraft} t={t}>
        {reasonsMissing ? <span className="rlr-count" data-over="true">{t('campaign.review.results.reasonNeeded')}</span> : null}
        <button type="button" className="rlr-button" data-kind="primary" disabled={locked || reasonsMissing} onClick={() => { send(decision('approve')) }}>
          {t('campaign.review.results.close')}
        </button>
      </ReviewEnd>
    </section>
  )
}
