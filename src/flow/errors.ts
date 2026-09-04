/**
 * Thrown when a Flow generation genuinely times out waiting for an asset —
 * Flow accepted the request and (per its own UI/chat text) may still be
 * rendering or queued server-side, but no playable result appeared within
 * our wait window. Distinct from a content-policy block, a billing paywall,
 * or a post-generation validation failure — those need the author's
 * attention before anything is retried, so they stay plain `Error`s that
 * stop a `scenes` run. A timeout is transient and scene-local (the next
 * scene's generation doesn't depend on this one's asset existing), so
 * `ScenePipelineRunner` treats it as a reason to move on to the next scene
 * instead of stopping the whole run — see scene-pipeline.ts's catch block.
 */
export class FlowGenerationTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlowGenerationTimeoutError';
  }
}
