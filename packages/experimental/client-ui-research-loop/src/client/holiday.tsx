/**
 * Seasonal holiday decorations for the Foliome shell overlay: Christmas
 * (falling snow, tumbling Santa hats, and a reindeer icon) and Spring Festival
 * (fireworks, a swaying firecracker string, and red paper confetti). Active
 * automatically during each holiday window, with a compact corner pill to
 * switch, trigger an extra burst, or turn decorations off.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from './locales.ts'

/** Active visual decoration theme. */
export type HolidayTheme = 'christmas' | 'spring-festival' | 'none'

/** User-selectable decoration mode; `auto` follows the local calendar. */
export type HolidayMode = 'auto' | 'christmas' | 'spring-festival' | 'off'

/** Props delivered to the `shell.overlay` holiday occupant. */
export type HolidayOverlayProps = PropsRuntime<'shell.overlay'> & PropsLocale<'researchLoop'>

const STORAGE_KEY = 'foliome.holiday.mode'
const MS_PER_DAY = 86_400_000

/** Gregorian `[month (1-based), day]` of Lunar New Year's Day (正月初一), 2025–2040. */
const LUNAR_NEW_YEAR: Readonly<Record<number, readonly [number, number]>> = {
  2025: [1, 29],
  2026: [2, 17],
  2027: [2, 6],
  2028: [1, 26],
  2029: [2, 13],
  2030: [2, 3],
  2031: [1, 23],
  2032: [2, 11],
  2033: [1, 31],
  2034: [2, 19],
  2035: [2, 8],
  2036: [1, 28],
  2037: [2, 15],
  2038: [2, 4],
  2039: [1, 24],
  2040: [2, 12],
}

function localDayStamp(year: number, month: number, day: number): number {
  return Date.UTC(year, month - 1, day)
}

/**
 * Detect whether `date` falls inside the Christmas (Dec 15–28) or Spring
 * Festival (Lunar New Year's Eve through Lantern Festival) window.
 * @param date - local date to inspect; defaults to now.
 * @returns the active seasonal theme, or `'none'`.
 */
export function detectHoliday(date: Date = new Date()): HolidayTheme {
  const year = date.getFullYear()
  const month = date.getMonth() + 1
  const day = date.getDate()
  if (month === 12 && day >= 15 && day <= 28) return 'christmas'
  const today = localDayStamp(year, month, day)
  for (const checkYear of [year - 1, year, year + 1]) {
    const cny = LUNAR_NEW_YEAR[checkYear]
    if (cny === undefined) continue
    const diffDays = (today - localDayStamp(checkYear, cny[0], cny[1])) / MS_PER_DAY
    // 除夕 (CNY - 1) through 元宵节 (CNY + 14).
    if (diffDays >= -1 && diffDays <= 14) return 'spring-festival'
  }
  return 'none'
}

/**
 * Resolve the active holiday theme from a stored mode and local date.
 * @param mode - selected mode.
 * @param date - local date used when `mode` is `'auto'`.
 * @returns the theme to render.
 */
export function resolveHoliday(mode: HolidayMode, date: Date = new Date()): HolidayTheme {
  if (mode === 'off') return 'none'
  if (mode === 'auto') return detectHoliday(date)
  return mode
}

/**
 * Advance the corner toggle to the next mode without repeating the currently
 * visible holiday when leaving `'auto'`.
 * @param mode - current mode.
 * @param detected - calendar-detected holiday for today.
 * @returns next mode in the cycle.
 */
export function nextHolidayMode(mode: HolidayMode, detected: HolidayTheme): HolidayMode {
  if (mode === 'auto') {
    if (detected === 'christmas') return 'spring-festival'
    if (detected === 'spring-festival') return 'off'
    return 'christmas'
  }
  if (mode === 'christmas') return 'spring-festival'
  if (mode === 'spring-festival') return 'off'
  return 'auto'
}

function readStoredMode(): HolidayMode {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === 'auto' || raw === 'christmas' || raw === 'spring-festival' || raw === 'off') return raw
  } catch (_error) {
    // Private browsing or blocked storage falls back to automatic detection.
  }
  return 'auto'
}

function writeStoredMode(mode: HolidayMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode)
  } catch (_error) {
    // Storage write failures are non-fatal for decorative preferences.
  }
}

/**
 * Minimalist reindeer icon for the Christmas badge.
 * @param props - icon dimensions.
 * @returns inline SVG element.
 */
export function ReindeerIcon({ size = 15 }: { readonly size?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M7 7.5 5 3.5M5.5 5.2 3.2 5M6.3 6.2 7.8 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M13 7.5 15 3.5M14.5 5.2 16.8 5M13.7 6.2 12.2 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <ellipse cx="10" cy="11.5" rx="4.4" ry="4.6" stroke="currentColor" strokeWidth="1.45" />
      <circle cx="8.4" cy="10.7" r="0.8" fill="currentColor" />
      <circle cx="11.6" cy="10.7" r="0.8" fill="currentColor" />
      <circle cx="10" cy="13.4" r="1.45" fill="#d9483b" />
    </svg>
  )
}

/**
 * Minimalist Santa hat icon for the Christmas flurry trigger.
 * @param props - icon dimensions.
 * @returns inline SVG element.
 */
export function SantaHatIcon({ size = 14 }: { readonly size?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M4.5 13.5C5.3 8.2 9 5 13.8 6.4c1.3.4 2.2 1.2 2.7 2.2" fill="#d9483b" />
      <path d="M4.5 13.5C5.3 8.2 9 5 13.8 6.4l1.5 7.1H4.5Z" fill="#d9483b" />
      <rect x="3.2" y="12.8" width="12.8" height="3.2" rx="1.6" fill="#f7f5f2" stroke="rgba(34,34,34,.18)" strokeWidth="0.7" />
      <circle cx="16.4" cy="9.2" r="1.9" fill="#f7f5f2" stroke="rgba(34,34,34,.18)" strokeWidth="0.7" />
    </svg>
  )
}

/**
 * Minimalist red-and-gold firecracker icon for the Spring Festival badge.
 * @param props - icon dimensions.
 * @returns inline SVG element.
 */
export function FirecrackerIcon({ size = 15 }: { readonly size?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M10 2.5v3" stroke="#e2a93b" strokeWidth="1.4" strokeLinecap="round" />
      <rect x="6.5" y="5.5" width="7" height="10.5" rx="2" fill="#d93829" />
      <path d="M6.5 8.2h7M6.5 13.2h7" stroke="#f4c753" strokeWidth="1.2" />
      <path d="M10 16v1.8M8 17.3l1-.9M12 17.3l-1-.9" stroke="#f4c753" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

/**
 * Minimalist spark icon for firework bursts and the idle holiday toggle.
 * @param props - icon dimensions.
 * @returns inline SVG element.
 */
export function SparkIcon({ size = 14 }: { readonly size?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M10 2.5v4M10 13.5v4M2.5 10h4M13.5 10h4M4.8 4.8l2.8 2.8M12.4 12.4l2.8 2.8M15.2 4.8l-2.8 2.8M7.6 12.4l-2.8 2.8"
        stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
      <circle cx="10" cy="10" r="1.5" fill="currentColor" />
    </svg>
  )
}

/** Swaying corner firecracker string rendered during Spring Festival. */
function FirecrackerString(): ReactNode {
  return (
    <div className="rl-holiday-firecrackers" aria-hidden="true">
      <svg width="54" height="148" viewBox="0 0 54 148" fill="none">
        <path d="M27 0v18" stroke="#e2a93b" strokeWidth="2" />
        <rect x="20" y="16" width="14" height="14" rx="3" fill="#c92a22" stroke="#f4c753" strokeWidth="1.4" />
        <path d="M27 20v6M24 23h6" stroke="#f4c753" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M27 30v96" stroke="#e2a93b" strokeWidth="1.8" strokeDasharray="3 2" />
        {[38, 52, 66, 80, 94, 108].map((y, index) => {
          const left = index % 2 === 0
          return (
            <g key={y} transform={`translate(${left ? 13 : 27}, ${y}) rotate(${left ? -22 : 22} 7 4)`}>
              <rect width="14" height="7" rx="2.2" fill={index % 3 === 0 ? '#d93829' : '#c4241c'} />
              <rect x="2" y="0" width="1.6" height="7" fill="#f4c753" />
              <rect x="10.4" y="0" width="1.6" height="7" fill="#f4c753" />
            </g>
          )
        })}
        <g className="rl-holiday-spark">
          <circle cx="27" cy="132" r="4" fill="#ffe27a" />
          <path d="M27 123v4M27 137v4M18 132h4M32 132h4M20.5 125.5l2.5 2.5M31 136l2.5 2.5M33.5 125.5L31 128M23 136l-2.5 2.5"
            stroke="#ff9f43" strokeWidth="1.5" strokeLinecap="round" />
        </g>
      </svg>
    </div>
  )
}

interface Snowflake {
  x: number
  y: number
  radius: number
  speedY: number
  drift: number
  phase: number
  crystal: boolean
  alpha: number
}

interface SantaHatParticle {
  x: number
  y: number
  size: number
  speedY: number
  swayAmp: number
  swayFreq: number
  phase: number
  rotation: number
  spin: number
}

interface Rocket {
  x: number
  y: number
  vx: number
  vy: number
  targetY: number
  hue: string
}

interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  color: string
  size: number
  confetti: boolean
  rotation: number
  spin: number
}

const DEFAULT_FIREWORK_PALETTE: readonly string[] = ['#ff5e57', '#ffbe76', '#ffeaa7']

const FIREWORK_PALETTES: readonly (readonly string[])[] = [
  DEFAULT_FIREWORK_PALETTE,
  ['#f9ca24', '#f0932b', '#fff5cc'],
  ['#eb4d4b', '#ff7979', '#f6e58d'],
  ['#f3a683', '#f7d794', '#ea8685'],
]

function drawCrystal(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath()
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r)
  }
  ctx.stroke()
}

function drawSantaHat(ctx: CanvasRenderingContext2D, hat: SantaHatParticle): void {
  ctx.save()
  ctx.translate(hat.x, hat.y)
  ctx.rotate(hat.rotation)
  const s = hat.size
  // Red cap
  ctx.fillStyle = '#d63e34'
  ctx.beginPath()
  ctx.moveTo(-s * 0.55, s * 0.28)
  ctx.quadraticCurveTo(-s * 0.15, -s * 0.65, s * 0.58, -s * 0.25)
  ctx.quadraticCurveTo(s * 0.22, -s * 0.08, s * 0.45, s * 0.28)
  ctx.closePath()
  ctx.fill()
  // White fluffy brim
  ctx.fillStyle = '#faf8f5'
  ctx.strokeStyle = 'rgba(34,34,34,0.14)'
  ctx.lineWidth = 0.8
  ctx.beginPath()
  ctx.roundRect(-s * 0.62, s * 0.16, s * 1.18, s * 0.28, s * 0.14)
  ctx.fill()
  ctx.stroke()
  // Pom-pom
  ctx.beginPath()
  ctx.arc(s * 0.62, -s * 0.22, s * 0.18, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}

function makeSnowflake(width: number, height: number, scatterY: boolean): Snowflake {
  const crystal = Math.random() < 0.2
  return {
    x: Math.random() * width,
    y: scatterY ? Math.random() * height : -12 - Math.random() * 40,
    radius: crystal ? 3.2 + Math.random() * 2.4 : 1.3 + Math.random() * 2.1,
    speedY: 18 + Math.random() * 34,
    drift: 8 + Math.random() * 18,
    phase: Math.random() * Math.PI * 2,
    crystal,
    alpha: 0.45 + Math.random() * 0.45,
  }
}

function makeSantaHat(width: number, height: number, scatterY: boolean): SantaHatParticle {
  return {
    x: Math.random() * width,
    y: scatterY ? Math.random() * height : -28 - Math.random() * 90,
    size: 14 + Math.random() * 8,
    speedY: 22 + Math.random() * 24,
    swayAmp: 18 + Math.random() * 24,
    swayFreq: 0.7 + Math.random() * 0.7,
    phase: Math.random() * Math.PI * 2,
    rotation: (Math.random() - 0.5) * 0.5,
    spin: (Math.random() - 0.5) * 0.55,
  }
}

/**
 * Full-viewport non-interactive canvas for Christmas snow/Santa hats and Spring
 * Festival fireworks/firecrackers.
 * @param props - active theme and external burst trigger counter.
 * @returns canvas element, or `null` when idle.
 */
function HolidayCanvas({ theme, burst }: { readonly theme: HolidayTheme; readonly burst: number }): ReactNode {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const triggerRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (burst > 0) triggerRef.current?.()
  }, [burst])

  useEffect(() => {
    if (theme === 'none') return
    if (typeof window === 'undefined') return
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const canvas = canvasRef.current
    if (canvas === null) return
    const ctx = canvas.getContext('2d')
    if (ctx === null) return

    let width = window.innerWidth
    let height = window.innerHeight
    const resize = (): void => {
      width = window.innerWidth
      height = window.innerHeight
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.max(1, Math.floor(width * dpr))
      canvas.height = Math.max(1, Math.floor(height * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    // Christmas state
    const flakeCount = Math.min(64, Math.max(28, Math.floor(width / 24)))
    const flakes: Snowflake[] = theme === 'christmas'
      ? Array.from({ length: flakeCount }, () => makeSnowflake(width, height, true))
      : []
    const hats: SantaHatParticle[] = theme === 'christmas'
      ? Array.from({ length: 4 }, () => makeSantaHat(width, height, true))
      : []

    // Spring Festival state
    const rockets: Rocket[] = []
    const sparks: Spark[] = []
    let nextRocketIn = 0.7
    let nextCrackleIn = 1.6

    const launchRocket = (xRatio?: number): void => {
      const palette = FIREWORK_PALETTES[Math.floor(Math.random() * FIREWORK_PALETTES.length)] ?? DEFAULT_FIREWORK_PALETTE
      const x = xRatio === undefined ? width * (0.15 + Math.random() * 0.7) : width * xRatio
      rockets.push({
        x,
        y: height + 10,
        vx: (Math.random() - 0.5) * 42,
        vy: -(320 + Math.random() * 140),
        targetY: height * (0.16 + Math.random() * 0.28),
        hue: palette[0] ?? '#ff5e57',
      })
    }

    const explode = (x: number, y: number): void => {
      const palette = FIREWORK_PALETTES[Math.floor(Math.random() * FIREWORK_PALETTES.length)] ?? DEFAULT_FIREWORK_PALETTE
      const count = 34
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.14
        const speed = 55 + Math.random() * 115
        sparks.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 0,
          maxLife: 1.05 + Math.random() * 0.65,
          color: palette[i % palette.length] ?? '#ffbe76',
          size: 1.6 + Math.random() * 1.6,
          confetti: false,
          rotation: 0,
          spin: 0,
        })
      }
    }

    const popFirecracker = (): void => {
      const originX = width - 46
      const originY = 178
      for (let i = 0; i < 14; i++) {
        const angle = Math.random() * Math.PI * 2
        const speed = 40 + Math.random() * 95
        const confetti = i % 3 === 0
        sparks.push({
          x: originX + (Math.random() - 0.5) * 14,
          y: originY + (Math.random() - 0.5) * 14,
          vx: Math.cos(angle) * speed - 18,
          vy: Math.sin(angle) * speed - 20,
          life: 0,
          maxLife: confetti ? 1.8 + Math.random() * 0.8 : 0.45 + Math.random() * 0.35,
          color: confetti ? '#d93829' : (i % 2 === 0 ? '#ffe27a' : '#ff9f43'),
          size: confetti ? 4.2 : 1.8,
          confetti,
          rotation: Math.random() * Math.PI * 2,
          spin: (Math.random() - 0.5) * 6,
        })
      }
    }

    triggerRef.current = () => {
      if (theme === 'christmas') {
        for (let i = 0; i < 6; i++) hats.push(makeSantaHat(width, height, false))
        if (hats.length > 18) hats.splice(0, hats.length - 18)
      } else {
        launchRocket(0.26)
        launchRocket(0.52)
        launchRocket(0.76)
        popFirecracker()
      }
    }

    let rafId = 0
    let lastTime = performance.now()
    let elapsed = 0

    const step = (now: number): void => {
      rafId = requestAnimationFrame(step)
      if (document.hidden) {
        lastTime = now
        return
      }
      const dt = Math.min(0.05, (now - lastTime) / 1000)
      lastTime = now
      elapsed += dt
      ctx.clearRect(0, 0, width, height)

      if (theme === 'christmas') {
        const dark = document.body.hasAttribute('data-ds-dark-theme')
        const snowColor = dark ? '255, 255, 255' : '125, 148, 172'
        ctx.lineWidth = 1.1
        for (const flake of flakes) {
          flake.y += flake.speedY * dt
          flake.x += Math.sin(elapsed * 0.8 + flake.phase) * flake.drift * dt
          if (flake.y > height + 12) Object.assign(flake, makeSnowflake(width, height, false))
          if (flake.x < -12) flake.x = width + 12
          if (flake.x > width + 12) flake.x = -12
          ctx.fillStyle = `rgba(${snowColor}, ${flake.alpha * (dark ? 0.9 : 0.65)})`
          ctx.strokeStyle = `rgba(${snowColor}, ${flake.alpha * (dark ? 0.85 : 0.6)})`
          if (flake.crystal) {
            drawCrystal(ctx, flake.x, flake.y, flake.radius)
          } else {
            ctx.beginPath()
            ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2)
            ctx.fill()
          }
        }
        for (let i = hats.length - 1; i >= 0; i--) {
          const hat = hats[i]
          if (hat === undefined) continue
          hat.y += hat.speedY * dt
          hat.x += Math.sin(elapsed * hat.swayFreq + hat.phase) * hat.swayAmp * dt
          hat.rotation += hat.spin * dt
          if (hat.y > height + 36) {
            if (hats.length > 4) hats.splice(i, 1)
            else hats[i] = makeSantaHat(width, height, false)
            continue
          }
          drawSantaHat(ctx, hat)
        }
        return
      }

      // Spring Festival: fireworks + firecracker sparks & red paper confetti
      nextRocketIn -= dt
      if (nextRocketIn <= 0) {
        launchRocket()
        nextRocketIn = 2.2 + Math.random() * 1.8
      }
      nextCrackleIn -= dt
      if (nextCrackleIn <= 0) {
        popFirecracker()
        nextCrackleIn = 2.4 + Math.random() * 2.2
      }
      for (let i = rockets.length - 1; i >= 0; i--) {
        const rocket = rockets[i]
        if (rocket === undefined) continue
        rocket.x += rocket.vx * dt
        rocket.y += rocket.vy * dt
        rocket.vy += 120 * dt
        ctx.strokeStyle = 'rgba(249, 202, 36, 0.75)'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.moveTo(rocket.x, rocket.y)
        ctx.lineTo(rocket.x - rocket.vx * 0.04, rocket.y - rocket.vy * 0.04)
        ctx.stroke()
        if (rocket.y <= rocket.targetY || rocket.vy >= -20) {
          explode(rocket.x, rocket.y)
          rockets.splice(i, 1)
        }
      }
      for (let i = sparks.length - 1; i >= 0; i--) {
        const spark = sparks[i]
        if (spark === undefined) continue
        spark.life += dt
        if (spark.life >= spark.maxLife) {
          sparks.splice(i, 1)
          continue
        }
        const drag = spark.confetti ? 0.96 : 0.985
        spark.vx *= drag
        spark.vy = spark.vy * drag + (spark.confetti ? 55 : 95) * dt
        spark.x += spark.vx * dt
        spark.y += spark.vy * dt
        spark.rotation += spark.spin * dt
        const fade = 1 - spark.life / spark.maxLife
        ctx.save()
        ctx.globalAlpha = fade * (spark.confetti ? 0.9 : 0.95)
        ctx.fillStyle = spark.color
        if (spark.confetti) {
          ctx.translate(spark.x, spark.y)
          ctx.rotate(spark.rotation)
          ctx.fillRect(-spark.size * 0.6, -spark.size * 0.35, spark.size * 1.2, spark.size * 0.7)
        } else {
          ctx.beginPath()
          ctx.arc(spark.x, spark.y, spark.size * (0.5 + 0.5 * fade), 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      }
    }

    rafId = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
      triggerRef.current = null
    }
  }, [theme])

  if (theme === 'none') return null
  return <canvas ref={canvasRef} className="rl-holiday-canvas" aria-hidden="true" />
}

/** State and actions for the holiday decoration toggle. */
export interface HolidayController {
  readonly mode: HolidayMode
  readonly detected: HolidayTheme
  readonly active: HolidayTheme
  readonly burst: number
  readonly cycleMode: () => void
  readonly triggerBurst: () => void
}

/**
 * Manage the persisted holiday mode, calendar auto-detection, and manual burst counter.
 * @returns holiday state and actions.
 */
export function useHolidayState(): HolidayController {
  const [mode, setMode] = useState<HolidayMode>(() => (typeof window === 'undefined' ? 'auto' : readStoredMode()))
  const [burst, setBurst] = useState(0)
  const detected = detectHoliday()
  const active = resolveHoliday(mode)

  const cycleMode = useCallback(() => {
    setMode((current) => {
      const next = nextHolidayMode(current, detectHoliday())
      writeStoredMode(next)
      return next
    })
  }, [])

  const triggerBurst = useCallback(() => {
    setBurst(value => value + 1)
  }, [])

  return { mode, detected, active, burst, cycleMode, triggerBurst }
}

/**
 * Full-viewport non-interactive holiday stage (snow, Santa hats, fireworks, and firecracker string).
 * @param props - active holiday theme and burst trigger counter.
 * @returns overlay stage element.
 */
export function HolidayStage({ theme, burst }: { readonly theme: HolidayTheme; readonly burst: number }): ReactNode {
  return (
    <div className="rl-holiday-layer" data-holiday-theme={theme}>
      <HolidayCanvas theme={theme} burst={burst} />
      {theme === 'spring-festival' && <FirecrackerString />}
    </div>
  )
}

/**
 * Shell overlay occupant rendering Foliome seasonal decorations and a compact
 * corner control pill to switch between Christmas, Spring Festival, Off, and Auto.
 * @param props - slot locale share.
 * @returns overlay stage and corner control.
 */
export function HolidayOverlay({ t }: HolidayOverlayProps): ReactNode {
  const { mode, detected, active, burst, cycleMode, triggerBurst } = useHolidayState()

  const label = active === 'christmas'
    ? t('holiday.christmas')
    : active === 'spring-festival'
      ? t('holiday.springFestival')
      : t('holiday.off')

  const switchHint = active === 'christmas'
    ? t('holiday.switchToSpring')
    : active === 'spring-festival'
      ? t('holiday.switchToOff')
      : t('holiday.switchToChristmas')

  const burstLabel = active === 'christmas' ? t('holiday.dropHats') : t('holiday.launchFireworks')

  return (
    <div className="rl-holiday-layer" data-holiday-theme={active}>
      <HolidayCanvas theme={active} burst={burst} />
      {active === 'spring-festival' && <FirecrackerString />}
      <div className="rl-holiday-pill">
        <button
          type="button"
          className="rl-holiday-btn"
          onClick={cycleMode}
          title={switchHint}
          aria-label={switchHint}
        >
          <span className="rl-holiday-icon">
            {active === 'christmas'
              ? <ReindeerIcon />
              : active === 'spring-festival'
                ? <FirecrackerIcon />
                : <SparkIcon />}
          </span>
          <span>{label}</span>
          {mode === 'auto' && detected !== 'none' && <span className="rl-holiday-dot" aria-hidden="true" />}
        </button>
        {active !== 'none' && (
          <button
            type="button"
            className="rl-holiday-burst"
            onClick={triggerBurst}
            title={burstLabel}
            aria-label={burstLabel}
          >
            {active === 'christmas' ? <SantaHatIcon /> : <SparkIcon />}
          </button>
        )}
      </div>
    </div>
  )
}
