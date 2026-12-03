/**
 * Experiments and outline review cards. The experiments card shows a research round's plan before any of its runs:
 * the user runs or rejects each planned experiment, edits its title, question, hypothesis, and role, adds experiments,
 * and leaves a note for the round's nodes; the plan freezes once a run starts. The outline card shows a paper's title,
 * thesis, figures, and tables before any section is drafted: the user changes the title and thesis, keeps or drops
 * each figure and table, edits its title and section, adds ones, and leaves a note for the writers. Both share the
 * review card parts: the draft, the assistant's suggestion, the question box, and the stop button.
 */

import type { LoopSuggestedItem, LoopSuggestion } from '../shared/campaign-types.ts'
import type { AddedExperiment, ExperimentEdits, ExperimentsDecision, ItemDecision, OutlineDecision } from '../types.ts'
import type { ResearchTranslate } from './parts.tsx'
import {
  AddedRows,
  AddOwnForm,
  Diff,
  EditToggle,
  optionalNote,
  ReviewEnd,
  SuggestedChange,
  SuggestionNote,
  TextField,
  useDraftField,
  useReviewCard,
  VerdictRadios,
  type ExperimentField,
  type ListedDraft,
  type NewItemDraft,
  type OutlineItemField,
  type ReviewCardState,
  type ReviewPanelProps,
} from './review-parts.tsx'

/** Paper sections a figure or table may belong to, as `sagent review decide` accepts them. */
const SECTIONS = ['abstract', 'introduction', 'related-work', 'methods', 'results', 'discussion', 'conclusion'] as const
const ROLES = ['confirmatory', 'exploratory'] as const
const KINDS = ['figure', 'table'] as const
const ITEM_VERDICTS = ['approved', 'rejected'] as const
/** `sagent review decide` accepts at most three added experiments or outline items. */
const MAX_ADDED = 3

const EMPTY_NEW_ITEM: NewItemDraft = { title: '', question: '', hypothesis: '', role: 'exploratory', kind: 'figure', section: 'results' }

type ItemVerdict = typeof ITEM_VERDICTS[number]
type ListedField = ExperimentField | OutlineItemField

/** How one card field is edited: as text, or as one of a few values. */
interface FieldView {
  readonly label: string
  readonly options?: readonly { readonly value: string; readonly label: string }[] | undefined
  readonly multiline?: boolean
}

/** One edited field of a listed item. */
interface FieldSpec<F extends ListedField> extends FieldView {
  readonly name: F
}

function experimentFields(t: ResearchTranslate): readonly FieldSpec<ExperimentField>[] {
  return [
    { name: 'title', label: t('review.field.title'), multiline: true },
    { name: 'question', label: t('review.field.question'), multiline: true },
    { name: 'hypothesis', label: t('review.field.hypothesis'), multiline: true },
    { name: 'role', label: t('review.field.role'), options: ROLES.map(role => ({ value: role, label: t(`review.role.${role}`) })) },
  ]
}

function sectionOptions(t: ResearchTranslate): readonly { readonly value: string; readonly label: string }[] {
  return SECTIONS.map(section => ({ value: section, label: t(`review.section.${section}`) }))
}

function outlineFields(t: ResearchTranslate): readonly FieldSpec<OutlineItemField>[] {
  return [
    { name: 'title', label: t('review.field.title'), multiline: true },
    { name: 'section', label: t('review.field.section'), options: sectionOptions(t) },
  ]
}

/** Fields whose trimmed draft differs from the review; an emptied title keeps the original, as sagent requires one. */
function changedValues<F extends ListedField>(
  original: Readonly<Record<F, string>>, draft: ListedDraft<F>, fields: readonly FieldSpec<F>[],
): Partial<Record<F, string>> | undefined {
  const changed: Partial<Record<F, string>> = {}
  for (const { name } of fields) {
    const value = draft.values[name].trim()
    if (value !== original[name] && !(name === 'title' && value === '')) changed[name] = value
  }
  return Object.keys(changed).length === 0 ? undefined : changed
}

/** What accepting `item` would change in `draft`; empty when the draft already matches it. */
function pendingOf<F extends ListedField>(
  item: LoopSuggestedItem | undefined, draft: ListedDraft<F>, fields: readonly FieldSpec<F>[],
): { readonly status?: ItemVerdict; readonly values: Partial<Record<F, string>> } {
  if (item === undefined) return { values: {} }
  const values: Partial<Record<F, string>> = {}
  for (const { name } of fields) {
    const value: string | undefined = item[name]
    if (value !== undefined && value !== draft.values[name].trim()) values[name] = value
  }
  const status = item.status === 'approved' || item.status === 'rejected' ? item.status : undefined
  return status === undefined || status === draft.status ? { values } : { status, values }
}

/** `draft` with the suggested verdict and field values in `pending` taken. */
function accepted<F extends ListedField>(draft: ListedDraft<F>, pending: ReturnType<typeof pendingOf<F>>): ListedDraft<F> {
  return { status: pending.status ?? draft.status, values: { ...draft.values, ...pending.values }, editing: false }
}

/** Every listed draft with its item's suggested changes taken, as Accept all does. */
function acceptedDrafts<F extends ListedField>(
  drafts: readonly ListedDraft<F>[],
  keys: readonly string[],
  suggestedFor: (key: string) => LoopSuggestedItem | undefined,
  fields: readonly FieldSpec<F>[],
): ListedDraft<F>[] {
  return drafts.map((draft, index) => accepted(draft, pendingOf(suggestedFor(keys[index] ?? ''), draft, fields)))
}

function optionLabel(field: FieldView, value: string): string {
  return field.options?.find(option => option.value === value)?.label ?? value
}

function FieldInput({ field, value, disabled, onChange }: {
  readonly field: FieldView
  readonly value: string
  readonly disabled: boolean
  readonly onChange: (value: string) => void
}): React.JSX.Element {
  if (field.options === undefined) {
    return <TextField label={field.label} value={value} multiline={field.multiline ?? false} disabled={disabled} onChange={onChange} />
  }
  return (
    <label className="rlr-field">
      <span>{field.label}</span>
      <select value={value} disabled={disabled} onChange={(event) => { onChange(event.target.value) }}>
        {field.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  )
}

/** The add form's inputs for a listed item's fields, editing the card's new item. */
function NewItemFields<F extends ListedField>({ fields, newItem, locked, onChange }: {
  readonly fields: readonly FieldSpec<F>[]
  readonly newItem: NewItemDraft
  readonly locked: boolean
  readonly onChange: (item: NewItemDraft) => void
}): React.JSX.Element {
  return (
    <>
      {fields.map(field => (
        <FieldInput
          key={field.name}
          field={field}
          value={newItem[field.name]}
          disabled={locked}
          onChange={(value) => { onChange({ ...newItem, [field.name]: value }) }}
        />
      ))}
    </>
  )
}

/** One planned experiment or outline item: its verdict, its fields as text or inputs, and a suggested change. */
function ListedRow<F extends ListedField>({
  itemKey, tags, original, draft, fields, suggested, locked, verdictLabel, onChange, onKeep, t,
}: {
  readonly itemKey: string
  readonly tags: React.ReactNode
  readonly original: Readonly<Record<F, string>>
  readonly draft: ListedDraft<F>
  readonly fields: readonly FieldSpec<F>[]
  readonly suggested: LoopSuggestedItem | undefined
  readonly locked: boolean
  readonly verdictLabel: (verdict: ItemVerdict) => string
  readonly onChange: (draft: ListedDraft<F>) => void
  readonly onKeep: () => void
  readonly t: ResearchTranslate
}): React.JSX.Element {
  const edited = changedValues(original, draft, fields) !== undefined
  const pending = pendingOf(suggested, draft, fields)
  const pendingFields = fields.filter(field => pending.values[field.name] !== undefined)
  const [lead, ...details] = fields
  const set = (name: F, value: string): void => { onChange({ ...draft, values: { ...draft.values, [name]: value } }) }
  return (
    <li className="rlr-proposal" data-status={draft.status}>
      <div className="rlr-proposal-head">
        <code className="rlr-key">{itemKey}</code>
        {tags}
        {edited ? <span className="rlr-tag" data-kind="edited">{t('campaign.review.edited')}</span> : null}
        <VerdictRadios
          itemKey={itemKey}
          verdicts={ITEM_VERDICTS}
          current={draft.status}
          locked={locked}
          label={verdictLabel}
          onPick={(status) => { onChange({ ...draft, status }) }}
          t={t}
        />
      </div>
      {draft.editing
        ? (
          <div className="rlr-fields">
            {fields.map(field => (
              <FieldInput
                key={field.name}
                field={field}
                value={draft.values[field.name]}
                disabled={locked}
                onChange={(value) => { set(field.name, value) }}
              />
            ))}
          </div>
        )
        : (
          <>
            {lead === undefined ? null : <p className="rlr-statement">{draft.values[lead.name]}</p>}
            {details.map(field => (draft.values[field.name] === ''
              ? null
              : <p key={field.name} className="rlr-meta">{field.label}: {optionLabel(field, draft.values[field.name])}</p>))}
          </>
        )}
      {pending.status === undefined && pendingFields.length === 0
        ? null
        : (
          <SuggestedChange
            itemKey={itemKey}
            verdict={pending.status === undefined ? undefined : t('review.suggestion.verdict', { verdict: verdictLabel(pending.status) })}
            locked={locked}
            onAccept={() => { onChange(accepted(draft, pending)) }}
            onKeep={onKeep}
            t={t}
          >
            {pendingFields.map(field => (
              <Diff
                key={field.name}
                label={field.label}
                from={optionLabel(field, draft.values[field.name])}
                to={optionLabel(field, pending.values[field.name] ?? '')}
              />
            ))}
          </SuggestedChange>
        )}
      <p className="rlr-meta">
        <EditToggle editing={draft.editing} locked={locked} onToggle={() => { onChange({ ...draft, editing: !draft.editing }) }} t={t} />
      </p>
    </li>
  )
}

/**
 * A card's listed items in review order, then the user's additions and the assistant's suggested additions. A change
 * replaces that item's draft in `drafts`; Add appends the suggested item, as `toAdded` converts it, up to `MAX_ADDED`.
 */
function ItemList<F extends ListedField, A extends { readonly title: string }, S extends { readonly title: string }>({
  keys, tagOf, originals, metaOf, drafts, added, suggestedAdded, toAdded, fields, listed, verdictLabel, locked, onDrafts, onAdded, t,
}: {
  readonly keys: readonly string[]
  readonly tagOf: (index: number, draft: ListedDraft<F>) => React.ReactNode
  readonly originals: readonly Readonly<Record<F, string>>[]
  readonly metaOf: (item: A | S) => readonly string[]
  readonly drafts: readonly ListedDraft<F>[]
  readonly added: readonly A[]
  readonly suggestedAdded: readonly S[]
  readonly toAdded: (item: S) => A
  readonly fields: readonly FieldSpec<F>[]
  readonly listed: Pick<ReturnType<typeof useListedCard>, 'suggestedFor' | 'keep'>
  readonly verdictLabel: (verdict: ItemVerdict) => string
  readonly locked: boolean
  readonly onDrafts: (drafts: ListedDraft<F>[]) => void
  readonly onAdded: (added: A[]) => void
  readonly t: ResearchTranslate
}): React.JSX.Element {
  return (
    <ol className="rlr-proposals">
      {keys.map((key, index) => {
        const original = originals[index]
        const draft = drafts[index]
        if (original === undefined || draft === undefined) return null
        return (
          <ListedRow
            key={key}
            itemKey={key}
            tags={tagOf(index, draft)}
            original={original}
            draft={draft}
            fields={fields}
            suggested={listed.suggestedFor(key)}
            locked={locked}
            verdictLabel={verdictLabel}
            onChange={(next) => { onDrafts(drafts.map((current, at) => (at === index ? next : current))) }}
            onKeep={() => { listed.keep(key) }}
            t={t}
          />
        )
      })}
      <AddedRows
        added={added}
        suggested={suggestedAdded}
        titleOf={item => item.title}
        metaOf={metaOf}
        locked={locked}
        full={added.length >= MAX_ADDED}
        onRemove={(index) => { onAdded(added.filter((_, at) => at !== index)) }}
        onAdd={(item) => { onAdded([...added, toAdded(item)]) }}
        t={t}
      />
    </ol>
  )
}

/** The suggested note for the resumed nodes, offered beside the user's own. */
function SuggestedHint({ suggestion, hint, label, locked, onUse, t }: {
  readonly suggestion: LoopSuggestion | undefined
  readonly hint: string
  readonly label: string
  readonly locked: boolean
  readonly onUse: (hint: string) => void
  readonly t: ResearchTranslate
}): React.JSX.Element | null {
  const proposed = suggestion?.hint
  if (proposed === undefined || proposed === hint.trim()) return null
  return (
    <div className="rlr-suggested">
      <Diff label={label} from={hint} to={proposed} />
      <div className="rlr-actions">
        <button type="button" className="rlr-button" disabled={locked} onClick={() => { onUse(proposed) }}>{t('review.suggestion.useNote')}</button>
      </div>
    </div>
  )
}

function trimmedHint(hint: string): { hint?: string } {
  const trimmed = hint.trim()
  return trimmed === '' ? {} : { hint: trimmed }
}

/** State an experiments and an outline card share: kept suggestions, the note fields, and the item being added. */
function useListedCard(card: ReviewCardState): {
  readonly hint: string
  readonly setHint: (hint: string) => void
  readonly note: string
  readonly setNote: (note: string) => void
  readonly newItem: NewItemDraft
  readonly setNewItem: (item: NewItemDraft) => void
  readonly suggestedFor: (key: string) => LoopSuggestedItem | undefined
  readonly keep: (key: string) => void
} {
  const { record, suggestion } = card
  const [kept, setKept] = useDraftField(record, 'kept', () => [])
  const [hint, setHint] = useDraftField(record, 'hint', () => '')
  const [note, setNote] = useDraftField(record, 'note', () => '')
  const [newItem, setNewItem] = useDraftField(record, 'newItem', () => EMPTY_NEW_ITEM)
  const suggestedFor = (key: string): LoopSuggestedItem | undefined => (
    suggestion === undefined || kept.includes(`${suggestion.suggestionId}:${key}`) ? undefined : suggestion.items?.find(item => item.key === key)
  )
  const keep = (key: string): void => { if (suggestion !== undefined) setKept([...kept, `${suggestion.suggestionId}:${key}`]) }
  return { hint, setHint, note, setNote, newItem, setNewItem, suggestedFor, keep }
}

/** The listed items with their verdicts and changed fields, as the decision names them; `toEdits` types the fields. */
function itemDecisions<F extends ListedField, E>(
  originals: readonly Readonly<Record<F, string>>[],
  keys: readonly string[],
  drafts: readonly ListedDraft<F>[],
  fields: readonly FieldSpec<F>[],
  toEdits: (changed: Partial<Record<F, string>>) => E,
): ItemDecision<E>[] {
  return keys.map((key, index) => {
    const original = originals[index]
    const draft = drafts[index]
    if (original === undefined || draft === undefined) return { key, status: 'approved' }
    const changed = changedValues(original, draft, fields)
    return changed === undefined ? { key, status: draft.status } : { key, status: draft.status, edits: toEdits(changed) }
  })
}

/** Experiment edits with the role narrowed to the two roles the role field offers. */
function experimentEdits(changed: Partial<Record<ExperimentField, string>>): ExperimentEdits {
  const { role, ...text } = changed
  return { ...text, ...(role === 'confirmatory' || role === 'exploratory' ? { role } : {}) }
}

function untouched<F extends ListedField>(
  originals: readonly Readonly<Record<F, string>>[], drafts: readonly ListedDraft<F>[], fields: readonly FieldSpec<F>[],
): boolean {
  return drafts.every((draft, index) => {
    const original = originals[index]
    return original === undefined || (draft.status === 'approved' && changedValues(original, draft, fields) === undefined)
  })
}

/** A planned or suggested experiment's text fields. */
interface ExperimentText {
  readonly title: string
  readonly question?: string | undefined
  readonly hypothesis?: string | undefined
}

function experimentValues(item: ExperimentText & { readonly role: string }): Record<ExperimentField, string> {
  return { title: item.title, question: item.question ?? '', hypothesis: item.hypothesis ?? '', role: item.role }
}

function asAddedExperiment(item: ExperimentText & { readonly role: 'confirmatory' | 'exploratory' }): AddedExperiment {
  return {
    title: item.title,
    role: item.role,
    ...(item.question === undefined || item.question === '' ? {} : { question: item.question }),
    ...(item.hypothesis === undefined || item.hypothesis === '' ? {} : { hypothesis: item.hypothesis }),
  }
}

/** The experiments card: a research round's plan before any of its runs. */
export function ExperimentsReview({ review, actions, t }: ReviewPanelProps): React.JSX.Element {
  const plan = review.experiments
  const items = plan?.items ?? []
  const card = useReviewCard(review, actions)
  const { record, locked, send, suggestion, dismiss } = card
  const fields = experimentFields(t)
  const originals = items.map(experimentValues)
  const initial = (): ListedDraft<ExperimentField>[] => originals.map(values => ({ status: 'approved', values, editing: false }))
  const [stored, setDrafts] = useDraftField(record, 'experiments', initial)
  const [added, setAdded] = useDraftField(record, 'addedExperiments', () => [])
  const listed = useListedCard(card)
  const { hint, setHint, note, setNote, newItem, setNewItem, suggestedFor } = listed
  const drafts = originals.map((values, index) => stored[index] ?? { status: 'approved' as const, values, editing: false })
  const suggestedAdded = (suggestion?.addedExperiments ?? []).filter(item => !added.some(own => own.title === item.title))
  const running = drafts.filter(draft => draft.status === 'approved').length + added.length
  const verdictLabel = (verdict: ItemVerdict): string => t(`review.experiments.verdict.${verdict}`)
  const roleLabel = (role: string): string => (role === 'confirmatory' || role === 'exploratory' ? t(`review.role.${role}`) : role)

  const decision = (): ExperimentsDecision => ({
    gate: 'experiments',
    action: 'approve',
    items: itemDecisions(originals, items.map(item => item.key), drafts, fields, experimentEdits),
    ...(added.length === 0 ? {} : { added }),
    ...trimmedHint(hint),
    ...optionalNote(note),
  })
  const changedDraft = (): ExperimentsDecision | undefined => (
    untouched(originals, drafts, fields) && added.length === 0 && hint.trim() === '' && note.trim() === '' ? undefined : decision()
  )
  const acceptAll = (): void => {
    setDrafts(acceptedDrafts(drafts, items.map(item => item.key), suggestedFor, fields))
    setAdded([...added, ...suggestedAdded.map(asAddedExperiment)].slice(0, MAX_ADDED))
    if (suggestion?.hint !== undefined) setHint(suggestion.hint)
  }
  const addOwn = (): void => {
    const title = newItem.title.trim()
    if (title === '') return
    const { question, hypothesis, role } = newItem
    setAdded([...added, asAddedExperiment({ title, question: question.trim(), hypothesis: hypothesis.trim(), role })])
    setNewItem(EMPTY_NEW_ITEM)
  }

  return (
    <section className="rlr-review" data-gate="experiments" data-status="open" aria-label={t('campaign.review.gate.experiments')}>
      <header className="rlr-head">
        <span className="rlr-title">{t('campaign.review.gate.experiments')}</span>
        <span className="rlr-hint">{t('review.experiments.hint')}</span>
      </header>
      {plan?.summary === undefined ? null : <p className="rlr-detail">{plan.summary}</p>}
      {plan?.needsHuman === undefined ? null : <p className="rlr-detail" data-kind="human">{t('review.experiments.needsHuman', { text: plan.needsHuman })}</p>}
      {suggestion === undefined
        ? null
        : <SuggestionNote suggestion={suggestion} locked={locked} onAcceptAll={acceptAll} onDismiss={dismiss} t={t} />}
      <ItemList
        keys={items.map(item => item.key)}
        tagOf={(_, draft) => <span className="rlr-tag" data-kind={draft.values.role}>{roleLabel(draft.values.role)}</span>}
        originals={originals}
        metaOf={item => [roleLabel(item.role ?? 'exploratory'), ...(item.question === undefined ? [] : [`${t('review.field.question')}: ${item.question}`])]}
        drafts={drafts}
        added={added}
        suggestedAdded={suggestedAdded}
        toAdded={asAddedExperiment}
        fields={fields}
        listed={listed}
        verdictLabel={verdictLabel}
        locked={locked}
        onDrafts={setDrafts}
        onAdded={setAdded}
        t={t}
      />
      {added.length >= MAX_ADDED
        ? null
        : (
          <AddOwnForm summary={t('review.experiments.addOwn')} canAdd={newItem.title.trim() !== ''} locked={locked} onAdd={addOwn} t={t}>
            <NewItemFields fields={fields} newItem={newItem} locked={locked} onChange={setNewItem} />
          </AddOwnForm>
        )}
      <SuggestedHint suggestion={suggestion} hint={hint} label={t('review.experiments.hintLabel')} locked={locked} onUse={setHint} t={t} />
      <TextField label={t('review.experiments.hintLabel')} value={hint} multiline disabled={locked} onChange={setHint} />
      <TextField label={t('campaign.review.note')} value={note} disabled={locked} onChange={setNote} />
      <ReviewEnd card={card} stop={() => ({ gate: 'experiments', action: 'stop', ...optionalNote(note) })} draft={changedDraft} t={t}>
        <span className="rlr-count">{t('review.experiments.count', { count: String(running) })}</span>
        <button type="button" className="rlr-button" data-kind="primary" disabled={locked || running === 0} onClick={() => { send(decision()) }}>
          {t('review.experiments.approve')}
        </button>
      </ReviewEnd>
    </section>
  )
}

function outlineValues(item: { readonly title: string; readonly section: string }): Record<OutlineItemField, string> {
  return { title: item.title, section: item.section }
}

/** The outline card: a paper's title, thesis, figures, and tables before any section is drafted. */
export function OutlineReview({ review, actions, t }: ReviewPanelProps): React.JSX.Element {
  const outline = review.outline
  const items = outline?.items ?? []
  const card = useReviewCard(review, actions)
  const { record, locked, send, suggestion, dismiss } = card
  const fields = outlineFields(t)
  const originals = items.map(outlineValues)
  const initial = (): ListedDraft<OutlineItemField>[] => originals.map(values => ({ status: 'approved', values, editing: false }))
  const [stored, setDrafts] = useDraftField(record, 'outlineItems', initial)
  const [added, setAdded] = useDraftField(record, 'addedOutlineItems', () => [])
  const [title, setTitle] = useDraftField(record, 'title', () => outline?.title ?? '')
  const [thesis, setThesis] = useDraftField(record, 'thesis', () => outline?.thesis ?? '')
  const listed = useListedCard(card)
  const { hint, setHint, note, setNote, newItem, setNewItem, suggestedFor } = listed
  const drafts = originals.map((values, index) => stored[index] ?? { status: 'approved' as const, values, editing: false })
  const suggestedAdded = (suggestion?.addedOutlineItems ?? []).filter(item => !added.some(own => own.title === item.title))
  const kept = drafts.filter(draft => draft.status === 'approved').length + added.length
  const verdictLabel = (verdict: ItemVerdict): string => t(`review.outline.verdict.${verdict}`)
  const sectionLabel = (section: string): string => sectionOptions(t).find(option => option.value === section)?.label ?? section
  const changedTitle = title.trim() !== '' && title.trim() !== outline?.title ? title.trim() : undefined
  const changedThesis = thesis.trim() !== (outline?.thesis ?? '') ? thesis.trim() : undefined
  const proposed = suggestion?.outline

  const decision = (): OutlineDecision => ({
    gate: 'outline',
    action: 'approve',
    ...(changedTitle === undefined ? {} : { title: changedTitle }),
    ...(changedThesis === undefined ? {} : { thesis: changedThesis }),
    items: itemDecisions(originals, items.map(item => item.key), drafts, fields, changed => changed),
    ...(added.length === 0 ? {} : { added }),
    ...trimmedHint(hint),
    ...optionalNote(note),
  })
  const changedDraft = (): OutlineDecision | undefined => (
    untouched(originals, drafts, fields) && changedTitle === undefined && changedThesis === undefined
    && added.length === 0 && hint.trim() === '' && note.trim() === ''
      ? undefined
      : decision()
  )
  const acceptAll = (): void => {
    setDrafts(acceptedDrafts(drafts, items.map(item => item.key), suggestedFor, fields))
    setAdded([...added, ...suggestedAdded].slice(0, MAX_ADDED))
    if (proposed?.title !== undefined) setTitle(proposed.title)
    if (proposed?.thesis !== undefined) setThesis(proposed.thesis)
    if (suggestion?.hint !== undefined) setHint(suggestion.hint)
  }
  const addOwn = (): void => {
    const itemTitle = newItem.title.trim()
    if (itemTitle === '') return
    setAdded([...added, { kind: newItem.kind, title: itemTitle, section: newItem.section }])
    setNewItem(EMPTY_NEW_ITEM)
  }
  const kindField: FieldView = {
    label: t('review.field.kind'),
    options: KINDS.map(kind => ({ value: kind, label: t(`review.kind.${kind}`) })),
  }

  return (
    <section className="rlr-review" data-gate="outline" data-status="open" aria-label={t('campaign.review.gate.outline')}>
      <header className="rlr-head">
        <span className="rlr-title">{t('campaign.review.gate.outline')}</span>
        <span className="rlr-hint">{t('review.outline.hint')}</span>
      </header>
      {outline?.summary === undefined ? null : <p className="rlr-detail">{outline.summary}</p>}
      {suggestion === undefined
        ? null
        : <SuggestionNote suggestion={suggestion} locked={locked} onAcceptAll={acceptAll} onDismiss={dismiss} t={t} />}
      <TextField label={t('review.outline.title')} value={title} disabled={locked} onChange={setTitle} />
      {proposed?.title === undefined || proposed.title === title.trim()
        ? null
        : <Diff label={t('review.outline.title')} from={title} to={proposed.title} />}
      <TextField label={t('review.outline.thesis')} value={thesis} multiline disabled={locked} onChange={setThesis} />
      {proposed?.thesis === undefined || proposed.thesis === thesis.trim()
        ? null
        : <Diff label={t('review.outline.thesis')} from={thesis} to={proposed.thesis} />}
      <ItemList
        keys={items.map(item => item.key)}
        tagOf={(index) => {
          const kind = items[index]?.kind ?? 'figure'
          return <span className="rlr-tag" data-kind={kind}>{t(`review.kind.${kind}`)}</span>
        }}
        originals={originals}
        metaOf={item => [`${t(`review.kind.${item.kind}`)} · ${sectionLabel(item.section)}`]}
        drafts={drafts}
        added={added}
        suggestedAdded={suggestedAdded}
        toAdded={item => item}
        fields={fields}
        listed={listed}
        verdictLabel={verdictLabel}
        locked={locked}
        onDrafts={setDrafts}
        onAdded={setAdded}
        t={t}
      />
      {added.length >= MAX_ADDED
        ? null
        : (
          <AddOwnForm summary={t('review.outline.addOwn')} canAdd={newItem.title.trim() !== ''} locked={locked} onAdd={addOwn} t={t}>
            <FieldInput field={kindField} value={newItem.kind} disabled={locked} onChange={(kind) => { setNewItem({ ...newItem, kind: kind === 'table' ? 'table' : 'figure' }) }} />
            <NewItemFields fields={fields} newItem={newItem} locked={locked} onChange={setNewItem} />
          </AddOwnForm>
        )}
      <SuggestedHint suggestion={suggestion} hint={hint} label={t('review.outline.hintLabel')} locked={locked} onUse={setHint} t={t} />
      <TextField label={t('review.outline.hintLabel')} value={hint} multiline disabled={locked} onChange={setHint} />
      <TextField label={t('campaign.review.note')} value={note} disabled={locked} onChange={setNote} />
      <ReviewEnd card={card} stop={() => ({ gate: 'outline', action: 'stop', ...optionalNote(note) })} draft={changedDraft} t={t}>
        <span className="rlr-count">{t('review.outline.count', { count: String(kept) })}</span>
        <button type="button" className="rlr-button" data-kind="primary" disabled={locked || title.trim() === ''} onClick={() => { send(decision()) }}>
          {t('review.outline.approve')}
        </button>
      </ReviewEnd>
    </section>
  )
}
