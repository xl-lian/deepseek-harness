/**
 * Frosted-glass lab-notebook skin for the research profile, in two theme layers.
 * The base layer sets translucent neutral surfaces and hairline rules over
 * macOS window vibrancy (or the Web ambient backdrop), crisp ink labels, the
 * four scenario hues, fixed success, warning, and failure colors, and serif
 * markdown headings. The scenario layer sets the accent (brand, links, focus,
 * primary actions, running state) to the hue of the main Session's scenario:
 * research sage, campaign mist, paper coral, and general lilac. Light and dark
 * modes follow the stored theme preference; both layers are theme overrides, so
 * the preference and every other profile stay untouched.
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
  // Translucent glass surfaces: restrained opacity on the main ground keeps prose readable; cards and sidebar sit more translucent.
  paper: ['rgba(250, 250, 249, 0.78)', 'rgba(22, 22, 24, 0.78)'],
  surface: ['rgba(255, 255, 255, 0.78)', 'rgba(34, 34, 38, 0.78)'],
  menu: ['rgba(250, 250, 248, 0.92)', 'rgba(34, 35, 39, 0.92)'],
  overlay: ['rgba(252, 252, 251, 0.94)', 'rgba(30, 31, 35, 0.94)'],
  sidebar: ['rgba(244, 244, 242, 0.56)', 'rgba(24, 24, 27, 0.54)'],
  sunken: ['rgba(246, 246, 244, 0.92)', 'rgba(26, 27, 31, 0.92)'],
  raised: ['rgba(236, 236, 233, 0.68)', 'rgba(44, 44, 48, 0.66)'],
  rule1: ['rgba(34, 34, 34, 0.07)', 'rgba(255, 255, 255, 0.07)'],
  rule2: ['rgba(34, 34, 34, 0.11)', 'rgba(255, 255, 255, 0.12)'],
  rule3: ['rgba(34, 34, 34, 0.15)', 'rgba(255, 255, 255, 0.17)'],
  rule4: ['rgba(34, 34, 34, 0.22)', 'rgba(255, 255, 255, 0.24)'],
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
  // Translucent washes blend over the glass ground while keeping hue text at 4.5:1.
  coralWash: ['rgba(174, 82, 51, 0.11)', 'rgba(215, 118, 87, 0.17)'],
  sageWash: ['rgba(94, 115, 85, 0.11)', 'rgba(129, 151, 120, 0.17)'],
  mistWash: ['rgba(88, 112, 125, 0.11)', 'rgba(166, 186, 197, 0.16)'],
  lilacWash: ['rgba(120, 101, 141, 0.11)', 'rgba(182, 167, 200, 0.16)'],
  onAccent: ['#ffffff', '#161616'],
  // Success, warning, and failure stay apart from the four hues, so a state never reads as a scenario.
  green: ['#237a3b', '#74d08f'],
  greenWash: ['rgba(35, 122, 59, 0.11)', 'rgba(116, 208, 143, 0.16)'],
  amber: ['#9a6408', '#e8b04a'],
  red: ['#b91c1c', '#fca5a5'],
  code: ['rgba(240, 240, 237, 0.72)', 'rgba(32, 32, 36, 0.72)'],
  hover: ['rgba(34, 34, 34, 0.055)', 'rgba(255, 255, 255, 0.065)'],
  active: ['rgba(34, 34, 34, 0.095)', 'rgba(255, 255, 255, 0.115)'],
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
  '--dsw-alias-bg-overlay': 'overlay',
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
  '--dsw-specific-sidebar-fill': 'sidebar',
  '--dsw-specific-input-major': 'surface',
  '--dsw-specific-menu': 'menu',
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
