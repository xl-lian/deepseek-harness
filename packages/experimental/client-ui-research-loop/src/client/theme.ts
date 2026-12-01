/**
 * Lab-notebook skin for the research profile, in two theme layers. The base
 * layer sets neutral surfaces and ink labels, the four scenario hues, fixed
 * success, warning, and failure colors, and serif markdown headings. The
 * scenario layer sets the accent (brand, links, focus, primary actions, running
 * state) to the hue of the main Session's scenario: research sage, campaign
 * mist, paper coral, and general lilac. Light and dark modes follow the stored
 * theme preference; both layers are theme overrides, so the preference and
 * every other profile stay untouched.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ThemeTokenOverrides } from '@deepseek-ai/dsh-client-ui-theme/client'
// Type-only: the `uiSession` Context service merge.
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { ResearchView } from '../shared/schema.ts'
import { scenarioOf, type NotebookScenario } from './model.ts'

/** Serif stack for headings: system book faces for Latin and CJK text. */
export const NOTEBOOK_SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, "Songti SC", "Source Han Serif SC", "Noto Serif CJK SC", Georgia, serif'

/** Base token layer identity registered in the theme runtime. */
export const NOTEBOOK_THEME_SOURCE = 'science-research-notebook'

/** Scenario accent layer identity; it stacks over the base layer. */
export const NOTEBOOK_SCENARIO_SOURCE = 'science-research-scenario'

/** Palette roles; each tuple is `[light, dark]`. */
const PALETTE = {
  paper: ['#fafaf9', '#161616'],
  surface: ['#ffffff', '#1d1d1d'],
  sunken: ['#f4f4f3', '#191919'],
  raised: ['#ececea', '#272727'],
  rule1: ['#e8e8e6', '#262626'],
  rule2: ['#e0e0dd', '#303030'],
  rule3: ['#d0d0cc', '#3c3c3c'],
  rule4: ['#b9b9b4', '#4c4c4c'],
  ink: ['#222222', '#ececec'],
  ink2: ['#4b4b49', '#cacaca'],
  ink3: ['#666664', '#a6a6a6'],
  caption: ['#82827f', '#8e8e8e'],
  dimmed: ['#9d9d99', '#757575'],
  // The four hues. Light mode uses the shade of each hue that reaches 4.5:1 on paper; dark mode uses the hue itself.
  coral: ['#ae5233', '#d77657'],
  sage: ['#5e7355', '#819778'],
  mist: ['#58707d', '#a6bac5'],
  lilac: ['#78658d', '#b6a7c8'],
  coralHover: ['#96452a', '#e39478'],
  sageHover: ['#4f6147', '#9aae91'],
  mistHover: ['#4a5f6a', '#bccbd3'],
  lilacHover: ['#655477', '#c9bdd7'],
  // Washes sit under hue text, so each keeps that text at 4.5:1.
  coralWash: ['#fcf0ea', '#3b2218'],
  sageWash: ['#edf3ea', '#232b21'],
  mistWash: ['#ecf3f6', '#252d30'],
  lilacWash: ['#f5f1f8', '#2e2934'],
  onAccent: ['#ffffff', '#161616'],
  // Success, warning, and failure stay apart from the four hues, so a state never reads as a scenario.
  green: ['#237a3b', '#74d08f'],
  greenWash: ['#e6f3ea', '#1d2b21'],
  amber: ['#9a6408', '#e8b04a'],
  red: ['#b91c1c', '#fca5a5'],
  code: ['#f2f2f0', '#222222'],
  hover: ['#f0f0ee', '#222222'],
  active: ['#e6e6e3', '#2b2b2b'],
} as const satisfies Record<string, readonly [string, string]>

type Role = keyof typeof PALETTE

const pair = (role: Role): { light: string; dark: string } => ({ light: PALETTE[role][0], dark: PALETTE[role][1] })
const same = (value: string): { light: string; dark: string } => ({ light: value, dark: value })
const tokens = (roles: Readonly<Record<string, Role>>): ThemeTokenOverrides =>
  Object.fromEntries(Object.entries(roles).map(([token, role]) => [token, pair(role)]))

/** Markdown heading sizes and line heights in pixels, before the content font delta. */
const HEADING_SCALE: Readonly<Record<string, readonly [number, number]>> = { h1: [22, 31], h2: [19, 28], h3: [17, 26], h4: [15, 24] }

const scaled = (pixels: number): string => `calc(${pixels}px + var(--dsh-content-font-delta))`

const MARKDOWN_HEADINGS: ThemeTokenOverrides = {}
for (const [level, [size, line]] of Object.entries(HEADING_SCALE)) {
  const prefix = `--dsw-font-markdown-${level}`
  MARKDOWN_HEADINGS[`${prefix}-font-family`] = same(NOTEBOOK_SERIF)
  MARKDOWN_HEADINGS[`${prefix}-font-weight`] = same('600')
  MARKDOWN_HEADINGS[`${prefix}-font-size`] = same(scaled(size))
  MARKDOWN_HEADINGS[prefix] = same(`600 ${scaled(size)} / ${scaled(line)} ${NOTEBOOK_SERIF}`)
}

/** Notebook-scoped tokens read by `styles.ts`: the scenario hues, whichever scenario the accent shows. */
export const NOTEBOOK_HUE_TOKENS = {
  coral: '--rl-hue-coral',
  sage: '--rl-hue-sage',
  mist: '--rl-hue-mist',
  lilac: '--rl-hue-lilac',
} as const satisfies Partial<Record<Role, string>>

/** Token role per base-layer token. */
const BASE_ROLES: Readonly<Record<string, Role>> = {
  [NOTEBOOK_HUE_TOKENS.coral]: 'coral',
  [NOTEBOOK_HUE_TOKENS.sage]: 'sage',
  [NOTEBOOK_HUE_TOKENS.mist]: 'mist',
  [NOTEBOOK_HUE_TOKENS.lilac]: 'lilac',
  '--dsw-alias-bg-base': 'paper',
  '--dsw-alias-bg-document-preview': 'paper',
  '--dsw-alias-bg-layer-1': 'surface',
  '--dsw-alias-bg-layer-2': 'sunken',
  '--dsw-alias-bg-layer-3': 'raised',
  '--dsw-alias-bg-overlay': 'surface',
  '--dsw-alias-bg-module-platform': 'sunken',
  '--dsw-alias-bg-skeleton': 'raised',
  '--dsw-alias-interactive-bg-hover': 'hover',
  '--dsw-alias-interactive-bg-active': 'active',
  '--dsw-alias-interactive-bg-hover-solid': 'active',
  '--dsw-alias-border-l1': 'rule1',
  '--dsw-alias-border-l2': 'rule2',
  '--dsw-alias-border-l3': 'rule3',
  '--dsw-alias-border-l4': 'rule4',
  '--dsw-alias-label-primary': 'ink',
  '--dsw-alias-label-secondary': 'ink2',
  '--dsw-alias-label-tertiary': 'ink3',
  '--dsw-alias-label-caption': 'caption',
  '--dsw-alias-label-dimmed': 'dimmed',
  '--dsw-alias-label-primary-inverted': 'onAccent',
  '--dsw-alias-state-success-primary': 'green',
  '--dsw-alias-state-success-secondary': 'green',
  '--dsw-alias-state-success-tertiary': 'greenWash',
  '--dsw-alias-state-warn-primary': 'amber',
  '--dsw-alias-state-error-primary': 'red',
  '--dsw-alias-state-error-secondary': 'red',
  '--dsw-alias-state-idle-primary': 'dimmed',
  '--dsw-alias-markdown-code-block': 'code',
  '--dsw-alias-markdown-code-block-banner': 'raised',
  '--dsw-alias-markdown-inline-code': 'code',
  '--dsw-alias-markdown-tag': 'raised',
  '--dsw-specific-sidebar-fill': 'sunken',
  '--dsw-specific-input-major': 'surface',
  '--dsw-specific-bubble': 'raised',
  '--dsw-alias-settings-card-fill': 'surface',
  '--dsw-alias-settings-card-stroke': 'rule2',
}

/** Base-layer overrides with distinct light and dark values. */
export const NOTEBOOK_THEME_TOKENS: ThemeTokenOverrides = { ...MARKDOWN_HEADINGS, ...tokens(BASE_ROLES) }

/** Accent, hover, and wash roles of one scenario. */
const SCENARIO_ROLES: Readonly<Record<NotebookScenario, { readonly accent: Role; readonly hover: Role; readonly wash: Role }>> = {
  research: { accent: 'sage', hover: 'sageHover', wash: 'sageWash' },
  campaign: { accent: 'mist', hover: 'mistHover', wash: 'mistWash' },
  paper: { accent: 'coral', hover: 'coralHover', wash: 'coralWash' },
  general: { accent: 'lilac', hover: 'lilacHover', wash: 'lilacWash' },
}

/**
 * Scenario-layer overrides: every accent token in the scenario's hue.
 * @param scenario - the scenario shown.
 * @returns the accent, hover, and wash tokens.
 */
export function scenarioTokens(scenario: NotebookScenario): ThemeTokenOverrides {
  const { accent, hover, wash } = SCENARIO_ROLES[scenario]
  return tokens({
    '--dsw-alias-brand-primary': accent,
    '--dsw-alias-brand-primary-new-colorprimary-new-color': accent,
    '--dsw-alias-state-business-primary': accent,
    '--dsw-alias-state-business-tertiary': wash,
    '--dsw-alias-link': accent,
    '--dsw-alias-button-primary-fill': accent,
    '--dsw-alias-button-primary-hover': hover,
    '--dsw-alias-button-info-fill': accent,
    '--dsw-alias-button-info-hover': hover,
    '--dsw-alias-bg-multi-select': wash,
    '--dsw-alias-markdown-citation': wash,
  })
}

/** An observable value, as Session and projection faces publish it. */
export interface ScenarioObservable<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

/** The facts of one Session the scenario follows. */
export interface ScenarioSession {
  /** Session snapshot; a blank Session shows the general scenario. */
  readonly snapshot: ScenarioObservable<{ readonly blank: boolean }>
  /** The `scienceResearchLoop` projection face; `undefined` before its first snapshot. */
  readonly projection: ScenarioObservable<unknown>
}

/** Where the scenario follower reads the main Session. */
export interface ScenarioSources {
  /** The main Session's id, `undefined` with no Session. */
  readonly main: ScenarioObservable<string | undefined>
  /**
   * The Session whose scenario a main Session shows: its direct parent for a subagent child, else itself.
   * @param id - the main Session.
   * @returns the followed Session, or `undefined` while it is not retained.
   */
  readonly followed: (id: SessionId) => ScenarioSession | undefined
}

/**
 * Show the scenario of the main Session until the returned disposer runs. No Session and a blank
 * Session show `general`; a subagent child shows its parent's scenario. A Session whose scenario
 * is not known yet (no projection snapshot, or a child whose parent is not retained) keeps the
 * scenario already on screen.
 * @param sources - the main Session and the Session faces.
 * @param show - applies a scenario; called again only when the scenario changes.
 * @returns disposer that stops following.
 */
export function followScenario(sources: ScenarioSources, show: (scenario: NotebookScenario) => void): () => void {
  let release = (): void => {}
  const follow = (): void => {
    release()
    release = () => {}
    const id = sources.main.getSnapshot()
    if (id === undefined) {
      show('general')
      return
    }
    const session = sources.followed(id as SessionId)
    if (session === undefined) return
    const sync = (): void => {
      if (session.snapshot.getSnapshot().blank) {
        show('general')
        return
      }
      // The projection is validated by the host before delivery; absence means no snapshot yet.
      const view = session.projection.getSnapshot() as ResearchView | undefined
      if (view !== undefined) show(scenarioOf(view))
    }
    const stopProjection = session.projection.subscribe(sync)
    const stopSnapshot = session.snapshot.subscribe(sync)
    release = () => { stopProjection(); stopSnapshot() }
    sync()
  }
  const stopMain = sources.main.subscribe(follow)
  follow()
  return () => { stopMain(); release() }
}

/**
 * Stack the base layer and the scenario layer over the active theme for this plugin's lifetime.
 * @param ctx - browser context that owns the effects.
 */
export function installNotebookTheme(ctx: ClientContext): void {
  ctx.effect(() => ctx.theme.overrideTokens(NOTEBOOK_THEME_SOURCE, NOTEBOOK_THEME_TOKENS), 'science-research: notebook theme tokens')
  ctx.effect(() => {
    const current = ctx.uiSession.adapter.current
    const sources: ScenarioSources = {
      main: { getSnapshot: () => current.getSnapshot().key, subscribe: listener => current.subscribe(listener) },
      followed: (id) => {
        const binding = ctx.sessions.binding(ctx.sessions.subagentAddress(id)?.parentSessionId ?? id)
        return binding === undefined
          ? undefined
          : { snapshot: binding.session, projection: binding.session.projections.faceOf('scienceResearchLoop') }
      },
    }
    let shown: NotebookScenario | undefined
    let removeLayer = (): void => {}
    // Re-overriding the same source replaces the layer, so only the latest disposer is kept.
    const show = (scenario: NotebookScenario): void => {
      if (scenario === shown) return
      shown = scenario
      removeLayer = ctx.theme.overrideTokens(NOTEBOOK_SCENARIO_SOURCE, scenarioTokens(scenario))
    }
    show('general')
    const stop = followScenario(sources, show)
    return () => { stop(); removeLayer() }
  }, 'science-research: scenario accent')
}
