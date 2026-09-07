// Renamed from GHIBLI_STYLE_PROMPT_PREFIX (2026-09-07): the project's
// generation output moved from a hand-drawn Ghibli-anime look to a
// photorealistic one (real human likeness, not illustrated, and — as of the
// same day's second revision — NOT a "3D-rendered CGI" look either; that
// first revision's "3D-rendered CGI... big-budget animated film" framing is
// exactly what produced the more cartoon-stylized, big-eyed results on the
// family's two children, which the user explicitly did not want). The
// project/repo name is unchanged, but this constant's OLD name would now
// describe the wrong style. See CLAUDE.md "Visual style — photorealistic
// (not Ghibli-anime, not CGI/3D-render)".
export const CHARACTER_STYLE_PROMPT_PREFIX =
  "Generate a highly detailed, photorealistic cinematic reference. Original fictional people and places only — never resembling any real person, celebrity, or influencer. Faces naturally attractive and expressive but grounded and believable, not extraordinarily perfect. Realistic human skin texture with subtle pores and natural facial asymmetry, realistic hands and believable anatomy, true-to-life proportions, soft natural cinematic lighting, warm and wholesome family-friendly tone. Avoid glossy AI beauty, plastic or porcelain skin, doll-like faces, exaggerated eyes, fashion-model styling, cinematic over-processing or airbrushing, studio fashion-shoot glamour, and — just as much as a 2D illustration or hand-drawn anime cel style — a CGI or 3D-render/animated-movie look.";

export const DEFAULT_MASTER_REFERENCE_TIMEOUT_MS = 180000;
export const DEFAULT_IMAGE_TIMEOUT_MS = 180000;
// A video render usually finishes detection within a couple of minutes, but
// the poster/thumbnail-vs-real-video retry loop in generateVideoFromImage
// needs headroom *after* the first detection too.
export const DEFAULT_VIDEO_TIMEOUT_MS = 600000;
// How far a generated clip's duration may fall from the scene's target before
// it's rejected. The new Flow video model ("Omni") has no fixed-length control
// like Veo's 10s button — duration is only a hint in the prompt — so this is
// deliberately generous.
export const DEFAULT_VIDEO_DURATION_TOLERANCE_S = 6;
// Google merged ImageFX into the unified "Flow" tool. The old
// /fx/tools/image-fx path now 302s to /fx/tools/flow?from=imagefx and pops a
// one-time "Welcome to Flow" migration dialog — hit the canonical URL directly.
export const DEFAULT_FLOW_URL = "https://labs.google/fx/tools/flow";
export const DEFAULT_VIDEO_DURATION_SECONDS = 10;

// ---------------------------------------------------------------------------
// Video model. The E2E-validated production model is 'omni-1.1-flash' (~10s
// clips). The 'veo-3.1-*' entries are wired but unvalidated — only the label
// mapping and one settings-panel click differ, so future experiments don't
// need code changes beyond `story.config.videoModel`.
// ---------------------------------------------------------------------------
export const DEFAULT_VIDEO_MODEL = "omni-1.1-flash";

/** Model id -> the exact option label in Flow's "Video generation" model dropdown. */
export const VIDEO_MODEL_LABELS: Record<string, string> = {
  "omni-1.1-flash": "Omni 1.1 Flash",
  "veo-3.1-lite": "Veo 3.1 - Lite",
  "veo-3.1-fast": "Veo 3.1 - Fast",
  "veo-3.1-quality": "Veo 3.1 - Quality",
};

export const VIDEO_MODEL_IDS = Object.keys(VIDEO_MODEL_LABELS);

/** Resolve a model id (or an exact label) to its dropdown label. Throws on unknown. */
export function videoModelLabel(model: string): string {
  if (VIDEO_MODEL_LABELS[model]) return VIDEO_MODEL_LABELS[model];
  const byLabel = Object.values(VIDEO_MODEL_LABELS).find(
    (l) => l.toLowerCase() === model.toLowerCase(),
  );
  if (byLabel) return byLabel;
  throw new Error(
    `Unknown video model "${model}". Known models: ${VIDEO_MODEL_IDS.join(", ")}.`,
  );
}

// ---------------------------------------------------------------------------
// Aspect ratio. Default is 9:16 (vertical) for YouTube Shorts; 16:9
// (horizontal) is the opt-in alternative for a traditional widescreen cut.
// CONFIRMED live 2026-09-07 against Flow's actual settings panel (see
// CLAUDE.md "Aspect ratio (vertical/horizontal output)" and
// FLOW_SELECTORS.settings) — the labels here are the exact ratio text Flow's
// own UI shows. FlowImageGenerator.configureAgent still degrades to a no-op
// (never throws) if the control isn't found on a future Flow UI change, same
// as the settings-button lookup.
// ---------------------------------------------------------------------------
export const DEFAULT_ASPECT_RATIO = "9:16";

/** Aspect ratio id -> the exact option label expected in Flow's aspect-ratio selector. */
export const ASPECT_RATIO_LABELS: Record<string, string> = {
  "9:16": "9:16",
  "16:9": "16:9",
};

export const ASPECT_RATIO_IDS = Object.keys(ASPECT_RATIO_LABELS);

/** Resolve an aspect ratio id (or an exact label) to its dropdown label. Throws on unknown. */
export function aspectRatioLabel(ratio: string): string {
  if (ASPECT_RATIO_LABELS[ratio]) return ASPECT_RATIO_LABELS[ratio];
  const byLabel = Object.values(ASPECT_RATIO_LABELS).find(
    (l) => l.toLowerCase() === ratio.toLowerCase(),
  );
  if (byLabel) return byLabel;
  throw new Error(
    `Unknown aspect ratio "${ratio}". Known aspect ratios: ${ASPECT_RATIO_IDS.join(", ")}.`,
  );
}
