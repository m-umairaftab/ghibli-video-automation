import { z } from 'zod';
import { VIDEO_MODEL_IDS, DEFAULT_VIDEO_MODEL, ASPECT_RATIO_IDS, DEFAULT_ASPECT_RATIO } from './config.js';

export const CharacterAppearanceSchema = z.object({
  age: z.string(),
  gender: z.string(),
  face: z.string(),
  hair: z.string(),
  skinTone: z.string(),
  bodyType: z.string(),
  clothing: z.string(),
  accessories: z.array(z.string()).default([]),
});
export type CharacterAppearance = z.infer<typeof CharacterAppearanceSchema>;

export const CharacterSchema = z.object({
  id: z.string().min(1, 'Character ID cannot be empty'),
  name: z.string().min(1, 'Character name cannot be empty'),
  role: z.string().min(1, 'Character role cannot be empty'),
  appearance: CharacterAppearanceSchema,
  personality: z.array(z.string()).default([]),
  visualSignature: z.string().min(1, 'Visual signature required'),
  canonicalDescription: z.string().min(1, 'Canonical description required'),
  /**
   * The exact name of one of Flow's own built-in preset voices (e.g. "Kore",
   * "Gacrux" — browse them via the "+" asset picker's Voices tab). When set,
   * this gets ATTACHED as a reference to every scene where the character
   * speaks (FlowImageGenerator.attachVoiceReferences) — a real pinned
   * reference, the audio equivalent of a master reference image, not just a
   * hopeful text description. There is no way to attach a custom/cloned
   * voice sample; only these presets are selectable.
   */
  flowVoiceName: z.string().optional(),
  /**
   * Plain-English description of this character's voice (pitch, tone, pace,
   * age-appropriate timbre — e.g. "warm, soft-spoken elderly woman's voice,
   * slightly raspy, unhurried pace"). Included in every scene's video prompt
   * where this character has a dialogue line as a supplementary text cue —
   * the primary consistency lever is `flowVoiceName` when set; this is the
   * fallback (and always-included) description for when it isn't.
   */
  voiceDescription: z.string().optional(),
  /**
   * Exact macOS `say` voice name (e.g. "Samantha") for the LOCAL fallback
   * path (`story.config.compose.dialogue: "tts"`). Only relevant if a scene's
   * dialogue was never voiced natively by Flow and needs a local dub instead.
   */
  ttsVoice: z.string().optional(),
  /**
   * Explicit, deliberate author acknowledgment that this character is
   * intentionally coded as a minor (e.g. a recurring family's own child) and
   * the standing minor-coding block in StoryCompiler.lint() —
   * MINOR_AGE_THRESHOLD / MINOR_CODED_WORDS, a hard error by default because
   * Flow has genuinely rejected a human-minor character before — should not
   * apply to THIS character. Downgrades those two checks from an error to a
   * warning for this character only; every other character in the story is
   * still checked normally. Only set this after real, specific evidence that
   * Flow accepts it for this case (see CLAUDE.md "Shared character library"
   * / the family characters) — never as a default way to write a child
   * character, and never to silently work around a real rejection.
   */
  allowMinorCharacter: z.boolean().optional(),
});
export type Character = z.infer<typeof CharacterSchema>;

export const LocationSchema = z.object({
  id: z.string().min(1, 'Location ID cannot be empty'),
  name: z.string().min(1, 'Location name cannot be empty'),
  environment: z.string().min(1, 'Environment required'),
  architecture: z.string().min(1, 'Architecture required'),
  geography: z.string().min(1, 'Geography required'),
  weather: z.string().min(1, 'Weather required'),
  lighting: z.string().min(1, 'Lighting required'),
  colorPalette: z.string().min(1, 'Color palette required'),
  visualSignature: z.string().min(1, 'Visual signature required'),
  canonicalDescription: z.string().min(1, 'Canonical description required'),
});
export type Location = z.infer<typeof LocationSchema>;

export const CameraSchema = z.object({
  shotType: z.string().min(1, 'Shot type required'),
  movement: z.string().min(1, 'Movement required'),
  angle: z.string().min(1, 'Angle required'),
  position: z.string().optional(),
});
export type Camera = z.infer<typeof CameraSchema>;

export const DialogueSchema = z.object({
  characterId: z.string().min(1, 'Character ID for dialogue required'),
  text: z.string().min(1, 'Dialogue text required'),
  timestampOffsetSeconds: z.number().nonnegative().default(1.5),
  /**
   * Per-LINE delivery direction — how THIS line is said, not the character's
   * baseline identity (that's Character.voiceDescription, which stays fixed).
   * e.g. "angry, sharp, raised voice, clipped words" or "whispered gently,
   * on the verge of tears" or "warm and amused, a soft laugh in her voice".
   * The same character legitimately delivers different lines differently
   * scene to scene, so this is authored fresh per line.
   */
  tone: z.string().optional(),
});
export type Dialogue = z.infer<typeof DialogueSchema>;

/**
 * One-off audio layered into a single scene at compose time — a sound
 * effect or a scene-specific music cue, as opposed to the one continuous
 * `story.config.compose.music` bed under the whole film. See
 * `Scene.sfx`'s own doc comment for the full explanation.
 */
export const SceneSfxSchema = z.object({
  path: z.string().min(1, 'sfx path required'),
  timestampOffsetSeconds: z.number().nonnegative().default(0),
  gainDb: z.number().min(-30).max(12).default(0),
});
export type SceneSfx = z.infer<typeof SceneSfxSchema>;

/**
 * The scene-to-scene continuity chain. `previousSceneEnding` is omitted for the
 * first scene; `nextSceneTransition` is omitted for the last. Everything else
 * must be authored so a scene never reads as an isolated, disconnected shot.
 */
export const SceneTransitionSchema = z.object({
  previousSceneEnding: z.string().optional(),
  currentSceneOpening: z.string().min(1, 'Scene opening action required'),
  currentSceneAction: z.string().min(1, 'Scene main action required'),
  currentSceneEnding: z.string().min(1, 'Scene ending action required'),
  nextSceneTransition: z.string().optional(),
});
export type SceneTransition = z.infer<typeof SceneTransitionSchema>;

export const SceneContinuitySchema = z.object({
  timeOfDay: z.string().default('day'),
  weather: z.string().default('clear'),
  activeProps: z.array(z.string()).default([]),
  characterState: z.string().default('calm'),
  clothingState: z.string().optional(),
  lightingConditions: z.string().optional(),
});
export type SceneContinuity = z.infer<typeof SceneContinuitySchema>;

export const SceneCompositionSchema = z.object({
  foreground: z.string().optional(),
  midground: z.string().optional(),
  background: z.string().optional(),
});
export type SceneComposition = z.infer<typeof SceneCompositionSchema>;

/**
 * Authored scene content. Deliberately excludes anything derived: no baked
 * imagePrompt/videoPrompt and no baked reference file paths. Those are
 * compiled fresh from this data plus the current pipeline-state.json on every
 * run (see src/story/compiler.ts) so a reference regeneration or a story edit
 * is never working from a stale snapshot.
 */
export const SceneSchema = z.object({
  sceneNumber: z.number().int().positive('Scene number must be >= 1'),
  durationSeconds: z.number().positive('Duration must be positive'),
  locationId: z.string().min(1, 'Location ID required'),
  characterIds: z.array(z.string()).default([]),
  narrativePurpose: z.string().min(1, 'Narrative purpose required'),
  phase: z.string().min(1, 'Phase required'),
  visualDescription: z.string().min(1, 'Visual description required'),
  camera: CameraSchema,
  composition: SceneCompositionSchema.optional(),
  transition: SceneTransitionSchema,
  continuity: SceneContinuitySchema,
  negativeConstraints: z.array(z.string()).default([]),
  /**
   * Positive counterpart to negativeConstraints — explicit beats that MUST
   * be visible in the frame (e.g. "the door is fully closed when Yuki
   * knocks", "Yuki's body faces the doorway, not the valley"). Optional:
   * most scenes convey this fine through visualDescription/motionPrompt
   * prose; reach for this when a specific physical/spatial detail is easy
   * for the model to get backwards and worth stating as its own explicit
   * line rather than folding into a paragraph. Compiled into a `[MUST
   * HAPPEN]` block symmetric with `[NEGATIVE CONTINUITY CONSTRAINTS]`.
   */
  mustHappen: z.array(z.string()).default([]),
  motionPrompt: z.string().min(1, 'Motion prompt required'),
  /**
   * Ordered list of who-says-what in this scene — supports several characters
   * speaking in one shot (e.g. a 3-4-character conversation). Each line is
   * voiced natively by Flow at video-generation time (compileVideoPrompt
   * builds an explicit [DIALOGUE] block from this array so the model animates
   * real speech/mouth movement instead of a silent, dubbed-over clip); the
   * local macOS-`say` compose path (`compose.dialogue: "tts"`) is only a
   * fallback for a line Flow didn't voice.
   */
  dialogue: z.array(DialogueSchema).default([]),
  asmr: z.array(z.string()).default([]),
  isAerial: z.boolean().default(false),
  /**
   * Optional one-off audio layered into just THIS scene during compose — a
   * sound effect (a door creak, a phone ring) or a scene-specific music cue
   * (a comedic sting, a dramatic swell), as opposed to `story.config.compose.music`,
   * which is one continuous bed under the whole film. Each entry is a real
   * audio file the author supplies (`path`, relative to the project dir) —
   * never synthesised, unlike `dialogue`. Mixed in at `timestampOffsetSeconds`
   * into that scene's clip, same mechanism as the local dialogue TTS fallback
   * (delay + gain + amix). A missing file is a compose blocker, same as a
   * missing `compose.music.path`.
   */
  sfx: z.array(SceneSfxSchema).default([]),
});
export type Scene = z.infer<typeof SceneSchema>;

/**
 * Final-video composition settings. Consumed only by `pnpm ghibli compose`,
 * which is 100% local FFmpeg — no browser, no Flow, no generation credits. Every
 * field has a default, and the whole block defaults to `{}`, so an older
 * story.json with no `compose` key still validates and composes with sensible
 * values. None of this feeds `hashObject` / scene hashing, so changing it never
 * marks a generated scene or reference STALE — only the final film is rebuilt
 * (tracked separately via pipeline-state.json `final.compositionHash`).
 */
export const ComposeConfigSchema = z.object({
    /**
     * - `joined` (default): every scene is crossfaded/cut together into one
     *   `final/film.mp4` — the original behavior, for a project that's one
     *   continuous film.
     * - `per-scene`: each scene composes independently to its own
     *   `final/scene-<NN>.mp4` — no join/crossfade between scenes at all
     *   (`transition`/`transitionSeconds` below are ignored in this mode).
     *   For an anthology-style project where every scene is its own
     *   standalone output (e.g. a recurring "daily joke" project where a new
     *   scene is appended over time and must never re-touch an
     *   already-posted earlier one).
     */
    mode: z.enum(['joined', 'per-scene']).default('joined'),
    /**
     * How one scene hands off to the next. Only meaningful in `mode: 'joined'`.
     * - `crossfade`: overlapping dissolve (default; suits the meditative pacing)
     * - `dip-to-black`: brief dip through black between scenes
     * - `cut`: hard cut, no overlap
     */
    transition: z.enum(['crossfade', 'dip-to-black', 'cut']).default('crossfade'),
    /** Overlap / dip length in seconds (ignored for `cut`). */
    transitionSeconds: z.number().nonnegative().max(3).default(0.5),
    /** Fade up from black at the very start of the film. 0 disables. */
    fadeInSeconds: z.number().nonnegative().max(10).default(1),
    /** Fade down to black at the very end of the film. 0 disables. */
    fadeOutSeconds: z.number().nonnegative().max(10).default(1.5),
    /**
     * EBU R128 loudness-normalise each scene's audio before joining, so the
     * per-scene ambient beds (which Flow's Omni model bakes in at inconsistent,
     * quiet levels) sit at one consistent level across the film.
     */
    audioNormalize: z.boolean().default(true),
    /** Integrated-loudness target in LUFS when `audioNormalize` is on. */
    audioTargetLufs: z.number().min(-30).max(-8).default(-16),
    /**
     * Two-pass `loudnorm`: measure each clip first, then correct linearly.
     * More accurate + predictable than the single-pass dynamic mode; costs one
     * fast analysis pass per scene. Ignored when `audioNormalize` is false.
     */
    audioTwoPass: z.boolean().default(true),
    /**
     * Optional background music bed. `path` is relative to the project dir; use
     * a track you have the right to use (e.g. CC0). Mixed under the scene audio
     * at `gainDb`, `duck`ed beneath it via sidechain compression when louder
     * moments hit, with a `fadeSeconds` musical fade at each end.
     */
    music: z
      .object({
        path: z.string().min(1),
        gainDb: z.number().min(-60).max(0).default(-22),
        duck: z.boolean().default(true),
        fadeSeconds: z.number().nonnegative().max(15).default(2),
      })
      .optional(),
    /**
     * Scene dialogue handling.
     * - `off`: `dialogue.text` is not voiced (default)
     * - `tts`: synthesise it locally with macOS `say` (no paid API) and mix it
     *   into that scene at `dialogue.timestampOffsetSeconds`
     */
    dialogue: z.enum(['off', 'tts']).default('off'),
    /** macOS `say` voice for `dialogue: tts` (e.g. "Samantha"). Omit for the system default. */
    dialogueVoice: z.string().optional(),
    /** Gain applied to synthesised dialogue before it is mixed into the scene. */
    dialogueGainDb: z.number().min(-30).max(12).default(2),
    /**
     * Optional colour-grade pass applied uniformly to every scene so
     * independently-generated keyframes read as one film.
     * - `none`: leave each scene as generated (default)
     * - `ghibli-warm`: gentle contrast + warmth + saturation lift
     */
    grade: z.enum(['none', 'ghibli-warm']).default('none'),
    /**
     * Film-grain strength (FFmpeg `noise` filter, 0-40). 0 disables (default).
     * A low value (~6-10) hides compression banding and adds a hand-drawn feel.
     */
    grain: z.number().min(0).max(40).default(0),
    /**
     * Output frame size.
     * - `native`: match the first scene clip (default)
     * - `720p` / `1080p`: scale-and-pad every scene to that box
     */
    outputResolution: z.enum(['native', '720p', '1080p']).default('native'),
});
export type ComposeConfig = z.infer<typeof ComposeConfigSchema>;

/** Every compose setting at its default — used when a story.json omits `compose`. */
export const DEFAULT_COMPOSE_CONFIG: ComposeConfig = ComposeConfigSchema.parse({});

export const StoryConfigSchema = z.object({
  fps: z.number().int().positive().default(24),
  /**
   * Which Flow video model to drive. Per-project so a story can opt into a
   * heavier model for a final pass. Validated here so `validate` fails fast on
   * a typo rather than at generation time.
   */
  videoModel: z
    .string()
    .default(DEFAULT_VIDEO_MODEL)
    .refine((m) => VIDEO_MODEL_IDS.includes(m), {
      message: `videoModel must be one of: ${VIDEO_MODEL_IDS.join(', ')}`,
    }),
  /**
   * Output frame shape for every generated image/video in this project.
   * `9:16` (vertical, default) targets YouTube Shorts/Reels; `16:9`
   * (horizontal) is the opt-in traditional widescreen cut. Per-project, like
   * `videoModel` — set once at the top of story.json and reused on every
   * `references`/`scenes`/`run`. Selecting this ratio inside Flow's own UI
   * was confirmed live 2026-09-07 (see CLAUDE.md "Aspect ratio
   * (vertical/horizontal output)").
   */
  aspectRatio: z
    .string()
    .default(DEFAULT_ASPECT_RATIO)
    .refine((r) => ASPECT_RATIO_IDS.includes(r), {
      message: `aspectRatio must be one of: ${ASPECT_RATIO_IDS.join(', ')}`,
    }),
  /**
   * Final-video assembly settings. Optional: a story.json with no `compose`
   * key composes with every default (see DEFAULT_COMPOSE_CONFIG). Providing a
   * partial object is fine — zod fills the rest of the fields from their
   * defaults on parse.
   */
  compose: ComposeConfigSchema.optional(),
});
export type StoryConfig = z.infer<typeof StoryConfigSchema>;

export const StorySchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    theme: z.string().min(1),
    synopsis: z.string().min(1),
    config: StoryConfigSchema,
    characters: z.array(CharacterSchema).default([]),
    locations: z.array(LocationSchema).min(1, 'At least one location required'),
    scenes: z.array(SceneSchema).min(1, 'At least one scene required'),
    totalDurationSeconds: z.number().positive(),
    createdAt: z.string(),
  })
  .refine(
    (story) => {
      const ids = story.scenes.map((s) => s.sceneNumber).sort((a, b) => a - b);
      return ids.every((n, i) => n === i + 1);
    },
    { message: 'Scene numbers must be sequential starting at 1 with no gaps or duplicates', path: ['scenes'] }
  );
export type Story = z.infer<typeof StorySchema>;
