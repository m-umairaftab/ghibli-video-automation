import { z } from 'zod';
import { VIDEO_MODEL_IDS, DEFAULT_VIDEO_MODEL } from './config.js';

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
});
export type Dialogue = z.infer<typeof DialogueSchema>;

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
  motionPrompt: z.string().min(1, 'Motion prompt required'),
  dialogue: DialogueSchema.optional(),
  asmr: z.array(z.string()).default([]),
  isAerial: z.boolean().default(false),
});
export type Scene = z.infer<typeof SceneSchema>;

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
