/**
 * The review, autonomy, and guidance calls of the plugin's Remote, as the cards make them. Each call passes every declared
 * parameter: the gateway client refuses a call whose argument count differs from the Remote method's, and leaves an
 * `undefined` argument out of the request.
 */

import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult, TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
// Type-only: the generated `researchLoop` entry of TypertRemoteNamespaceMap.
import type {} from '@deepseek-ai/dsh-experimental-client-ui-research-loop/remote'
import type { AutonomyLevel, AutonomyResult, GuidanceChange, GuidanceResult } from '../types.ts'
import type { SessionReviewActions } from './review-parts.tsx'

/** The research loop Remote as the gateway client mounts it. */
export type ResearchLoopRemote = TypertRemoteNamespaceMap['researchLoop']

/** Remote calls for any Session; a failed or rejected call refuses as `unavailable` with the failure's message. */
export interface RemoteReviewCalls extends Pick<SessionReviewActions, 'decide' | 'ask'> {
  readonly autonomy: (sessionId: SessionId, level?: AutonomyLevel) => Promise<AutonomyResult>
  readonly guidance: (sessionId: SessionId, change: GuidanceChange | undefined) => Promise<GuidanceResult>
}

interface Unavailable {
  readonly status: 'refused'
  readonly reason: 'unavailable'
  readonly message: string
}

async function settle<T>(call: () => Promise<RemoteResult<T>>): Promise<T | Unavailable> {
  let result: RemoteResult<T>
  try {
    result = await call()
  } catch (error) {
    return { status: 'refused', reason: 'unavailable', message: error instanceof Error ? error.message : String(error) }
  }
  return result.ok ? result.value : { status: 'refused', reason: 'unavailable', message: result.error.message }
}

/**
 * Bind the cards' calls to the mounted Remote.
 * @param remote - the `researchLoop` namespace of the client's Remote service.
 * @returns the calls the cards and selectors make.
 */
export function remoteReviewCalls(remote: ResearchLoopRemote): RemoteReviewCalls {
  return {
    decide: (sessionId, reviewId, decision) => settle(() => remote.decideReview(sessionId, reviewId, decision)),
    ask: (sessionId, reviewId, question, draft) => settle(() => remote.askReview(sessionId, reviewId, question, draft)),
    autonomy: (sessionId, level) => settle(() => remote.autonomy(sessionId, level)),
    guidance: (sessionId, change) => settle(() => remote.guidance(sessionId, change)),
  }
}
