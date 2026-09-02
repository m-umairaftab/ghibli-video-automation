export const GHIBLI_STYLE_PROMPT_PREFIX =
  'Generate a highly detailed static image illustration. Whimsical hand-drawn Japanese animation aesthetic, soft watercolor textures, rich environmental details, painted background, nostalgic atmosphere, high-quality anime cel.';

export const DEFAULT_MASTER_REFERENCE_TIMEOUT_MS = 180000;
export const DEFAULT_IMAGE_TIMEOUT_MS = 180000;
export const DEFAULT_VIDEO_TIMEOUT_MS = 600000;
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
