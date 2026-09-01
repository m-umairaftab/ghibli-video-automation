import { z } from 'zod';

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
});

export const DialogueSchema = z.object({
  characterId: z.string().min(1, 'Character ID for dialogue required'),
  text: z.string().min(1, 'Dialogue text required'),
  timestampOffsetSeconds: z.number().nonnegative().default(1.5),
});

export const ContinuitySchema = z.object({
  timeOfDay: z.string().default('day'),
  weather: z.string().default('clear'),
  activeProps: z.array(z.string()).default([]),
  characterState: z.string().default('calm'),
});

export const SceneSchema = z.object({
  sceneNumber: z.number().int().positive('Scene number must be >= 1'),
  durationSeconds: z.number().positive('Duration must be positive'),
  locationId: z.string().min(1, 'Location ID required'),
  characterIds: z.array(z.string()).default([]),
  narrativePurpose: z.string().min(1, 'Narrative purpose required'),
  phase: z.string().min(1, 'Phase required'),
  visualDescription: z.string().min(1, 'Visual description required'),
  camera: CameraSchema,
  motionPrompt: z.string().min(1, 'Motion prompt required'),
  dialogue: DialogueSchema.optional(),
  asmr: z.array(z.string()).min(1, 'At least one ASMR cue required'),
  isAerial: z.boolean().default(false),
  continuity: ContinuitySchema.optional(),
  imagePrompt: z.string().min(1, 'Image prompt required'),
  videoPrompt: z.string().min(1, 'Video prompt required'),
});

export type Scene = z.infer<typeof SceneSchema>;

export const StoryConfigSchema = z.object({
  totalDurationSeconds: z.number().positive(),
  sceneCount: z.number().int().positive(),
  targetSceneDurationSeconds: z.number().positive(),
  minDroneShots: z.number().int().nonnegative(),
  maxDroneShots: z.number().int().positive(),
  dialogueCountMin: z.number().int().nonnegative(),
  dialogueCountMax: z.number().int().positive(),
  fps: z.number().int().positive(),
});

export const StorySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  theme: z.string().min(1),
  synopsis: z.string().min(1),
  config: StoryConfigSchema,
  characters: z.array(CharacterSchema),
  locations: z.array(LocationSchema).min(1, 'At least one location required'),
  scenes: z.array(SceneSchema),
  totalDurationSeconds: z.number().positive(),
  createdAt: z.string(),
});

export type Story = z.infer<typeof StorySchema>;

export const ProjectStateSchema = z.object({
  id: z.string(),
  title: z.string(),
  prompt: z.string(),
  config: StoryConfigSchema,
  status: z.enum([
    'INITIALIZED',
    'STORY_GENERATED',
    'FLOW_AUTH_CHECK',
    'GENERATING_SCENES',
    'COMPOSITING',
    'COMPLETED',
    'FAILED',
    'PAUSED_HUMAN_INTERVENTION',
    'CANCELLED',
  ]),
  currentSceneIndex: z.number().default(0),
  totalScenes: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  error: z.string().optional(),
});

export type ProjectState = z.infer<typeof ProjectStateSchema>;
