export const GHIBLI_STYLE_PROMPT_PREFIX =
  'Generate a highly detailed static image illustration. Whimsical hand-drawn Japanese animation aesthetic, soft watercolor textures, rich environmental details, painted background, nostalgic atmosphere, high-quality anime cel.';

export const DEFAULT_MASTER_REFERENCE_TIMEOUT_MS = 180000;
export const DEFAULT_IMAGE_TIMEOUT_MS = 180000;
// A video render usually finishes detection within a couple of minutes, but
// the poster/thumbnail-vs-real-video retry loop in generateVideoFromImage
// needs headroom *after* the first detection too (confirmed live: one video
// render alone used the full 600s before the poster-not-video distinction
// was even made, leaving zero time to wait for the real file). 1200s gives
// that retry room without the earlier (wrong-premise) 3-hour overcorrection.
export const DEFAULT_VIDEO_TIMEOUT_MS = 1200000;
// How far a generated clip's duration may fall from the scene's target before
// it's rejected. The new Flow video model ("Omni") has no fixed-length control
// like Veo's 10s button — duration is only a hint in the prompt — so this is
// deliberately generous.
export const DEFAULT_VIDEO_DURATION_TOLERANCE_S = 6;
// Google merged ImageFX into the unified "Flow" tool. The old
// /fx/tools/image-fx path now 302s to /fx/tools/flow?from=imagefx and pops a
// one-time "Welcome to Flow" migration dialog — hit the canonical URL directly.
export const DEFAULT_FLOW_URL = 'https://labs.google/fx/tools/flow';
export const DEFAULT_VIDEO_DURATION_SECONDS = 10;

// ---------------------------------------------------------------------------
// Video model. The E2E-validated production model is 'omni-1.1-flash' (~10s
// clips). The 'veo-3.1-*' entries are wired but unvalidated — only the label
// mapping and one settings-panel click differ, so future experiments don't
// need code changes beyond `story.config.videoModel`.
// ---------------------------------------------------------------------------
export const DEFAULT_VIDEO_MODEL = 'omni-1.1-flash';

/** Model id -> the exact option label in Flow's "Video generation" model dropdown. */
export const VIDEO_MODEL_LABELS: Record<string, string> = {
  'omni-1.1-flash': 'Omni 1.1 Flash',
  'veo-3.1-lite': 'Veo 3.1 - Lite',
  'veo-3.1-fast': 'Veo 3.1 - Fast',
  'veo-3.1-quality': 'Veo 3.1 - Quality',
};

export const VIDEO_MODEL_IDS = Object.keys(VIDEO_MODEL_LABELS);

/** Resolve a model id (or an exact label) to its dropdown label. Throws on unknown. */
export function videoModelLabel(model: string): string {
  if (VIDEO_MODEL_LABELS[model]) return VIDEO_MODEL_LABELS[model];
  const byLabel = Object.values(VIDEO_MODEL_LABELS).find((l) => l.toLowerCase() === model.toLowerCase());
  if (byLabel) return byLabel;
  throw new Error(`Unknown video model "${model}". Known models: ${VIDEO_MODEL_IDS.join(', ')}.`);
}
