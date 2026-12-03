/** `sagent guidance` arguments for a guidance change, and the guidance and patterns `sagent guidance show --json` reports. */

import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { GuidanceChange, GuidancePattern, GuidanceResult, GuidanceScope, StandingGuidance } from '../types.ts'

/** sagent keeps at most 20 active entries; the card lists every entry it reports, retired ones included, up to this many. */
const MAX_ENTRIES = 50
/** Patterns sagent proposes at one time are few; the card lists at most this many. */
const MAX_PATTERNS = 20
const MAX_EXAMPLES = 3
const MAX_TEXT = 1000
const MAX_EXAMPLE = 300

/**
 * The `sagent guidance` arguments, after the global options and without `--json`, that make `change`.
 * @param change - the user's change.
 * @returns `add`, `dismiss`, or `retire` with its options.
 */
export function guidanceArgs(change: GuidanceChange): string[] {
  switch (change.action) {
    case 'adopt':
      return [
        'guidance', 'add',
        ...(change.patternId === undefined ? [] : ['--pattern', change.patternId]),
        ...(change.text === undefined ? [] : ['--text', change.text]),
        ...(change.scope === undefined ? [] : ['--scope', change.scope]),
      ]
    case 'dismiss':
      return ['guidance', 'dismiss', change.patternId]
    case 'retire':
      return ['guidance', 'retire', change.guidanceId]
    default:
      return assertNever(change, 'guidance change')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown, limit: number): string | undefined {
  return typeof value === 'string' && value !== '' ? value.slice(0, limit) : undefined
}

function scopeOf(value: unknown): GuidanceScope | undefined {
  return value === 'all' || value === 'campaign' || value === 'research' ? value : undefined
}

function idList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, MAX_ENTRIES) : []
}

/** One example as text: a statement, a rewrite (`from → to`), or an excluded run (`run: reason`). */
function exampleText(value: unknown): string | undefined {
  if (typeof value === 'string') return text(value, MAX_EXAMPLE)
  if (!isRecord(value)) return undefined
  if (typeof value['to'] === 'string') return text(`${typeof value['from'] === 'string' ? value['from'] : ''} → ${value['to']}`, MAX_EXAMPLE)
  if (typeof value['run_id'] === 'string') return text(`${value['run_id']}: ${typeof value['reason'] === 'string' ? value['reason'] : ''}`, MAX_EXAMPLE)
  return undefined
}

function entryOf(value: unknown): StandingGuidance | undefined {
  if (!isRecord(value)) return undefined
  const guidanceId = text(value['guidance_id'], MAX_TEXT)
  const body = text(value['text'], MAX_TEXT)
  const scope = scopeOf(value['scope'])
  if (guidanceId === undefined || body === undefined || scope === undefined) return undefined
  const entry: StandingGuidance = { guidanceId, text: body, scope, fromReviews: idList(value['from_reviews']) }
  const patternId = text(value['pattern_id'], MAX_TEXT)
  const adoptedAt = text(value['adopted_at'], MAX_TEXT)
  const retiredAt = text(value['retired_at'], MAX_TEXT)
  // The result crosses the wire as lossless JSON, so absent fields are left out rather than `undefined`.
  return {
    ...entry,
    ...(patternId === undefined ? {} : { patternId }),
    ...(adoptedAt === undefined ? {} : { adoptedAt }),
    ...(retiredAt === undefined ? {} : { retiredAt }),
  }
}

function patternOf(value: unknown): GuidancePattern | undefined {
  if (!isRecord(value)) return undefined
  const patternId = text(value['pattern_id'], MAX_TEXT)
  const body = text(value['text'], MAX_TEXT)
  const scope = scopeOf(value['scope'])
  if (patternId === undefined || body === undefined || scope === undefined) return undefined
  const examples = (Array.isArray(value['examples']) ? value['examples'] : []).map(exampleText).filter((item): item is string => item !== undefined)
  return {
    patternId,
    scope,
    text: body,
    summary: text(value['summary'], MAX_TEXT) ?? '',
    count: typeof value['count'] === 'number' && Number.isFinite(value['count']) ? value['count'] : 0,
    reviews: idList(value['reviews']),
    examples: examples.slice(0, MAX_EXAMPLES),
  }
}

/**
 * The guidance and proposed patterns `sagent guidance show --json` reported.
 * @param data - the envelope's data.
 * @returns the result, or undefined when the data lists neither.
 */
export function guidanceOf(data: unknown): GuidanceResult | undefined {
  if (!isRecord(data) || !Array.isArray(data['guidance']) || !Array.isArray(data['patterns'])) return undefined
  return {
    status: 'ok',
    guidance: data['guidance'].map(entryOf).filter((item): item is StandingGuidance => item !== undefined).slice(-MAX_ENTRIES),
    patterns: data['patterns'].map(patternOf).filter((item): item is GuidancePattern => item !== undefined).slice(0, MAX_PATTERNS),
  }
}
