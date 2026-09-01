export interface ProjectConfig {
  totalDurationSeconds: number;
  sceneCount: number;
  targetSceneDurationSeconds: number;
  minDroneShots: number;
  maxDroneShots: number;
  dialogueCountMin: number;
  dialogueCountMax: number;
  fps: number;
}

export const DEFAULT_PROJECT_CONFIG: ProjectConfig = {
  totalDurationSeconds: 100,
  sceneCount: 10,
  targetSceneDurationSeconds: 10,
  minDroneShots: 2,
  maxDroneShots: 3,
  dialogueCountMin: 5,
  dialogueCountMax: 7,
  fps: 24,
};

export const GHIBLI_STYLE_PROMPT_PREFIX =
  'Whimsical hand-drawn Japanese animation aesthetic, soft watercolor textures, rich environmental details, painted background, nostalgic atmosphere, 24fps cinematic anime';
