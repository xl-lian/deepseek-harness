/**
 * Foliome branding for the research profile: the helix mark (a sage and a
 * coral strand twisted into a closed ring on a near-black tile; the desktop
 * app's icon with a narrower margin, for small sizes), the wordmark, and the
 * document title and favicon.
 */

import type { SidebarBrandMarkOwnerProps, SidebarBrandNameOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { HeroBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'

/** One strand's half turn over the other, in the 64-unit view box; its remaining half turns are rotations about the center. */
const OVER = 'M27.91 22.42C28.98 21.96 29.95 21.27 30.89 20.4C31.83 19.52 32.71 18.45 33.75 17.46C34.8 16.48 36.09 15.59 37.8 15.35C39.51 15.12 41.63 15.65 43.32 16.91'
/** The half turn under the other strand that continues {@link OVER}. */
const UNDER = 'M43.32 16.91C45.01 18.17 46.1 20.07 46.36 21.78C46.61 23.48 46.12 24.97 45.46 26.25C44.81 27.53 44.03 28.67 43.45 29.82C42.87 30.96 42.48 32.09 42.34 33.25'
/** The middle of {@link OVER}, drawn wider in the tile color to separate it from the strand below. */
const GAP = 'M29.39 21.61C30.15 21.1 30.86 20.46 31.56 19.74C32.27 19.02 32.96 18.22 33.75 17.46C34.55 16.71 35.47 16.02 36.63 15.63C37.79 15.23 39.22 15.16 40.67 15.58'
/** Fixed in both theme modes, so the mark matches the app icon. */
const TILE = '#1c1d1c'
const SAGE = '#8fa685'
const CORAL = '#d07a5e'

/** Stroked arcs in paint order; six steps of 60 degrees alternate between the two strands. */
const ARCS = [
  { d: UNDER, width: 3.52, gap: false },
  { d: GAP, width: 5.63, gap: true },
  { d: OVER, width: 3.52, gap: false },
].flatMap(({ d, width, gap }) => [0, 1, 2, 3, 4, 5].map(step => ({
  d,
  width,
  transform: `rotate(${step * 60} 32 32)`,
  stroke: gap ? TILE : step % 2 === 0 ? SAGE : CORAL,
  cap: gap ? 'butt' as const : 'round' as const,
})))

/**
 * The helix mark. Without `label` the mark is decorative and hidden from
 * assistive technology.
 */
export function HelixMark({ size, label, className }: {
  readonly size: number
  readonly label?: string | undefined
  readonly className?: string | undefined
}): React.JSX.Element {
  const a11y = label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label }
  return (
    <svg width={size} height={size} viewBox="8 8 48 48" fill="none" {...a11y} className={className}>
      <rect x="8" y="8" width="48" height="48" rx="10.8" fill={TILE} />
      {ARCS.map(({ d, transform, stroke, width, cap }, index) => (
        <path key={index} d={d} transform={transform} stroke={stroke} strokeWidth={width} strokeLinecap={cap} />
      ))}
    </svg>
  )
}

/**
 * Decorative helix mark for the right Sidebar's guide card; the card's title names it.
 * @param props - icon size (default 20) and placement class.
 * @returns the mark.
 */
export function NotebookGuideIcon({ size = 20, className }: {
  readonly size?: number | undefined
  readonly className?: string | undefined
}): React.JSX.Element {
  return <HelixMark size={size} className={className} />
}

/** Localized brand words. */
export interface BrandWords {
  /** Brand name. */
  readonly name: string
  /** Accent word shown after the name. */
  readonly accent: string
}

/** The three brand slot occupants. */
export interface BrandOccupants {
  readonly SidebarMark: (props: SidebarBrandMarkOwnerProps) => React.JSX.Element
  readonly SidebarName: (props: SidebarBrandNameOwnerProps) => React.JSX.Element
  readonly HeroMark: (props: HeroBrandMarkOwnerProps) => React.JSX.Element
}

/**
 * Brand slot occupants whose text comes from the locale at render time.
 * @param words - reads the current brand words.
 * @returns the sidebar mark, sidebar wordmark, and hero mark occupants.
 */
export function brandOccupants(words: () => BrandWords): BrandOccupants {
  return {
    SidebarMark: function SidebarHelixMark({ size }) {
      return <HelixMark size={size} label={words().name} />
    },
    SidebarName: function SidebarResearchName() {
      const { name, accent } = words()
      return (
        <span className="rl-wordmark" aria-label={`${name} ${accent}`}>
          <span className="rl-wordmark-main">{name}</span>
          <span className="rl-wordmark-accent">{accent}</span>
        </span>
      )
    },
    HeroMark: function HeroHelixMark({ size, className }) {
      return (
        <span className={className === undefined ? 'rl-hero-mark' : `rl-hero-mark ${className}`}>
          <HelixMark size={size} label={words().name} />
        </span>
      )
    },
  }
}

const FAVICON = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="8 8 48 48" fill="none"><rect x="8" y="8" width="48" height="48" rx="10.8" fill="${TILE}"/>${
    ARCS.map(arc => `<path d="${arc.d}" transform="${arc.transform}" stroke="${arc.stroke}" stroke-width="${arc.width}" stroke-linecap="${arc.cap}"/>`).join('')}</svg>`,
)}`

/** Separates the Session title from the product title in the title the app layout writes. */
const TITLE_SEPARATOR = ' — '

/**
 * Brand the browser tab and favicon. The app layout writes either its product
 * title or `<Session title> — <product title>` on navigation and language
 * change; a head observer puts `name` in place of the product title each time.
 * @param name - the product name to show.
 * @returns disposer restoring the app's own title and icon.
 */
export function installDocumentBrand(name: string): () => void {
  let appTitle = document.title
  let branded: string | undefined
  const rebrand = (): void => {
    if (document.title === branded) return
    appTitle = document.title
    const end = appTitle.lastIndexOf(TITLE_SEPARATOR)
    document.title = end < 0 ? name : `${appTitle.slice(0, end)}${TITLE_SEPARATOR}${name}`
    branded = document.title
  }
  const watcher = new MutationObserver(rebrand)
  rebrand()
  watcher.observe(document.head, { subtree: true, childList: true, characterData: true })

  const icons = [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')]
  const saved = icons.map(icon => [icon, icon.getAttribute('href')] as const)
  const added = icons.length === 0 ? document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'icon' })) : undefined
  for (const icon of added === undefined ? icons : [added]) icon.setAttribute('href', FAVICON)

  return () => {
    watcher.disconnect()
    document.title = appTitle
    added?.remove()
    for (const [icon, href] of saved) {
      if (href === null) icon.removeAttribute('href')
      else icon.setAttribute('href', href)
    }
  }
}
